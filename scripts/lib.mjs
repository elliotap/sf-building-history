// Pure helpers for build-data.mjs, kept separate so they can be tested.

const SQFT_PER_SQM = 10.7639
const EARLIEST_YEAR = 1776

/** The year the footprint outlines and heights were captured. */
export const SURVEY_YEAR = 2010

export function parseYear(value, latest = new Date().getFullYear()) {
  const match = /^\s*(\d{4})/.exec(String(value ?? ""))
  const year = match ? Number(match[1]) : 0
  return year >= EARLIEST_YEAR && year <= latest ? year : 0
}

/** Like parseYear, but for records that use 1900 to mean "unknown". */
export function parseRecordedYear(value) {
  const year = parseYear(value)
  return year === 1900 ? 0 : year
}

export function mode(values) {
  const counts = new Map()
  for (const v of values) counts.set(v, (counts.get(v) ?? 0) + 1)
  let best
  for (const [v, n] of counts) if (best === undefined || n > counts.get(best) || (n === counts.get(best) && v < best)) best = v
  return best
}

/** Minimal RFC 4180 parser: quoted fields, escaped quotes, embedded newlines. */
export function parseCsv(text) {
  const rows = []
  let row = []
  let i = 0
  while (i < text.length) {
    let field
    if (text[i] === '"') {
      let out = ""
      i++
      for (;;) {
        const q = text.indexOf('"', i)
        if (q === -1) throw new Error("Unterminated quoted CSV field")
        out += text.slice(i, q)
        i = q + 1
        if (text[i] !== '"') break
        out += '"'
        i++
      }
      field = out
    } else {
      const start = i
      while (i < text.length && text[i] !== "," && text[i] !== "\n" && text[i] !== "\r") i++
      field = text.slice(start, i)
    }
    row.push(field)
    if (text[i] === ",") {
      i++
      if (i === text.length) row.push("")
      continue
    }
    if (text[i] === "\r") i++
    if (text[i] === "\n") i++
    rows.push(row)
    row = []
  }
  if (row.length) rows.push(row)
  const [header, ...body] = rows
  return body.map((r) => Object.fromEntries(header.map((h, k) => [h, r[k] ?? ""])))
}

export const polygonsOf = (geometry) =>
  !geometry ? [] : geometry.type === "Polygon" ? [geometry.coordinates] : geometry.type === "MultiPolygon" ? geometry.coordinates : []

export const M_PER_DEG_LAT = 110_990
export const M_PER_DEG_LNG = 88_100 // at San Francisco's latitude

function ringMeasure(ring) {
  // Work relative to the first vertex; lng/lat this close together would
  // otherwise lose most of their precision to cancellation.
  const [ox, oy] = ring[0]
  let twice = 0
  let cx = 0
  let cy = 0
  for (let i = 0; i < ring.length - 1; i++) {
    const x1 = ring[i][0] - ox
    const y1 = ring[i][1] - oy
    const x2 = ring[i + 1][0] - ox
    const y2 = ring[i + 1][1] - oy
    const cross = x1 * y2 - x2 * y1
    twice += cross
    cx += (x1 + x2) * cross
    cy += (y1 + y2) * cross
  }
  if (!twice) return { area: 0, center: [ox, oy] }
  return { area: (Math.abs(twice) / 2) * M_PER_DEG_LAT * M_PER_DEG_LNG, center: [ox + cx / (3 * twice), oy + cy / (3 * twice)] }
}

/** Area in square metres, and the centroid of the largest outer ring. */
export function measure(geometry) {
  let area = 0
  let largest = { area: -1, center: null }
  for (const [outer, ...holes] of polygonsOf(geometry)) {
    const m = ringMeasure(outer)
    area += m.area - holes.reduce((sum, h) => sum + ringMeasure(h).area, 0)
    if (m.area > largest.area) largest = m
  }
  return { area, center: largest.center }
}

function inRing([x, y], ring) {
  let inside = false
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, yi] = ring[i]
    const [xj, yj] = ring[j]
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside
  }
  return inside
}

export const contains = (geometry, point) =>
  polygonsOf(geometry).some(([outer, ...holes]) => inRing(point, outer) && !holes.some((h) => inRing(point, h)))

export function bounds(geometry) {
  const b = [Infinity, Infinity, -Infinity, -Infinity]
  for (const polygon of polygonsOf(geometry))
    for (const [x, y] of polygon[0]) {
      if (x < b[0]) b[0] = x
      if (y < b[1]) b[1] = y
      if (x > b[2]) b[2] = x
      if (y > b[3]) b[3] = y
    }
  return b
}

/** Grid index answering "which of these areas contain this point?" */
/**
 * A number that stays with a building when the data is rebuilt: the city's
 * survey number, OpenStreetMap's id, or for an estimated building its lot.
 * The three ranges don't overlap.
 */
export function permanentId({ surveyId, osmId, lot }) {
  if (surveyId) return Number(surveyId.split(".")[1])
  if (osmId) {
    const [type, id] = osmId.split("/")
    return Number(id) * 10 + (type === "relation" ? 2 : 1)
  }
  return 1e12 + parseInt(lot, 36)
}

export class AreaIndex {
  #cells = new Map()
  #size = 0.002

  constructor(items) {
    for (const item of items) {
      const [w, s, e, n] = bounds(item.geometry)
      for (let x = Math.floor(w / this.#size); x <= Math.floor(e / this.#size); x++)
        for (let y = Math.floor(s / this.#size); y <= Math.floor(n / this.#size); y++) {
          const key = `${x},${y}`
          if (!this.#cells.has(key)) this.#cells.set(key, [])
          this.#cells.get(key).push(item)
        }
    }
  }

  at(point) {
    const cell = this.#cells.get(`${Math.floor(point[0] / this.#size)},${Math.floor(point[1] / this.#size)}`)
    return cell ? cell.filter((item) => contains(item.geometry, point)) : []
  }
}

/** Shrinks a geometry towards its centroid so it covers `ratio` of its area. */
export function shrink(geometry, ratio) {
  const k = Math.sqrt(ratio)
  const [cx, cy] = measure(geometry).center
  const scale = ([x, y]) => [cx + (x - cx) * k, cy + (y - cy) * k]
  return { type: "MultiPolygon", coordinates: polygonsOf(geometry).map((p) => p.map((ring) => ring.map(scale))) }
}

export function translate(geometry, [dx, dy]) {
  return {
    type: "MultiPolygon",
    coordinates: polygonsOf(geometry).map((p) => p.map((ring) => ring.map(([x, y]) => [x + dx, y + dy]))),
  }
}

/**
 * Estimates the shape of a building from the assessor's figures, for sites
 * built after the footprint survey. Storey counts contain typos (935 floors at
 * 1450 15th St), so one is only trusted if the floor area could fill it.
 */
export function estimateMassing({ stories, floorAreaSqft, parcelArea, commercial }) {
  const floorArea = floorAreaSqft / SQFT_PER_SQM
  const typicalCoverage = 0.7
  const plausible = stories >= 1 && stories <= 65 && (stories <= 4 || floorArea / stories / parcelArea >= 0.12)
  const floors = plausible
    ? Math.round(stories)
    : Math.min(40, Math.max(1, Math.round(floorArea ? floorArea / (parcelArea * typicalCoverage) : 2)))
  const coverage = floorArea ? floorArea / floors / parcelArea : typicalCoverage
  return {
    floors,
    height: Math.round((floors * (commercial ? 4.1 : 3.2) + 1) * 10) / 10,
    coverage: Math.min(0.92, Math.max(0.3, coverage)),
  }
}

const SMALL_WORDS = new Set(["of", "the", "and", "at", "for"])
export function titleCase(text) {
  return text
    .toLowerCase()
    .split(/\s+/)
    .filter(Boolean)
    .map((w, i) => (i && SMALL_WORDS.has(w) ? w : w.replace(/^0+(?=\d)/, "").replace(/(^|[-/(])([a-z])/g, (_, a, b) => a + b.toUpperCase())))
    .join(" ")
}

/** Bing Maps tile key, which Microsoft uses to name its building files. */
export function quadkey(lng, lat, zoom) {
  const x = Math.floor(((lng + 180) / 360) * 2 ** zoom)
  const sin = Math.sin((lat * Math.PI) / 180)
  const y = Math.floor((0.5 - Math.log((1 + sin) / (1 - sin)) / (4 * Math.PI)) * 2 ** zoom)
  let key = ""
  for (let i = zoom - 1; i >= 0; i--) key += ((x >> i) & 1) + 2 * ((y >> i) & 1)
  return key
}
