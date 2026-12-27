import assert from "node:assert/strict"
import test from "node:test"
import { currentLink, lotMatcher, mainBuildings, parseSurveyTitle, popupLinks, relation, sentence, studyTitle, yearOf } from "./records.mjs"

const lot = { type: "Polygon", coordinates: [[[0, 0], [0.002, 0], [0.002, 0.002], [0, 0.002], [0, 0]]] } // prettier-ignore

test("a lot's records go to the buildings standing on it", () => {
  const house = { id: 1, center: [0.0005, 0.0015], area: 100 }
  const next = { id: 2, center: [0.0025, 0.001], area: 100 }
  assert.deepEqual(lotMatcher([house, next])(lot), [house])
})

test("sheds don't get the house's records, and a replaced house keeps its own", () => {
  const house = { id: 1, area: 100 }
  const shed = { id: 2, area: 12 }
  const replaced = { id: 3, area: 40, end: 1960 }
  assert.deepEqual(mainBuildings([house, shed, replaced]), [house, replaced])
  assert.deepEqual(mainBuildings(Array.from({ length: 9 }, (_, id) => ({ id, area: 100 }))), [])
})

test("records older than a building are about what stood there before", () => {
  assert.deepEqual(relation({ year: 1990 }, 1976), { before: true })
  assert.deepEqual(relation({ year: 1910 }, 1976), { before: false })
  assert.deepEqual(relation({ year: 1934 }, 1933), { before: false })
  assert.deepEqual(relation({ year: 0 }, 1976), { before: false })
  assert.equal(relation({ year: 1910, end: 1960 }, 1976), null)
  assert.deepEqual(relation({ year: 1910, end: 1980 }, 1976), { before: false })
})

test("federal survey file names", () => {
  assert.deepEqual(parseSurveyTitle("4. FRONT ELEVATION - Phelps House, 329 Divisadero Street, San Francisco HABS CAL,38-SANFRA,73-2.tif"), {
    survey: 73, kind: "photo", caption: "Front elevation", page: 2,
  }) // prettier-ignore
  const drawing = parseSurveyTitle("U. S. Branch Mint, Mission and Fifth Streets HABS CAL,38-SANFRA,5- (sheet 3 of 4).png")
  assert.equal(drawing.kind, "drawing")
  assert.equal(drawing.page, 3)
  assert.equal(parseSurveyTitle("Some other picture.jpg"), null)
})

test("loosely written dates and titles", () => {
  assert.equal(yearOf("circa 1885"), 1885)
  assert.equal(yearOf("1906-04-18"), 1906)
  assert.equal(yearOf("Unknown date"), 0)
  assert.equal(sentence("SOUTH ELEVATION"), "South elevation")
  assert.equal(sentence("View from Bush Street"), "View from Bush Street")
  assert.equal(studyTitle("SUNSET DISTRICT RESIDENTIAL BUILDERS, 1925-1950 Historic Context Statement"), "Sunset District Residential Builders, 1925-1950 Historic Context Statement")
  assert.equal(studyTitle("Eureka Valley Historic Context Statement (2017)"), "Eureka Valley Historic Context Statement")
})

test("links to the city's retired server point to where the files are now", () => {
  assert.equal(
    currentLink("https://sfgov.org/sfplanningarchive/ftp/files/gis/IMN/Docs/3548 004.pdf"),
    "https://sfplanning.s3.amazonaws.com/default/files/GIS/IMN/Docs/3548%20004.pdf",
  )
  assert.equal(currentLink(" http://sfplanninggis.org/docs/a b.pdf"), "https://sfplanninggis.org/docs/a%20b.pdf")
  const html = `<a href='https://sfgov.org/sfplanningarchive/ftp/files/gis/IMN/Docs/1.pdf'>a</a> <a href="https://sfplanning.s3.amazonaws.com/default/files/GIS/IMN/Docs/1.pdf">b</a>
    <a href="https://sfgov.org/sfplanningarchive/ftp/files/gis/imn/CHRSC_Status_Codes.pdf">codes</a>`
  assert.deepEqual(popupLinks(html), ["https://sfplanning.s3.amazonaws.com/default/files/GIS/IMN/Docs/1.pdf"])
})
