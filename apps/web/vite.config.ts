import path from 'node:path'
import { fileURLToPath } from 'node:url'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import { defineConfig, loadEnv } from 'vite'

const rootDir = fileURLToPath(new URL('../..', import.meta.url))
const here = path.dirname(fileURLToPath(import.meta.url))

export default defineConfig(({ mode }) => {
  // Both processes honour PORT, from the shell or from the root .env, so a
  // taken default port is one variable away.
  const apiPort = process.env.PORT ?? loadEnv(mode, rootDir, '').PORT ?? '8787'

  return {
    plugins: [react(), tailwindcss()],
    resolve: {
      alias: { '@': path.resolve(here, 'src') },
    },
    server: {
      port: 5173,
      strictPort: true,
      proxy: {
        '/api': { target: `http://127.0.0.1:${apiPort}` },
      },
    },
    preview: { port: 4173 },
  }
})
