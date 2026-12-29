/* The pilot's calm design, in cascade order. Loaded only by a pilot build (main.tsx), so the synthetic
 * demo's pages -- including its claim, sign-in and onboarding screens, which share the .claim-shell
 * markup -- render exactly as before. The shared stylesheet comes first, inside the low `legacy`
 * layer (legacy.css); then the five type styles (tokens, type) and the pilot's own sheets. Home's own
 * scoped type and motion (boards 44-45), then the one page frame Home, Patients and Activity share
 * (frame.css), then the quiet style every framed page uses (quiet.css, docs/QUIET_STYLE.md), come last. */
import './legacy.css'
import './tokens.css'
import './type.css'
import './calm.css'
import './referral.css'
import './polish.css'
import './agent.css'
import './demo.css'
import './home.css'
import './frame.css'
import './quiet.css'
