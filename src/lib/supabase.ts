import { createClient } from '@supabase/supabase-js';

const supabaseUrl = import.meta.env.VITE_SUPABASE_URL || '';
const supabaseAnonKey = import.meta.env.VITE_SUPABASE_ANON_KEY || '';

export const isSupabaseConfigured = Boolean(supabaseUrl && supabaseAnonKey);

export const supabase = createClient(supabaseUrl || 'http://localhost:54321', supabaseAnonKey || 'placeholder-anon-key', {
  auth: {
    persistSession: true,
    autoRefreshToken: true,
    detectSessionInUrl: false,
  },
});

// User ID + password auth, mapped internally to <userid>@literature.local
const EMAIL_DOMAIN = 'literature.local';

export function userIdToEmail(userHandle: string): string {
  return `${userHandle.trim().toLowerCase()}@${EMAIL_DOMAIN}`;
}

export function emailToUserId(email: string): string {
  return email.endsWith(`@${EMAIL_DOMAIN}`) ? email.slice(0, -EMAIL_DOMAIN.length - 1) : email;
}

export interface AuthResult {
  user: { id: string };
  userHandle: string;
}

export async function signUpWithUserId(userHandle: string, password: string, displayName: string): Promise<AuthResult> {
  const handle = userHandle.trim().toLowerCase();
  const email = userIdToEmail(handle);
  const { data, error } = await supabase.auth.signUp({ email, password });
  if (error) throw error;
  if (!data.user) throw new Error('Sign-up failed. That User ID may already be taken.');

  await supabase.from('player_profiles').upsert({
    id: data.user.id,
    username: displayName.trim() || handle,
    user_id_handle: handle,
    last_seen_at: new Date().toISOString(),
  });

  return { user: { id: data.user.id }, userHandle: handle };
}

export async function signInWithUserId(userHandle: string, password: string): Promise<AuthResult> {
  const handle = userHandle.trim().toLowerCase();
  const { data, error } = await supabase.auth.signInWithPassword({
    email: userIdToEmail(handle),
    password,
  });
  if (error) throw error;
  if (!data.user) throw new Error('Login failed.');

  await supabase.from('player_profiles').upsert({
    id: data.user.id,
    username: handle,
    user_id_handle: handle,
    last_seen_at: new Date().toISOString(),
  });

  return { user: { id: data.user.id }, userHandle: handle };
}

export async function logOff() {
  await supabase.auth.signOut();
  localStorage.removeItem('lit_guest_name');
}

export async function getStoredSession() {
  const { data } = await supabase.auth.getSession();
  if (!data.session?.user) return null;
  const user = data.session.user;
  const { data: profile } = await supabase
    .from('player_profiles')
    .select('username, user_id_handle')
    .eq('id', user.id)
    .maybeSingle();
  return {
    user: { id: user.id },
    userHandle: profile?.user_id_handle || emailToUserId(user.email || ''),
    username: profile?.username || 'Player',
  };
}

// Legacy guest session kept for compatibility with existing flows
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

export async function touchLastSeen(userId: string) {
  await supabase.from('player_profiles').update({ last_seen_at: new Date().toISOString() }).eq('id', userId);
}
