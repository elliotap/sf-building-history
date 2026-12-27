// Compares and combines building outlines from different sources. Overlaps are
// measured on a 2m grid, which is plenty to tell whether two outlines describe
// the same building and far simpler than intersecting polygons.
import { M_PER_DEG_LAT, M_PER_DEG_LNG, contains, polygonsOf } from "./lib.mjs"

const CELL = 2
const CELL_AREA = CELL * CELL

/** A raster holding one integer per cell. 0 means empty. */
export class Grid {
  constructor([west, south, east, north], Type = Int32Array) {
    this.west = west
    this.south = south
    this.columns = Math.ceil(((east - west) * M_PER_DEG_LNG) / CELL)
    this.rows = Math.ceil(((north - south) * M_PER_DEG_LAT) / CELL)
    this.cells = new Type(this.columns * this.rows)
  }

  /** Calls `visit` with the index of every cell whose center is in the shape. */
  forEach(geometry, visit) {
    for (const polygon of polygonsOf(geometry)) {
      const rings = polygon.map((ring) =>
        ring.map(([lng, lat]) => [((lng - this.west) * M_PER_DEG_LNG) / CELL, ((lat - this.south) * M_PER_DEG_LAT) / CELL]),
      )
      const ys = rings[0].map((p) => p[1])
      const first = Math.max(0, Math.ceil(Math.min(...ys) - 0.5))
      const last = Math.min(this.rows - 1, Math.floor(Math.max(...ys) - 0.5))
      for (let row = first; row <= last; row++) {
        const y = row + 0.5
        const crossings = []
        for (const ring of rings)
          for (let i = 0; i < ring.length - 1; i++) {
            const [x1, y1] = ring[i]
            const [x2, y2] = ring[i + 1]
            if (y1 > y !== y2 > y) crossings.push(x1 + ((y - y1) / (y2 - y1)) * (x2 - x1))
          }
        crossings.sort((a, b) => a - b)
        for (let i = 0; i + 1 < crossings.length; i += 2) {
          const start = Math.max(0, Math.ceil(crossings[i] - 0.5))
          const end = Math.min(this.columns - 1, Math.ceil(crossings[i + 1] - 0.5) - 1)
          for (let column = start; column <= end; column++) visit(row * this.columns + column)
        }
      }
    }
  }

  fill(geometry, value) {
    this.forEach(geometry, (cell) => {
      this.cells[cell] = value
    })
  }

  /** Area of the shape, and how much of it each value in the grid covers. */
  overlap(geometry) {
    let total = 0
    const by = new Map()
    this.forEach(geometry, (cell) => {
      total += CELL_AREA
      const value = this.cells[cell]
      if (value) by.set(value, (by.get(value) ?? 0) + CELL_AREA)
    })
    return { total, by }
  }
}

const NOT_BUILDINGS = new Set(["no", "roof", "construction", "demolished", "ruins", "bridge", "carport", "tent"])
const tagNumber = (value) => {
  const match = /^\s*(\d+(?:\.\d+)?)\s*(m|ft|')?/i.exec(value ?? "")
  if (!match) return 0
  return Number(match[1]) * (/ft|'/i.test(match[2] ?? "") ? 0.3048 : 1)
}

/** Joins the open ways of a multipolygon into closed rings. */
export function stitchRings(lines) {
  const key = (p) => p.join(",")
  const pending = lines.filter((l) => l.length > 1).map((l) => [...l])
  const rings = []
  while (pending.length) {
    const ring = pending.pop()
    while (key(ring[0]) !== key(ring.at(-1))) {
      const end = key(ring.at(-1))
      const next = pending.findIndex((l) => key(l[0]) === end || key(l.at(-1)) === end)
      if (next === -1) break
      const [line] = pending.splice(next, 1)
      if (key(line[0]) !== end) line.reverse()
      ring.push(...line.slice(1))
    }
    if (ring.length > 3 && key(ring[0]) === key(ring.at(-1))) rings.push(ring)
  }
  return rings
}

/** Turns an Overpass element into a building, or null if it isn't one. */
export function parseOsm(element) {
  const tags = element.tags ?? {}
  const part = Boolean(tags["building:part"]) && tags["building:part"] !== "no" && !tags.building
  if (!part && (!tags.building || NOT_BUILDINGS.has(tags.building))) return null
  if (tags["bridge:support"]) return null // the Bay Bridge's towers
  if (tags.location === "underground" || Number(tags.layer) < 0) return null
  const line = (points) => (points ?? []).filter(Boolean).map((p) => [p.lon, p.lat])
  let coordinates
  if (element.type === "way") coordinates = stitchRings([line(element.geometry)]).map((ring) => [ring])
  else {
    const role = (name) => (element.members ?? []).filter((m) => m.type === "way" && m.role === name).map((m) => line(m.geometry))
    coordinates = stitchRings(role("outer")).map((ring) => [ring])
    for (const hole of stitchRings(role("inner")))
      coordinates.find(([outer]) => contains({ type: "Polygon", coordinates: [outer] }, hole[0]))?.push(hole)
  }
  if (!coordinates.length) return null
  return {
    id: `${element.type}/${element.id}`,
    part,
    geometry: { type: "MultiPolygon", coordinates },
    height: tagNumber(tags.height),
    base: tagNumber(tags.min_height),
    levels: tagNumber(tags["building:levels"]),
    name: tags.name,
    year: tags.start_date,
    number: tags["addr:housenumber"],
    street: tags["addr:street"],
  }
}

/**
 * Decides how to draw a surveyed building that OSM says is taller. The survey
 * records only the median roof height, which for a tower on a wide base is the
 * height of the base.
 *
 * Returns null if the survey's own maximum contradicts OSM, and otherwise the
 * share of the footprint that rises to `top` (1 for all of it).
 */
export function towerShare({ median, mean, max, top }) {
  if (top < median * 1.25 || top < median + 8 || top > max * 1.15 + 3) return null
  const share = (mean - median) / (top - median)
  // A sliver far above a low roof is usually the edge of the tower next door.
  if (share < 0.1 && median < top * 0.35) return null
  return share > 0.75 ? 1 : Math.max(0.1, share)
}

/** Whether an OSM building is still the outline imported from the survey. */
export const isUnchanged = ({ iou, osmHeight, surveyHeight }) =>
  iou >= 0.5 && (!osmHeight || Math.abs(osmHeight - surveyHeight) <= Math.max(1.5, surveyHeight * 0.05))
