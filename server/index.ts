// Serves the built site and its observations. Run `npm run build` first.
import { createReadStream } from "node:fs"
import { stat } from "node:fs/promises"
import { createServer } from "node:http"
import { extname, join, normalize, sep } from "node:path"
import { fileURLToPath } from "node:url"
import { observationsApi } from "./observations.ts"

const ROOT = fileURLToPath(new URL("../dist", import.meta.url))
const DATA = process.env.OBSERVATIONS_DIR || fileURLToPath(new URL("../observations", import.meta.url))
const PORT = Number(process.env.PORT) || 4174
const HOST = process.env.HOST || "localhost"
const TYPES: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript",
  ".mjs": "text/javascript",
  ".css": "text/css",
  ".json": "application/json",
  ".svg": "image/svg+xml",
  ".txt": "text/plain; charset=utf-8",
  ".woff2": "font/woff2",
}

const api = observationsApi(DATA)

createServer((req, res) =>
  api(req, res, async () => {
    try {
      const path = normalize(decodeURIComponent((req.url ?? "/").split("?")[0]))
      const file = join(ROOT, path.endsWith(sep) ? `${path}index.html` : path)
      const info = file.startsWith(ROOT + sep) ? await stat(file).catch(() => null) : null
      if (!info?.isFile() || (req.method !== "GET" && req.method !== "HEAD")) {
        res.writeHead(404)
        return res.end("Not found")
      }
      const headers: Record<string, string | number> = {
        "Content-Type": TYPES[extname(file)] ?? "application/octet-stream",
        "Cache-Control": path.startsWith("/assets/") ? "public, max-age=31536000, immutable" : "no-cache",
        "Last-Modified": info.mtime.toUTCString(),
        ETag: `"${info.size}-${Math.round(info.mtimeMs)}"`,
        "Accept-Ranges": "bytes",
      }
      // The building tiles are read a slice at a time from one large file.
      const range = /^bytes=(\d+)-(\d*)$/.exec(req.headers.range ?? "")
      const start = range ? Number(range[1]) : 0
      const end = range?.[2] ? Math.min(Number(range[2]), info.size - 1) : info.size - 1
      if (range && start > end) {
        res.writeHead(416, { "Content-Range": `bytes */${info.size}` })
        return res.end()
      }
      if (range) headers["Content-Range"] = `bytes ${start}-${end}/${info.size}`
      res.writeHead(range ? 206 : 200, { ...headers, "Content-Length": end - start + 1 })
      if (req.method === "HEAD" || !info.size) return res.end()
      createReadStream(file, { start, end })
        .on("error", () => res.destroy())
        .pipe(res)
    } catch {
      res.writeHead(400)
      res.end("Bad request")
    }
  }),
).listen(PORT, HOST, () => console.log(`SF Building History is at http://${HOST}:${PORT}`))
