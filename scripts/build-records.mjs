// Matches the historical pictures and records in data/raw/records to buildings,
// and writes them to public/data/records. Run after build-data.mjs.
// Each file there holds the records of the buildings whose id leaves the same
// remainder, so the app only loads what a selected building needs.
import { createReadStream } from "node:fs"
import { mkdir, readFile, rm, writeFile } from "node:fs/promises"
import { createInterface } from "node:readline"
import { SHARDS } from "../src/data/shards.ts"
import { bounds, contains, measure, parseCsv, permanentId } from "./lib.mjs"
import { currentLink, lotMatcher, mainBuildings, parseSurveyTitle, popupLinks, relation, studyTitle, yearOf } from "./records.mjs"
import commons from "./commons-places.json" with { type: "json" }
import places from "./federal-survey.json" with { type: "json" }

const ROOT = new URL("../", import.meta.url)
const OUT = new URL("public/data/records/", ROOT)
const raw = async (name) => JSON.parse(await readFile(new URL(`data/raw/records/${name}.json`, ROOT), "utf8"))

// --- Buildings ------------------------------------------------------------

const buildings = new Map()
for await (const line of createInterface({ input: createReadStream(new URL("data/work/buildings.geojsonl", ROOT)) })) {
  const { properties: p, geometry } = JSON.parse(line)
  // A tower's parts share an id; the first is the whole footprint.
  if (!buildings.has(p.id)) buildings.set(p.id, { ...p, geometry, ...measure(geometry), records: [] })
}
const all = [...buildings.values()]
const onLot = lotMatcher(all)
const byLandmark = Map.groupBy(all.filter((b) => b.landmark), (b) => b.landmark)
const counts = {}

/** Files a record under a building, unless the building had gone by then. */
function attach(building, record, { gone, since } = {}) {
  const related = relation(since ? { ...building, year: since } : building, record.year)
  if (!related) return
  const before = gone || related.before
  if (building.records.some((r) => r.title === record.title && r.url === record.url && r.pictures?.[0].file === record.pictures?.[0].file)) return
  building.records.push({ ...record, ...(before && { before: 1 }) })
  counts[record.source] = (counts[record.source] ?? new Set()).add(building.id)
}
const attachToLot = (feature, record) => {
  if (feature.geometry) for (const b of mainBuildings(onLot(feature.geometry))) attach(b, record)
}
const yearOfDate = (time) => (time ? new Date(time).getUTCFullYear() : undefined)

// --- Planning Department surveys ------------------------------------------

const [ratings, register, landmarks, evaluations, districts, context, federal] = await Promise.all(
  ["ratings", "national-register", "landmarks", "evaluations", "districts", "context", "federal-survey"].map(raw),
)
const dead = new Set(await raw("dead-links"))
const PLANNING = "San Francisco Planning Department"
const surveyYear = new Map()
const isLink = (url) => /^https?:\/\//.test(url?.trim() ?? "")

for (const f of ratings) {
  const { SurveyName: name, FilePath: file, EvalDate: time, Rating: rating } = f.properties
  const year = yearOfDate(time)
  if (name && year) surveyYear.set(name, year)
  if (name === "DCP 1976 Survey" && isLink(file))
    attachToLot(f, { kind: "photo", title: "1976 survey card", note: "Photo, scores and field notes", year: 1976, source: PLANNING, url: currentLink(file) })
  else if (name === "SF Survey" && isLink(file))
    attachToLot(f, { kind: "document", title: "Cultural resources survey report", year, source: PLANNING, url: currentLink(file) })
  else if (/^(Hub Plan|Oceanside Survey II)/.test(name ?? "") && isLink(file))
    attachToLot(f, { kind: "document", title: "Historic survey form", year, source: PLANNING, url: currentLink(file) })
  else if (name === "Here Today Book")
    attachToLot(f, { kind: "note", title: "Listed in “Here Today”", note: "The Junior League’s survey of the city’s historic architecture", year: 1968, source: "Junior League of San Francisco" })
  else if (name === "Foundation For San Francisco Architectural Heritage" && /^[A-D]\+?$/.test(rating?.trim() ?? ""))
    attachToLot(f, { kind: "note", title: `Rated ${rating.trim()} for architectural importance`, note: "On a scale from A, the highest, to D", year, source: "San Francisco Heritage" })
}

const forms = {
  "inner-mission": "Inner Mission North Historic Resource Survey",
  showplace: "Showplace Square/Northeast Mission Historic Resource Survey",
  soma: "South of Market Area Historic Resource Survey",
  duboce: undefined,
  "market-street": undefined,
  oceanside: undefined,
}
for (const [name, survey] of Object.entries(forms))
  for (const f of await raw(`forms-${name}`))
    for (const url of popupLinks(f.properties.PopupInfo ?? "")) {
      if (dead.has(url)) continue
      const photo = /\.jpe?g$/i.test(url)
      attachToLot(f, {
        kind: photo ? "photo" : "document",
        title: photo ? "Survey photo" : /Summary/.test(url) ? "Survey summary" : "Historic survey form",
        year: surveyYear.get(survey),
        source: PLANNING,
        url,
      })
    }
for (const f of await raw("forms-south-mission")) {
  const url = f.properties.Form?.trim() && `https://sfplanning.s3.amazonaws.com/default/files/GIS/SMission/Docs/${encodeURIComponent(f.properties.Form.trim())}`
  if (url && !dead.has(url))
    attachToLot(f, { kind: "document", title: "Historic survey form", year: surveyYear.get("South Mission Historic Resource Survey"), source: PLANNING, url })
}

// --- Designations and studies ---------------------------------------------

for (const f of register) {
  const { propname, listeddate, link } = f.properties
  if (isLink(link))
    attachToLot(f, { kind: "document", title: "National Register of Historic Places file", note: propname?.trim(), year: yearOfDate(listeddate), source: /archives\.gov/.test(link) ? "National Archives" : "National Register", url: currentLink(link) })
}
for (const { properties: p } of landmarks)
  if (isLink(p.desdoc) && p.landmarkno)
    for (const b of byLandmark.get(Number(p.landmarkno)) ?? [])
      attach(b, { kind: "document", title: "City landmark report", year: Number(p.yeardes) || undefined, source: PLANNING, url: currentLink(p.desdoc) })
for (const f of evaluations) {
  const { rating, date_rating, acalink } = f.properties
  if (isLink(acalink))
    attachToLot(f, { kind: "document", title: "Historic resource evaluation", note: rating?.trim() || undefined, year: yearOfDate(date_rating), source: PLANNING, url: currentLink(acalink) })
}
for (const f of context) {
  const { historic_context_statement: study, link, description, architect } = f.properties
  const known = architect?.trim() && !/^(unknown|n\/?a|none)$/i.test(architect.trim())
  if (isLink(link) && study?.trim())
    attachToLot(f, { kind: "document", title: studyTitle(study), note: description?.trim() || (known ? `Architect: ${architect.trim()}` : undefined), source: PLANNING, url: currentLink(link) })
}
for (const f of districts) {
  const p = f.properties
  const listed = [p.a10, p.a11, p.cr, p.nr].includes("Listed")
  if (!f.geometry || !p.name_1) continue
  const period = p.pos_1?.trim()
  const name = p.name_1.trim()
  for (const b of onLot(f.geometry))
    if (!b.end)
      attach(b, {
        kind: "note",
        title: `In the ${/district/i.test(name) ? name : `${name} Historic District`}`,
        note: [listed ? "Listed" : "Eligible for listing", /\d{4}/.test(period ?? "") && `significant for ${period.replace(/\s*-\s*/g, "–")}`].filter(Boolean).join(", "),
        source: PLANNING,
        ...(isLink(p.link) && { url: currentLink(p.link) }),
      })
}

// --- Federal building survey ----------------------------------------------

const parcels = parseCsv(await readFile(new URL("data/raw/parcels.csv", ROOT), "utf8"))
const outlines = JSON.parse(await readFile(new URL("data/raw/parcels.geojson", ROOT), "utf8")).features
const outlineOf = new Map(outlines.map((f) => [f.properties.mapblklot, f.geometry]))

function find(place) {
  if (place.landmark) return byLandmark.get(place.landmark) ?? []
  if (place.id) return [buildings.get(place.id)].filter(Boolean)
  if (place.osm) {
    const added = buildings.get(permanentId({ osmId: place.osm }))
    if (added) return [added]
    // Buildings the city surveyed keep the city's outline, so go by position.
    const [w, s, e, n] = bounds(osmOutline(place.osm))
    const middle = [(w + e) / 2, (s + n) / 2]
    const standing = all.filter((b) => !b.end)
    const under = standing.filter((b) => contains(b.geometry, middle))
    // The middle of a building with a courtyard isn't in it.
    return under.length ? under : mainBuildings(standing.filter((b) => contains(osmOutline(place.osm), b.center)))
  }
  if (place.name) return all.filter((b) => b.name === place.name)
  const [, number, street] = /^(\d+) (.+)$/.exec(place.address)
  const lots = new Set(
    parcels
      .filter((p) => p.street_name === street.toUpperCase() && Number(p.from_address_num) <= number && Number(p.to_address_num || p.from_address_num) >= number && (number - p.from_address_num) % 2 === 0)
      .map((p) => p.mapblklot),
  )
  return [...lots].flatMap((lot) => (outlineOf.has(lot) ? mainBuildings(onLot(outlineOf.get(lot))).filter((b) => !b.end) : []))
}
const osmElements = new Map()
for (const i of [0, 1, 2, 3])
  for (const e of JSON.parse(await readFile(new URL(`data/raw/osm-${i}.json`, ROOT), "utf8")).elements) osmElements.set(`${e.type}/${e.id}`, e)
function osmOutline(id) {
  const e = osmElements.get(id)
  const points = [e.geometry, ...(e.members ?? []).map((m) => m.geometry)].flat().filter(Boolean)
  return { type: "Polygon", coordinates: [points.map((p) => [p.lon, p.lat])] }
}

const surveys = Map.groupBy(federal.map((file) => ({ file, ...parseSurveyTitle(file) })).filter((p) => p.survey), (p) => p.survey)
const landmarkSets = {}
const missing = []
for (const [survey, place] of Object.entries(places)) {
  if (survey === "about") continue
  const pictures = (surveys.get(parseInt(survey)) ?? []).filter((p) => p.file.includes(place.only ?? ""))
  // Mirrored twice, as TIFF and JPEG: keep one of each.
  const unique = [...new Map(pictures.map((p) => [p.file.replace(/\.\w+$/, ""), p])).values()].sort((a, b) => a.page - b.page)
  const found = find(place)
  const sets = ["photo", "drawing"].flatMap((kind) => {
    const files = unique.filter((p) => p.kind === kind)
    if (!files.length) return []
    return {
      kind,
      title: kind === "photo" ? "Historic American Buildings Survey photos" : "Measured drawings",
      ...(place.gone && { note: place.gone }),
      source: "Library of Congress",
      pictures: files.map(({ file, caption }) => ({ file, ...(caption && { caption }) })),
    }
  })
  if (place.landmark && !found.length) landmarkSets[place.landmark] = sets
  else if (!found.length || !sets.length) missing.push(survey)
  for (const b of found) for (const set of sets) attach(b, set, { gone: Boolean(place.gone) })
}

// --- Older pictures on Wikimedia Commons ----------------------------------

const NEWEST = 1977
const free = /^(public domain|pd|cc0|cc by(-sa)?\b|no restrictions)/i
for (const { category, files } of await raw("place-pictures")) {
  const place = commons[category]
  if (!place) continue
  const names = new Set()
  const pictures = files
    .map((f) => ({ ...f, year: yearOf(f.date), name: f.title.replace(/\.\w+$/, "").replaceAll("_", " ") }))
    .filter((f) => f.year >= (place.from ?? 1) && f.year <= NEWEST && free.test(f.license ?? "") && /\.(jpe?g|png|tiff?|gif)$/i.test(f.title))
    .filter((f) => !parseSurveyTitle(f.title) && !(place.keep && !new RegExp(place.keep).test(f.name)) && !(place.skip && new RegExp(place.skip).test(f.name)))
    // The same picture is often there as a TIFF, a JPEG and a crop.
    .filter(({ name }) => {
      const key = name.replace(/\W*(crop|cropped|trim)\W*$/i, "")
      return !names.has(key) && names.add(key)
    })
    .sort((a, b) => a.year - b.year)
  const found = find(place)
  if (!found.length || !pictures.length) missing.push(category)
  for (const p of pictures)
    for (const b of found)
      attach(b, {
        kind: "photo",
        title: p.name.replace(/\s*\(\d{8,}\)$/, ""), // an upload number
        year: p.year,
        source: "Wikimedia Commons",
        note: [p.artist && p.artist.length < 80 && !/unknown/i.test(p.artist) && p.artist, p.license].filter(Boolean).join(", "),
        pictures: [{ file: p.title }],
      }, { since: place.since }) // prettier-ignore
}

// --- Output ---------------------------------------------------------------

const ORDER = { photo: 0, drawing: 1, document: 2, note: 3 }
const shards = Array.from({ length: SHARDS }, () => ({}))
let documented = 0
for (const b of all) {
  if (!b.records.length) continue
  documented++
  shards[b.id % SHARDS][b.id] = b.records.sort((x, y) => ORDER[x.kind] - ORDER[y.kind] || (x.year ?? 9999) - (y.year ?? 9999))
}
await rm(OUT, { recursive: true, force: true })
await mkdir(OUT, { recursive: true })
await Promise.all([
  ...shards.map((shard, i) => writeFile(new URL(`${i}.json`, OUT), JSON.stringify(shard))),
  writeFile(new URL("landmarks.json", OUT), JSON.stringify({ sets: landmarkSets, buildings: Object.fromEntries([...byLandmark].map(([id, list]) => [id, mainBuildings(list).filter((b) => !b.end).map((b) => b.id)])) })),
])
console.log(`${documented} buildings have records`)
for (const [source, ids] of Object.entries(counts).sort((a, b) => b[1].size - a[1].size)) console.log(`  ${source}: ${ids.size}`)
const kinds = Object.groupBy(all.flatMap((b) => [...new Set(b.records.map((r) => r.kind))]), (k) => k)
console.log(Object.fromEntries(Object.entries(kinds).map(([k, v]) => [k, v.length])))
if (missing.length) console.log(`Without a building or a picture: ${missing.join(", ")}`)
