import './initialHash.ts'
import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import App from './App.tsx'
import { AuthProvider } from './AuthProvider.tsx'
import { SyntheticDeploymentBanner } from './SyntheticDeploymentBanner.tsx'
import './styles.css'
import './quiet/tokens.css'
import './quiet/calm.css'
import './quiet/referral.css'
import './quiet/polish.css'
import './quiet/agent.css'

createRoot(document.getElementById('root')!).render(
  <StrictMode><AuthProvider><SyntheticDeploymentBanner /><App /></AuthProvider></StrictMode>,
)
