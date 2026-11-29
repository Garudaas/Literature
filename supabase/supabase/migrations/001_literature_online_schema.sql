-- Phase 2: Literature Online Multiplayer Schema (Anonymous Guest Auth + Non-Recursive RLS)
CREATE EXTENSION IF NOT EXISTS "pgcrypto";

-- 1. Player Profiles (Guest & Authenticated)
CREATE TABLE IF NOT EXISTS public.player_profiles (
  id uuid PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  username text NOT NULL,
  created_at timestamptz DEFAULT now()
);

-- 2. Games / Rooms
CREATE TABLE IF NOT EXISTS public.games (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  room_code text UNIQUE NOT NULL,
  is_public boolean NOT NULL DEFAULT true,
  team_size int NOT NULL DEFAULT 3 CHECK (team_size IN (3, 4)),
  status text NOT NULL DEFAULT 'waiting' CHECK (status IN ('waiting', 'in_progress', 'completed')),
  host_player_id uuid NOT NULL REFERENCES auth.users(id),
  current_turn_player_id uuid REFERENCES auth.users(id),
  pending_call jsonb,
  active_collection jsonb,
  claimed_sets jsonb NOT NULL DEFAULT '{}'::jsonb,
  winner_team text,
  created_at timestamptz DEFAULT now()
);

-- 3. Game Players (team starts NULL so host/players choose explicitly in Waiting Room)
CREATE TABLE IF NOT EXISTS public.game_players (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  game_id uuid NOT NULL REFERENCES public.games(id) ON DELETE CASCADE,
  player_id uuid NOT NULL REFERENCES auth.users(id),
  display_name text NOT NULL,
  team text CHECK (team IN ('A', 'B')),
  is_ready boolean NOT NULL DEFAULT false,
  is_ai boolean NOT NULL DEFAULT false,
  seat_position int,
  joined_at timestamptz DEFAULT now(),
  UNIQUE (game_id, player_id, display_name)
);

-- 4. Game Cards
CREATE TABLE IF NOT EXISTS public.game_cards (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  game_id uuid NOT NULL REFERENCES public.games(id) ON DELETE CASCADE,
  player_id uuid REFERENCES auth.users(id),
  owner_seat_id uuid REFERENCES public.game_players(id) ON DELETE CASCADE,
  suit text NOT NULL,
  rank text NOT NULL,
  set_key text NOT NULL,
  is_on_table boolean NOT NULL DEFAULT false,
  claimed_by_team text
);

-- 5. Game Moves Log
CREATE TABLE IF NOT EXISTS public.game_moves (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  game_id uuid NOT NULL REFERENCES public.games(id) ON DELETE CASCADE,
  message text NOT NULL,
  tone text NOT NULL DEFAULT 'neutral',
  created_at timestamptz DEFAULT now()
);

-- Indexes for fast Realtime & queries
CREATE INDEX IF NOT EXISTS idx_game_players_game ON public.game_players(game_id);
CREATE INDEX IF NOT EXISTS idx_game_cards_game ON public.game_cards(game_id);
CREATE INDEX IF NOT EXISTS idx_game_moves_game ON public.game_moves(game_id);

-- Non-Recursive RLS Helper
CREATE OR REPLACE FUNCTION public.is_game_member(p_game_id uuid)
RETURNS boolean
LANGUAGE sql
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.game_players
    WHERE game_id = p_game_id AND player_id = auth.uid()
  );
$$;

ALTER TABLE public.player_profiles ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.games ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.game_players ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.game_cards ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.game_moves ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Profiles readable by authenticated" ON public.player_profiles
  FOR SELECT TO authenticated USING (true);
CREATE POLICY "Users manage own profile" ON public.player_profiles
  FOR ALL TO authenticated USING (id = auth.uid()) WITH CHECK (id = auth.uid());

CREATE POLICY "Games visible if waiting or member" ON public.games
  FOR SELECT TO authenticated USING (status = 'waiting' OR public.is_game_member(id));
CREATE POLICY "Authenticated can create games" ON public.games
  FOR INSERT TO authenticated WITH CHECK (host_player_id = auth.uid());
CREATE POLICY "Members can update game state" ON public.games
  FOR UPDATE TO authenticated USING (public.is_game_member(id) OR host_player_id = auth.uid());

CREATE POLICY "Players visible in waiting or same game" ON public.game_players
  FOR SELECT TO authenticated USING (
    EXISTS (SELECT 1 FROM public.games g WHERE g.id = game_id AND g.status = 'waiting')
    OR public.is_game_member(game_id)
  );
CREATE POLICY "Join game" ON public.game_players
  FOR INSERT TO authenticated WITH CHECK (player_id = auth.uid() OR EXISTS (SELECT 1 FROM public.games g WHERE g.id = game_id AND g.host_player_id = auth.uid()));
CREATE POLICY "Update own player or host AI" ON public.game_players
  FOR UPDATE TO authenticated USING (player_id = auth.uid() OR EXISTS (SELECT 1 FROM public.games g WHERE g.id = game_id AND g.host_player_id = auth.uid()));
CREATE POLICY "Leave game" ON public.game_players
  FOR DELETE TO authenticated USING (player_id = auth.uid() OR EXISTS (SELECT 1 FROM public.games g WHERE g.id = game_id AND g.host_player_id = auth.uid()));

CREATE POLICY "Cards readable by game members" ON public.game_cards
  FOR SELECT TO authenticated USING (public.is_game_member(game_id));
CREATE POLICY "Cards modifiable by game members" ON public.game_cards
  FOR ALL TO authenticated USING (public.is_game_member(game_id)) WITH CHECK (public.is_game_member(game_id));

CREATE POLICY "Moves readable by game members" ON public.game_moves
  FOR SELECT TO authenticated USING (public.is_game_member(game_id));
CREATE POLICY "Moves insertable by game members" ON public.game_moves
  FOR INSERT TO authenticated WITH CHECK (public.is_game_member(game_id));

-- Enable Realtime
ALTER PUBLICATION supabase_realtime ADD TABLE public.games, public.game_players, public.game_cards, public.game_moves;


-- Admin helper functions for clearing dormant rooms
CREATE OR REPLACE FUNCTION public.list_all_games_admin()
RETURNS TABLE (
  id uuid,
  room_code text,
  status text,
  is_public boolean,
  team_size int,
  created_at timestamptz,
  player_count bigint
)
LANGUAGE sql
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT g.id, g.room_code, g.status, g.is_public, g.team_size, g.created_at,
         (SELECT count(*) FROM public.game_players gp WHERE gp.game_id = g.id) AS player_count
  FROM public.games g
  ORDER BY g.created_at DESC;
$$;

CREATE OR REPLACE FUNCTION public.delete_dormant_game(p_game_id uuid)
RETURNS void
LANGUAGE sql
SECURITY DEFINER
SET search_path = public
AS $$
  DELETE FROM public.games WHERE id = p_game_id;
$$;

GRANT EXECUTE ON FUNCTION public.list_all_games_admin() TO authenticated;
GRANT EXECUTE ON FUNCTION public.delete_dormant_game(uuid) TO authenticated;
