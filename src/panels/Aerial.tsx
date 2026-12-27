import { useId, useState } from "react"
import type { LngLat } from "../data/types"
import styles from "./History.module.css"

// Harrison Ryker's aerial surveys, which the city lines up with its maps.
const LAYERS = { 1938: "wm_1938_ryker_pan", 1948: "wm_1948_ryker_pan" }
const YEARS = [1938, 1948] as const
const WIDTH = 640 // enough for the widest panel, which shows the middle of it
const NARROWEST = 280
const HEIGHT = 210
const TILE = 256
const CLOSEST = 19

/** Position in pixels on a world map drawn at `zoom`. */
function project([lng, lat]: LngLat, zoom: number): [number, number] {
  const size = TILE * 2 ** zoom
  const y = Math.asinh(Math.tan((lat * Math.PI) / 180)) / Math.PI
  return [((lng + 180) / 360) * size, ((1 - y) / 2) * size]
}

/** The closest zoom that leaves some of the neighborhood around the building. */
function fittingZoom(outline: LngLat[][], at: LngLat) {
  if (!outline.length) return 18
  for (let zoom = CLOSEST; zoom > 15; zoom--) {
    const [cx, cy] = project(at, zoom)
    const fits = outline.flat().every((p) => {
      const [x, y] = project(p, zoom)
      return Math.abs(x - cx) < NARROWEST * 0.36 && Math.abs(y - cy) < HEIGHT * 0.36
    })
    if (fits) return zoom
  }
  return 15
}

/** Tiles beyond the edge of the survey, such as out in the bay, are solid black. */
function isBlank(tile: HTMLImageElement) {
  const canvas = document.createElement("canvas")
  canvas.width = canvas.height = 8
  const context = canvas.getContext("2d")!
  context.drawImage(tile, 0, 0, 8, 8)
  return context.getImageData(0, 0, 8, 8).data.every((value, i) => i % 4 === 3 || value < 4)
}

export default function Aerial({ at, outline = [], built }: { at: LngLat; outline?: LngLat[][]; built?: number }) {
  const [year, setYear] = useState<(typeof YEARS)[number]>(1938)
  const [missing, setMissing] = useState(false)
  const outside = useId()
  // The surveys leave out Treasure Island and the bay.
  if (missing) return null

  const zoom = fittingZoom(outline, at)
  const [cx, cy] = project(at, zoom)
  const [left, top] = [cx - WIDTH / 2, cy - HEIGHT / 2]
  const middle = `${Math.floor(cx / TILE)}/${Math.floor(cy / TILE)}`
  const tiles = []
  for (let x = Math.floor(left / TILE); x * TILE < left + WIDTH; x++)
    for (let y = Math.floor(top / TILE); y * TILE < top + HEIGHT; y++) tiles.push({ x, y })
  const path = outline
    .map((ring) => `M${ring.map((p) => project(p, zoom).map((v, i) => (v - [left, top][i]).toFixed(1)).join(" ")).join("L")}Z`)
    .join("")

  return (
    <figure className={styles.aerial}>
      <div className={styles.frame} role="img" aria-label={`Aerial photo of the site in ${year}`}>
        <div className={styles.tiles} style={{ width: WIDTH, height: HEIGHT }}>
          {tiles.map(({ x, y }) => (
            <img
              key={`${year}/${x}/${y}`}
              src={`https://tile.sf.gov/api/tiles/${LAYERS[year]}/${zoom}/${x}/${y}`}
              alt=""
              crossOrigin="anonymous"
              onLoad={(event) => `${x}/${y}` === middle && isBlank(event.currentTarget) && setMissing(true)}
              style={{ left: x * TILE - left, top: y * TILE - top, width: TILE, height: TILE }}
              onError={() => `${x}/${y}` === middle && setMissing(true)}
            />
          ))}
          <svg viewBox={`0 0 ${WIDTH} ${HEIGHT}`} aria-hidden="true">
            {path ? (
              // A building can come in overlapping pieces, so hide the lines inside it.
              <>
                <mask id={outside} maskUnits="userSpaceOnUse" x="0" y="0" width={WIDTH} height={HEIGHT}>
                  <rect width={WIDTH} height={HEIGHT} fill="#fff" />
                  <path d={path} fill="#000" stroke="none" />
                </mask>
                <path d={path} mask={`url(#${outside})`} />
              </>
            ) : (
              <circle cx={WIDTH / 2} cy={HEIGHT / 2} r={14} strokeWidth={2.5} />
            )}
          </svg>
        </div>
      </div>
      <figcaption>
        <span className={styles.years} role="group" aria-label="Year of the aerial photo">
          {YEARS.map((y) => (
            <button key={y} aria-pressed={y === year} onClick={() => setYear(y)}>
              {y}
            </button>
          ))}
        </span>
        {built && built > year ? "The site before this building" : "From the air"}
      </figcaption>
    </figure>
  )
}
