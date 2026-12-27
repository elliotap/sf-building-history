// Finds build years for buildings the assessor leaves undated: mostly public
// land and campuses, which pay no property tax. Sources are tried from the most
// specific to the least, and a building stays undated rather than borrow a year
// that may describe a neighbor.
import { SURVEY_YEAR, parseRecordedYear, parseYear } from "./lib.mjs"

const PRESIDIO = "1300001"
const CAMPUS = 8 // buildings; more than this and one date can't cover the lot

const RESEARCHED = new Set(["Published history", "Planning Department survey", "Historic context statement"])

const TREASURE_ISLAND = { south: 37.8155, west: -122.38, east: -122.36, year: 1937 } // when the fill was finished

/** The first year an undated building could have been standing, or 0 if there's no telling. */
export function earliestYear({ center: [x, y], added, burned }) {
  if (added) return SURVEY_YEAR
  if (burned) return 1906 // a few buildings did survive, but nearly all were lost
  const { south, west, east, year } = TREASURE_ISLAND
  return y > south && x > west && x < east ? year : 0
}

/** Maps each Army building number to its year, and whether that's approximate. */
export function presidioYears({ years, approximate }) {
  const loose = new Set(approximate)
  return new Map(Object.entries(years).flatMap(([year, numbers]) => numbers.map((n) => [n, { year: Number(year), circa: loose.has(n) }])))
}

/**
 * Reads a record from one of the Planning Department's field surveys. South
 * Mission has proper columns; the others only have the text of a map popup.
 */
export function parseSurvey({ attributes: a }) {
  const field = (label) => {
    const text = (a.PopupInfo ?? "").replace(/<[^>]+>/g, "|").replace(/&nbsp;/g, " ").replace(/\s+/g, " ").replace(/(\| ?)+/g, "|") // prettier-ignore
    return text.split(`|${label}|`)[1]?.split("|")[0].trim() ?? ""
  }
  const lot = String(a.APN ?? (field("Lot No:") || field("Assessor Block/Lot:"))).replace(/[\s/-]/g, "")
  const recorded = "APN" in a ? String(a.cor_yrbuil ?? "").trim() || String(a.c_yrbuilt ?? "") : field("Year Built:")
  const source = String(a.YR_BLT_SRC ?? "") || field("Source(s) for Year Built:")
  const years = new Set(recorded.match(/\b(1[789]|20)\d\d\b/g))
  // Two years mean two buildings, and there's no telling which is which.
  let year = years.size === 1 ? parseYear([...years][0]) : 0
  // 1900 is only a real date here if someone looked it up.
  if (year === 1900 && (!source || /assessor/i.test(source))) year = 0
  return { lot, year, circa: /\best(\.|imate)/i.test(source) }
}

/** One survey result per lot, leaving out lots with several buildings of different ages. */
export function surveyYears(records, parentOf) {
  const lots = new Map()
  for (const { lot, year, circa } of records) {
    if (!lot || !year) continue
    const parent = parentOf.get(lot) ?? lot
    const seen = lots.get(parent)
    lots.set(parent, seen && seen.year !== year ? { year: 0 } : { year, circa })
  }
  return new Map([...lots].filter(([, found]) => found.year))
}

/** One year per lot, leaving out lots whose records disagree. */
export function agreedYears(rows, parentOf) {
  const lots = new Map()
  for (const row of rows) {
    const year = parseRecordedYear(row.year_built ?? row.yr_built)
    const lot = (row.parcel_number ?? row.apn).replace(/[\s/-]/g, "")
    if (year && lot) lots.set(parentOf.get(lot) ?? lot, (lots.get(parentOf.get(lot) ?? lot) ?? new Set()).add(year))
  }
  return new Map([...lots].filter(([, years]) => years.size === 1).map(([lot, [year]]) => [lot, year]))
}

export function dateBuildings({ buildings, added, known, lotOf, surveys, contexts, rolls, cityEnergy, privateEnergy }) {
  const stats = {}
  const presidio = presidioYears(known.presidio)
  const listed = new Map(known.buildings.map((b) => [b.osm, b]))

  const lots = new Map()
  for (const b of buildings) {
    if (b.end) continue
    b.site = lotOf(b)
    if (b.site) lots.set(b.site, [...(lots.get(b.site) ?? []), b])
  }
  const isMain = (b) => {
    const all = lots.get(b.site) ?? []
    return all.length > 0 && all.length <= CAMPUS && b.area >= 0.3 * Math.max(...all.map((other) => other.area))
  }

  // Each returns { year, circa?, name? }, or nothing.
  const sources = {
    "Published history": (b) => listed.get(b.outline?.id),
    "Army building inventory": (b) =>
      b.site === PRESIDIO && b.outline?.street !== "Letterman Drive" ? presidio.get(b.outline?.number) : undefined,
    "Planning Department survey": (b) => !added.has(b) && isMain(b) && surveys.get(b.site),
    "Historic context statement": (b) => !added.has(b) && isMain(b) && { year: contexts.get(b.site) },
    "City energy report": (b) => !added.has(b) && isMain(b) && { year: cityEnergy.get(b.site) },
    // Assessor years are joined on the survey's own lot number, which some
    // buildings lack, so these are placed by location instead.
    Assessor: (b) => !added.has(b) && isMain(b) && { year: rolls.get(b.site) },
    "Owner's energy report": (b) => !added.has(b) && isMain(b) && { year: privateEnergy.get(b.site) },
    OpenStreetMap: (b) => ({ year: parseYear(b.outline?.year) }),
  }

  for (const b of buildings) {
    if (b.end || (b.year && !b.secondhand)) continue
    for (const [source, find] of Object.entries(sources)) {
      // Research beats a year borrowed from a later record; the rest don't.
      if (b.year && !RESEARCHED.has(source)) continue
      const found = find(b)
      // A surveyed building can't be newer than the survey.
      if (!found?.year || (!added.has(b) && found.year > SURVEY_YEAR)) continue
      b.year = found.year
      b.circa = Boolean(found.circa)
      b.dated = source
      b.name ??= found.name
      stats[source] = (stats[source] ?? 0) + 1
      break
    }
  }
  return stats
}
