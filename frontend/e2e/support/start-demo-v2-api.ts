/* Playwright webServer for DEMO V2: the hosted synthetic demo's API (LAMINA_PROFILE=demo, pilot UI,
 * per-visitor demo practices) through the loopback-only DEV launcher (scripts/dev_demo_server.py), on
 * its own port with its own throwaway database (lamina_demo_e2e, recreated each run). No accounts, no
 * Supabase. The session secret is random per run and never printed. Run with Node 24 (native TS). */
import { spawn } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { mkdirSync, rmSync } from 'node:fs'
import path from 'node:path'
import { DEMO_V2_API_PORT, DEMO_V2_APP_URL, demoV2DatabaseUrl, pythonExecutable, ROOT_DIR } from './env.ts'

const dir = path.join(ROOT_DIR, 'data', 'e2e', 'demo-v2')
rmSync(dir, { recursive: true, force: true })
mkdirSync(dir, { recursive: true })

// Only what the demo needs: the demo profile refuses dev/e2e switches, so none are passed through.
const inherited = Object.fromEntries(['PATH', 'Path', 'SYSTEMROOT', 'SystemRoot', 'TEMP', 'TMP', 'HOME', 'USERPROFILE', 'APPDATA', 'LOCALAPPDATA', 'COMSPEC', 'PATHEXT', 'WINDIR']
  .filter((name) => process.env[name] !== undefined).map((name) => [name, process.env[name] as string]))
const env = {
  ...inherited,
  LAMINA_PROFILE: 'demo',
  LAMINA_PRODUCT_MODE: 'pilot',
  LAMINA_DEMO_SESSIONS: 'true',
  LAMINA_DEMO_SESSION_SECRET: randomBytes(32).toString('hex'),
  LAMINA_DATABASE_URL: demoV2DatabaseUrl(),
  LAMINA_PILOT_DOCUMENT_DIR: path.join(dir, 'documents'),
  LAMINA_DEMO_MODEL_USAGE_DB: path.join(dir, 'model-usage.sqlite'),
  LAMINA_MODEL_PROVIDER: 'disabled',
  LAMINA_OPENAI_ENABLED: 'false',
  LAMINA_DEMO_POOL_SIZE: '2',
  LAMINA_DEMO_SWEEP_SECONDS: '20',
  LAMINA_DEMO_SESSIONS_PER_IP: '50',
  LAMINA_CORS_ORIGINS: DEMO_V2_APP_URL,
  LAMINA_PUBLIC_APP_URL: DEMO_V2_APP_URL,
  LAMINA_API_PORT: String(DEMO_V2_API_PORT),
  PYTHONIOENCODING: 'utf-8',
}
const server = spawn(pythonExecutable(), ['-m', 'scripts.dev_demo_server', '--reset'], { cwd: ROOT_DIR, env, stdio: 'inherit' })
const stop = () => { if (!server.killed) server.kill() }
process.on('SIGINT', stop)
process.on('SIGTERM', stop)
process.on('exit', stop)
server.on('exit', (code) => process.exit(code ?? 0))
