import type { SupabaseClient } from '@supabase/supabase-js';
import { supabaseUrl, supabaseAnonKey, supabaseConfigured, authEnabled } from './supabaseConfig';

export { supabaseConfigured, authEnabled };

let clientPromise: Promise<SupabaseClient | null> | null = null;
let client: SupabaseClient | null = null;

/**
 * Lazily load the Supabase SDK only when auth/sync is actually needed.
 * This keeps the library out of the initial app bundle so first paint is fast.
 */
export async function getSupabase(): Promise<SupabaseClient | null> {
  if (!supabaseConfigured) return null;
  if (client) return client;
  if (!clientPromise) {
    clientPromise = import('@supabase/supabase-js').then(({ createClient }) => {
      client = createClient(supabaseUrl as string, supabaseAnonKey as string, {
        auth: {
          persistSession: true,
          autoRefreshToken: true,
          detectSessionInUrl: true,
        },
      });
      return client;
    });
  }
  return clientPromise;
}
