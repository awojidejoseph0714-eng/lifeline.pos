export const supabaseUrl = (import.meta.env.VITE_SUPABASE_URL as string | undefined)?.trim();

// Accept either the classic anon key or the newer sb_publishable_ key.
export const supabaseAnonKey = (
  (import.meta.env.VITE_SUPABASE_ANON_KEY as string | undefined) ||
  (import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY as string | undefined)
)?.trim();

export const supabaseConfigured = Boolean(supabaseUrl && supabaseAnonKey);
