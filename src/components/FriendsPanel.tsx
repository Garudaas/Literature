import { useEffect, useState } from 'react';
import { Check, UserMinus, UserPlus, Users, X } from 'lucide-react';
import { supabase } from '../lib/supabase';

export type FriendLiveStatus = 'online' | 'waiting' | 'playing' | 'offline';

export interface FriendSummary {
  friend_id: string;
  username: string;
  user_id_handle: string | null;
  location: string | null;
  status: FriendLiveStatus;
  room_code: string | null;
}

interface OnlineUserRow {
  id: string;
  username: string;
  user_id_handle: string | null;
  location: string | null;
}

interface IncomingRequest {
  id: string;
  from_user_id: string;
  username: string;
  user_id_handle: string | null;
}

interface FriendsPanelProps {
  userId: string;
  refreshKey: number;
}

const ONLINE_WINDOW_MS = 90 * 1000;

export function FriendsPanel({ userId, refreshKey }: FriendsPanelProps) {
  const [friends, setFriends] = useState<FriendSummary[]>([]);
  const [onlineUsers, setOnlineUsers] = useState<OnlineUserRow[]>([]);
  const [incomingRequests, setIncomingRequests] = useState<IncomingRequest[]>([]);
  const [sentRequestToIds, setSentRequestToIds] = useState<Set<string>>(new Set());
  const [iBlockedIds, setIBlockedIds] = useState<Set<string>>(new Set());
  const [blockedMeIds, setBlockedMeIds] = useState<Set<string>>(new Set());
  const [searchHandle, setSearchHandle] = useState('');
  const [searchResult, setSearchResult] = useState<OnlineUserRow | null>(null);
  const [searchMsg, setSearchMsg] = useState('');
  const [busy, setBusy] = useState(false);

  const loadAll = async () => {
    const cutoffIso = new Date(Date.now() - ONLINE_WINDOW_MS).toISOString();

    const [{ data: links }, { data: reqs }, { data: onlineProfiles }, { data: blockRows }] = await Promise.all([
      supabase
        .from('friendships')
        .select('user_id, friend_id')
        .or(`user_id.eq.${userId},friend_id.eq.${userId}`),
      supabase
        .from('friend_requests')
        .select('id, from_user_id, to_user_id, status')
        .eq('status', 'pending')
        .or(`from_user_id.eq.${userId},to_user_id.eq.${userId}`),
      supabase
        .from('player_profiles')
        .select('id, username, user_id_handle, location, last_seen_at')
        .gte('last_seen_at', cutoffIso)
        .neq('id', userId)
        .order('username'),
      supabase
        .from('blocked_users')
        .select('blocker_id, blocked_id')
        .or(`blocker_id.eq.${userId},blocked_id.eq.${userId}`),
    ]);

    const myBlocked = new Set<string>();
    const blockedByOthers = new Set<string>();
    (blockRows || []).forEach((b) => {
      if (b.blocker_id === userId) myBlocked.add(b.blocked_id);
      if (b.blocked_id === userId) blockedByOthers.add(b.blocker_id);
    });
    setIBlockedIds(myBlocked);
    setBlockedMeIds(blockedByOthers);

    const friendIds = new Set(
      (links || [])
        .map((l) => (l.user_id === userId ? l.friend_id : l.user_id))
        .filter((id) => id !== userId && !myBlocked.has(id) && !blockedByOthers.has(id))
    );

    const pendingIn = (reqs || []).filter((r) => r.to_user_id === userId && !myBlocked.has(r.from_user_id) && !blockedByOthers.has(r.from_user_id));
    const pendingOut = new Set((reqs || []).filter((r) => r.from_user_id === userId).map((r) => r.to_user_id));
    setSentRequestToIds(pendingOut);

    if (pendingIn.length > 0) {
      const inIds = pendingIn.map((r) => r.from_user_id);
      const { data: inProfs } = await supabase
        .from('player_profiles')
        .select('id, username, user_id_handle')
        .in('id', inIds);
      const byId = new Map((inProfs || []).map((p) => [p.id, p]));
      setIncomingRequests(
        pendingIn.map((r) => {
          const p = byId.get(r.from_user_id);
          return {
            id: r.id,
            from_user_id: r.from_user_id,
            username: p?.username || 'Player',
            user_id_handle: p?.user_id_handle || null,
          };
        })
      );
    } else {
      setIncomingRequests([]);
    }

    // Hide users who blocked me from Online Users, while keeping users I blocked visible
    setOnlineUsers(
      (onlineProfiles || [])
        .filter((p) => !blockedByOthers.has(p.id))
        .map((p) => ({
          id: p.id,
          username: p.username,
          user_id_handle: p.user_id_handle,
          location: p.location,
        }))
    );

    const fIds = Array.from(friendIds);
    if (fIds.length === 0) {
      setFriends([]);
      return;
    }

    const [{ data: fProfiles }, { data: seatRows }] = await Promise.all([
      supabase
        .from('player_profiles')
        .select('id, username, user_id_handle, location, last_seen_at')
        .in('id', fIds),
      supabase
        .from('game_players')
        .select('player_id, game_id')
        .in('player_id', fIds)
        .eq('is_ai', false),
    ]);

    const seatGameIds = Array.from(new Set((seatRows || []).map((s) => s.game_id)));
    const { data: seatGames } = seatGameIds.length
      ? await supabase.from('games').select('id, room_code, status, claimed_sets').in('id', seatGameIds)
      : { data: [] };
    const gameById = new Map((seatGames || []).map((g) => [g.id, g]));

    const roomByFriend = new Map<string, { status: 'waiting' | 'playing'; room_code: string }>();
    (seatRows || []).forEach((row) => {
      const g = gameById.get(row.game_id);
      if (!g) return;
      const done = g.status === 'completed' || g.status === 'finished' || Object.keys(g.claimed_sets || {}).length >= 8;
      if (done) return;
      if (g.status === 'in_progress') {
        roomByFriend.set(row.player_id, { status: 'playing', room_code: g.room_code });
      } else if (g.status === 'waiting' && !roomByFriend.has(row.player_id)) {
        roomByFriend.set(row.player_id, { status: 'waiting', room_code: g.room_code });
      }
    });

    const now = Date.now();
    const summaries: FriendSummary[] = (fProfiles || []).map((p) => {
      const isOnline = p.last_seen_at ? now - new Date(p.last_seen_at).getTime() < ONLINE_WINDOW_MS : false;
      const room = roomByFriend.get(p.id);
      let status: FriendLiveStatus = 'offline';
      if (room?.status === 'playing' && isOnline) status = 'playing';
      else if (room?.status === 'waiting' && isOnline) status = 'waiting';
      else if (isOnline) status = 'online';

      return {
        friend_id: p.id,
        username: p.username,
        user_id_handle: p.user_id_handle,
        location: p.location,
        status,
        room_code: status === 'waiting' || status === 'playing' ? room?.room_code || null : null,
      };
    });

    const order: Record<FriendLiveStatus, number> = { playing: 0, waiting: 1, online: 2, offline: 3 };
    summaries.sort((a, b) => order[a.status] - order[b.status] || a.username.localeCompare(b.username));
    setFriends(summaries);
  };

  useEffect(() => {
    loadAll();
    const iv = window.setInterval(loadAll, 20_000);
    const ch = supabase
      .channel(`friends-${userId}`)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'friendships' }, loadAll)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'friend_requests' }, loadAll)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'blocked_users' }, loadAll)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'player_profiles' }, loadAll)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'games' }, loadAll)
      .subscribe();
    return () => {
      window.clearInterval(iv);
      supabase.removeChannel(ch);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [userId, refreshKey]);

  const sendFriendRequest = async (targetId: string, targetName: string) => {
    if (iBlockedIds.has(targetId) || blockedMeIds.has(targetId)) return;
    setBusy(true);
    setSearchMsg('');
    try {
      const { error } = await supabase
        .from('friend_requests')
        .upsert({ from_user_id: userId, to_user_id: targetId, status: 'pending' }, { onConflict: 'from_user_id,to_user_id' });
      if (error) throw error;
      setSearchMsg(`Friend request sent to ${targetName}.`);
      setSearchResult(null);
      setSearchHandle('');
      await loadAll();
    } catch (err: unknown) {
      setSearchMsg(err instanceof Error ? err.message : 'Could not send request.');
    } finally {
      setBusy(false);
    }
  };

  const acceptRequest = async (req: IncomingRequest) => {
    setBusy(true);
    try {
      await supabase.from('friend_requests').update({ status: 'accepted' }).eq('id', req.id);
      await supabase.from('friendships').insert({ user_id: req.from_user_id, friend_id: userId });
      await loadAll();
    } finally {
      setBusy(false);
    }
  };

  const declineRequest = async (reqId: string) => {
    setBusy(true);
    try {
      await supabase.from('friend_requests').delete().eq('id', reqId);
      await loadAll();
    } finally {
      setBusy(false);
    }
  };

  const removeFriend = async (friendId: string) => {
    setBusy(true);
    try {
      await supabase
        .from('friendships')
        .delete()
        .or(`and(user_id.eq.${userId},friend_id.eq.${friendId}),and(user_id.eq.${friendId},friend_id.eq.${userId})`);
      await loadAll();
    } finally {
      setBusy(false);
    }
  };

  const handleSearch = async () => {
    setSearchMsg('');
    setSearchResult(null);
    const handle = searchHandle.trim().replace(/^@+/, '').toLowerCase();
    if (!handle) return;
    setBusy(true);
    try {
      const { data, error } = await supabase
        .from('player_profiles')
        .select('id, username, user_id_handle, location')
        .ilike('user_id_handle', handle)
        .maybeSingle();
      if (error || !data || blockedMeIds.has(data.id)) {
        setSearchMsg(`No player found with User ID "@${handle}".`);
        return;
      }
      if (data.id === userId) {
        setSearchMsg("That's you!");
        return;
      }
      if (iBlockedIds.has(data.id)) {
        setSearchMsg(`You have blocked ${data.username}. Unblock them first to send a friend request.`);
        return;
      }
      if (friends.some((f) => f.friend_id === data.id)) {
        setSearchMsg(`${data.username} is already your friend.`);
        return;
      }
      if (sentRequestToIds.has(data.id)) {
        setSearchMsg(`Friend request already sent to ${data.username}.`);
        return;
      }
      setSearchResult(data);
    } finally {
      setBusy(false);
    }
  };

  const friendIdSet = new Set(friends.map((f) => f.friend_id));

  const statusPill = (f: FriendSummary) => {
    if (f.status === 'playing') {
      return (
        <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-sky-500/20 text-sky-300 border border-sky-400/50">
          playing{f.room_code ? ` · ${f.room_code}` : ''}
        </span>
      );
    }
    if (f.status === 'waiting') {
      return (
        <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-amber-500/20 text-amber-300 border border-amber-400/50">
          waiting{f.room_code ? ` · ${f.room_code}` : ''}
        </span>
      );
    }
    if (f.status === 'online') {
      return (
        <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-emerald-500/20 text-emerald-300 border border-emerald-400/50">
          online
        </span>
      );
    }
    return (
      <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-slate-800 text-slate-400 border border-slate-700">
        offline
      </span>
    );
  };

  const dotColor = (s: FriendLiveStatus) =>
    s === 'playing'
      ? 'bg-sky-400'
      : s === 'waiting'
        ? 'bg-amber-400'
        : s === 'online'
          ? 'bg-emerald-400'
          : 'bg-slate-600';

  return (
    <div className="space-y-4">
      <div className="bg-slate-900 border border-slate-800 rounded-2xl p-5 space-y-4">
        <div className="flex items-center justify-between">
          <h3 className="text-base font-bold text-white flex items-center gap-2">
            <Users className="w-4 h-4 text-teal-400" />
            Friends ({friends.length})
          </h3>
        </div>

        <div className="flex gap-2">
          <input
            value={searchHandle}
            onChange={(e) => setSearchHandle(e.target.value.toLowerCase())}
            onKeyDown={(e) => e.key === 'Enter' && handleSearch()}
            placeholder="Find player by User ID (e.g. @vivaraj)"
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
              {searchResult.user_id_handle && <span className="ml-2 text-slate-400">@{searchResult.user_id_handle}</span>}
            </div>
            <button
              disabled={busy}
              onClick={() => sendFriendRequest(searchResult.id, searchResult.username)}
              className="inline-flex items-center gap-1 px-3 py-1 rounded-lg text-xs font-bold bg-teal-600 hover:bg-teal-500 text-white"
            >
              <UserPlus className="w-3.5 h-3.5" />
              Send Request
            </button>
          </div>
        )}

        {incomingRequests.length > 0 && (
          <div className="space-y-2 pt-1">
            <div className="text-[11px] font-bold uppercase tracking-wider text-amber-300">
              Friend Requests ({incomingRequests.length})
            </div>
            {incomingRequests.map((req) => (
              <div key={req.id} className="flex items-center justify-between gap-2 bg-amber-500/10 border border-amber-500/35 rounded-xl px-3 py-2">
                <div className="min-w-0">
                  <div className="text-xs font-bold text-white truncate">{req.username}</div>
                  {req.user_id_handle && <div className="text-[10px] text-amber-200/70">@{req.user_id_handle}</div>}
                </div>
                <div className="flex items-center gap-1.5">
                  <button
                    disabled={busy}
                    onClick={() => acceptRequest(req)}
                    className="p-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white"
                    title="Accept"
                  >
                    <Check className="w-3.5 h-3.5" />
                  </button>
                  <button
                    disabled={busy}
                    onClick={() => declineRequest(req.id)}
                    className="p-1.5 rounded-lg bg-rose-600/30 hover:bg-rose-600/50 text-rose-300"
                    title="Decline"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}

        <div className="space-y-2 max-h-64 overflow-y-auto">
          {friends.length === 0 ? (
            <div className="text-xs text-slate-500 py-3 text-center border border-dashed border-slate-800 rounded-xl">
              No friends yet. Send a friend request below or search by User ID.
            </div>
          ) : (
            friends.map((f) => (
              <div
                key={f.friend_id}
                className={`flex items-center justify-between gap-2 rounded-xl px-3 py-2 border ${
                  f.status === 'offline' ? 'bg-slate-800/35 border-slate-800 opacity-75' : 'bg-slate-800/70 border-slate-700/80'
                }`}
              >
                <div className="flex items-center gap-2.5 min-w-0">
                  <span className={`w-2.5 h-2.5 rounded-full flex-shrink-0 ${dotColor(f.status)}`} />
                  <div className="min-w-0">
                    <div className="text-sm font-semibold text-white truncate">{f.username}</div>
                    <div className="text-[10px] text-slate-400 truncate">
                      {f.user_id_handle ? `@${f.user_id_handle} · ` : ''}
                      {f.location?.trim() || 'The Salmaali island'}
                    </div>
                  </div>
                </div>
                <div className="flex items-center gap-1.5 flex-shrink-0">
                  {statusPill(f)}
                  <button
                    disabled={busy}
                    onClick={() => removeFriend(f.friend_id)}
                    title="Remove friend"
                    className="p-1.5 rounded-lg bg-rose-600/20 hover:bg-rose-600/40 text-rose-300 border border-rose-500/30"
                  >
                    <UserMinus className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            ))
          )}
        </div>
      </div>

      <div className="bg-slate-900 border border-slate-800 rounded-2xl p-5 space-y-3">
        <h3 className="text-base font-bold text-white flex items-center gap-2">
          <span className="w-2.5 h-2.5 rounded-full bg-emerald-400 animate-pulse" />
          Online Users ({onlineUsers.length})
        </h3>
        <div className="space-y-2 max-h-56 overflow-y-auto">
          {onlineUsers.length === 0 ? (
            <div className="text-xs text-slate-500 py-3 text-center border border-dashed border-slate-800 rounded-xl">
              No other players online right now.
            </div>
          ) : (
            onlineUsers.map((u) => {
              const isFriend = friendIdSet.has(u.id);
              const isSent = sentRequestToIds.has(u.id);
              const isBlockedByMe = iBlockedIds.has(u.id);
              return (
                <div key={u.id} className="flex items-center justify-between gap-2 bg-slate-800/60 border border-slate-700/70 rounded-xl px-3 py-2">
                  <div className="min-w-0">
                    <div className="text-xs font-bold text-white truncate">{u.username}</div>
                    <div className="text-[10px] text-slate-400 truncate">
                      {u.user_id_handle ? `@${u.user_id_handle} · ` : ''}
                      {u.location?.trim() || 'The Salmaali island'}
                    </div>
                  </div>
                  {isBlockedByMe ? (
                    <span className="px-2.5 py-1 rounded-lg text-[10px] font-bold bg-rose-500/15 text-rose-300 border border-rose-500/30">
                      Blocked
                    </span>
                  ) : isFriend ? (
                    <span className="px-2.5 py-1 rounded-lg text-[10px] font-bold bg-emerald-500/15 text-emerald-300 border border-emerald-500/30">
                      Friend
                    </span>
                  ) : isSent ? (
                    <span className="px-2.5 py-1 rounded-lg text-[10px] font-bold bg-amber-500/15 text-amber-300 border border-amber-500/30">
                      Requested
                    </span>
                  ) : (
                    <button
                      disabled={busy}
                      onClick={() => sendFriendRequest(u.id, u.username)}
                      className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-[11px] font-bold bg-teal-600 hover:bg-teal-500 text-white"
                    >
                      <UserPlus className="w-3 h-3" />
                      Add Friend
                    </button>
                  )}
                </div>
              );
            })
          )}
        </div>
      </div>
    </div>
  );
}
