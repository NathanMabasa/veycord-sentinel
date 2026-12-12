import { defineConfig, mergeConfig, type ConfigEnv } from 'vite'
import baseConfig from './vite.config'

// The default dev config forces the private application flavour so a shell or .env flag can never turn it into
// the public site. Running the public site locally is an explicit choice of this file (npm run dev:public).
export default defineConfig((env: ConfigEnv) => mergeConfig(baseConfig(env), {
  define: { 'import.meta.env.VITE_PUBLIC_DEMO': JSON.stringify('true') },
}))
