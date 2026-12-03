import { useEffect, useState } from 'react';
import { Ban, ShieldOff } from 'lucide-react';
import { supabase } from '../lib/supabase';

interface BlockedRow {
  id: string;
  blocked_id: string;
  username: string;
  user_id_handle: string | null;
}

interface BlockedUsersPanelProps {
  userId: string;
}

export function BlockedUsersPanel({ userId }: BlockedUsersPanelProps) {
  const [blocked, setBlocked] = useState<BlockedRow[]>([]);
  const [searchHandle, setSearchHandle] = useState('');
  const [msg, setMsg] = useState('');
  const [busy, setBusy] = useState(false);

  const loadBlocked = async () => {
    const { data: rows } = await supabase
      .from('blocked_users')
      .select('id, blocked_id')
      .eq('blocker_id', userId)
      .order('created_at', { ascending: false });

    if (!rows || rows.length === 0) {
      setBlocked([]);
      return;
    }

    const ids = rows.map((r) => r.blocked_id);
    const { data: profiles } = await supabase
      .from('player_profiles')
      .select('id, username, user_id_handle')
      .in('id', ids);

    const pMap = new Map((profiles || []).map((p) => [p.id, p]));
    setBlocked(
      rows.map((r) => ({
        id: r.id,
        blocked_id: r.blocked_id,
        username: pMap.get(r.blocked_id)?.username || 'Player',
        user_id_handle: pMap.get(r.blocked_id)?.user_id_handle || null,
      }))
    );
  };

  useEffect(() => {
    loadBlocked();
    const ch = supabase
      .channel(`blocked-${userId}`)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'blocked_users', filter: `blocker_id=eq.${userId}` }, loadBlocked)
      .subscribe();
    return () => {
      supabase.removeChannel(ch);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [userId]);

  const handleBlockByHandle = async () => {
    const handle = searchHandle.trim().replace(/^@+/, '').toLowerCase();
    if (!handle) return;
    setBusy(true);
    setMsg('');
    try {
      const { data: target } = await supabase
        .from('player_profiles')
        .select('id, username')
        .ilike('user_id_handle', handle)
        .maybeSingle();

      if (!target) {
        setMsg(`No player found with User ID @${handle}`);
        return;
      }
      if (target.id === userId) {
        setMsg('You cannot block yourself.');
        return;
      }
      const { error } = await supabase
        .from('blocked_users')
        .upsert({ blocker_id: userId, blocked_id: target.id }, { onConflict: 'blocker_id,blocked_id' });
      if (error) throw error;

      await Promise.all([
        supabase
          .from('friendships')
          .delete()
          .or(`and(user_id.eq.${userId},friend_id.eq.${target.id}),and(user_id.eq.${target.id},friend_id.eq.${userId})`),
        supabase
          .from('friend_requests')
          .delete()
          .or(`and(from_user_id.eq.${userId},to_user_id.eq.${target.id}),and(from_user_id.eq.${target.id},to_user_id.eq.${userId})`),
      ]);

      setSearchHandle('');
      setMsg(`Blocked @${handle}.`);
      await loadBlocked();
    } catch (err: unknown) {
      setMsg(err instanceof Error ? err.message : 'Could not block user.');
    } finally {
      setBusy(false);
    }
  };

  const handleUnblock = async (rowId: string) => {
    setBusy(true);
    await supabase.from('blocked_users').delete().eq('id', rowId);
    await loadBlocked();
    setBusy(false);
  };

  return (
    <div className="bg-slate-900 border border-slate-800 rounded-2xl p-5 space-y-3">
      <div className="flex items-center gap-2 text-sm font-bold text-rose-300">
        <Ban className="w-4 h-4" />
        Blocked Users ({blocked.length})
      </div>

      <div className="flex gap-2">
        <input
          value={searchHandle}
          onChange={(e) => setSearchHandle(e.target.value)}
          onKeyDown={(e) => e.key === 'Enter' && handleBlockByHandle()}
          placeholder="Block player by User ID"
          className="flex-1 bg-slate-800 border border-slate-700 rounded-xl px-3 py-1.5 text-xs text-white"
        />
        <button
          disabled={busy || !searchHandle.trim()}
          onClick={handleBlockByHandle}
          className="px-3 py-1.5 rounded-xl text-xs font-bold bg-rose-600/30 hover:bg-rose-600/50 text-rose-200 border border-rose-500/40 disabled:opacity-40"
        >
          Block
        </button>
      </div>

      {msg && <div className="text-[11px] text-amber-300">{msg}</div>}

      {blocked.length === 0 ? (
        <div className="text-xs text-slate-500 py-2 text-center border border-dashed border-slate-800 rounded-xl">
          No blocked users.
        </div>
      ) : (
        <div className="space-y-1.5 max-h-44 overflow-y-auto">
          {blocked.map((b) => (
            <div key={b.id} className="flex items-center justify-between gap-2 rounded-xl bg-slate-800/60 border border-slate-800 px-3 py-2 text-xs">
              <div className="truncate">
                <span className="font-bold text-white">{b.username}</span>
                {b.user_id_handle && <span className="text-slate-400 ml-1">@{b.user_id_handle}</span>}
              </div>
              <button
                disabled={busy}
                onClick={() => handleUnblock(b.id)}
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-[11px] font-bold bg-slate-700 hover:bg-slate-600 text-emerald-300"
              >
                <ShieldOff className="w-3 h-3" />
                Unblock
              </button>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
