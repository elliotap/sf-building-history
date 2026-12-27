// Stores what people add to the map, in a single SQLite file. There are no
// accounts: each browser keeps a random key, and only that key can remove what
// it added.
import { createHash, randomUUID } from "node:crypto"
import { mkdirSync } from "node:fs"
import type { IncomingMessage, ServerResponse } from "node:http"
import { join } from "node:path"
import { DatabaseSync } from "node:sqlite"
import type { Observation } from "../src/data/types.ts"

const PATH = "/api/observations"
const MAX_BODY = 6_000_000
const MAX_COMMENT = 4000
const FIRST_YEAR = 1776

class Refusal extends Error {
  status: number
  constructor(status: number, message: string) {
    super(message)
    this.status = status
  }
}

type Fields = Omit<Observation, "id" | "createdAt" | "mine" | "hasPhoto"> & { photo: Uint8Array | null }

/** Checks a submitted form, and refuses anything the map couldn't show. */
async function readFields(form: FormData): Promise<Fields> {
  const text = (name: string) => {
    const value = form.get(name)
    return typeof value === "string" ? value.trim() : ""
  }
  const subject = text("subject")
  const title = text("title")
  const [lng, lat] = [Number(text("lng")), Number(text("lat"))]
  if (!/^(building|landmark)-\d{1,15}$/.test(subject) || !title || title.length > 300) throw new Refusal(400, "Select a building first.")
  if (!(lng > -122.62 && lng < -122.27 && lat > 37.66 && lat < 37.87)) throw new Refusal(400, "That spot is outside San Francisco.")

  const comment = text("comment")
  if (comment.length > MAX_COMMENT) throw new Refusal(400, `Keep the note under ${MAX_COMMENT} characters.`)

  const file = form.get("photo")
  const photo = file && typeof file !== "string" && file.size ? new Uint8Array(await file.arrayBuffer()) : null
  // The browser converts photos to JPEG, so anything else didn't come from the form.
  if (photo && !(photo[0] === 0xff && photo[1] === 0xd8 && photo[2] === 0xff)) throw new Refusal(400, "The photo must be a JPEG.")
  if (!comment && !photo) throw new Refusal(400, "Write a note or add a photo.")

  const year = text("year") ? Number(text("year")) : null
  if (year !== null && !(Number.isInteger(year) && year >= FIRST_YEAR && year <= new Date().getFullYear()))
    throw new Refusal(400, `The year must be between ${FIRST_YEAR} and now.`)

  const source = text("source") || null
  if (source && !(/^https?:\/\//i.test(source) && URL.canParse(source) && source.length <= 2000))
    throw new Refusal(400, "The source must be a web address starting with http:// or https://.")

  return { subject, title, lng, lat, comment, photo, year, source }
}

async function readBody(req: IncomingMessage) {
  const chunks: Buffer[] = []
  let size = 0
  for await (const chunk of req as AsyncIterable<Buffer>) {
    size += chunk.length
    if (size <= MAX_BODY) chunks.push(chunk)
  }
  if (size > MAX_BODY) throw new Refusal(413, "That photo is too large.")
  return Buffer.concat(chunks)
}

/** Returns request middleware that handles /api/observations and passes on everything else. */
export function observationsApi(directory: string) {
  mkdirSync(directory, { recursive: true })
  const db = new DatabaseSync(join(directory, "observations.db"))
  db.exec(`
    PRAGMA journal_mode = WAL;
    CREATE TABLE IF NOT EXISTS observations (
      id TEXT PRIMARY KEY,
      subject TEXT NOT NULL,
      title TEXT NOT NULL,
      lng REAL NOT NULL,
      lat REAL NOT NULL,
      comment TEXT NOT NULL,
      photo BLOB,
      year INTEGER,
      source TEXT,
      created_at TEXT NOT NULL,
      owner TEXT NOT NULL
    ) STRICT;
  `)
  const columns = `id, subject, title, lng, lat, comment, photo IS NOT NULL AS hasPhoto, year, source, created_at AS createdAt, owner`
  const all = db.prepare(`SELECT ${columns} FROM observations ORDER BY created_at DESC`)
  const one = db.prepare(`SELECT ${columns} FROM observations WHERE id = ?`)
  const photoOf = db.prepare("SELECT photo FROM observations WHERE id = ?")
  const remove = db.prepare("DELETE FROM observations WHERE id = ?")
  const insert = db.prepare(
    "INSERT INTO observations (id, subject, title, lng, lat, comment, photo, year, source, created_at, owner) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
  )

  type Row = Omit<Observation, "mine" | "hasPhoto"> & { hasPhoto: number; owner: string }
  const present = ({ owner, hasPhoto, ...row }: Row, visitor: string | null): Observation => ({
    ...row,
    hasPhoto: Boolean(hasPhoto),
    mine: owner === visitor,
  })

  async function handle(req: IncomingMessage, res: ServerResponse, path: string) {
    const json = (status: number, body: unknown) => {
      res.writeHead(status, { "Content-Type": "application/json", "Cache-Control": "no-store" })
      res.end(JSON.stringify(body))
    }
    const key = req.headers["x-observer"]
    const visitor = typeof key === "string" && /^[\w-]{20,64}$/.test(key) ? createHash("sha256").update(key).digest("hex") : null
    const [id, part] = path.slice(PATH.length + 1).split("/")

    if (req.method === "GET" && !id) return json(200, (all.all() as unknown as Row[]).map((row) => present(row, visitor)))

    if (req.method === "GET" && part === "photo") {
      const photo = photoOf.get(id)?.photo as Uint8Array | undefined
      if (!photo) throw new Refusal(404, "There is no such photo.")
      res.writeHead(200, { "Content-Type": "image/jpeg", "X-Content-Type-Options": "nosniff", "Cache-Control": "private, max-age=86400" })
      return res.end(photo)
    }

    // Other sites can't send this header, so they can't post on a visitor's behalf.
    if (req.method === "POST" && !id) {
      const body = await readBody(req)
      if (!visitor) throw new Refusal(403, "This browser has no key. Reload the page and try again.")
      const form = await new Response(body, { headers: { "Content-Type": req.headers["content-type"] ?? "" } }).formData().catch(() => {
        throw new Refusal(400, "The form couldn’t be read.")
      })
      const f = await readFields(form)
      const created = randomUUID()
      insert.run(created, f.subject, f.title, f.lng, f.lat, f.comment, f.photo, f.year, f.source, new Date().toISOString(), visitor)
      return json(201, present(one.get(created) as unknown as Row, visitor))
    }

    if (req.method === "DELETE" && id && !part) {
      const row = one.get(id) as unknown as Row | undefined
      if (!row) throw new Refusal(404, "That observation is already gone.")
      if (row.owner !== visitor) throw new Refusal(403, "Only the browser that added an observation can remove it.")
      remove.run(id)
      res.writeHead(204)
      return res.end()
    }
    throw new Refusal(404, "Not found.")
  }

  const middleware = (req: IncomingMessage, res: ServerResponse, next: () => void) => {
    const path = (req.url ?? "").split("?")[0]
    if (path !== PATH && !path.startsWith(`${PATH}/`)) return next()
    handle(req, res, path).catch((error) => {
      const refused = error instanceof Refusal
      if (!refused) console.error(error)
      if (res.headersSent) return res.destroy()
      res.writeHead(refused ? error.status : 500, { "Content-Type": "application/json" })
      res.end(JSON.stringify({ error: refused ? error.message : "Something went wrong on the server." }))
    })
  }
  return Object.assign(middleware, { close: () => db.close() })
}
