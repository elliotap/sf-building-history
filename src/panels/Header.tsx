import { useMemo, useState } from "react"
import type { Landmark, LngLat } from "../data/types"
import styles from "./Header.module.css"

export type SearchResult =
  | { kind: "landmark"; key: string; label: string; detail: string; landmark: Landmark }
  | { kind: "neighborhood"; key: string; label: string; detail: string; center: LngLat }

interface HeaderProps {
  landmarks: Landmark[]
  neighborhoods: { name: string; center: LngLat }[]
  onPick: (result: SearchResult) => void
  showLandmarks: boolean
  onShowLandmarks: (show: boolean) => void
  showObservations: boolean
  onShowObservations: (show: boolean) => void
  observationCount: number
}

const MAX_RESULTS = 7

export default function Header(props: HeaderProps) {
  const { landmarks, neighborhoods, onPick } = props
  const [query, setQuery] = useState("")
  const [about, setAbout] = useState(false)

  const results = useMemo<SearchResult[]>(() => {
    const words = query.toLowerCase().split(/\s+/).filter(Boolean)
    if (!words.length) return []
    const all: SearchResult[] = [
      ...neighborhoods.map((n) => ({ kind: "neighborhood" as const, key: `n${n.name}`, label: n.name, detail: "Neighborhood", center: n.center })),
      ...landmarks.map((l) => ({
        kind: "landmark" as const,
        key: `l${l.id}`,
        label: l.name,
        detail: [l.address, l.year].filter(Boolean).join(", ") || "Landmark",
        landmark: l,
      })),
    ]
    return all.filter((r) => words.every((w) => `${r.label} ${r.detail}`.toLowerCase().includes(w))).slice(0, MAX_RESULTS)
  }, [query, landmarks, neighborhoods])

  function pick(result: SearchResult) {
    setQuery("")
    onPick(result)
  }

  return (
    <header className={styles.panel}>
      <div className={styles.title}>
        <h1>SF Building History</h1>
        <button className={styles.aboutToggle} aria-expanded={about} onClick={() => setAbout(!about)}>
          About
        </button>
      </div>

      {about && (
        <div className={styles.about}>
          <p>
            Outlines and heights come from the city’s 2010 aerial survey, with newer buildings and taller towers from
            OpenStreetMap. Colors show the year the assessor or the Planning Department says each one was built.
          </p>
          <p>
            Going back in time shows only what has survived. Buildings demolished before 2010, including those lost in the 1906
            earthquake and fire, aren’t in the data.
          </p>
          <p>
            Gray buildings have no known date. That includes those the assessor lists as 1900, which is how it records an unknown age.
            They show in every year they could have been standing, so some appear too early.
          </p>
          <p>
            Where OpenStreetMap doesn’t have a building from after 2010, its shape is estimated from the lot, floor area and number of
            stories. Select a building to see whether it’s an estimate.
          </p>
          <p>
            Pictures and records are matched to buildings by lot, and stay with the archives that keep them. The aerial photos are by
            Harrison Ryker, from the city’s collection.
          </p>
          <p>
            Know something about a building? Select it to add an observation, with a photo if you have one. Everyone who opens this
            map can see it.
          </p>
        </div>
      )}

      <form
        role="search"
        onSubmit={(event) => {
          event.preventDefault()
          if (results[0]) pick(results[0])
        }}
      >
        <input
          className={styles.search}
          type="search"
          value={query}
          placeholder="Find a landmark or neighborhood"
          aria-label="Find a landmark or neighborhood"
          onChange={(event) => setQuery(event.target.value)}
          onKeyDown={(event) => event.key === "Escape" && setQuery("")}
        />
      </form>
      {query.trim() && (
        <ul className={styles.results}>
          {results.map((r) => (
            <li key={r.key}>
              <button onClick={() => pick(r)}>
                {r.label}
                <span>{r.detail}</span>
              </button>
            </li>
          ))}
          {!results.length && <li className={styles.empty}>Nothing found for “{query.trim()}”.</li>}
        </ul>
      )}

      <div className={styles.toggles}>
        <label>
          <input type="checkbox" checked={props.showLandmarks} onChange={(e) => props.onShowLandmarks(e.target.checked)} />
          City landmarks
        </label>
        {props.observationCount > 0 && (
          <label>
            <input type="checkbox" checked={props.showObservations} onChange={(e) => props.onShowObservations(e.target.checked)} />
            Observations ({props.observationCount})
          </label>
        )}
      </div>
    </header>
  )
}
