import { useCallback, useEffect, useRef, useState } from "react"
import type { FeatureCollection, Point } from "geojson"
import type { Map as MapLibreMap } from "maplibre-gl"
import { LAST_YEAR } from "./data/eras"
import { fetchObservations } from "./data/observations"
import type { Landmark, LngLat, Observation, Selection, TimelineData } from "./data/types"
import CityMap from "./map/CityMap"
import { isStanding } from "./map/style"
import Details from "./panels/Details"
import Header, { type SearchResult } from "./panels/Header"
import Timeline from "./timeline/Timeline"
import styles from "./App.module.css"

const loadData = async <T,>(file: string): Promise<T> => {
  const response = await fetch(`${import.meta.env.BASE_URL}data/${file}`)
  if (!response.ok) throw new Error(`${file}: ${response.status}`)
  return response.json()
}

export default function App() {
  const mapRef = useRef<MapLibreMap | null>(null)
  const [year, setYear] = useState(LAST_YEAR)
  const [era, setEra] = useState<string | null>(null)
  const [selection, setSelection] = useState<Selection | null>(null)
  const [alert, setAlert] = useState<string | null>(null)

  const [timeline, setTimeline] = useState<TimelineData | null>(null)
  const [landmarks, setLandmarks] = useState<Landmark[]>([])
  const [neighborhoods, setNeighborhoods] = useState<{ name: string; center: LngLat }[]>([])
  const [showLandmarks, setShowLandmarks] = useState(false)
  const [observations, setObservations] = useState<Observation[]>([])
  const [showObservations, setShowObservations] = useState(true)
  const [canObserve, setCanObserve] = useState(true)

  useEffect(() => {
    Promise.all([
      loadData<TimelineData>("timeline.json").then(setTimeline),
      loadData<Landmark[]>("landmarks.json").then(setLandmarks),
      loadData<FeatureCollection<Point, { name: string }>>("neighborhoods.json").then((collection) =>
        setNeighborhoods(collection.features.map((f) => ({ name: f.properties.name, center: f.geometry.coordinates as LngLat }))),
      ),
    ]).catch((error) => {
      console.error(error)
      setAlert("The building data is missing. Run “npm run data”, then reload the page.")
    })

    const request = new AbortController()
    fetchObservations(request.signal)
      .then(setObservations)
      .catch((error) => {
        if (request.signal.aborted) return
        console.error(error)
        setCanObserve(false)
      })
    return () => request.abort()
  }, [])

  const close = useCallback(() => setSelection(null), [])

  function pick(result: SearchResult) {
    const flyTo = (center: LngLat, zoom: number) => mapRef.current?.flyTo({ center, zoom, pitch: 58, duration: 1800 })
    if (result.kind === "neighborhood") {
      setSelection(null)
      return flyTo(result.center, 14.6)
    }
    const { landmark } = result
    // Make sure the landmark isn't hidden by the current year or era.
    if (!isStanding(landmark.year ?? 0, year, era)) {
      setEra(null)
      setYear(LAST_YEAR)
    }
    setShowLandmarks(true)
    setSelection({ kind: "landmark", landmark })
    flyTo(landmark.center, 16.5)
  }

  return (
    <div className={styles.app}>
      <CityMap
        mapRef={mapRef}
        year={year}
        era={era}
        landmarks={landmarks}
        showLandmarks={showLandmarks}
        observations={observations}
        showObservations={showObservations}
        selection={selection}
        onSelect={setSelection}
        onError={setAlert}
      />
      <Header
        landmarks={landmarks}
        neighborhoods={neighborhoods}
        onPick={pick}
        showLandmarks={showLandmarks}
        onShowLandmarks={setShowLandmarks}
        showObservations={showObservations}
        onShowObservations={setShowObservations}
        observationCount={observations.length}
      />
      {selection && (
        <Details
          selection={selection}
          landmarks={landmarks}
          onClose={close}
          observations={observations}
          available={canObserve}
          onAdded={(added) => {
            setObservations((current) => [added, ...current])
            setShowObservations(true)
          }}
          onRemoved={(id) => setObservations((current) => current.filter((o) => o.id !== id))}
        />
      )}
      {timeline && <Timeline data={timeline} year={year} onYear={setYear} era={era} onEra={setEra} />}
      {alert && (
        <div className={styles.alert} role="alert">
          {alert}
          <button onClick={() => setAlert(null)}>Dismiss</button>
        </div>
      )}
    </div>
  )
}
