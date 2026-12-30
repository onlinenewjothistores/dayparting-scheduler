import tailwindcss from '@tailwindcss/vite'
import react from '@vitejs/plugin-react'
import { defineConfig, loadEnv } from 'vite'
import { secretSettings } from './build-guard.ts'

export default defineConfig(({ mode }) => {
  // Everything named VITE_* ends up in the public website files.
  const bad = secretSettings(loadEnv(mode, process.cwd(), 'VITE_'))
  if (bad.length)
    throw new Error(`A SECRET Supabase key is set in ${bad.join(', ')}. Use the publishable key, and replace the secret key in Supabase.`)
  return { plugins: [react(), tailwindcss()] }
})
