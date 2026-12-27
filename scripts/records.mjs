// The rules for matching historical pictures and records to buildings, kept
// apart from the file handling so they can be tested.
import { bounds, contains } from "./lib.mjs"

const CAMPUS = 8 // with more buildings than this, a lot's records could be about any of them

/** Finds the buildings that a record about a lot describes, leaving out sheds and back buildings. */
export function lotMatcher(buildings) {
  const cells = Map.groupBy(buildings, ({ center: [x, y] }) => `${Math.floor(x / CELL)},${Math.floor(y / CELL)}`)
  return (geometry) => {
    const [w, s, e, n] = bounds(geometry)
    const inside = []
    for (let x = Math.floor(w / CELL); x <= Math.floor(e / CELL); x++)
      for (let y = Math.floor(s / CELL); y <= Math.floor(n / CELL); y++)
        for (const b of cells.get(`${x},${y}`) ?? []) if (contains(geometry, b.center)) inside.push(b)
    return inside
  }
}
const CELL = 0.001

/** The principal buildings among those on a lot, judged separately for those standing and those replaced. */
export function mainBuildings(all) {
  return [all.filter((b) => !b.end), all.filter((b) => b.end)].flatMap((group) => {
    if (group.length > CAMPUS) return []
    const largest = Math.max(...group.map((b) => b.area))
    return group.filter((b) => b.area >= largest * 0.3)
  })
}

/**
 * How a record made in `made` relates to a building: null if the building had
 * gone by then, and `before` if it hadn't been built. Buildings were often
 * photographed while going up, so the year before counts as this one.
 */
export function relation({ year, end, since }, made) {
  if (end && made > end) return null
  return { before: Boolean(made && (year || since) > made + 1) }
}

/** Splits a federal survey file name into its survey number, caption and kind. */
export function parseSurveyTitle(title) {
  const id = /(HABS|HAER) CAL,38-SANFRA,(\d+)/.exec(title)
  if (!id) return null
  const sheet = /\(sheet (\d+) of \d+\)/.exec(title)
  const caption = title.includes(" - ") ? title.slice(0, title.indexOf(" - ")).replace(/^\d+\.\s*/, "") : ""
  const page = Number(/38-SANFRA,\d+[A-Z-]*-(\d+)/.exec(title)?.[1] ?? sheet?.[1] ?? 0)
  return { survey: Number(id[2]), kind: sheet ? "drawing" : "photo", caption: sentence(caption), page }
}

/** Old captions are often in capitals. */
export function sentence(text) {
  const clean = text.replace(/\s+/g, " ").trim()
  if (!clean || clean !== clean.toUpperCase()) return clean
  const lower = clean.toLowerCase()
  return lower[0].toUpperCase() + lower.slice(1)
}

/** The city's title for a neighborhood study, without its catalog notes. */
export const studyTitle = (text) =>
  text
    .trim()
    .replace(/\s*\((?:\d{4}|[^()]*\d{4}|adopted[^()]*)\)(?= |$)/g, "")
    .replace(/\bHCS$/, "Historic Context Statement")
    .replace(/\b[A-Z]{4,}(?: [A-Z]{4,})+\b/g, (words) => words.toLowerCase().replace(/\b[a-z]/g, (c) => c.toUpperCase()))

/** The first year in a loosely written date, such as "circa 1885" or "1906-04-18". */
export const yearOf = (text) => Number(/\b(1[5-9]\d\d|20\d\d)\b/.exec(text ?? "")?.[1] ?? 0)

/** Some of the city's links point to a server that has been retired, or use addresses that no longer answer. */
export const currentLink = (url) =>
  url
    .trim()
    .replace(/^https?:\/\/sfgov\.org\/sfplanningarchive\/ftp\/files\/gis\/imn\//i, "https://sfplanning.s3.amazonaws.com/default/files/GIS/IMN/")
    .replace(/^https?:\/\/s3\.us-east-1\.amazonaws\.com\/default\.sfplanning\.org\/GISIMN\//i, "https://sfplanning.s3.amazonaws.com/default/files/GIS/IMN/")
    .replace(/^https?:\/\/sfgov\.org\/sfplanningarchive\/ftp\/files\/gis\//i, "https://sfplanning.s3.amazonaws.com/default/files/GIS/")
    .replace(/^http:\/\/(sfplanninggis\.org|[\w.-]+\.amazonaws\.com)/i, "https://$1")
    .replaceAll(" ", "%20")

/** The documents a survey's map popup links to. */
export const popupLinks = (html) =>
  [...new Set([...html.matchAll(/href=['"]([^'"]+)['"]/g)].map(([, url]) => currentLink(url)))].filter((url) => /\/Docs\//.test(url) && !/CHRSC/i.test(url))
