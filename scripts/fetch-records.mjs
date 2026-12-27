// Downloads the indexes of historical pictures and records into data/raw/records:
// what exists, where it is, and which lot it's about. The pictures and documents
// themselves stay with the archives that publish them.
// Files that already exist are kept; pass --force to download them again.
import { access, mkdir, readFile, writeFile } from "node:fs/promises"
import { setTimeout as sleep } from "node:timers/promises"
import { popupLinks } from "./records.mjs"

const OUT = new URL("../data/raw/records/", import.meta.url)
const force = process.argv.includes("--force")
const HEADERS = { "User-Agent": "building-map-data-script/1.0" }

async function getJson(url, tries = 5) {
  for (let attempt = 1; ; attempt++) {
    try {
      const response = await fetch(url, { headers: HEADERS, signal: AbortSignal.timeout(60_000) })
      if (response.status === 429) await sleep(1000 * Math.min(120, Number(response.headers.get("retry-after")) || 30))
      if (!response.ok) throw new Error(`HTTP ${response.status}`)
      const data = await response.json()
      if (data.error) throw new Error(data.error.info ?? data.error.message ?? "error")
      return data
    } catch (error) {
      if (attempt === tries) throw new Error(`${url.slice(0, 160)}: ${error.message}`, { cause: error })
      await sleep(2000 * attempt)
    }
  }
}

async function save(name, load) {
  const target = new URL(name, OUT)
  const kept = await access(target).then(() => true, () => false) // prettier-ignore
  if (kept && !force) return console.log(`kept     ${name}`)
  const items = await load()
  if (!items.length) throw new Error(`${name}: nothing came back`)
  await writeFile(target, JSON.stringify(items))
  console.log(`fetched  ${name}: ${items.length}`)
}

// --- Planning Department --------------------------------------------------

const PLANNING = "https://sfplanninggis.org/arcgiswa/rest/services"

/** Every feature of a map layer, as GeoJSON. */
async function layer(path, order, outFields = "*") {
  const query = (params) => getJson(`${PLANNING}/${path}/query?${new URLSearchParams({ where: "1=1", ...params })}`)
  const { count } = await query({ returnCountOnly: true, f: "json" })
  const features = []
  for (let offset = 0; offset < count; offset += 1000) {
    const page = await query({ outFields, orderByFields: order, resultOffset: offset, resultRecordCount: 1000, geometryPrecision: 6, outSR: 4326, f: "geojson" })
    features.push(...page.features)
  }
  if (features.length !== count) throw new Error(`${path}: expected ${count}, got ${features.length}`)
  return features
}

const layers = [
  ["ratings.json", "PlanningData/MapServer/30", "OBJECTID_1", "APN,EvalDate,SurveyName,Rating,FilePath"],
  ["national-register.json", "PlanningData/MapServer/36", "objectid", "propname,address,listeddate,link"],
  ["landmarks.json", "PlanningData/MapServer/11", "OBJECTID", "name,landmarkno,yeardes,desdoc,largephoto,status"],
  ["evaluations.json", "PlanningData/MapServer/32", "OBJECTID", "record_id,rating,date_rating,acalink"],
  ["districts.json", "Preservation/PreservationArches_2/MapServer/0", "objectid", "name_1,cr,nr,a10,a11,pos_1,link"],
  ["context.json", "Preservation/PreservationArches_6/MapServer/0", "OBJECTID", "apn,architect,historic_context_statement,link,description"],
  ["forms-inner-mission.json", "Preservation/IMN/MapServer/2", "OID", "PopupInfo"],
  ["forms-showplace.json", "Preservation/Showplace/MapServer/2", "OID", "PopupInfo"],
  ["forms-soma.json", "Preservation/SoMa/MapServer/2", "OID", "PopupInfo"],
  ["forms-duboce.json", "Preservation/Duboce/MapServer/1", "OID", "PopupInfo"],
  ["forms-market-street.json", "Preservation/MarketStMasonry/MapServer/0", "OID", "PopupInfo"],
  ["forms-oceanside.json", "Preservation/Oceanside/MapServer/2", "OID", "PopupInfo"],
  ["forms-south-mission.json", "Preservation/SMission/MapServer/2", "OBJECTID_1", "APN,Form"],
]

/** Survey forms that the city's maps link to but its file store doesn't have. */
async function deadLinks() {
  const read = async (name) => JSON.parse(await readFile(new URL(name, OUT), "utf8"))
  const popups = layers.map(([name]) => name).filter((name) => name.startsWith("forms-") && !name.includes("south"))
  const links = new Set((await Promise.all(popups.map(read))).flat().flatMap((f) => popupLinks(f.properties.PopupInfo ?? "")))
  for (const f of await read("forms-south-mission.json"))
    if (f.properties.Form?.trim()) links.add(`https://sfplanning.s3.amazonaws.com/default/files/GIS/SMission/Docs/${encodeURIComponent(f.properties.Form.trim())}`)
  const queue = [...links]
  const dead = []
  const worker = async () => {
    for (let url; (url = queue.pop()); ) {
      const { status } = await fetch(url, { method: "HEAD", headers: HEADERS, signal: AbortSignal.timeout(30_000) })
      if (status === 403 || status === 404) dead.push(url)
    }
  }
  await Promise.all(Array.from({ length: 16 }, worker))
  console.log(`checked  ${links.size} survey forms`)
  return dead.sort()
}

// --- Wikimedia Commons ----------------------------------------------------

const COMMONS = "https://commons.wikimedia.org/w/api.php"
const plain = (html) => html?.replace(/<[^>]+>/g, "").replace(/\s+/g, " ").trim()

// One request at a time, as Wikimedia asks of scripts.
let turn = Promise.resolve()
const commons = (params) =>
  (turn = turn.catch(() => {}).then(() => getJson(`${COMMONS}?${new URLSearchParams({ action: "query", format: "json", formatversion: 2, maxlag: 5, ...params })}`)))

async function* pages(params) {
  let more = {}
  do {
    const data = await commons({ ...params, ...more })
    yield data.query ?? {}
    more = data.continue
  } while (more)
}

/**
 * The federal Historic American Buildings Survey and Engineering Record,
 * mirrored from the Library of Congress. All of it is public domain.
 */
async function federalSurvey() {
  const titles = new Set()
  for (const survey of ["HABS", "HAER"])
    for await (const { search } of pages({ list: "search", srnamespace: 6, srlimit: 500, srprop: "", srinfo: "", srsearch: `intitle:"${survey} CAL,38-SANFRA"` }))
      for (const { title } of search ?? []) titles.add(title.replace(/^File:/, ""))
  return [...titles].sort()
}

/** Pictures in the Commons category of each San Francisco place that Wikidata can put on the map. */
async function placePictures() {
  const sparql = `SELECT ?item ?category ?at WHERE { ?item wdt:P131* wd:Q62; wdt:P373 ?category; wdt:P625 ?at. }`
  const found = await getJson(`https://query.wikidata.org/sparql?${new URLSearchParams({ format: "json", query: sparql })}`)
  const places = new Map(found.results.bindings.map((b) => [b.category.value, { at: b.at.value.match(/-?\d+(\.\d+)?/g).map(Number), files: [] }]))
  // Asking about many categories at once keeps this to a few dozen requests.
  const names = [...places.keys()]
  for (let i = 0; i < names.length; i += 80) {
    const some = names.slice(i, i + 80).map((name) => name.replaceAll('"', '\\"'))
    const params = {
      // Leaves out pictures people took themselves, which are nearly all recent.
      generator: "search", gsrnamespace: 6, gsrlimit: 500, gsrsearch: `incategory:"${some.join("|")}" -hastemplate:Self`,
      prop: "imageinfo", iiprop: "extmetadata", iiextmetadatafilter: "DateTimeOriginal|LicenseShortName|Artist|Categories",
    } // prettier-ignore
    for await (const { pages: found } of pages(params))
      for (const page of found ?? []) {
        const meta = page.imageinfo?.[0].extmetadata
        for (const category of meta?.Categories?.value.split("|") ?? [])
          places.get(category)?.files.push({
            title: page.title.replace(/^File:/, ""),
            date: plain(meta.DateTimeOriginal?.value),
            license: plain(meta.LicenseShortName?.value),
            artist: plain(meta.Artist?.value),
          })
      }
  }
  return [...places].filter(([, { files }]) => files.length).map(([category, place]) => ({ category, ...place }))
}

await mkdir(OUT, { recursive: true })
const planning = Promise.all(
  // The city's server is shared, so its layers go in two lanes.
  [0, 1].map(async (lane) => {
    for (const [name, ...args] of layers.filter((_, i) => i % 2 === lane)) await save(name, () => layer(...args))
  }),
)
const results = await Promise.allSettled([
  planning.then(() => save("dead-links.json", deadLinks)),
  save("federal-survey.json", federalSurvey),
  save("place-pictures.json", placePictures),
])
const failures = results.filter((r) => r.status === "rejected")
failures.forEach((f) => console.error(`failed   ${f.reason.message}`))
if (failures.length) process.exit(1)
