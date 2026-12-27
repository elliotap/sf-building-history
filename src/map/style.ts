import type { ExpressionSpecification, FilterSpecification, StyleSpecification } from "maplibre-gl"
import { ERAS, LAST_YEAR, UNDATED_COLOR, eraOf } from "../data/eras"

const CANVAS = "#e9edf0"
const FONT = ["Noto Sans Regular"]
const FONT_STRONG = ["Noto Sans Bold"]
const INK = "#1c2126"

export const SELECTED_COLOR = "#1769e0"
const OBSERVATION_COLOR = "#1769e0"

const year: ExpressionSpecification = ["get", "year"]

const eraColor: ExpressionSpecification = [
  "step",
  year,
  UNDATED_COLOR,
  1,
  ERAS[0].color,
  ...ERAS.slice(1).flatMap((era) => [era.from, era.color]),
] as unknown as ExpressionSpecification

/** Buildings standing at the end of `shown`, optionally from a single era. */
export function buildingFilter(shown: number, eraId: string | null): FilterSpecification {
  const remains = ["any", ["==", ["get", "end"], 0], [">", ["get", "end"], shown]]
  const standing = ["all", [">", year, 0], ["<=", year, shown], remains]
  if (eraId) {
    const era = ERAS.find((e) => e.id === eraId)!
    return [...standing, [">=", year, era.from], ["<=", year, era.to]] as unknown as FilterSpecification
  }
  // There's no telling when undated buildings appeared, so they show in every
  // year they could have stood.
  const undated = ["all", ["==", year, 0], ["<=", ["coalesce", ["get", "since"], 0], shown], remains]
  return ["any", standing, undated] as unknown as FilterSpecification
}

export function landmarkFilter(shown: number, eraId: string | null): FilterSpecification {
  const known = ["coalesce", ["get", "year"], 0]
  const standing = ["all", ["<=", known, shown]]
  if (!eraId) return standing as unknown as FilterSpecification
  const era = ERAS.find((e) => e.id === eraId)!
  return [...standing, [">=", known, Math.max(1, era.from)], ["<=", known, era.to]] as unknown as FilterSpecification
}

export const isStanding = (built: number, shown: number, eraId: string | null) =>
  built > 0 ? built <= shown && (!eraId || eraOf(built).id === eraId) : !eraId

const roadWidth = (scale: number): ExpressionSpecification => [
  "interpolate",
  ["exponential", 1.6],
  ["zoom"],
  12,
  0.6 * scale,
  15,
  3 * scale,
  18,
  16 * scale,
]

export function createStyle(): StyleSpecification {
  const base = import.meta.env.BASE_URL
  const data = (file: string) => new URL(`${base}data/${file}`, window.location.href).href
  return {
    version: 8,
    glyphs: "https://tiles.openfreemap.org/fonts/{fontstack}/{range}.pbf",
    light: { anchor: "map", position: [1.3, 215, 38], color: "#ffffff", intensity: 0.32 },
    sources: {
      basemap: { type: "vector", url: "https://tiles.openfreemap.org/planet" },
      buildings: {
        type: "vector",
        url: `pmtiles://${data("buildings.pmtiles")}`,
        promoteId: "id",
        attribution:
          '<a href="https://data.sf.gov" target="_blank" rel="noreferrer">DataSF</a> <a href="https://github.com/microsoft/GlobalMLBuildingFootprints" target="_blank" rel="noreferrer">Microsoft</a>',
      },
      mask: { type: "geojson", data: data("mask.json") },
      neighborhoods: { type: "geojson", data: data("neighborhoods.json") },
      landmarks: { type: "geojson", data: { type: "FeatureCollection", features: [] } },
      observations: { type: "geojson", data: { type: "FeatureCollection", features: [] } },
    },
    layers: [
      { id: "land", type: "background", paint: { "background-color": "#fafbfb" } },
      {
        id: "green",
        type: "fill",
        source: "basemap",
        "source-layer": "landcover",
        filter: ["in", ["get", "class"], ["literal", ["grass", "wood"]]],
        paint: { "fill-color": "#e3ebdf", "fill-antialias": false },
      },
      {
        id: "park",
        type: "fill",
        source: "basemap",
        "source-layer": "park",
        // Heritage districts and the old shipyard are filed as parks too.
        filter: ["!", ["in", ["get", "class"], ["literal", ["historic", "U.S. Navy"]]]],
        paint: { "fill-color": "#e3ebdf", "fill-antialias": false },
      },
      { id: "water", type: "fill", source: "basemap", "source-layer": "water", paint: { "fill-color": CANVAS } },
      {
        id: "paths",
        type: "line",
        source: "basemap",
        "source-layer": "transportation",
        minzoom: 15,
        filter: ["in", ["get", "class"], ["literal", ["path", "track", "service"]]],
        paint: { "line-color": "#e8ebed", "line-width": roadWidth(0.3) },
      },
      {
        id: "streets",
        type: "line",
        source: "basemap",
        "source-layer": "transportation",
        filter: ["in", ["get", "class"], ["literal", ["minor", "tertiary", "secondary"]]],
        layout: { "line-cap": "round", "line-join": "round" },
        paint: { "line-color": "#dfe4e8", "line-width": roadWidth(0.8) },
      },
      {
        id: "main-streets",
        type: "line",
        source: "basemap",
        "source-layer": "transportation",
        filter: ["in", ["get", "class"], ["literal", ["primary", "trunk", "motorway"]]],
        layout: { "line-cap": "round", "line-join": "round" },
        paint: { "line-color": "#d2d9de", "line-width": roadWidth(1.2) },
      },
      {
        id: "street-names",
        type: "symbol",
        source: "basemap",
        "source-layer": "transportation_name",
        minzoom: 14.5,
        layout: {
          "symbol-placement": "line",
          "text-field": ["coalesce", ["get", "name:en"], ["get", "name"]],
          "text-font": FONT,
          "text-size": ["interpolate", ["linear"], ["zoom"], 14.5, 10, 18, 14],
        },
        paint: { "text-color": "#69737c", "text-halo-color": "#fafbfb", "text-halo-width": 1.5 },
      },
      // Everything beyond the city limits is covered, so the city stands alone.
      { id: "outside", type: "fill", source: "mask", paint: { "fill-color": CANVAS } },
      { id: "shore", type: "line", source: "mask", paint: { "line-color": "#d2d9de", "line-width": 1 } },
      {
        id: "buildings",
        type: "fill-extrusion",
        source: "buildings",
        "source-layer": "buildings",
        filter: buildingFilter(LAST_YEAR, null),
        paint: {
          "fill-extrusion-color": [
            "case",
            ["boolean", ["feature-state", "selected"], false],
            SELECTED_COLOR,
            ["boolean", ["feature-state", "hover"], false],
            INK,
            eraColor,
          ],
          "fill-extrusion-height": ["get", "top"],
          "fill-extrusion-base": ["get", "base"],
          "fill-extrusion-vertical-gradient": true,
        },
      },
      {
        id: "neighborhood-names",
        type: "symbol",
        source: "neighborhoods",
        maxzoom: 14.8,
        layout: {
          "text-field": ["get", "name"],
          "text-font": FONT_STRONG,
          "text-size": ["interpolate", ["linear"], ["zoom"], 11, 10, 14, 13],
          "text-max-width": 7,
          "text-padding": 8,
        },
        paint: { "text-color": INK, "text-halo-color": "rgba(255,255,255,0.92)", "text-halo-width": 1.6 },
      },
      {
        id: "landmark-dots",
        type: "circle",
        source: "landmarks",
        layout: { visibility: "none" },
        paint: {
          "circle-color": INK,
          "circle-radius": ["interpolate", ["linear"], ["zoom"], 12, 3, 16, 6],
          "circle-stroke-color": "#ffffff",
          "circle-stroke-width": 1.5,
        },
      },
      {
        id: "landmark-names",
        type: "symbol",
        source: "landmarks",
        minzoom: 15,
        layout: {
          visibility: "none",
          "text-field": ["get", "name"],
          "text-font": FONT_STRONG,
          "text-size": 11.5,
          "text-anchor": "top",
          "text-offset": [0, 0.8],
          "text-max-width": 9,
        },
        paint: { "text-color": INK, "text-halo-color": "#ffffff", "text-halo-width": 1.6 },
      },
      {
        id: "observation-dots",
        type: "circle",
        source: "observations",
        paint: {
          "circle-color": "#ffffff",
          "circle-radius": ["interpolate", ["linear"], ["zoom"], 12, 5, 16, 7],
          "circle-stroke-color": OBSERVATION_COLOR,
          "circle-stroke-width": 3.5,
        },
      },
      {
        id: "observation-names",
        type: "symbol",
        source: "observations",
        minzoom: 13.5,
        layout: {
          "text-field": ["get", "title"],
          "text-font": FONT_STRONG,
          "text-size": 11.5,
          "text-anchor": "top",
          "text-offset": [0, 1],
          "text-max-width": 11,
        },
        paint: { "text-color": OBSERVATION_COLOR, "text-halo-color": "#ffffff", "text-halo-width": 1.8 },
      },
    ],
  }
}
