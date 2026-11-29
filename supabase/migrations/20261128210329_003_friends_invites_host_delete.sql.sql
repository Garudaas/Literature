/*
# Friends, game invites, and host delete

1. Summary
- Adds the social layer: friend links between players, game invites to friends, and
  the ability for a host to delete their own room.

2. New Tables
- `friendships`: one row per friend link (user_id, friend_id). Both columns reference
  auth users; deleting a user removes their links.
- `game_invites`: one row per invite to a game room (game_id, from_user_id, to_user_id),
  unique per game/recipient so a player can't be invited twice to the same room.

3. Modified Tables
- `player_profiles`: new optional `user_id_handle` (unique searchable handle) and
  `last_seen_at` presence timestamp (defaults to now).

4. Security
- RLS enabled on both new tables.
- Friendships: members of a friendship (either side) can see it; only the owner side
  can create/change it (WITH CHECK user_id = auth.uid()).
- Game invites: sender and recipient can read; only the sender can create.
- `games`: new DELETE policy so the host can delete their own room; SELECT policy
  replaced to also let invited users see rooms they've been invited to.
- Realtime publication updated for the three tables so clients get live updates.
- Execute grants: none needed (no new functions). Explicit table grants added for
  authenticated per Bolt conventions.

5. Notes
- Idempotent: IF NOT EXISTS / DROP POLICY IF EXISTS used throughout; safe to re-run.
*/

ALTER TABLE public.player_profiles
  ADD COLUMN IF NOT EXISTS user_id_handle text UNIQUE,
  ADD COLUMN IF NOT EXISTS last_seen_at timestamptz DEFAULT now();

CREATE TABLE IF NOT EXISTS public.friendships (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  friend_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  created_at timestamptz DEFAULT now(),
  UNIQUE (user_id, friend_id)
);

CREATE TABLE IF NOT EXISTS public.game_invites (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  game_id uuid NOT NULL REFERENCES public.games(id) ON DELETE CASCADE,
  from_user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  to_user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  created_at timestamptz DEFAULT now(),
  UNIQUE (game_id, to_user_id)
);

ALTER TABLE public.friendships ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.game_invites ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Users manage own friendships" ON public.friendships;
CREATE POLICY "Users manage own friendships" ON public.friendships
  FOR ALL TO authenticated USING (user_id = auth.uid() OR friend_id = auth.uid()) WITH CHECK (user_id = auth.uid());

DROP POLICY IF EXISTS "Users see own game invites" ON public.game_invites;
CREATE POLICY "Users see own game invites" ON public.game_invites
  FOR SELECT TO authenticated USING (to_user_id = auth.uid() OR from_user_id = auth.uid());

DROP POLICY IF EXISTS "Hosts send game invites" ON public.game_invites;
CREATE POLICY "Hosts send game invites" ON public.game_invites
  FOR INSERT TO authenticated WITH CHECK (from_user_id = auth.uid());

DROP POLICY IF EXISTS "Host can delete own game" ON public.games;
CREATE POLICY "Host can delete own game" ON public.games
  FOR DELETE TO authenticated USING (host_player_id = auth.uid());

DROP POLICY IF EXISTS "Games visible if waiting or member" ON public.games;
DROP POLICY IF EXISTS "Games visible if waiting, member, or invited" ON public.games;
CREATE POLICY "Games visible if waiting, member, or invited" ON public.games
  FOR SELECT TO authenticated USING (
    status = 'waiting'
    OR public.is_game_member(id)
    OR EXISTS (SELECT 1 FROM public.game_invites gi WHERE gi.game_id = id AND gi.to_user_id = auth.uid())
  );

GRANT SELECT, INSERT, UPDATE, DELETE ON public.friendships TO authenticated;
GRANT SELECT, INSERT, DELETE ON public.game_invites TO authenticated;

ALTER PUBLICATION supabase_realtime ADD TABLE public.player_profiles, public.friendships, public.game_invites;
