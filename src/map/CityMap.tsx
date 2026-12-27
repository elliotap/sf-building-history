import { useEffect, useRef, useState, type RefObject } from "react"
import { AttributionControl, Map as MapLibreMap, NavigationControl, addProtocol, setWorkerUrl, type GeoJSONSource } from "maplibre-gl"
import workerUrl from "maplibre-gl/dist/maplibre-gl-worker.mjs?worker&url"
import { Protocol } from "pmtiles"
import type { Building, Landmark, LngLat, Observation, Selection } from "../data/types"
import { buildingFilter, createStyle, landmarkFilter } from "./style"

// MapLibre looks for its worker beside its own file, which bundling moves.
setWorkerUrl(workerUrl)
addProtocol("pmtiles", new Protocol().tile)

const CLICKABLE = ["observation-dots", "observation-names", "landmark-dots", "landmark-names", "buildings"]
// Refiltering reloads the visible tiles, so a fast drag shouldn't queue one per year.
const FILTER_INTERVAL = 120

/**
 * Finds a building in the loaded tiles, whatever year is showing, and its
 * middle. In a tilted view the ground under the pointer is often behind the
 * building that was clicked, so it can't be used to mark one.
 */
function findBuilding(map: MapLibreMap, id: number): Extract<Selection, { kind: "building" }> | null {
  const pieces = map.querySourceFeatures("buildings", { sourceLayer: "buildings", filter: ["==", ["get", "id"], id] })
  const rings = pieces.flatMap(({ geometry: g }) => (g.type === "Polygon" ? g.coordinates : g.type === "MultiPolygon" ? g.coordinates.flat() : []))
  const points = rings.flat()
  if (!points.length) return null
  const middle = (axis: 0 | 1) => {
    const values = points.map((p) => p[axis])
    return (values.reduce((a, b) => Math.min(a, b)) + values.reduce((a, b) => Math.max(a, b))) / 2
  }
  return { kind: "building", building: pieces[0].properties as Building, at: [middle(0), middle(1)], outline: rings as LngLat[][] }
}

interface CityMapProps {
  mapRef: RefObject<MapLibreMap | null>
  year: number
  era: string | null
  landmarks: Landmark[]
  showLandmarks: boolean
  observations: Observation[]
  showObservations: boolean
  selection: Selection | null
  onSelect: (selection: Selection | null) => void
  onError: (message: string) => void
}

export default function CityMap(props: CityMapProps) {
  const { mapRef, year, era, landmarks, showLandmarks, observations, showObservations, selection } = props
  const container = useRef<HTMLDivElement>(null)
  const [ready, setReady] = useState(false)
  const latest = useRef(props)
  useEffect(() => {
    latest.current = props
  })

  useEffect(() => {
    const map = new MapLibreMap({
      container: container.current!,
      style: createStyle(),
      center: [-122.4085, 37.7845],
      zoom: 14,
      pitch: 58,
      bearing: -28,
      minZoom: 11.5,
      maxZoom: 19,
      maxPitch: 72,
      maxBounds: [
        [-122.62, 37.66],
        [-122.27, 37.87],
      ],
      hash: "map",
      attributionControl: false,
      canvasContextAttributes: { antialias: true },
    })
    mapRef.current = map
    map.addControl(new AttributionControl({ compact: true }), "top-right")
    map.addControl(new NavigationControl({ visualizePitch: true }), "top-right")
    map.on("load", () => setReady(true))
    if (window.matchMedia("(max-width: 760px)").matches) {
      // The attribution opens itself at first, which on a phone hides the header.
      map.once("load", () => {
        const attribution = map.getContainer().querySelector(".maplibregl-ctrl-attrib")
        attribution?.classList.remove("maplibregl-compact-show")
        attribution?.removeAttribute("open")
      })
    }

    let reported = false
    map.on("error", (event) => {
      console.error(event.error)
      if (reported) return
      reported = true
      latest.current.onError("Some map data didn’t load. Check your connection, then reload the page.")
    })

    let hovered: number | null = null
    const setHovered = (id: number | null) => {
      if (id === hovered) return
      const target = (featureId: number) => ({ source: "buildings", sourceLayer: "buildings", id: featureId })
      if (hovered !== null) map.setFeatureState(target(hovered), { hover: false })
      if (id !== null) map.setFeatureState(target(id), { hover: true })
      hovered = id
    }
    const topFeature = (point: { x: number; y: number }) =>
      map.getLayer("buildings") && map.queryRenderedFeatures([point.x, point.y], { layers: CLICKABLE })[0]

    map.on("mousemove", (event) => {
      if (map.isMoving()) return
      const feature = topFeature(event.point)
      map.getCanvas().style.cursor = feature ? "pointer" : ""
      setHovered(feature && feature.layer.id === "buildings" ? Number(feature.id) : null)
    })
    map.on("mouseout", () => setHovered(null))

    map.on("click", (event) => {
      const { onSelect, landmarks: all } = latest.current
      const feature = topFeature(event.point)
      if (!feature) return onSelect(null)
      const { subject } = feature.properties
      const kind = subject?.split("-")[0] ?? (feature.layer.id === "buildings" ? "building" : "landmark")
      const id = Number(subject?.split("-")[1] ?? feature.properties.id)
      const landmark = kind === "landmark" && all.find((l) => l.id === id)
      if (landmark) return onSelect({ kind: "landmark", landmark })
      const building = kind === "building" && findBuilding(map, id)
      onSelect(building || (subject ? { kind: "observed", subject } : null))
    })

    return () => {
      mapRef.current = null
      setReady(false)
      // Removing a map wipes its position from the URL, which the next one
      // needs when React remounts this component.
      const position = window.location.hash
      map.remove()
      window.history.replaceState(window.history.state, "", position || window.location.pathname + window.location.search)
    }
  }, [mapRef])

  const lastFiltered = useRef(0)
  useEffect(() => {
    const map = mapRef.current
    if (!ready || !map) return
    const apply = () => {
      lastFiltered.current = performance.now()
      map.setFilter("buildings", buildingFilter(year, era))
      for (const layer of ["landmark-dots", "landmark-names"]) map.setFilter(layer, landmarkFilter(year, era))
    }
    const wait = lastFiltered.current + FILTER_INTERVAL - performance.now()
    const timer = setTimeout(apply, Math.max(0, wait))
    return () => clearTimeout(timer)
  }, [ready, year, era, mapRef])

  useEffect(() => {
    if (!ready) return
    mapRef.current?.getSource<GeoJSONSource>("landmarks")?.setData({
      type: "FeatureCollection",
      features: landmarks.map(({ id, name, year: built, center }) => ({
        type: "Feature",
        properties: { id, name, ...(built && { year: built }) },
        geometry: { type: "Point", coordinates: center },
      })),
    })
  }, [ready, landmarks, mapRef])

  useEffect(() => {
    if (!ready) return
    // One dot per building, however many observations it has.
    const subjects = [...new Map(observations.map((o) => [o.subject, o])).values()]
    mapRef.current?.getSource<GeoJSONSource>("observations")?.setData({
      type: "FeatureCollection",
      features: subjects.map(({ subject, title, lng, lat }) => ({
        type: "Feature",
        properties: { subject, title },
        geometry: { type: "Point", coordinates: [lng, lat] },
      })),
    })
  }, [ready, observations, mapRef])

  useEffect(() => {
    const map = mapRef.current
    if (!ready || !map) return
    const show = (layers: string[], visible: boolean) =>
      layers.forEach((id) => map.setLayoutProperty(id, "visibility", visible ? "visible" : "none"))
    show(["landmark-dots", "landmark-names"], showLandmarks)
    show(["observation-dots", "observation-names"], showObservations)
  }, [ready, showLandmarks, showObservations, mapRef])

  const selectedId = selection?.kind === "building" ? selection.building.id : null
  useEffect(() => {
    const map = mapRef.current
    if (!ready || !map || selectedId === null) return
    const target = { source: "buildings", sourceLayer: "buildings", id: selectedId }
    map.setFeatureState(target, { selected: true })
    return () => {
      if (mapRef.current === map) map.setFeatureState(target, { selected: false })
    }
  }, [ready, selectedId, mapRef])

  return <div ref={container} className="map" role="region" aria-label="3D map of San Francisco buildings" />
}
