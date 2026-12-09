import { fileURLToPath } from 'node:url'
import { defineConfig, loadEnv } from 'vite'
import react from '@vitejs/plugin-react'

// The app's stylesheet is chosen when the build runs, not at runtime: `lamina:styles` (main.tsx) resolves
// to the pilot's calm stylesheets in a pilot build and to the shared demo stylesheet otherwise. Being a
// static import, Vite links it from index.html, so every route (the landing page, the demo, /classic)
// gets it render-blocking before any script runs, and a classic demo build never contains the calm sheets.
// (A runtime `mode === 'pilot' ? import(a) : import(b)` was mis-compiled by Vite's CSS preloading: both
// branches shared one dependency list, and a pilot build loaded the demo stylesheet instead.)
export default defineConfig(({ mode }) => {
  // Same rule as src/productMode.ts: only `pilot` (any case, trimmed) is a pilot build.
  const productMode = (loadEnv(mode, process.cwd(), 'VITE_').VITE_LAMINA_PRODUCT_MODE ?? '').trim().toLowerCase() === 'pilot' ? 'pilot' : 'demo'
  const styles = productMode === 'pilot' ? './src/quiet/styles.ts' : './src/styles.css'
  return {
    plugins: [react()],
    resolve: { alias: [{ find: /^lamina:styles$/, replacement: fileURLToPath(new URL(styles, import.meta.url)) }] },
    server: { port: 5173 },
  }
})
