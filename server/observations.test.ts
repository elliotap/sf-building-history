import assert from "node:assert/strict"
import { mkdtemp, rm } from "node:fs/promises"
import { createServer } from "node:http"
import type { AddressInfo } from "node:net"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { after, before, test } from "node:test"
import type { Observation } from "../src/data/types.ts"
import { observationsApi } from "./observations.ts"

const [ANN, BOB] = ["ann-0123456789-0123456789", "bob-0123456789-0123456789"]
const JPEG = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3])
let directory: string, url: string, api: ReturnType<typeof observationsApi>, server: ReturnType<typeof createServer>

const start = async () => {
  api = observationsApi(directory)
  server = createServer((req, res) => api(req, res, () => res.writeHead(418).end()))
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done))
  url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/observations`
}
const stop = async () => {
  server.closeAllConnections()
  await new Promise((done) => server.close(done))
  api.close()
}
before(async () => {
  directory = await mkdtemp(join(tmpdir(), "observations-"))
  await start()
})
after(async () => {
  await stop()
  await rm(directory, { recursive: true })
})

const valid = { subject: "building-42", title: "1 Main St", lng: "-122.4", lat: "37.78", comment: "A bakery until 1962." }
function add(fields: Record<string, string>, { key = ANN, photo }: { key?: string; photo?: Uint8Array<ArrayBuffer> } = {}) {
  const body = new FormData()
  for (const [name, value] of Object.entries({ ...valid, ...fields })) body.set(name, value)
  if (photo) body.set("photo", new Blob([photo]), "photo.jpg")
  return fetch(url, { method: "POST", body, headers: key ? { "X-Observer": key } : {} })
}
const list = (key = ANN) => fetch(url, { headers: { "X-Observer": key } }).then((r) => r.json() as Promise<Observation[]>)

test("saves an observation and keeps it after a restart", async () => {
  const response = await add({ year: "1962", source: "https://example.com/a" }, { photo: JPEG })
  assert.equal(response.status, 201)
  const saved = (await response.json()) as Observation
  await stop()
  await start()
  const [found] = await list()
  assert.deepEqual(found, saved)
  assert.deepEqual([found.subject, found.year, found.source, found.hasPhoto, found.mine], ["building-42", 1962, "https://example.com/a", true, true])
  const photo = await fetch(`${url}/${found.id}/photo`)
  assert.equal(photo.headers.get("content-type"), "image/jpeg")
  assert.deepEqual(new Uint8Array(await photo.arrayBuffer()), JPEG)
})

test("lets only the browser that added an observation remove it", async () => {
  const { id } = (await (await add({})).json()) as Observation
  const remove = (key: string) => fetch(`${url}/${id}`, { method: "DELETE", headers: { "X-Observer": key } })
  const seen = (await list(BOB)).find((o) => o.id === id)!
  assert.equal(seen.mine, false)
  assert.equal("owner" in seen, false)
  assert.equal((await remove(BOB)).status, 403)
  assert.equal((await remove(ANN)).status, 204)
  assert.equal((await remove(ANN)).status, 404)
})

test("refuses what the map couldn't show", async () => {
  const count = (await list()).length
  const refused: [Record<string, string>, number, { key?: string; photo?: Uint8Array<ArrayBuffer> }?][] = [
    [{ comment: "  " }, 400],
    [{ comment: "x".repeat(4001) }, 400],
    [{ subject: "place-1" }, 400],
    [{ lat: "40.7" }, 400],
    [{ lng: "" }, 400],
    [{ year: "3000" }, 400],
    [{ year: "abc" }, 400],
    [{ source: "javascript:alert(1)" }, 400],
    [{}, 400, { photo: new TextEncoder().encode("<svg>") }],
    [{}, 413, { photo: new Uint8Array(6_100_000).fill(1) }],
    [{}, 403, { key: "" }],
  ]
  for (const [fields, status, options] of refused) assert.equal((await add(fields, options)).status, status, JSON.stringify(fields).slice(0, 60))
  assert.equal((await list()).length, count)
})

test("accepts a photo without a note", async () => {
  assert.equal((await add({ comment: "" }, { photo: JPEG })).status, 201)
})

test("leaves other paths alone", async () => {
  assert.equal((await fetch(url.replace("observations", "observationsx"))).status, 418)
  assert.equal((await fetch(`${url}/nope/photo`)).status, 404)
})
