export interface Landmark {
  id: number
  name: string
  address?: string
  year?: number
  circa?: number
  style?: string
  architect?: string
  description?: string
  url?: string
  center: [number, number]
}

export interface TimelineData {
  /** [year, number of buildings], in order. */
  years: [number, number][]
  /** Undated buildings as [first year they could have stood, number of buildings]; 0 if there's no telling. */
  undated: [number, number][]
}

/** Attributes carried by each feature in buildings.pmtiles. */
export interface Building {
  /** Permanent, so observations stay on their building when the data is rebuilt. */
  id: number
  year: number
  end: number
  /** The first year an undated building could have stood, if known. */
  since?: number
  height: number
  name?: string
  address?: string
  hood?: string
  use?: string
  stories?: number
  landmark?: number
  circa?: number
  /** Where the year comes from, if not the assessor's usual records. */
  dated?: string
  approx?: number
  /** Its outline or height comes from OpenStreetMap. */
  osm?: number
  /** In the 2010 survey, but in neither OpenStreetMap nor Microsoft's data. */
  unseen?: number
}

export type LngLat = [number, number]

export type Selection =
  | { kind: "building"; building: Building; at: LngLat; outline: LngLat[][] }
  | { kind: "landmark"; landmark: Landmark }
  | { kind: "observed"; subject: string }

/** Something a person added to a building or landmark. */
export interface Observation {
  id: string
  /** What it's about: `building-<id>` or `landmark-<number>`. */
  subject: string
  title: string
  lng: number
  lat: number
  comment: string
  /** The year it describes, if given. */
  year: number | null
  source: string | null
  hasPhoto: boolean
  createdAt: string
  /** Added from this browser, so it can be removed from here. */
  mine: boolean
}
