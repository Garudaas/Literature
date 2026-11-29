import { createClient } from '@supabase/supabase-js';

const supabaseUrl = import.meta.env.VITE_SUPABASE_URL || '';
const supabaseAnonKey = import.meta.env.VITE_SUPABASE_ANON_KEY || '';

export const isSupabaseConfigured = Boolean(supabaseUrl && supabaseAnonKey);

export const supabase = createClient(supabaseUrl, supabaseAnonKey);

export async function ensureGuestSession(preferredName?: string) {
  const { data: sessionData } = await supabase.auth.getSession();
  let user = sessionData.session?.user ?? null;

  if (!user) {
    const { data, error } = await supabase.auth.signInAnonymously();
    if (error) throw error;
    user = data.user;
  }

  if (user) {
    const saved = localStorage.getItem('lit_guest_name');
    const username = preferredName?.trim() || saved || `Guest_${user.id.slice(0, 5)}`;
    localStorage.setItem('lit_guest_name', username);
    await supabase.from('player_profiles').upsert({ id: user.id, username });
    return { user, username };
  }
  return null;
}
