import { useEffect, type ReactNode } from "react"
import { eraOf } from "../data/eras"
import { useRecords } from "../data/useRecords"
import type { Building, Landmark, LngLat, Selection } from "../data/types"
import Aerial from "./Aerial"
import { Pictures, Records } from "./History"
import Observations, { type ObservationsProps } from "./Observations"
import styles from "./Details.module.css"

interface DetailsProps extends ObservationsProps {
  selection: Selection
  landmarks: Landmark[]
  onClose: () => void
}

const buildingTitle = (b: Building) => b.name ?? b.address ?? "Building without an address"

/** What the selection's observations are filed under. A landmark's buildings share theirs. */
function subjectOf(selection: Selection, props: ObservationsProps): { subject: string; title: string; at: LngLat } | null {
  if (selection.kind === "landmark") {
    const { id, name, center } = selection.landmark
    return { subject: `landmark-${id}`, title: name, at: center }
  }
  if (selection.kind === "building") {
    const { building, at } = selection
    return { subject: building.landmark ? `landmark-${building.landmark}` : `building-${building.id}`, title: buildingTitle(building), at }
  }
  const first = props.observations.find((o) => o.subject === selection.subject)
  return first ? { subject: first.subject, title: first.title, at: [first.lng, first.lat] } : null
}

export default function Details({ selection, landmarks, onClose, ...props }: DetailsProps) {
  const about = subjectOf(selection, props)
  const history = useRecords(selection)
  const pictures = <Pictures records={history.records} />
  useEffect(() => {
    const close = (event: KeyboardEvent) => event.key === "Escape" && !(event.target as Element).closest?.("form") && onClose()
    window.addEventListener("keydown", close)
    return () => window.removeEventListener("keydown", close)
  }, [onClose])

  return (
    <aside className={styles.panel} aria-label="Details">
      <button className={styles.close} onClick={onClose} aria-label="Close details">
        <svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true">
          <path d="M6 6l12 12M18 6L6 18" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
        </svg>
      </button>
      {selection.kind === "observed" ? (
        <OrphanedDetails title={about?.title ?? "Nothing here any more"} />
      ) : selection.kind === "landmark" ? (
        <LandmarkDetails landmark={selection.landmark}>
          <Aerial key={selection.landmark.id} at={selection.landmark.center} built={selection.landmark.year} />
          {pictures}
        </LandmarkDetails>
      ) : (
        <BuildingDetails
          building={selection.building}
          landmark={landmarks.find((l) => l.id === selection.building.landmark)}
        >
          <Aerial key={selection.building.id} at={selection.at} outline={selection.outline} built={selection.building.year} />
          {pictures}
        </BuildingDetails>
      )}
      <Records key={`${selection.kind}-${about?.title}`} records={history.records} failed={history.failed} />
      {about && <Observations key={about.subject} {...about} {...props} />}
    </aside>
  )
}

function Built({ year, circa }: { year?: number; circa?: boolean }) {
  if (!year) return <p className={styles.built}>No build date on record</p>
  return (
    <p className={styles.built}>
      <i style={{ background: eraOf(year).color }} />
      Built {circa && "around "}
      {year}
    </p>
  )
}

function Facts({ rows }: { rows: [string, ReactNode][] }) {
  const known = rows.filter(([, value]) => value)
  return known.length ? (
    <dl className={styles.facts}>
      {known.map(([term, value]) => (
        <div key={term}>
          <dt>{term}</dt>
          <dd>{value}</dd>
        </div>
      ))}
    </dl>
  ) : null
}

function LandmarkStory({ landmark }: { landmark: Landmark }) {
  return (
    <>
      {landmark.description && <p className={styles.story}>{landmark.description}</p>}
      {landmark.url && (
        <a href={landmark.url} target="_blank" rel="noreferrer">
          City property record
        </a>
      )}
    </>
  )
}

function BuildingDetails({ building: b, landmark, children }: { building: Building; landmark?: Landmark; children: ReactNode }) {
  return (
    <>
      <h2>{buildingTitle(b)}</h2>
      {b.name && b.address && <p className={styles.address}>{b.address}</p>}
      <Built year={b.year} circa={Boolean(b.circa)} />
      {b.end ? <p className={styles.note}>Replaced or substantially rebuilt in {b.end}.</p> : null}
      {b.unseen ? <p className={styles.note}>Not in newer map data, so it may have been demolished.</p> : null}
      {b.approx ? (
        <p className={styles.note}>
          {b.osm ? "Newer than the 2010 survey, so its height is an estimate." : "Newer than the 2010 survey, so its shape is an estimate."}
        </p>
      ) : null}
      {children}
      <Facts
        rows={[
          ["Height", `${Math.round(b.height * 3.281)} ft`],
          ["Stories", b.stories],
          ["Use", b.use],
          ["Neighborhood", b.hood],
          ["Style", landmark?.style],
          ["Architect", landmark?.architect],
          ["Landmark", landmark && `No. ${landmark.id}`],
          ["Date from", b.dated],
          ["Shape from", b.osm ? "OpenStreetMap" : b.approx ? undefined : "2010 city survey"],
        ]}
      />
      {landmark && <LandmarkStory landmark={landmark} />}
    </>
  )
}

function LandmarkDetails({ landmark, children }: { landmark: Landmark; children: ReactNode }) {
  return (
    <>
      <h2>{landmark.name}</h2>
      {landmark.address && <p className={styles.address}>{landmark.address}</p>}
      <Built year={landmark.year} circa={Boolean(landmark.circa)} />
      {children}
      <Facts
        rows={[
          ["Style", landmark.style],
          ["Architect", landmark.architect],
          ["Landmark", `No. ${landmark.id}`],
        ]}
      />
      <LandmarkStory landmark={landmark} />
    </>
  )
}

/** Observations whose building is no longer in the data. */
function OrphanedDetails({ title }: { title: string }) {
  return (
    <>
      <h2>{title}</h2>
      <p className={styles.note}>This building isn’t in the current map data.</p>
    </>
  )
}
