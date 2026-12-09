import './initialHash.ts'
// The build's stylesheet, chosen by vite.config.ts from VITE_LAMINA_PRODUCT_MODE: a pilot build gets its
// calm stylesheets (quiet/styles.ts), with the shared one inside a low cascade layer (quiet/legacy.css) so
// the pilot's five type styles outrank it; the demo gets the shared stylesheet as it always has. A static
// import, so Vite links it from index.html and no route ever renders unstyled.
import 'lamina:styles'
import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import App from './App.tsx'
import { AuthProvider } from './AuthProvider.tsx'
import { SyntheticDeploymentBanner } from './SyntheticDeploymentBanner.tsx'

createRoot(document.getElementById('root')!).render(
  <StrictMode><AuthProvider><SyntheticDeploymentBanner /><App /></AuthProvider></StrictMode>,
)
