import type { Observation } from "./types"

const URL_BASE = `${import.meta.env.BASE_URL}api/observations`
const MAX_PHOTO_SIDE = 1600

/** A random key kept in this browser, which lets it remove what it added. */
function observerKey() {
  let key = localStorage.getItem("observer")
  if (!key) {
    key = [...crypto.getRandomValues(new Uint8Array(20))].map((byte) => byte.toString(16).padStart(2, "0")).join("")
    localStorage.setItem("observer", key)
  }
  return key
}

async function request(path = "", init: RequestInit = {}) {
  const response = await fetch(URL_BASE + path, { ...init, headers: { "X-Observer": observerKey() } })
  if (response.ok) return response
  const { error } = await response.json().catch(() => ({ error: null }))
  throw new Error(error ?? "The server didn’t respond. Try again.")
}

export const fetchObservations = async (signal?: AbortSignal): Promise<Observation[]> => (await request("", { signal })).json()

export const addObservation = async (form: FormData): Promise<Observation> => (await request("", { method: "POST", body: form })).json()

export const removeObservation = (id: string) => request(`/${id}`, { method: "DELETE" })

export const photoUrl = (id: string) => `${URL_BASE}/${id}/photo`

/** Shrinks a photo and redraws it, which also drops the location a phone hides inside. */
export async function preparePhoto(file: File): Promise<Blob> {
  const image = await createImageBitmap(file).catch(() => {
    throw new Error("This browser can’t read that photo. Try a JPEG or PNG.")
  })
  const scale = Math.min(1, MAX_PHOTO_SIDE / Math.max(image.width, image.height))
  const canvas = document.createElement("canvas")
  canvas.width = Math.round(image.width * scale)
  canvas.height = Math.round(image.height * scale)
  const context = canvas.getContext("2d")!
  context.fillStyle = "#fff" // JPEG has no transparency
  context.fillRect(0, 0, canvas.width, canvas.height)
  context.drawImage(image, 0, 0, canvas.width, canvas.height)
  image.close()
  return new Promise((resolve, reject) =>
    canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error("That photo couldn’t be converted."))), "image/jpeg", 0.85),
  )
}
