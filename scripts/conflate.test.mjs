import assert from "node:assert/strict"
import { test } from "node:test"
import { Grid, isUnchanged, parseOsm, stitchRings, towerShare } from "./conflate.mjs"
import { M_PER_DEG_LAT, M_PER_DEG_LNG, quadkey } from "./lib.mjs"
import { patch } from "./patch-osm.mjs"

const BBOX = [-122.41, 37.77, -122.4, 37.78]
const at = (x, y) => [BBOX[0] + x / M_PER_DEG_LNG, BBOX[1] + y / M_PER_DEG_LAT]
/** A rectangle in metres from the corner of the test area. */
const box = (x, y, w, h) => ({ type: "Polygon", coordinates: [[at(x, y), at(x + w, y), at(x + w, y + h), at(x, y + h), at(x, y)]] })

test("Grid measures areas, holes and overlaps", () => {
  const grid = new Grid(BBOX)
  grid.fill(box(100, 100, 20, 20), 7)
  assert.equal(grid.overlap(box(100, 100, 20, 20)).total, 400)
  assert.equal(grid.overlap(box(110, 100, 20, 20)).by.get(7), 200)
  assert.equal(grid.overlap(box(200, 200, 20, 20)).by.size, 0)
  const ring = { type: "Polygon", coordinates: [box(0, 0, 40, 40).coordinates[0], box(10, 10, 20, 20).coordinates[0]] }
  assert.equal(grid.overlap(ring).total, 1200)
})

test("stitchRings joins ways whichever direction they run", () => {
  const rings = stitchRings([[[0, 0], [1, 0], [1, 1]], [[0, 0], [0, 1], [1, 1]]]) // prettier-ignore
  assert.equal(rings.length, 1)
  assert.equal(rings[0].length, 5)
  assert.deepEqual(stitchRings([[[0, 0], [1, 0], [1, 1]]]), []) // prettier-ignore
})

const way = (id, geometry, tags) => ({ type: "way", id, tags, geometry: geometry.coordinates[0].map(([lon, lat]) => ({ lon, lat })) })

test("parseOsm reads heights and ignores what isn't a building", () => {
  const g = box(0, 0, 10, 10)
  assert.equal(parseOsm(way(1, g, { building: "yes", height: "69 m" })).height, 69)
  assert.ok(Math.abs(parseOsm(way(1, g, { building: "yes", height: "100 ft" })).height - 30.48) < 1e-9)
  assert.equal(parseOsm(way(1, g, { "building:part": "yes" })).part, true)
  for (const tags of [{ building: "roof" }, { building: "no" }, { building: "tower", "bridge:support": "pylon" }, { building: "yes", location: "underground" }, { highway: "path" }])
    assert.equal(parseOsm(way(1, g, tags)), null)
})

test("towerShare trusts OSM only as far as the survey's maximum", () => {
  // Embarcadero Center 2: a tower on a wide, low base.
  const tower = towerShare({ median: 11.2, mean: 50, max: 127, top: 130 })
  assert.ok(tower > 0.25 && tower < 0.4)
  // Asian Art Museum: OSM's 46m is an elevation above sea level.
  assert.equal(towerShare({ median: 23.2, mean: 23, max: 28.1, top: 46 }), null)
  assert.equal(towerShare({ median: 30, mean: 30, max: 40, top: 32 }), null)
  assert.equal(towerShare({ median: 19, mean: 27, max: 144, top: 151 }), null)
  assert.equal(towerShare({ median: 50, mean: 66, max: 72, top: 70 }), 1)
})

test("isUnchanged tolerates redrawing but not a new height", () => {
  assert.equal(isUnchanged({ iou: 0.8, osmHeight: 10.4, surveyHeight: 10 }), true)
  assert.equal(isUnchanged({ iou: 0.8, osmHeight: 0, surveyHeight: 10 }), true)
  assert.equal(isUnchanged({ iou: 0.8, osmHeight: 60, surveyHeight: 10 }), false)
  assert.equal(isUnchanged({ iou: 0.3, osmHeight: 10, surveyHeight: 10 }), false)
})

test("quadkey names San Francisco's tiles", () => {
  assert.equal(quadkey(-122.44, 37.83, 9), "023010203")
  assert.equal(quadkey(-122.44, 37.71, 9), "023010221")
})

function scene({ surveyed = [], sites = [], osm = [], microsoft = [], demolished = [], built = [], lots = {} }) {
  const buildings = surveyed.map((b) => ({ area: 400, year: 1950, end: 0, height: 10, mean: 10, max: 12, parcel: "a", ...b }))
  const result = patch({
    buildings,
    sites: sites.map((s) => ({ stories: 3, floorAreaSqft: 10_000, use: "Commercial Office", surveyed: buildings.filter((b) => b.parcel === s.lot), ...s })),
    osm: osm.map(([geometry, tags], i) => parseOsm(way(i, geometry, { building: "yes", ...tags }))),
    microsoft: microsoft.map((geometry) => ({ geometry, height: 8 })),
    parcelAt: () => "new",
    inCity: () => true,
    permits: { built: new Map(built), demolished: new Map(demolished), outline: (lot) => lots[lot] },
    before: new Map(),
    now: new Map([["new", { year: 1960 }]]),
    parcelInfo: new Map(),
    knownTowers: {},
    bbox: BBOX,
  })
  return { buildings, ...result }
}
const plot = box(100, 100, 20, 20)

test("a rebuilt site takes OSM's new outline and retires the old building", () => {
  const { buildings, created } = scene({
    surveyed: [{ geometry: plot }],
    sites: [{ lot: "a", year: 2018, geometry: box(95, 95, 40, 40) }],
    osm: [[box(100, 100, 30, 30), { height: "90" }]],
  })
  assert.equal(buildings[0].end, 2018)
  assert.equal(created.length, 1)
  assert.deepEqual([created[0].year, created[0].height, created[0].approximate], [2018, 90, false])
})

test("a rebuilt site OSM hasn't updated keeps an estimate", () => {
  const { created } = scene({
    surveyed: [{ geometry: plot }],
    sites: [{ lot: "a", year: 2018, geometry: box(95, 95, 30, 30) }],
    osm: [[plot, { height: "10" }]],
  })
  assert.equal(created.length, 1)
  assert.equal(created[0].approximate, true)
  assert.ok(!created[0].fromOsm)
})

test("demolition needs a permit and a source that agrees", () => {
  const permit = { demolished: [["a", 2015]] }
  assert.equal(scene({ surveyed: [{ geometry: plot }], osm: [[plot, {}]], microsoft: [plot], ...permit }).buildings[0].end, 0)
  assert.equal(scene({ surveyed: [{ geometry: plot }], osm: [[plot, {}]], ...permit }).buildings[0].end, 2015)
  const unseen = scene({ surveyed: [{ geometry: plot }] }).buildings[0]
  assert.deepEqual([unseen.end, unseen.unseen], [0, true])
})

test("on a lot with many buildings, a permit needs both sources to agree", () => {
  const many = Array.from({ length: 9 }, (_, i) => ({ geometry: box(100 + i * 40, 100, 20, 20) }))
  const { buildings } = scene({ surveyed: many, microsoft: [many[0].geometry], demolished: [["a", 2015]] })
  assert.equal(buildings[0].end, 0)
  assert.equal(buildings[1].end, 2015)
})

test("a building only OSM has is added once, with a date only if it's certain", () => {
  const elsewhere = box(300, 300, 20, 20)
  const alone = scene({ surveyed: [{ geometry: plot }], osm: [[plot, {}], [elsewhere, { height: "12" }]], microsoft: [plot] })
  assert.deepEqual(alone.created.map((c) => [c.year, c.height]), [[1960, 12]])
  const crowded = scene({ surveyed: [{ geometry: plot, parcel: "new" }], osm: [[plot, {}], [elsewhere, {}]], microsoft: [plot, elsewhere] })
  assert.deepEqual(crowded.created.map((c) => [c.year, c.height]), [[0, 8]])
})

test("a flattened tower is rebuilt on its base", () => {
  const { buildings } = scene({
    surveyed: [{ geometry: box(100, 100, 60, 60), mean: 45, max: 128 }],
    osm: [[box(120, 120, 20, 20), { height: "130" }]],
  })
  assert.equal(buildings[0].height, 128)
  assert.deepEqual(buildings[0].parts.map((p) => [p.base, p.top]), [[0, 10], [10, 128]]) // prettier-ignore
})
