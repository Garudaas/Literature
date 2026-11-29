import { useEffect, useState } from 'react';
import { supabase } from '../lib/supabase';

interface InviteFriendsRowProps {
  gameId: string;
  userId: string;
}

interface FriendOption {
  friend_id: string;
  username: string;
  user_id_handle: string | null;
}

export function InviteFriendsRow({ gameId, userId }: InviteFriendsRowProps) {
  const [friends, setFriends] = useState<FriendOption[]>([]);
  const [invitedIds, setInvitedIds] = useState<Set<string>>(new Set());
  const [busyId, setBusyId] = useState<string | null>(null);

  const load = async () => {
    const { data: links } = await supabase
      .from('friendships')
      .select('user_id, friend_id')
      .or(`user_id.eq.${userId},friend_id.eq.${userId}`);
    if (!links || links.length === 0) {
      setFriends([]);
      return;
    }
    const otherIds = links.map((l) => (l.user_id === userId ? l.friend_id : l.user_id)).filter((id) => id !== userId);
    const { data: profiles } = await supabase
      .from('player_profiles')
      .select('id, username, user_id_handle')
      .in('id', otherIds);
    setFriends(profiles || []);

    const { data: invites } = await supabase.from('game_invites').select('to_user_id').eq('game_id', gameId);
    if (invites) setInvitedIds(new Set(invites.map((i) => i.to_user_id)));
  };

  useEffect(() => {
    load();
    const ch = supabase
      .channel(`invites-row-${gameId}`)
      .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'game_invites', filter: `game_id=eq.${gameId}` }, load)
      .subscribe();
    return () => { supabase.removeChannel(ch); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [gameId, userId]);

  const invite = async (friendId: string) => {
    setBusyId(friendId);
    try {
      await supabase.from('game_invites').insert({ game_id: gameId, from_user_id: userId, to_user_id: friendId });
      setInvitedIds((prev) => new Set(prev).add(friendId));
    } finally {
      setBusyId(null);
    }
  };

  if (friends.length === 0) return null;

  return (
    <div className="bg-slate-900 border border-slate-800 rounded-2xl p-4 space-y-2">
      <h3 className="text-sm font-bold text-white">Invite Friends to This Room</h3>
      <div className="flex flex-wrap gap-2">
        {friends.map((f) => {
          const invited = invitedIds.has(f.friend_id);
          return (
            <button
              key={f.friend_id}
              disabled={invited || busyId === f.friend_id}
              onClick={() => invite(f.friend_id)}
              className={`px-3 py-1.5 rounded-lg text-xs font-semibold border transition ${
                invited
                  ? 'bg-emerald-500/15 border-emerald-500/40 text-emerald-300 cursor-default'
                  : 'bg-slate-800 hover:bg-slate-700 border-slate-700 text-slate-200'
              }`}
            >
              {invited ? `✓ ${f.username} invited` : `Invite ${f.username}`}
            </button>
          );
        })}
      </div>
    </div>
  );
}
