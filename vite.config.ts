import { fileURLToPath } from "node:url"
import react from "@vitejs/plugin-react"
import { defineConfig, type Plugin } from "vite"
import { observationsApi } from "./server/observations.ts"

/** Runs the observations API inside Vite's own server, so there's only one thing to start. */
const observations = (): Plugin => {
  const directory = process.env.OBSERVATIONS_DIR || fileURLToPath(new URL("observations", import.meta.url))
  return {
    name: "observations",
    configureServer(server) {
      const api = observationsApi(directory)
      server.middlewares.use(api)
      server.httpServer?.once("close", api.close)
    },
  }
}

export default defineConfig({
  plugins: [react(), observations()],
  server: { port: 5174, strictPort: true, watch: { ignored: ["**/observations/*.db*"] } },
  worker: { format: "es" },
  build: { chunkSizeWarningLimit: 1500 },
})
