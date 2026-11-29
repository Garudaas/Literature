import { useEffect, useState } from 'react';
import { supabase } from '../lib/supabase';

export interface FriendSummary {
  friend_id: string;
  username: string;
  user_id_handle: string | null;
  online: boolean;
  last_seen_at: string | null;
}

interface FriendsPanelProps {
  userId: string;
  refreshKey: number;
}

const ONLINE_WINDOW_MS = 90 * 1000;

export function FriendsPanel({ userId, refreshKey }: FriendsPanelProps) {
  const [friends, setFriends] = useState<FriendSummary[]>([]);
  const [searchHandle, setSearchHandle] = useState('');
  const [searchResult, setSearchResult] = useState<{ id: string; username: string; user_id_handle: string | null } | null>(null);
  const [searchMsg, setSearchMsg] = useState('');
  const [busy, setBusy] = useState(false);

  const loadFriends = async () => {
    const { data: links } = await supabase
      .from('friendships')
      .select('user_id, friend_id')
      .or(`user_id.eq.${userId},friend_id.eq.${userId}`);
    if (!links) return;

    const otherIds = links.map((l) => (l.user_id === userId ? l.friend_id : l.user_id)).filter((id) => id !== userId);
    if (otherIds.length === 0) {
      setFriends([]);
      return;
    }

    const { data: profiles } = await supabase
      .from('player_profiles')
      .select('id, username, user_id_handle, last_seen_at')
      .in('id', otherIds);
    if (!profiles) return;

    const now = Date.now();
    setFriends(
      profiles.map((p) => ({
        friend_id: p.id,
        username: p.username,
        user_id_handle: p.user_id_handle,
        online: p.last_seen_at ? now - new Date(p.last_seen_at).getTime() < ONLINE_WINDOW_MS : false,
      }))
    );
  };

  useEffect(() => {
    loadFriends();
    const iv = window.setInterval(loadFriends, 30_000);
    const ch = supabase
      .channel(`friends-${userId}`)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'friendships' }, loadFriends)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'player_profiles' }, loadFriends)
      .subscribe();
    return () => {
      window.clearInterval(iv);
      supabase.removeChannel(ch);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [userId, refreshKey]);

  const handleSearch = async () => {
    setSearchMsg('');
    setSearchResult(null);
    const handle = searchHandle.trim().toLowerCase();
    if (!handle) return;
    if (handle === friends.find((f) => f.friend_id === userId)?.user_id_handle) {
      setSearchMsg("That's you!");
      return;
    }
    setBusy(true);
    try {
      const { data, error } = await supabase
        .from('player_profiles')
        .select('id, username, user_id_handle')
        .eq('user_id_handle', handle)
        .maybeSingle();
      if (error || !data) {
        setSearchMsg(`No player found with User ID "${handle}".`);
        return;
      }
      if (data.id === userId) {
        setSearchMsg("That's you!");
        return;
      }
      if (friends.some((f) => f.friend_id === data.id)) {
        setSearchMsg(`${data.username} is already your friend.`);
        return;
      }
      setSearchResult(data);
    } finally {
      setBusy(false);
    }
  };

  const handleAddFriend = async () => {
    if (!searchResult) return;
    setBusy(true);
    try {
      await supabase.from('friendships').insert({ user_id: userId, friend_id: searchResult.id });
      setSearchMsg(`Added ${searchResult.username} as a friend.`);
      setSearchResult(null);
      setSearchHandle('');
      loadFriends();
    } catch (err: unknown) {
      setSearchMsg(err instanceof Error ? err.message : 'Could not add friend.');
    } finally {
      setBusy(false);
    }
  };

  const onlineFriends = friends.filter((f) => f.online);
  const offlineFriends = friends.filter((f) => !f.online);

  return (
    <div className="bg-slate-900 border border-slate-800 rounded-2xl p-5 space-y-4">
      <h3 className="text-base font-bold text-white">Friends ({friends.length})</h3>

      <div className="flex gap-2">
        <input
          value={searchHandle}
          onChange={(e) => setSearchHandle(e.target.value.toLowerCase())}
          onKeyDown={(e) => e.key === 'Enter' && handleSearch()}
          placeholder="Search by User ID"
          className="flex-1 bg-slate-800 border border-slate-700 rounded-xl px-3 py-2 text-sm text-white focus:outline-none focus:ring-2 focus:ring-teal-500"
        />
        <button
          disabled={busy || !searchHandle.trim()}
          onClick={handleSearch}
          className="px-4 py-2 rounded-xl font-bold text-xs bg-teal-600 hover:bg-teal-500 text-white disabled:opacity-40"
        >
          Find
        </button>
      </div>

      {searchMsg && <div className="text-xs text-slate-300 bg-slate-800/60 border border-slate-700 rounded-xl px-3 py-2">{searchMsg}</div>}

      {searchResult && (
        <div className="flex items-center justify-between bg-teal-500/10 border border-teal-500/40 rounded-xl px-3 py-2">
          <div className="text-xs">
            <span className="font-bold text-white">{searchResult.username}</span>
            <span className="ml-2 text-slate-400">@{searchResult.user_id_handle}</span>
          </div>
          <button
            disabled={busy}
            onClick={handleAddFriend}
            className="px-3 py-1 rounded-lg text-xs font-bold bg-teal-600 hover:bg-teal-500 text-white"
          >
            Add Friend
          </button>
        </div>
      )}

      <div className="space-y-3">
        {friends.length === 0 && (
          <div className="text-xs text-slate-500 py-3 text-center border border-dashed border-slate-800 rounded-xl">
            No friends yet. Search a User ID above to add one.
          </div>
        )}
        {onlineFriends.length > 0 && (
          <div className="space-y-1.5">
            <div className="text-[11px] font-bold uppercase tracking-wider text-emerald-400">Online ({onlineFriends.length})</div>
            {onlineFriends.map((f) => (
              <div key={f.friend_id} className="flex items-center gap-2 bg-slate-800/70 border border-emerald-500/20 rounded-xl px-3 py-2">
                <span className="w-2 h-2 rounded-full bg-emerald-400 flex-shrink-0" />
                <div className="flex-1 min-w-0">
                  <div className="text-sm font-semibold text-white truncate">{f.username}</div>
                  {f.user_id_handle && <div className="text-[10px] text-slate-500">@{f.user_id_handle}</div>}
                </div>
              </div>
            ))}
          </div>
        )}
        {offlineFriends.length > 0 && (
          <div className="space-y-1.5">
            <div className="text-[11px] font-bold uppercase tracking-wider text-slate-500">Offline ({offlineFriends.length})</div>
            {offlineFriends.map((f) => (
              <div key={f.friend_id} className="flex items-center gap-2 bg-slate-800/40 border border-slate-700/50 rounded-xl px-3 py-2 opacity-70">
                <span className="w-2 h-2 rounded-full bg-slate-600 flex-shrink-0" />
                <div className="flex-1 min-w-0">
                  <div className="text-sm font-semibold text-slate-300 truncate">{f.username}</div>
                  {f.user_id_handle && <div className="text-[10px] text-slate-500">@{f.user_id_handle}</div>}
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
