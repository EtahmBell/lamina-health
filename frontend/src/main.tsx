import './initialHash.ts'
import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import App from './App.tsx'
import { AuthProvider } from './AuthProvider.tsx'
import { SyntheticDeploymentBanner } from './SyntheticDeploymentBanner.tsx'
import { productMode } from './productMode.ts'

// The demo loads the shared stylesheet as it always has. A pilot build loads its calm stylesheets
// instead, with the shared one inside a low cascade layer (quiet/legacy.css) so the pilot's five type
// styles outrank it. Either way the app renders once its styles have loaded, so no page appears unstyled.
const pilotStyles: Promise<unknown> = productMode === 'pilot' ? import('./quiet/styles.ts') : import('./styles.css')

void pilotStyles.catch(() => undefined).then(() => createRoot(document.getElementById('root')!).render(
  <StrictMode><AuthProvider><SyntheticDeploymentBanner /><App /></AuthProvider></StrictMode>,
))
