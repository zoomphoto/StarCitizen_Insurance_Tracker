import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import { defineConfig } from 'vite'

// https://vite.dev/config/
export default defineConfig(({ command }) => {
  const base =
    command === 'build'
      ? process.env.VITE_BASE_PATH || './'
      : '/'

  return {
    base,
    plugins: [
      react(),
      tailwindcss(),
      {
        name: 'reload-on-gamedata-change',
        configureServer(server) {
          server.watcher.on('change', (file) => {
            if (file.replace(/\\/g, '/').endsWith('/public/data/manifest.json')) {
              server.ws.send({ type: 'full-reload' })
            }
          })
        },
      },
    ],
  }
})
