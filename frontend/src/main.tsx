import './initialHash.ts'
import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import App from './App.tsx'
import { AuthProvider } from './AuthProvider.tsx'
import { SyntheticDeploymentBanner } from './SyntheticDeploymentBanner.tsx'
import { productMode } from './productMode.ts'
import './styles.css'

// The calm pilot stylesheets load only in a pilot build; the demo keeps its own look. The pilot renders
// once they have loaded, so no page appears unstyled.
const pilotStyles: Promise<unknown> = productMode === 'pilot' ? import('./quiet/styles.ts') : Promise.resolve()

void pilotStyles.catch(() => undefined).then(() => createRoot(document.getElementById('root')!).render(
  <StrictMode><AuthProvider><SyntheticDeploymentBanner /><App /></AuthProvider></StrictMode>,
))
