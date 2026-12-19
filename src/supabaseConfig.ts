export const supabaseUrl = (import.meta.env.VITE_SUPABASE_URL as string | undefined)?.trim();
export const supabaseAnonKey = (import.meta.env.VITE_SUPABASE_ANON_KEY as string | undefined)?.trim();
export const supabaseConfigured = Boolean(supabaseUrl && supabaseAnonKey);
