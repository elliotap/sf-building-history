import { useEffect, useMemo, useState, type PointerEvent } from "react"
import { ERAS, FIRST_YEAR, LAST_YEAR, eraOf } from "../data/eras"
import type { TimelineData } from "../data/types"
import styles from "./Timeline.module.css"

interface TimelineProps {
  data: TimelineData
  year: number
  onYear: (year: number) => void
  era: string | null
  onEra: (era: string | null) => void
}

const SPAN = LAST_YEAR - FIRST_YEAR + 1
const PLAY_INTERVAL = 140
const number = new Intl.NumberFormat("en-US")

export default function Timeline({ data, year, onYear, era, onEra }: TimelineProps) {
  const [playing, setPlaying] = useState(false)
  const [hovered, setHovered] = useState<number | null>(null)

  const { counts, peak } = useMemo(() => {
    const byYear = new Map<number, number>()
    for (const [y, n] of data.years) {
      const slot = Math.max(FIRST_YEAR, y)
      byYear.set(slot, (byYear.get(slot) ?? 0) + n)
    }
    return { counts: byYear, peak: Math.max(...byYear.values()) }
  }, [data])

  const selectedEra = ERAS.find((e) => e.id === era)
  const standing = useMemo(
    () =>
      data.years.reduce(
        (sum, [y, n]) => (y <= year && (!selectedEra || (y >= selectedEra.from && y <= selectedEra.to)) ? sum + n : sum),
        0,
      ),
    [data, year, selectedEra],
  )

  const undated = data.undated.reduce((sum, [since, n]) => (since <= year ? sum + n : sum), 0)

  useEffect(() => {
    if (!playing) return
    const timer = setTimeout(() => {
      if (year < LAST_YEAR) onYear(year + 1)
      else setPlaying(false)
    }, PLAY_INTERVAL)
    return () => clearTimeout(timer)
  }, [playing, year, onYear])

  function togglePlay() {
    if (!playing && year >= LAST_YEAR) onYear(FIRST_YEAR)
    setPlaying(!playing)
  }

  function trackHover(event: PointerEvent<HTMLDivElement>) {
    const box = event.currentTarget.getBoundingClientRect()
    const index = Math.floor(((event.clientX - box.left) / box.width) * SPAN)
    setHovered(FIRST_YEAR + Math.min(SPAN - 1, Math.max(0, index)))
  }

  const position = (y: number) => ((y - FIRST_YEAR + 0.5) / SPAN) * 100

  return (
    <section className={styles.panel} aria-label="Timeline">
      <div className={styles.summary}>
        <button className={styles.play} onClick={togglePlay} aria-label={playing ? "Pause" : "Play through the years"}>
          <svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true">
            <path d={playing ? "M7 5h4v14H7zM13 5h4v14h-4z" : "M8 5v14l11-7z"} fill="currentColor" />
          </svg>
        </button>
        <div>
          <div className={styles.year}>{year}</div>
          <div className={styles.count}>{number.format(standing)} buildings</div>
          {!era && <div className={styles.count}>+ {number.format(undated)} undated</div>}
        </div>
      </div>

      <div className={styles.chart}>
        <div className={styles.plot} onPointerMove={trackHover} onPointerLeave={() => setHovered(null)}>
          <svg className={styles.bars} viewBox={`0 0 ${SPAN} 100`} preserveAspectRatio="none" aria-hidden="true">
            {Array.from({ length: SPAN }, (_, i) => {
              const y = FIRST_YEAR + i
              const n = counts.get(y) ?? 0
              const height = Math.min(100, (n / peak) * 100)
              const active = y <= year && (!era || eraOf(y).id === era)
              return n ? (
                <rect
                  key={y}
                  x={i + 0.12}
                  width={0.76}
                  y={100 - height}
                  height={height}
                  fill={active ? eraOf(y).color : "var(--bar-idle)"}
                />
              ) : null
            })}
          </svg>
          <div className={styles.cursor} style={{ left: `${position(year)}%` }} />
          <input
            className={styles.range}
            type="range"
            min={FIRST_YEAR}
            max={LAST_YEAR}
            value={year}
            aria-label="Show buildings built by"
            aria-valuetext={`${year}, ${number.format(standing)} buildings`}
            onChange={(event) => {
              setPlaying(false)
              onYear(Number(event.target.value))
            }}
          />
          {hovered !== null && (
            <div className={styles.tooltip} style={{ left: `clamp(80px, ${position(hovered)}%, calc(100% - 80px))` }}>
              <strong>{hovered === FIRST_YEAR ? `${hovered} or earlier` : hovered}</strong>
              {number.format(counts.get(hovered) ?? 0)} built
            </div>
          )}
        </div>
        <div className={styles.axis} aria-hidden="true">
          {[1850, 1875, 1900, 1925, 1950, 1975, 2000, 2025].map((tick) => (
            <span key={tick} style={{ left: `${position(tick)}%` }}>
              {tick}
            </span>
          ))}
        </div>
      </div>

      <div className={styles.eras} role="group" aria-label="Show one era">
        {ERAS.map((e) => (
          <button
            key={e.id}
            aria-pressed={era === e.id}
            className={styles.era}
            data-dimmed={era !== null && era !== e.id}
            onClick={() => {
              onEra(era === e.id ? null : e.id)
              if (year < e.from) onYear(Math.min(LAST_YEAR, e.to))
            }}
          >
            <i style={{ background: e.color }} />
            {e.label}
          </button>
        ))}
        <span className={styles.undated} data-dimmed={era !== null}>
          <i />
          No date on record
        </span>
      </div>
    </section>
  )
}
