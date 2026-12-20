import { defineConfig, loadEnv } from 'vite'
import react from '@vitejs/plugin-react'

export default defineConfig(({ mode }) => {
  // Vite only exposes VITE_* variables to the browser by default. Vercel's
  // Supabase integration injects prefixed names (e.g. LIFELINE_POS_SUPABASE_*),
  // so map only the public URL/key here. Service-role, secret, JWT and database
  // values must never be exposed to the browser.
  const env = loadEnv(mode, process.cwd(), '')
  const supabaseUrl =
    env.LIFELINE_POS_NEW_PUBLIC_SUPABASE_URL ||
    env.LIFELINE_POS_SUPABASE_URL ||
    env.VITE_SUPABASE_URL ||
    env.NEXT_PUBLIC_SUPABASE_URL ||
    env.SUPABASE_URL ||
    ''
  const supabaseKey =
    env.LIFELINE_POS_NEW_PUBLIC_SUPABASE_PUBLISHABLE_KEY ||
    env.LIFELINE_POS_SUPABASE_ANON_KEY ||
    env.LIFELINE_POS_NEW_PUBLIC_SUPABASE_ANON_KEY ||
    env.VITE_SUPABASE_ANON_KEY ||
    env.VITE_SUPABASE_PUBLISHABLE_KEY ||
    env.NEXT_PUBLIC_SUPABASE_ANON_KEY ||
    env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY ||
    env.SUPABASE_ANON_KEY ||
    env.SUPABASE_PUBLISHABLE_KEY ||
    ''

  return {
    plugins: [react()],
    define: {
      'import.meta.env.VITE_SUPABASE_URL': JSON.stringify(supabaseUrl),
      'import.meta.env.VITE_SUPABASE_ANON_KEY': JSON.stringify(supabaseKey),
    },
    build: {
      rollupOptions: {
        output: {
          manualChunks: {
            react: ['react', 'react-dom'],
            supabase: ['@supabase/supabase-js'],
          },
          // Long-lived, immutable assets can be cached hard by the browser/CDN.
          entryFileNames: 'assets/[name]-[hash].js',
          chunkFileNames: 'assets/[name]-[hash].js',
        },
      },
    },
  }
})
