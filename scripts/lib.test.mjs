import assert from "node:assert/strict"
import { test } from "node:test"
import { AreaIndex, contains, estimateMassing, measure, mode, parseCsv, parseYear, permanentId, shrink, titleCase } from "./lib.mjs"

const square = (x, y, size) => [[x, y], [x + size, y], [x + size, y + size], [x, y + size], [x, y]] // prettier-ignore
const polygon = (...rings) => ({ type: "Polygon", coordinates: rings })
const near = (actual, expected, tolerance) => assert.ok(Math.abs(actual - expected) <= tolerance, `${actual} is not near ${expected}`)

test("parseYear rejects blanks, junk and impossible years", () => {
  assert.equal(parseYear("1906"), 1906)
  assert.equal(parseYear(1906), 1906)
  for (const bad of ["", null, undefined, "0", "1000", "2999", "abc"]) assert.equal(parseYear(bad), 0)
})

test("permanentId keeps surveyed, OSM and estimated buildings apart", () => {
  assert.equal(permanentId({ surveyId: "201006.0123456" }), 123456)
  assert.equal(permanentId({ osmId: "way/32863779" }), 328637791)
  assert.equal(permanentId({ osmId: "relation/32863779" }), 328637792)
  assert.ok(permanentId({ lot: "3721013A" }) > 1e12)
  assert.notEqual(permanentId({ lot: "3721013A" }), permanentId({ lot: "3721013B" }))
})

test("mode picks the commonest value, and the earlier one in a tie", () => {
  assert.equal(mode([1920, 1930, 1930]), 1930)
  assert.equal(mode([1930, 1920]), 1920)
})

test("parseCsv handles quotes, commas, newlines and empty fields", () => {
  assert.deepEqual(parseCsv('a,b,c\r\n"x, ""y""","two\nlines",\n1,,3\n'), [
    { a: 'x, "y"', b: "two\nlines", c: "" },
    { a: "1", b: "", c: "3" },
  ])
})

test("measure subtracts holes and finds the centroid", () => {
  const g = polygon(square(-122.4, 37.7, 0.001), square(-122.3995, 37.7005, 0.0002))
  near(measure(g).area, 110.99 * 88.1 * 0.96, 1)
  near(measure(g).center[0], -122.3995, 1e-9)
  near(measure(g).center[1], 37.7005, 1e-9)
})

test("shrink keeps the centroid and scales the area", () => {
  const g = polygon(square(-122.4, 37.7, 0.001))
  const half = shrink(g, 0.5)
  near(measure(half).area / measure(g).area, 0.5, 1e-6)
  near(measure(half).center[0], measure(g).center[0], 1e-9)
})

test("contains and AreaIndex respect holes", () => {
  const geometry = polygon(square(0, 0, 0.01), square(0.004, 0.004, 0.002))
  assert.equal(contains(geometry, [0.001, 0.001]), true)
  assert.equal(contains(geometry, [0.005, 0.005]), false)
  const index = new AreaIndex([{ geometry }])
  assert.equal(index.at([0.009, 0.009]).length, 1)
  assert.equal(index.at([0.005, 0.005]).length, 0)
  assert.equal(index.at([1, 1]).length, 0)
})

test("estimateMassing ignores impossible storey counts", () => {
  const typo = estimateMassing({ stories: 935, floorAreaSqft: 30_000, parcelArea: 900, commercial: false })
  assert.ok(typo.floors <= 5)
  // 23 floors on a townhouse lot is a mistyped 2.3.
  assert.ok(estimateMassing({ stories: 23, floorAreaSqft: 1_800, parcelArea: 120, commercial: false }).floors <= 3)
  const tower = estimateMassing({ stories: 43, floorAreaSqft: 750_000, parcelArea: 3_000, commercial: false })
  assert.equal(tower.floors, 43)
  assert.ok(tower.coverage > 0.3 && tower.coverage < 0.92)
})

test("estimateMassing copes with missing figures", () => {
  const m = estimateMassing({ stories: 0, floorAreaSqft: 0, parcelArea: 200, commercial: false })
  assert.equal(m.floors, 2)
  assert.ok(m.height > 0 && m.coverage > 0)
})

test("titleCase tidies assessor addresses", () => {
  assert.equal(titleCase("1200 03RD ST"), "1200 3rd St")
  assert.equal(titleCase("140 THE EMBARCADERO "), "140 the Embarcadero")
})
