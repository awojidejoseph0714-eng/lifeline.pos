export const supabaseUrl = (import.meta.env.VITE_SUPABASE_URL as string | undefined)?.trim();

// Accept either the classic anon key or the newer sb_publishable_ key.
export const supabaseAnonKey = (
  (import.meta.env.VITE_SUPABASE_ANON_KEY as string | undefined) ||
  (import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY as string | undefined)
)?.trim();

export const supabaseConfigured = Boolean(supabaseUrl && supabaseAnonKey);

// Sign-in gate. Off by default so the app opens straight into the counter.
// Set VITE_AUTH_ENABLED=true to require Supabase email/password login again.
export const authEnabled = import.meta.env.VITE_AUTH_ENABLED === 'true';
