/*
# Admin game management functions

1. Summary
- Adds two helper functions for the in-app admin panel to manage game rooms.

2. New Functions
- `list_all_games_admin()`: Returns every game room (id, room code, status, visibility,
  team size, creation time) plus a player count for each, newest first. Bypasses row
  level security so the admin panel can list ALL rooms, including in-progress ones
  that normal players cannot see.
- `delete_dormant_game(p_game_id uuid)`: Deletes a game room by id. Dependent player
  rows, cards, and move logs are removed automatically by the schema's cascading
  foreign keys.

3. Security
- Both functions run with owner rights (SECURITY DEFINER) so they can read all rooms
  regardless of row level security policies, with a pinned search path.
- Execute is granted to `authenticated` only (signed-in players), and explicitly
  revoked from the anonymous role and general public so only signed-in users can
  call them.

4. Notes
- Any signed-in user can call these functions by design (guest-play app has no
  separate admin role yet). If finer control is needed later, add a role check.
- Idempotent: CREATE OR REPLACE / GRANT are safe to re-run.
*/

CREATE OR REPLACE FUNCTION public.list_all_games_admin()
RETURNS TABLE (id uuid, room_code text, status text, is_public boolean, team_size int, created_at timestamptz, player_count bigint)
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

REVOKE EXECUTE ON FUNCTION public.list_all_games_admin() FROM PUBLIC, anon;
REVOKE EXECUTE ON FUNCTION public.delete_dormant_game(uuid) FROM PUBLIC, anon;

GRANT EXECUTE ON FUNCTION public.list_all_games_admin() TO authenticated;
GRANT EXECUTE ON FUNCTION public.delete_dormant_game(uuid) TO authenticated;
