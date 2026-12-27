import { useEffect, useState } from "react"
import { buildingRecords, landmarkRecords, type HistoryRecord } from "./records"
import type { Selection } from "./types"

/** The historical records of what's selected, once they've loaded. */
export function useRecords(selection: Selection): { records: HistoryRecord[]; failed: boolean } {
  const [loaded, setLoaded] = useState<{ key: string; records: HistoryRecord[]; failed: boolean }>()
  const { kind } = selection
  const id = kind === "building" ? selection.building.id : kind === "landmark" ? selection.landmark.id : 0
  const key = `${kind}-${id}`

  useEffect(() => {
    if (!id) return
    let current = true
    const request = kind === "building" ? buildingRecords(id) : landmarkRecords(id)
    request.then(
      (records) => current && setLoaded({ key, records, failed: false }),
      (error) => {
        console.error(error)
        if (current) setLoaded({ key, records: [], failed: true })
      },
    )
    return () => {
      current = false
    }
  }, [kind, id, key])

  return loaded?.key === key ? loaded : NONE
}
const NONE = { records: [], failed: false }
