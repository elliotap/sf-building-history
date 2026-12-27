// Patches the city's 2010 survey with what OpenStreetMap has learned since.
//
//   sites       replaced buildings get OSM's outline instead of an estimate
//   demolished  permits date the removals; Microsoft and OSM confirm them
//   heights     towers the survey flattened get their real height
//   additions   buildings the survey doesn't have at all
//
// The survey stays the base, because build years hang off its parcel numbers.
import { Grid, isUnchanged, towerShare } from "./conflate.mjs"
import { SURVEY_YEAR, estimateMassing, measure, parseYear, shrink, translate } from "./lib.mjs"

const METERS_PER_LEVEL = 3.3
const METERS_PER_TOWER_LEVEL = 3.8 // parts are mostly mapped on office towers
const DEFAULT_HEIGHT = 4.5
const LARGE_LOT = 2_000 // m²; too big to guess where on it a building stands
const CAMPUS = 8 // buildings; more than this and one date can't cover the lot

export function patch({ buildings, sites, osm, microsoft, parcelAt, inCity, permits, before, now, parcelInfo, knownTowers, bbox }) {
  const stats = {}
  const count = (key, n = 1) => (stats[key] = (stats[key] ?? 0) + n)

  // --- Overlay the sources -------------------------------------------------

  const parts = osm.filter((o) => o.part)
  const outlines = osm.filter((o) => !o.part && inCity(measure(o.geometry).center))
  const surveyGrid = new Grid(bbox)
  buildings.forEach((b, i) => surveyGrid.fill(b.geometry, i + 1))
  const osmGrid = new Grid(bbox)
  // Larger outlines first, so one drawn inside another stays visible.
  for (const o of outlines) o.area = measure(o.geometry).area
  outlines.sort((a, b) => b.area - a.area)
  outlines.forEach((o, i) => osmGrid.fill(o.geometry, i + 1))
  const microsoftGrid = new Grid(bbox)
  microsoft.forEach((m, i) => microsoftGrid.fill(m.geometry, i + 1))

  for (const o of outlines) {
    const { total, by } = surveyGrid.overlap(o.geometry)
    o.cells = total
    o.covered = [...by.values()].reduce((a, b) => a + b, 0)
    o.over = [...by].map(([i, shared]) => ({ building: buildings[i - 1], shared }))
    o.parts = []
  }
  for (const part of parts) {
    const { total, by } = osmGrid.overlap(part.geometry)
    const [owner, shared] = [...by].sort((a, b) => b[1] - a[1])[0] ?? []
    if (owner && shared > total * 0.5) outlines[owner - 1].parts.push(part)
  }
  for (const b of buildings) {
    const { total, by } = osmGrid.overlap(b.geometry)
    b.cells = total
    b.inOsm = [...by.values()].reduce((a, c) => a + c, 0) / (total || 1)
    b.inMicrosoft = [...microsoftGrid.overlap(b.geometry).by.values()].reduce((a, c) => a + c, 0) / (total || 1)
    b.matches = [...by].map(([i, shared]) => {
      const outline = outlines[i - 1]
      return { outline, shared, iou: shared / (total + outline.cells - shared || 1) }
    })
    const cover = b.matches.reduce((best, m) => (m.shared > (best?.shared ?? 0) ? m : best), null)
    if (cover && cover.shared > total * 0.5) b.outline = cover.outline
    b.match = b.matches.reduce((best, m) => (m.iou > (best?.iou ?? 0) ? m : best), null)
  }
  for (const b of buildings)
    if (b.match && isUnchanged({ iou: b.match.iou, osmHeight: b.match.outline.height, surveyHeight: b.height }))
      b.match.outline.unchanged = b

  // OSM's copy of the survey sits slightly to one side; line it up again.
  const offsets = buildings
    .filter((b) => b.match?.iou > 0.7)
    .map((b) => [b.geometry, b.match.outline.geometry].map((g) => measure(g).center))
    .map(([a, c]) => [a[0] - c[0], a[1] - c[1]])
  const middle = (axis, q = 0.5) => offsets.map((o) => o[axis]).sort((a, b) => a - b)[Math.floor(offsets.length * q)] ?? 0
  const shift = [middle(0), middle(1)]
  stats.alignment = [0, 1].map((axis) => [0.25, 0.5, 0.75].map((q) => +(middle(axis, q) * (axis ? 110_990 : 88_100)).toFixed(2)))
  const aligned = (o) => translate(o.geometry, shift)

  const microsoftHeight = (o) => {
    const [best] = [...microsoftGrid.overlap(o.geometry).by].sort((a, b) => b[1] - a[1])
    return best && best[1] > o.cells * 0.3 ? microsoft[best[0] - 1].height : 0
  }
  const describe = (parcel) => {
    const info = parcelInfo.get(parcel)
    return { address: info?.address, neighborhood: info?.neighborhood, use: now.get(parcel)?.use ?? before.get(parcel)?.use }
  }
  /** OSM's parts of a building, if they cover its full height. */
  const drawnParts = (o, top) => {
    const usable = o.parts
      .map((p) => ({ geometry: aligned(p), base: p.base, top: p.height || Math.min(top, p.levels * METERS_PER_TOWER_LEVEL) }))
      .filter((p) => p.top > p.base)
    return Math.max(0, ...usable.map((p) => p.top)) >= top * 0.8 ? usable : []
  }

  // --- Sites built on since the survey -------------------------------------

  const permitSites = []
  const siteLots = new Set(sites.map((s) => s.lot))
  for (const [lot, permit] of permits.built) {
    const geometry = permits.outline(lot)
    if (siteLots.has(lot) || !geometry) continue
    const surveyed = buildings.filter((b) => b.parcel === lot)
    // Without a demolition the permit may be for a second building out back.
    if (surveyed.length && !permits.demolished.has(lot)) continue
    permitSites.push({ lot, geometry, year: permit.year, stories: permit.stories, floorAreaSqft: 0, use: now.get(lot)?.use, surveyed, permit: true })
  }

  const created = []
  for (const site of [...sites, ...permitSites].map((s) => ({ ...s, area: measure(s.geometry).area })).sort((a, b) => b.area - a.area)) {
    if (site.surveyed.length > CAMPUS || site.area < 15) {
      count("sites skipped")
      continue
    }
    const found = [...osmGrid.overlap(site.geometry).by]
      .map(([i, shared]) => ({ o: outlines[i - 1], shared }))
      .filter(({ o, shared }) => !o.unchanged && !o.used && o.area >= 30 && (shared > o.cells * 0.5 || shared > site.area * 0.3))
      .map(({ o }) => o)
    if (site.permit && !found.length && site.area > LARGE_LOT) {
      count("sites skipped")
      continue
    }

    // An outline OSM still shares with the survey, on a lot where it also has
    // something new, is an older building that stayed.
    const previous = site.surveyed.filter((b) => !(found.length && b.match?.outline.unchanged === b)).sort((a, b) => b.area - a.area)
    for (const b of previous) {
      b.end = site.year
      count("replaced")
    }

    const commercial = /commercial|industrial|government/i.test(site.use ?? "")
    const massing = estimateMassing({ stories: site.stories, floorAreaSqft: site.floorAreaSqft, parcelArea: site.area, commercial })
    const known = knownTowers[site.lot]
    const shared = { ...describe(site.lot), year: site.year, source: site.permit ? "permit" : "roll", end: 0, stories: massing.floors }
    if (found.length) {
      const main = found.reduce((a, b) => (b.area > a.area ? b : a))
      for (const o of found) {
        o.used = true
        const measured = o.height || o.levels * METERS_PER_LEVEL
        const top = measured || (o === main ? massing.height : microsoftHeight(o) || DEFAULT_HEIGHT)
        const drawn = drawnParts(o, top)
        created.push({
          ...shared,
          osmId: o.id,
          geometry: aligned(o),
          height: top,
          parts: drawn.length ? drawn : undefined,
          stories: o.levels || (o === main ? shared.stories : undefined),
          name: o.name ?? (o === main ? known?.name : undefined),
          fromOsm: true,
          approximate: !measured,
        })
        count("sites drawn from OSM")
      }
      continue
    }
    // For a house-sized building the surveyed outline is a better guess at the
    // new one than the whole lot, garden included.
    const reuse = massing.floors <= 4 && previous.length > 0
    count(reuse ? "sites reusing the old outline" : "sites estimated from the lot")
    created.push({
      ...shared,
      lot: site.lot,
      geometry: reuse ? previous[0].geometry : shrink(site.geometry, massing.coverage),
      height: known?.height ?? massing.height,
      name: known?.name,
      approximate: true,
    })
  }

  // --- Demolitions and doubtful buildings ----------------------------------

  const onLot = Map.groupBy(buildings, (b) => b.parcel)
  for (const b of buildings) {
    if (b.end) continue
    const missing = [b.inOsm, b.inMicrosoft].filter((share) => share < 0.1).length
    const demolished = permits.demolished.get(b.parcel)
    // Golden Gate Park is one parcel: on a lot like that, a permit alone says
    // little about which building went, so both other sources have to agree.
    if (demolished && missing >= (onLot.get(b.parcel).length > CAMPUS ? 2 : 1)) {
      b.end = demolished
      count("ended by a demolition permit")
    } else if (missing === 2 && b.area >= 40) {
      b.unseen = true
      count("not seen in OSM or Microsoft")
    }
  }

  // --- Heights -------------------------------------------------------------

  // Some OSM heights around Civic Center and South of Market are really
  // elevations above sea level. The survey's maximum catches those: a height
  // well past it is refused, and one slightly past it is cut back to it.
  const taller = []
  for (const b of buildings) {
    if (b.end || b.parts || !b.matches.length) continue
    const lift = (top) => towerShare({ median: b.height, mean: b.mean, max: b.max, top })
    const podium = { geometry: b.geometry, base: 0, top: b.height }
    const capped = (part) => ({ ...part, top: Math.min(part.top, b.max) })

    // OSM often outlines the tower separately from the base it stands on.
    const towers = b.matches.filter(
      ({ outline: o, shared }) => o.height && shared > o.cells * 0.7 && o.cells < b.cells * 0.75 && lift(o.height) !== null,
    )
    if (towers.length) {
      b.parts = [
        podium,
        ...towers.flatMap(({ outline: o }) => {
          const drawn = drawnParts(o, o.height)
          return (drawn.length ? drawn : [{ geometry: aligned(o), base: b.height, top: o.height }]).map(capped)
        }),
      ]
      b.height = Math.max(...b.parts.map((p) => p.top))
      b.fromOsm = true
      count("heights: tower outlined by OSM")
      continue
    }

    const o = b.match.outline
    if (!o.height || b.match.iou < 0.4) continue
    const share = lift(o.height)
    if (share === null) {
      if (o.height > b.max * 1.15 + 3 && o.height > b.height * 1.25) taller.push({ building: b, outline: o })
      continue
    }
    const drawn = drawnParts(o, o.height).map(capped)
    if (drawn.length) b.parts = [podium, ...drawn]
    else if (share < 1) b.parts = [podium, capped({ geometry: shrink(b.geometry, share), base: b.height, top: o.height })]
    count(drawn.length ? "heights: parts from OSM" : share < 1 ? "heights: tower sized from the survey" : "heights: raised whole")
    b.height = Math.min(o.height, b.max)
    b.fromOsm = true
  }

  // --- Buildings the survey doesn't have -----------------------------------

  const currentGrid = new Grid(bbox, Uint8Array)
  for (const b of [...buildings, ...created]) if (!b.end) currentGrid.fill(b.geometry, 1)
  const surveyedLots = new Set(buildings.map((b) => b.parcel))
  for (const o of outlines) {
    if (o.used || o.unchanged || o.cells < 30) continue
    if ((currentGrid.overlap(o.geometry).by.get(1) ?? 0) > o.cells * 0.1) continue
    // Still drawn in OSM, but the city says it has gone.
    if (o.over.some(({ building: b, shared }) => b.end && shared > o.cells * 0.5 && isUnchangedPair(b, o))) continue
    const lot = parcelAt(measure(o.geometry).center)
    const record = now.get(lot)
    // The assessor's year only describes this building if it's the only one on
    // the lot. If the lot already had buildings, this one's date is unknown.
    const alone = lot && !surveyedLots.has(lot)
    const year = parseYear(o.year) || permits.built.get(lot)?.year || (alone || record?.year > SURVEY_YEAR ? (record?.year ?? 0) : 0)
    const measured = o.height || o.levels * METERS_PER_LEVEL || microsoftHeight(o)
    const drawn = drawnParts(o, measured)
    created.push({
      ...describe(lot),
      outline: o,
      osmId: o.id,
      geometry: aligned(o),
      height: measured || DEFAULT_HEIGHT,
      parts: drawn.length ? drawn : undefined,
      stories: o.levels || undefined,
      name: o.name,
      year,
      source: "roll",
      end: 0,
      fromOsm: true,
      approximate: !measured,
    })
    count(year ? "added, dated" : "added, undated")
  }

  return { created, stats, taller }
}

const isUnchangedPair = (b, o) => b.match?.outline === o && isUnchanged({ iou: b.match.iou, osmHeight: o.height, surveyHeight: b.height })
