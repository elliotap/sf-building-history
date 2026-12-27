// Downloads the raw inputs from San Francisco's open data portal into data/raw.
// Most of it is public domain; OpenStreetMap and Microsoft's buildings are ODbL.
// See the README for the full list.
// Files that already exist are kept; pass --force to download them again.
import { createWriteStream } from "node:fs"
import { access, mkdir, rename } from "node:fs/promises"
import { Readable } from "node:stream"
import { pipeline } from "node:stream/promises"
import { parseCsv, quadkey } from "./lib.mjs"

const PORTAL = "https://data.sf.gov/resource"
const OUT = new URL("../data/raw/", import.meta.url)
const force = process.argv.includes("--force")

function query(dataset, format, params) {
  const search = new URLSearchParams(Object.entries(params).map(([k, v]) => [`$${k}`, String(v)]))
  return `${PORTAL}/${dataset}.${format}?${search}`
}

const FOOTPRINT_PAGE = 45_000
const FOOTPRINT_PAGES = 4 // 177,023 footprints
const ROLL_FIELDS =
  "parcel_number,property_location,year_property_built,number_of_stories,number_of_units,property_area,use_definition,property_class_code_definition,analysis_neighborhood"

const files = {
  // Building outlines with LiDAR heights, surveyed in 2010.
  ...Object.fromEntries(
    Array.from({ length: FOOTPRINT_PAGES }, (_, i) => [
      `footprints-${i}.geojson`,
      query("ynuv-fyni", "geojson", {
        select: "sf16_bldgid,mblr,p2010_name,hgt_median_m,hgt_meancm,hgt_maxcm,shape",
        order: "sf16_bldgid",
        limit: FOOTPRINT_PAGE,
        offset: i * FOOTPRINT_PAGE,
      }),
    ]),
  ),
  // The 2010 roll describes the buildings that were surveyed; the latest one
  // tells us which of those sites have been rebuilt since.
  "roll-2010.csv": query("wv5m-vpq2", "csv", { select: ROLL_FIELDS, where: "closed_roll_year=2010", limit: 400_000 }),
  "roll-2025.csv": query("wv5m-vpq2", "csv", { select: ROLL_FIELDS, where: "closed_roll_year=2025", limit: 400_000 }),
  // Lookup from individual (condo) lots to the parcel they share.
  "parcels.csv": query("acdm-wktn", "csv", {
    select: "mapblklot,blklot,from_address_num,to_address_num,street_name,street_type,analysis_neighborhood,active",
    limit: 400_000,
  }),
  "parcels.geojson": query("acdm-wktn", "geojson", {
    select: "mapblklot,shape",
    where: "active=true AND mapblklot=blklot",
    limit: 400_000,
  }),
  // New buildings (types 1 and 2) and demolitions (type 6) finished since the survey.
  "permits.csv": query("i98e-djp9", "csv", {
    select: "permit_type,block,lot,completed_date,number_of_proposed_stories,proposed_use",
    where: "permit_type in('1','2','6') AND completed_date>'2010-06-30'",
    limit: 50_000,
  }),
  // Owners of large buildings report their year built with their energy use, and
  // the city does for its own, which the assessor doesn't cover.
  "energy-city.csv": query("bfhx-j6n5", "csv", { select: "parcel_number,year_built", where: "year_built is not null", group: "parcel_number,year_built", limit: 50_000 }),
  "energy-private.csv": query("96ck-qcfe", "csv", { select: "parcel_number,year_built", where: "year_built is not null", group: "parcel_number,year_built", limit: 50_000 }),
  // Properties researched for the Planning Department's historic context statements.
  "context-statements.csv": query("43um-8u7u", "csv", { select: "apn,yr_built", where: "yr_built is not null", limit: 50_000 }),
  "historic-status.csv": query("3tsw-4idn", "csv", { select: "apn,yearbuilt", where: "yearbuilt is not null", limit: 400_000 }),
  "neighborhoods.geojson": query("j2bu-swwd", "geojson", { limit: 100 }),
  // Traced from a 1906 map, with holes for the blocks that survived.
  "fire-1906.geojson": query("ff3a-iqhv", "geojson", { limit: 10 }),
  "landmarks.geojson": query("rzic-39gi", "geojson", { limit: 5_000 }),
}

// Field surveys by the Planning Department, whose researchers traced buildings
// through water connections and fire-insurance maps.
const PLANNING = "https://sfplanninggis.org/arcgiswa/rest/services/Preservation"
const survey = (layer, outFields, orderByFields, resultOffset) =>
  `${PLANNING}/${layer}/MapServer/2/query?${new URLSearchParams({
    where: "1=1", outFields, orderByFields, resultOffset, resultRecordCount: 2000, returnGeometry: false, f: "json",
  })}` // prettier-ignore
for (const page of [0, 1]) {
  files[`survey-south-mission-${page}.json`] = survey("SMission", "APN,c_yrbuilt,cor_yrbuil,YR_BLT_SRC", "OBJECTID_1", page * 2000)
  files[`survey-soma-${page}.json`] = survey("SoMa", "PopupInfo", "OID", page * 2000)
}
files["survey-inner-mission.json"] = survey("IMN", "PopupInfo", "OID", 0)
files["survey-showplace.json"] = survey("Showplace", "PopupInfo", "OID", 0)

async function exists(url) {
  return access(url).then(
    () => true,
    () => false,
  )
}

async function download(name, url, options) {
  const target = new URL(name, OUT)
  if (!force && (await exists(target))) return console.log(`kept     ${name}`)
  const started = Date.now()
  const response = await fetch(url, options)
  if (!response.ok) throw new Error(`${name}: HTTP ${response.status} ${(await response.text()).slice(0, 200)}`)
  const partial = new URL(`${name}.partial`, OUT)
  await pipeline(Readable.fromWeb(response.body), createWriteStream(partial))
  await rename(partial, target)
  console.log(`fetched  ${name} in ${((Date.now() - started) / 1000).toFixed(1)}s`)
}

async function runAll(jobs) {
  const results = await Promise.allSettled(jobs)
  const failures = results.filter((r) => r.status === "rejected")
  failures.forEach((f) => console.error(`failed   ${f.reason.message}`))
  if (failures.length) process.exit(1)
  return results.map((r) => r.value)
}

// Overpass allows two requests at a time, so the city is fetched in two lanes.
const OSM_LANES = [
  ["37.70,-122.52,37.75,-122.4375", "37.75,-122.4375,37.835,-122.355"],
  ["37.70,-122.4375,37.75,-122.355", "37.75,-122.52,37.835,-122.4375"],
]
async function fetchOsm(lane, boxes) {
  for (const [i, box] of boxes.entries()) {
    const data = `[out:json][timeout:90];
      (way["building"](${box}); way["building:part"](${box});); out tags geom;
      relation["building"](${box}); out body geom;`
    await download(`osm-${lane * 2 + i}.json`, "https://overpass-api.de/api/interpreter", {
      method: "POST",
      headers: { "User-Agent": "building-map-data-script/1.0" },
      body: new URLSearchParams({ data }),
    })
  }
}

/** Microsoft publishes its buildings by map tile; two cover San Francisco. */
async function fetchMicrosoft() {
  const names = ["microsoft-0.csv.gz", "microsoft-1.csv.gz"]
  if (!force && (await Promise.all(names.map((n) => exists(new URL(n, OUT))))).every(Boolean))
    return names.forEach((n) => console.log(`kept     ${n}`))
  const response = await fetch("https://minedbuildings.z5.web.core.windows.net/global-buildings/dataset-links.csv")
  if (!response.ok) throw new Error(`Microsoft index: HTTP ${response.status}`)
  const tiles = [quadkey(-122.44, 37.83, 9), quadkey(-122.44, 37.71, 9)].map((key) => key.replace(/^0+/, ""))
  const links = parseCsv(await response.text()).filter(
    (r) => r.Location === "UnitedStates" && tiles.includes(r.QuadKey.replace(/^0+/, "")),
  )
  if (links.length !== 2) throw new Error(`Microsoft index: expected 2 tiles, found ${links.length}`)
  await Promise.all(links.map((r, i) => download(names[i], r.Url)))
}

await mkdir(OUT, { recursive: true })
await runAll([
  ...Object.entries(files).map(([name, url]) => download(name, url)),
  ...OSM_LANES.map((boxes, lane) => fetchOsm(lane, boxes)),
  fetchMicrosoft(),
])
