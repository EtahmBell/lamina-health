/// <reference types="vite/client" />

interface ImportMetaEnv {
  readonly VITE_API_BASE_URL?: string
  readonly VITE_SUPABASE_URL?: string
  readonly VITE_SUPABASE_ANON_KEY?: string
  readonly VITE_LAMINA_PRODUCT_MODE?: string
  /** Demo v2: the hosted synthetic demo build (per-visitor demo practices). */
  readonly VITE_LAMINA_DEMO_SESSIONS?: string
  /** Demo v2: where /classic sends visitors (the old demo, for two weeks). */
  readonly VITE_LAMINA_CLASSIC_URL?: string
}

interface ImportMeta {
  readonly env: ImportMetaEnv
}

/** The build's stylesheet, aliased in vite.config.ts by product mode (side-effect import only). */
declare module 'lamina:styles' {}
