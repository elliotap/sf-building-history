// Joins the raw data into what the app serves from public/data:
//   buildings.pmtiles   vector tiles, one feature per building
//   landmarks.json      designated city landmarks
//   timeline.json       buildings by year built
//   neighborhoods.json  label positions
//   mask.json           everything outside San Francisco
// Needs GDAL 3.8+ (`brew install gdal`) for ogr2ogr.
import { execFile } from "node:child_process"
import { createWriteStream } from "node:fs"
import { mkdir, readFile, rm, stat, writeFile } from "node:fs/promises"
import { once } from "node:events"
import { fileURLToPath } from "node:url"
import { promisify } from "node:util"
import { gunzipSync } from "node:zlib"
import { Grid, parseOsm } from "./conflate.mjs"
import { agreedYears, dateBuildings, earliestYear, parseSurvey, surveyYears } from "./dates.mjs"
import { AreaIndex, SURVEY_YEAR, measure, mode, parseCsv, parseRecordedYear, parseYear, permanentId, polygonsOf, shrink, titleCase } from "./lib.mjs"
import { patch } from "./patch-osm.mjs"

const run = promisify(execFile)
const RAW = new URL("../data/raw/", import.meta.url)
const WORK = new URL("../data/work/", import.meta.url)
const OUT = new URL("../public/data/", import.meta.url)
const path = (name, base) => fileURLToPath(new URL(name, base))
const text = (name) => readFile(new URL(name, RAW), "utf8")
const json = async (name) => JSON.parse(await text(name))
const csv = async (name) => parseCsv(await text(name))
const clean = (value) => {
  const s = String(value ?? "").replace(/\s+/g, " ").trim()
  return s && !/^(n\/?a|none|unknown|null|coming soon!?)$/i.test(s) ? s : undefined
}

const BBOX = [-122.52, 37.7, -122.354, 37.836]

// Published roof heights for the most visible newcomers, where storeys times a
// typical floor height would be well off.
const KNOWN_TOWERS = {
  3720009: { name: "Salesforce Tower", height: 326 },
  3719450: { name: "181 Fremont", height: 245 },
}

// A single extrusion at the median roof height flattens these four, so they are
// built up in tiers of [share of the footprint, top in metres]. The tops come
// from the survey's own maximum heights.
const TIERS = {
  // Transamerica Pyramid
  "201006.0000687": Array.from({ length: 12 }, (_, i) => [(1 - i / 12) ** 2, ((i + 1) / 12) * 258.5]),
  // City Hall
  "201006.0000041": [[1, 26.4], [0.07, 52], [0.045, 72], [0.004, 88]],
  // Ferry Building
  "201006.0000058": [[1, 15.2], [0.012, 58], [0.005, 71.4]],
  // Coit Tower
  "201006.0006230": [[1, 6], [0.15, 51.3]],
} // prettier-ignore

await Promise.all([mkdir(WORK, { recursive: true }), mkdir(OUT, { recursive: true })])
const [pages, roll2010, roll2025, parcels, historic, landmarkData, neighborhoods, parcelShapes, permitRows, osmPages, microsoft, cityEnergy, privateEnergy, contexts, surveyPages, fire, known] =
  await Promise.all([
  Promise.all([0, 1, 2, 3].map((i) => json(`footprints-${i}.geojson`))),
  csv("roll-2010.csv"),
  csv("roll-2025.csv"),
  csv("parcels.csv"),
  csv("historic-status.csv"),
  json("landmarks.geojson"),
  json("neighborhoods.geojson"),
  json("parcels.geojson"),
  csv("permits.csv"),
  Promise.all([0, 1, 2, 3].map((i) => json(`osm-${i}.json`))),
  Promise.all([0, 1].map((i) => readFile(new URL(`microsoft-${i}.csv.gz`, RAW)))).then(parseMicrosoft),
  csv("energy-city.csv"),
  csv("energy-private.csv"),
  csv("context-statements.csv"),
  Promise.all(["south-mission-0", "south-mission-1", "soma-0", "soma-1", "inner-mission", "showplace"].map((name) => json(`survey-${name}.json`))),
  json("fire-1906.geojson"),
  readFile(new URL("known-years.json", import.meta.url), "utf8").then(JSON.parse),
])

function parseMicrosoft(files) {
  const inBounds = ([x, y]) => x > BBOX[0] && x < BBOX[2] && y > BBOX[1] && y < BBOX[3]
  return files
    .flatMap((file) => gunzipSync(file).toString().split("\n"))
    .filter(Boolean)
    .map((line) => JSON.parse(line))
    .filter((f) => inBounds(f.geometry.coordinates[0][0]))
    .map((f) => ({ geometry: f.geometry, height: Math.max(0, f.properties.height) }))
}

// --- Parcel lookups -------------------------------------------------------

const parentOf = new Map(parcels.map((p) => [p.blklot, p.mapblklot]))
const parcelInfo = new Map()
for (const p of parcels) {
  const number = p.from_address_num.replace(/^0+/, "")
  const info = {
    address: number && p.street_name ? titleCase(`${number} ${p.street_name} ${p.street_type}`) : undefined,
    neighborhood: clean(p.analysis_neighborhood),
  }
  const current = parcelInfo.get(p.mapblklot)
  if (!current || (!current.address && info.address) || p.blklot === p.mapblklot) parcelInfo.set(p.mapblklot, info)
}
const historicYear = new Map(historic.map((h) => [h.apn, parseRecordedYear(h.yearbuilt)]))

/**
 * Combines all the lots on a parcel (each condo has its own) into one record.
 * The assessor files buildings of unknown age under 1900, so that counts as no year.
 */
function summarizeRoll(rows) {
  const groups = new Map()
  for (const r of rows) {
    const lot = r.parcel_number.replaceAll(" ", "")
    const parent = parentOf.get(lot) ?? lot
    if (!groups.has(parent)) groups.set(parent, [])
    groups.get(parent).push(r)
  }
  const summary = new Map()
  for (const [parent, lots] of groups) {
    const years = lots.map((r) => parseRecordedYear(r.year_property_built)).filter(Boolean)
    summary.set(parent, {
      year: years.length ? mode(years) : 0,
      use: clean(mode(lots.map((r) => r.use_definition))),
      stories: Math.max(...lots.map((r) => Number(r.number_of_stories) || 0)),
      floorAreaSqft: lots.reduce((sum, r) => sum + (Number(r.property_area) || 0), 0),
    })
  }
  return summary
}
const before = summarizeRoll(roll2010)
const now = summarizeRoll(roll2025)

// --- Landmarks ------------------------------------------------------------

const landmarks = landmarkData.features
  .filter((f) => f.geometry && f.properties.landmarkno && !/work program/i.test(f.properties.status ?? ""))
  .map((f) => {
    const p = f.properties
    const described = known.landmarks.find((l) => l.id === Number(p.landmarkno))
    return {
      geometry: f.geometry,
      record: {
        id: Number(p.landmarkno),
        name: clean(p.name) ?? `Landmark ${p.landmarkno}`,
        address: clean(p.address),
        year: parseYear(p.yearbuilt) || described?.year,
        ...(!parseYear(p.yearbuilt) && described?.circa && { circa: 1 }),
        style: clean(p.style),
        architect: clean(p.archbuild),
        description: clean(p.description)?.replace(/\.(?=[A-Z][a-z])/g, ". "),
        url: /^https:\/\//.test(p.pimlink ?? "") ? p.pimlink : undefined,
        center: measure(f.geometry).center.map((n) => Number(n.toFixed(6))),
      },
    }
  })
const landmarkIndex = new AreaIndex(landmarks)

// --- Sites built on since the survey --------------------------------------

const parcelOutline = new Map(parcelShapes.features.filter((f) => f.geometry).map((f) => [f.properties.mapblklot, f.geometry]))
const sites = [...now]
  .filter(([lot, record]) => record.year > SURVEY_YEAR && parcelOutline.has(lot))
  .map(([lot, record]) => ({ lot, geometry: parcelOutline.get(lot), ...record, surveyed: [] }))
const siteIndex = new AreaIndex(sites)

const permits = { built: new Map(), demolished: new Map(), outline: (lot) => parcelOutline.get(lot) }
for (const p of permitRows.toSorted((a, b) => (a.completed_date < b.completed_date ? -1 : 1))) {
  const lot = parentOf.get(p.block + p.lot) ?? p.block + p.lot
  const year = parseYear(p.completed_date)
  if (p.permit_type === "6") permits.demolished.set(lot, year)
  else permits.built.set(lot, { year, stories: Number(p.number_of_proposed_stories) || 0 })
}

// --- Surveyed buildings ---------------------------------------------------

const buildings = []
const nextCounty = new Grid(BBOX, Uint8Array)
const landmarkMembers = new Map()
for (const f of pages.flatMap((p) => p.features)) {
  if (!f.geometry) continue
  const p = f.properties
  if (p.mblr?.startsWith("SM")) {
    nextCounty.fill(f.geometry, 1)
    continue
  }
  const lot = (p.mblr ?? "").replace(/^SF/, "")
  const parcel = parentOf.get(lot) ?? lot
  const { area, center } = measure(f.geometry)
  const height = Number(p.hgt_median_m) || 0
  if (height < 2 && area < 40) continue // sheds, stairs and survey slivers

  const old = before.get(parcel)
  const current = now.get(parcel)
  let year = old?.year || (current?.year <= SURVEY_YEAR ? current.year : 0)
  let source = "roll"
  if (!year) {
    const other = historicYear.get(parcel) || historicYear.get(lot) || 0
    if (other && other <= SURVEY_YEAR) [year, source] = [other, "historic"]
  }
  const info = parcelInfo.get(parcel)
  const building = {
    surveyId: p.sf16_bldgid,
    geometry: f.geometry,
    area,
    year,
    source,
    secondhand: !old?.year,
    end: 0,
    parcel,
    height: Math.max(3, height),
    mean: Number(p.hgt_meancm) / 100 || 0,
    max: Number(p.hgt_maxcm) / 100 || 0,
    parts: TIERS[p.sf16_bldgid]?.map(([ratio, top], i, tiers) => ({
      geometry: ratio === 1 ? f.geometry : shrink(f.geometry, ratio),
      base: i ? tiers[i - 1][1] : 0,
      top,
    })),
    stories: old?.stories >= 1 && old.stories <= 65 ? Math.round(old.stories) : undefined,
    use: old?.use ?? current?.use,
    address: info?.address,
    neighborhood: info?.neighborhood,
  }
  buildings.push(building)
  siteIndex.at(center)[0]?.surveyed.push(building)
  for (const landmark of landmarkIndex.at(center)) {
    if (!landmarkMembers.has(landmark)) landmarkMembers.set(landmark, [])
    landmarkMembers.get(landmark).push(building)
  }
}

// The Planning Department researched each landmark's date, so prefer it over
// the assessor's. Skip outbuildings that merely share the lot.
for (const [{ record }, members] of landmarkMembers) {
  const main = Math.max(...members.map((b) => b.area))
  for (const b of members.filter((m) => m.area >= main * 0.3)) {
    b.landmark = record.id
    b.name = record.name
    if (record.year && record.year <= SURVEY_YEAR) [b.year, b.source, b.secondhand, b.circa] = [record.year, "landmark", false, Boolean(record.circa)]
  }
}

// --- Changes since the survey ----------------------------------------------

const cityIndex = new AreaIndex(await buildMask())
const parcelIndex = new AreaIndex([...parcelOutline].map(([lot, geometry]) => ({ lot, geometry })))
const { created, stats, taller } = patch({
  buildings,
  sites,
  osm: uniqueById(osmPages.flatMap((page) => page.elements).map(parseOsm).filter(Boolean)).filter(inCounty),
  microsoft,
  parcelAt: (point) => parcelIndex.at(point)[0]?.lot,
  inCity: (point) => cityIndex.at(point).length > 0,
  permits,
  before,
  now,
  parcelInfo,
  knownTowers: KNOWN_TOWERS,
  bbox: BBOX,
})
buildings.push(...created)

// --- Buildings the assessor doesn't date -----------------------------------

for (const b of created) b.area ??= measure(b.geometry).area
const added = new Set(created)
const dated = dateBuildings({
  buildings,
  added,
  known,
  lotOf: (b) => parcelIndex.at(measure(b.geometry).center)[0]?.lot,
  rolls: new Map([...before].map(([lot, record]) => [lot, record.year])),
  surveys: surveyYears(surveyPages.flatMap((page) => page.features).map(parseSurvey), parentOf),
  contexts: agreedYears(contexts, parentOf),
  cityEnergy: agreedYears(cityEnergy, parentOf),
  privateEnergy: agreedYears(privateEnergy, parentOf),
})

/** The city outline is generous, so buildings along the county line need checking. */
function inCounty({ geometry }) {
  const { total, by } = nextCounty.overlap(geometry)
  return (by.get(1) ?? 0) <= total * 0.3
}

function uniqueById(items) {
  return [...new Map(items.map((item) => [item.id, item])).values()]
}

// --- Output ---------------------------------------------------------------

const round = (n) => Math.round(n * 10) / 10
const ndjson = path("buildings.geojsonl", WORK)
const stream = createWriteStream(ndjson)
const counts = new Map()
const undated = new Map()
const burnedArea = new AreaIndex(fire.features)
const ids = new Set()
for (const b of buildings) {
  const id = permanentId(b)
  if (!Number.isSafeInteger(id) || ids.has(id)) throw new Error(`Building id ${id} is invalid or used twice`)
  ids.add(id)
  const { center } = measure(b.geometry)
  const since = b.year ? 0 : earliestYear({ center, added: added.has(b), burned: burnedArea.at(center).length > 0 })
  if (!b.end) {
    const [tally, key] = b.year ? [counts, b.year] : [undated, since]
    tally.set(key, (tally.get(key) ?? 0) + 1)
  }
  const properties = {
    id,
    year: b.year,
    end: b.end,
    ...(since && { since }),
    height: round(Math.max(b.height, ...(b.parts ?? []).map((part) => part.top))),
    ...(b.name && { name: b.name }),
    ...(b.address && { address: b.address }),
    ...(b.neighborhood && { hood: b.neighborhood }),
    ...(b.use && { use: b.use }),
    ...(b.stories && { stories: b.stories }),
    ...(b.landmark && { landmark: b.landmark }),
    ...(b.circa && { circa: 1 }),
    ...(b.dated && { dated: b.dated }),
    ...(b.approximate && { approx: 1 }),
    ...(b.fromOsm && { osm: 1 }),
    ...(b.unseen && { unseen: 1 }),
  }
  // Parts share an id, so they highlight and select as one building.
  const parts = b.parts ?? [{ geometry: b.geometry, base: 0, top: b.height }]
  for (const { geometry, base, top } of parts) {
    const feature = { type: "Feature", properties: { ...properties, base: round(base), top: round(top) }, geometry }
    if (!stream.write(`${JSON.stringify(feature)}\n`)) await once(stream, "drain")
  }
}
stream.end()
await once(stream, "finish")

const point = (f) => measure(f.geometry).center.map((n) => Number(n.toFixed(5)))
await Promise.all([
  writeFile(new URL("landmarks.json", OUT), JSON.stringify(landmarks.map((l) => l.record).sort((a, b) => a.id - b.id))),
  writeFile(
    new URL("timeline.json", OUT),
    JSON.stringify({ years: [...counts].sort((a, b) => a[0] - b[0]), undated: [...undated].sort((a, b) => a[0] - b[0]) }),
  ),
  writeFile(
    new URL("neighborhoods.json", OUT),
    JSON.stringify({
      type: "FeatureCollection",
      features: neighborhoods.features.map((f) => ({
        type: "Feature",
        properties: { name: f.properties.nhood },
        geometry: { type: "Point", coordinates: point(f) },
      })),
    }),
  ),
  buildTiles(),
])

/** Writes a sheet with a San Francisco-shaped hole, and returns the city's outline. */
async function buildMask() {
  const target = path("city.geojson", WORK)
  await rm(target, { force: true })
  // Buffering out and back closes slivers between neighbourhoods; the net 25m
  // keeps the piers in.
  await run("ogr2ogr", [
    "-f", "GeoJSON", target, path("neighborhoods.geojson", RAW),
    "-dialect", "SQLite",
    "-sql", 'SELECT ST_Transform(ST_Simplify(ST_Buffer(ST_Buffer(ST_Union(ST_Transform(geometry, 32610)), 60), -35), 4), 4326) AS geometry FROM "neighborhoods"',
    "-lco", "COORDINATE_PRECISION=6",
  ]) // prettier-ignore
  const city = JSON.parse(await readFile(target, "utf8")).features[0].geometry
  const outline = polygonsOf(city).map(([outer]) => outer).filter((ring) => measure({ type: "Polygon", coordinates: [ring] }).area > 50_000)
  const sheet = [[-124, 36.5], [-121, 36.5], [-121, 39], [-124, 39], [-124, 36.5]]
  await writeFile(
    new URL("mask.json", OUT),
    JSON.stringify({ type: "Feature", properties: {}, geometry: { type: "Polygon", coordinates: [sheet, ...outline] } }),
  )
  return outline.map((ring) => ({ geometry: { type: "Polygon", coordinates: [ring] } }))
}

async function buildTiles() {
  if (process.argv.includes("--skip-tiles")) return
  const target = path("buildings.pmtiles", OUT)
  await rm(target, { force: true })
  await run("ogr2ogr", [
    "-f", "PMTiles", target, ndjson,
    "-nln", "buildings", "-nlt", "MULTIPOLYGON",
    "-dsco", "MINZOOM=12", "-dsco", "MAXZOOM=15",
    "-dsco", "MAX_SIZE=5000000", "-dsco", "MAX_FEATURES=300000",
    "-dsco", "SIMPLIFICATION=2", "-dsco", "SIMPLIFICATION_MAX_ZOOM=1",
    "-dsco", "NAME=San Francisco buildings",
    "--config", "GDAL_NUM_THREADS", "ALL_CPUS",
  ], { maxBuffer: 1e8 }) // prettier-ignore
}

const size = (await stat(new URL("buildings.pmtiles", OUT))).size
console.log(`${buildings.length} buildings, ${[...undated.values()].reduce((a, b) => a + b, 0)} still standing but undated`)
console.log(`${landmarks.length} landmarks, ${landmarkMembers.size} matched to buildings`)
console.log("Patched from OSM, Microsoft and permits:", stats)
console.log("Dated from other sources:", dated)
console.log(`${taller.length} buildings are taller in OSM than the survey's maximum, and were left alone`)
if (process.argv.includes("--verbose"))
  for (const { building: b, outline: o } of taller.toSorted((x, y) => y.outline.height - x.outline.height))
    console.log(`  ${o.height}m vs ${b.height.toFixed(1)}m (max ${b.max}m) ${o.name ?? ""} ${b.address ?? ""} built ${b.year}, ${o.id}`)
console.log(`buildings.pmtiles ${(size / 1e6).toFixed(1)} MB`)
