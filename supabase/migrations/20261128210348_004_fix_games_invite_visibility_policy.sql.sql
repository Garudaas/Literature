/*
# Fix "invited users can see games" policy predicate

1. Summary
- Corrects the games SELECT policy added in the previous migration. The invite
  existence check referenced the unqualified column `id`, which Postgres resolved to
  the invite table's own id instead of the outer games.id — making the condition
  `gi.game_id = gi.id` (a row compared to itself), so invited users could never see
  their invited rooms. The fix qualifies the outer column explicitly.

2. Modified Tables
- `games`: SELECT policy "Games visible if waiting, member, or invited" rewritten with
  the same intended logic, using the correct join predicate.

3. Security
- No grant or role changes; the policy remains scoped TO authenticated.

4. Notes
- Idempotent via DROP POLICY IF EXISTS before CREATE.
*/

DROP POLICY IF EXISTS "Games visible if waiting, member, or invited" ON public.games;
CREATE POLICY "Games visible if waiting, member, or invited" ON public.games
  FOR SELECT TO authenticated USING (
    status = 'waiting'
    OR public.is_game_member(id)
    OR EXISTS (
      SELECT 1 FROM public.game_invites gi
      WHERE gi.game_id = games.id AND gi.to_user_id = auth.uid()
    )
  );
