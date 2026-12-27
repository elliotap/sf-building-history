import assert from "node:assert/strict"
import { readFile } from "node:fs/promises"
import { test } from "node:test"
import { agreedYears, dateBuildings, earliestYear, parseSurvey, presidioYears, surveyYears } from "./dates.mjs"

const known = {
  presidio: { approximate: ["35"], years: { 1912: ["35"], 1895: ["104"] } },
  buildings: [{ osm: "way/1", name: "Arena", year: 2019, source: "https://example.org" }],
}
const run = (buildings, options = {}) =>
  dateBuildings({
    buildings,
    added: new Set(buildings.filter((b) => b.added)),
    known,
    lotOf: (b) => b.lot,
    surveys: new Map(),
    contexts: new Map(),
    rolls: new Map(),
    cityEnergy: new Map(),
    privateEnergy: new Map(),
    ...options,
  })

test("matches Presidio street numbers to Army building numbers", () => {
  const buildings = [
    { lot: "1300001", area: 100, outline: { number: "35", street: "Keyes Avenue" } },
    { lot: "0001001", area: 100, outline: { number: "35", street: "Main Street" } },
    { lot: "1300001", area: 100, outline: { number: "104", street: "Letterman Drive" } },
  ]
  assert.deepEqual(run(buildings), { "Army building inventory": 1 })
  assert.deepEqual([buildings[0].year, buildings[0].circa, buildings[0].dated], [1912, true, "Army building inventory"])
  assert.equal(buildings[1].year, undefined)
  assert.equal(buildings[2].year, undefined)
})

test("dates only the main building on a small lot", () => {
  const rolls = new Map([["A", 1930], ["B", 1930]]) // prettier-ignore
  const small = [{ lot: "A", area: 1000 }, { lot: "A", area: 50 }, { lot: "A", area: 900, added: true }] // prettier-ignore
  const campus = Array.from({ length: 9 }, () => ({ lot: "B", area: 1000 }))
  run([...small, ...campus], { rolls })
  assert.deepEqual(small.map((b) => b.year), [1930, undefined, undefined]) // prettier-ignore
  assert.ok(campus.every((b) => !b.year))
})

test("won't date a surveyed building after the survey, or change a date it has", () => {
  const surveyed = { area: 1, outline: { id: "way/1" } }
  const added = { area: 1, outline: { id: "way/1" }, added: true }
  const dated = { area: 1, year: 1950, outline: { id: "way/1" } }
  run([surveyed, added, dated])
  assert.equal(surveyed.year, undefined)
  assert.deepEqual([added.year, added.name], [2019, "Arena"])
  assert.equal(dated.year, 1950)
})

test("reads both kinds of survey record", () => {
  const mission = (c_yrbuilt, cor_yrbuil, YR_BLT_SRC) => parseSurvey({ attributes: { APN: "3609001", c_yrbuilt, cor_yrbuil, YR_BLT_SRC } })
  assert.deepEqual(mission("1900", "1889", "SFPUC water tap"), { lot: "3609001", year: 1889, circa: false })
  assert.deepEqual(mission("1900", "1875", "Sanborn Co. maps (est.)"), { lot: "3609001", year: 1875, circa: true })
  assert.equal(mission("1900", null, "SF Assessor").year, 0)
  assert.equal(mission("1900", "1900", "SFPUC water tap").year, 1900)

  const popup = (year) => ({
    attributes: {
      PopupInfo: `<table><tr><th>3316 19TH ST</th></tr><tr><td>Assessor Block/Lot:</td><td>3590/011</td></tr><tr><td>Year Built:</td><td>${year}</td></tr>
        <tr><td>Source(s) for Year Built:</td><td>Sanborn Map Co./Architectural estimate</td></tr></table>`,
    },
  })
  assert.deepEqual(parseSurvey(popup("1880")), { lot: "3590011", year: 1880, circa: true })
  assert.equal(parseSurvey(popup("1906; 1910")).year, 0)
  assert.equal(parseSurvey(popup("0")).year, 0)
})

test("skips surveyed lots with buildings of different ages", () => {
  const records = [{ lot: "A", year: 1880 }, { lot: "A", year: 1910 }, { lot: "B", year: 1890, circa: true }, { lot: "B", year: 1890, circa: true }] // prettier-ignore
  assert.deepEqual([...surveyYears(records, new Map())], [["B", { year: 1890, circa: true }]])
})

test("lets research replace a year from a later record, but not the other way round", () => {
  const surveys = new Map([["A", { year: 1885 }]])
  const later = { lot: "A", area: 1, year: 1927, secondhand: true }
  const original = { lot: "A", area: 1, year: 1908 }
  const unsurveyed = { lot: "B", area: 1, year: 1927, secondhand: true }
  run([later, original, unsurveyed], { surveys, rolls: new Map([["B", 1950]]) })
  assert.deepEqual([later.year, original.year, unsurveyed.year], [1885, 1908, 1927])
})

test("bounds undated buildings by what was possible", () => {
  assert.equal(earliestYear({ center: [-122.43, 37.75] }), 0)
  assert.equal(earliestYear({ center: [-122.43, 37.75], added: true }), 2010)
  assert.equal(earliestYear({ center: [-122.41, 37.785], burned: true }), 1906)
  assert.equal(earliestYear({ center: [-122.41, 37.785], burned: true, added: true }), 2010)
  assert.equal(earliestYear({ center: [-122.371, 37.825] }), 1937)
  assert.equal(earliestYear({ center: [-122.366, 37.81] }), 0, "Yerba Buena Island is natural")
})

test("drops lots whose records disagree", () => {
  const rows = [
    { parcel_number: "0209/017", year_built: "1962" },
    { parcel_number: "3794/001", year_built: "1900" },
    { parcel_number: "0300/026", year_built: "1990" },
    { parcel_number: "0300/026", year_built: "1950" },
  ]
  assert.deepEqual([...agreedYears(rows, new Map())], [["0209017", 1962]])
})

test("the hand-collected years are well formed", async () => {
  const file = JSON.parse(await readFile(new URL("known-years.json", import.meta.url), "utf8"))
  const numbers = Object.values(file.presidio.years).flat()
  assert.equal(new Set(numbers).size, numbers.length, "each Presidio number has one year")
  assert.equal(presidioYears(file.presidio).get("104").year > 1890, true)
  for (const b of file.buildings) {
    assert.match(b.osm, /^(way|relation)\/\d+$/)
    assert.match(b.source, /^https:\/\//)
    assert.ok(b.year > 1776 && b.year <= 2026, b.name)
  }
  assert.equal(new Set(file.buildings.map((b) => b.osm)).size, file.buildings.length)
})
