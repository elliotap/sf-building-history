import { SHARDS } from "./shards"

/** A historical picture, drawing, document or listing about a building. */
export interface HistoryRecord {
  kind: "photo" | "drawing" | "document" | "note"
  title: string
  note?: string
  year?: number
  source: string
  /** The document, on the site of the archive that keeps it. */
  url?: string
  /** Files on Wikimedia Commons. */
  pictures?: { file: string; caption?: string }[]
  /** It shows or describes an earlier building on the site. */
  before?: 1
}

interface LandmarkRecords {
  /** Records of landmarks that aren't buildings, such as the Golden Gate Bridge. */
  sets: Record<string, HistoryRecord[]>
  buildings: Record<string, number[]>
}

const loaded = new Map<string, Promise<unknown>>()

function load<T>(name: string): Promise<T> {
  let file = loaded.get(name)
  if (!file) {
    file = fetch(`${import.meta.env.BASE_URL}data/records/${name}.json`).then((response) => {
      if (!response.ok) throw new Error(`records/${name}.json: ${response.status}`)
      return response.json()
    })
    file.catch(() => loaded.delete(name))
    loaded.set(name, file)
  }
  return file as Promise<T>
}

export const buildingRecords = async (id: number) => (await load<Record<string, HistoryRecord[]>>(String(id % SHARDS)))[id] ?? []

/** Everything about a landmark's buildings, without repeating what they share. */
export async function landmarkRecords(id: number) {
  const { sets, buildings } = await load<LandmarkRecords>("landmarks")
  const all = (await Promise.all((buildings[id] ?? []).map(buildingRecords))).flat()
  return [...(sets[id] ?? []), ...new Map(all.map((r) => [`${r.title} ${r.url}`, r])).values()]
}

const COMMONS = "https://commons.wikimedia.org/wiki"
export const pictureUrl = (file: string, width: 330 | 500) => `${COMMONS}/Special:FilePath/${encodeURIComponent(file)}?width=${width}`
export const picturePage = (file: string) => `${COMMONS}/File:${encodeURIComponent(file.replaceAll(" ", "_"))}`
