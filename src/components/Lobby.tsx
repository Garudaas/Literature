import { useEffect, useRef, useState } from 'react';
import { Eye, Lock, MapPin, Share2, Trophy, Users } from 'lucide-react';
import { supabase, touchLastSeen } from '../lib/supabase';
import { AIDifficulty, generateRoomCode } from '../lib/gameLogic';
import { FriendsPanel } from './FriendsPanel';
import { BlockedUsersPanel } from './BlockedUsersPanel';
import { ShareLinkButton } from './ShareLinkButton';
import { getUserPreferences } from './SettingsPage';
import { t } from '../lib/i18n';

const DEFAULT_LOCATION = 'The Salmaali island';

type RoomVisibility = 'public' | 'invite' | 'friends';
type RoomDisplayStatus = 'recruiting' | 'waiting' | 'game in progress' | 'game over';

interface SpectatorState {
  denied_spectator_counts?: Record<string, number>;
  left_permanently_ids?: string[];
  room_visibility?: RoomVisibility;
}

interface RoomEntry {
  id: string;
  room_code: string;
  team_size: number;
  is_public: boolean;
  allow_spectators?: boolean;
  spectator_state?: SpectatorState | null;
  status: string;
  claimed_sets?: Record<string, string> | null;
  host_player_id: string;
  host_handle: string;
  host_location: string;
  created_at: string;
  is_joined?: boolean;
  seated_count: number;
  human_count: number;
  visibility: RoomVisibility;
}

interface InvitedRoom {
  id: string;
  room_code: string;
  team_size: number;
  is_public: boolean;
  allow_spectators?: boolean;
  from_user_id: string;
  inviter_name: string;
  host_handle: string;
  host_location: string;
}

interface LeaderRow {
  id: string;
  username: string;
  user_id_handle: string | null;
  matches_played: number;
  wins: number;
  total_points: number;
  sets_collected: number;
}

interface LobbyProps {
  userId: string;
  username: string;
  onNameChange: (name: string) => void;
  onEnterRoom: (gameId: string) => void;
  pendingJoinCode?: string | null;
  onPendingJoinHandled?: () => void;
}

function resolveRoomVisibility(isPublic: boolean, specState?: SpectatorState | null): RoomVisibility {
  if (specState?.room_visibility === 'friends') return 'friends';
  if (specState?.room_visibility === 'invite') return 'invite';
  if (specState?.room_visibility === 'public') return 'public';
  return isPublic ? 'public' : 'invite';
}

function getRoomStatusLabel(
  status: string,
  seatedCount: number,
  capacity: number,
  claimedSets?: Record<string, string> | null
): RoomDisplayStatus {
  if (status === 'completed' || status === 'finished' || Object.keys(claimedSets || {}).length >= 8) {
    return 'game over';
  }
  if (status === 'in_progress') {
    return 'game in progress';
  }
  return seatedCount >= capacity ? 'waiting' : 'recruiting';
}

async function shareRoomInvite(roomCode: string): Promise<'shared' | 'copied' | 'failed'> {
  const url = `${window.location.origin}/?join=${roomCode}`;
  const shareText = `Join my Literature card game room (${roomCode})!`;
  try {
    if (typeof navigator !== 'undefined' && typeof navigator.share === 'function') {
      await navigator.share({ title: 'Literature Invite', text: shareText, url });
      return 'shared';
    }
  } catch {
    // user cancelled or share unavailable; fall back to clipboard
  }
  try {
    if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(url);
      return 'copied';
    }
  } catch {
    // ignore clipboard error
  }
  return 'failed';
}

export function Lobby({
  userId,
  username,
  onNameChange,
  onEnterRoom,
  pendingJoinCode,
  onPendingJoinHandled,
}: LobbyProps) {
  const prefs = getUserPreferences();
  const lang = prefs.guideLang;

  const [publicRooms, setPublicRooms] = useState<RoomEntry[]>([]);
  const [friendRooms, setFriendRooms] = useState<RoomEntry[]>([]);
  const [myPrivateRooms, setMyPrivateRooms] = useState<RoomEntry[]>([]);
  const [invitedRooms, setInvitedRooms] = useState<InvitedRoom[]>([]);
  const [leaders, setLeaders] = useState<LeaderRow[]>([]);
  const [myHostedRoomIds, setMyHostedRoomIds] = useState<Set<string>>(new Set());
  const [blockedDeleteRoomIds, setBlockedDeleteRoomIds] = useState<Set<string>>(new Set());
  const [joinCode, setJoinCode] = useState('');
  const [teamSize, setTeamSize] = useState<3 | 4>(() => (prefs.defaultTableSize === 8 ? 4 : 3));
  const [roomVisibility, setRoomVisibility] = useState<RoomVisibility>('public');
  const [allowSpectators, setAllowSpectators] = useState(true);
  const [turnSeconds, setTurnSeconds] = useState<number>(0);
  const [aiDifficulty, setAiDifficulty] = useState<AIDifficulty>(() => prefs.defaultAiDifficulty);
  const [nameInput, setNameInput] = useState(username);
  const [nameSaved, setNameSaved] = useState(false);
  const [myLocation, setMyLocation] = useState('');
  const [locationSaved, setLocationSaved] = useState(false);
  const [copiedRoomId, setCopiedRoomId] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');
  const [layoutMode, setLayoutMode] = useState<'wide' | 'mobile'>(() => {
    try {
      const saved = localStorage.getItem('lit_lobby_layout');
      if (saved === 'wide' || saved === 'mobile') return saved;
    } catch {}
    return typeof window !== 'undefined' && window.innerWidth >= 1024 ? 'wide' : 'mobile';
  });

  const toggleLayoutMode = (mode: 'wide' | 'mobile') => {
    setLayoutMode(mode);
    try {
      localStorage.setItem('lit_lobby_layout', mode);
    } catch {}
  };

  const isWide = layoutMode === 'wide';
  const autoJoinHandledRef = useRef('');

  useEffect(() => {
    setNameInput(username);
  }, [username]);

  useEffect(() => {
    supabase
      .from('player_profiles')
      .select('location')
      .eq('id', userId)
      .maybeSingle()
      .then(({ data }) => {
        if (data?.location) setMyLocation(data.location);
      });
  }, [userId]);

  const loadLeaderboard = async () => {
    const { data } = await supabase
      .from('player_profiles')
      .select('id, username, user_id_handle, matches_played, wins, total_points, sets_collected')
      .gt('matches_played', 0)
      .order('wins', { ascending: false })
      .order('total_points', { ascending: false })
      .limit(10);
    if (data) setLeaders(data as LeaderRow[]);
  };

  const saveDisplayName = async () => {
    const clean = nameInput.trim();
    if (!clean) {
      setErrorMsg('Display name cannot be empty.');
      return;
    }
    setErrorMsg('');
    const { data: taken } = await supabase
      .from('player_profiles')
      .select('id')
      .ilike('username', clean)
      .neq('id', userId)
      .maybeSingle();
    if (taken) {
      setErrorMsg('That Display Name is already in use by another player.');
      return;
    }
    const { error } = await supabase.from('player_profiles').update({ username: clean }).eq('id', userId);
    if (error) {
      setErrorMsg(error.message);
      return;
    }
    onNameChange(clean);
    setNameSaved(true);
    setTimeout(() => setNameSaved(false), 1800);
    loadRooms();
  };

  const saveLocation = async () => {
    await supabase.from('player_profiles').update({ location: myLocation.trim() || null }).eq('id', userId);
    setLocationSaved(true);
    setTimeout(() => setLocationSaved(false), 1800);
    loadRooms();
  };

  const loadRooms = async () => {
    const [
      { data: rooms },
      { data: rawMySeats },
      { data: myHostedPriv },
      { data: invites },
      { data: blockedMe },
      { data: myFriendships },
    ] = await Promise.all([
      supabase
        .from('games')
        .select('id, room_code, team_size, is_public, allow_spectators, spectator_state, status, claimed_sets, host_player_id, created_at')
        .eq('is_public', true)
        .order('created_at', { ascending: false })
        .limit(25),
      supabase
        .from('game_players')
        .select('game_id, is_ai, was_human, is_spectator')
        .eq('player_id', userId),
      supabase
        .from('games')
        .select('id, room_code, team_size, is_public, allow_spectators, spectator_state, status, claimed_sets, host_player_id, created_at')
        .eq('is_public', false)
        .eq('host_player_id', userId)
        .order('created_at', { ascending: false })
        .limit(25),
      supabase
        .from('game_invites')
        .select('game_id, from_user_id, games!inner(id, room_code, team_size, is_public, allow_spectators, status, host_player_id)')
        .eq('to_user_id', userId),
      supabase
        .from('blocked_users')
        .select('blocker_id')
        .eq('blocked_id', userId),
      supabase
        .from('friendships')
        .select('user_id, friend_id')
        .or(`user_id.eq.${userId},friend_id.eq.${userId}`),
    ]);

    const blockerSet = new Set((blockedMe || []).map((b) => b.blocker_id));
    const friendIds = Array.from(
      new Set(
        (myFriendships || [])
          .map((f) => (f.user_id === userId ? f.friend_id : f.user_id))
          .filter((fid) => fid && fid !== userId && !blockerSet.has(fid))
      )
    );

    const { data: friendsHostedGames } = friendIds.length
      ? await supabase
          .from('games')
          .select('id, room_code, team_size, is_public, allow_spectators, spectator_state, status, claimed_sets, host_player_id, created_at')
          .eq('is_public', false)
          .in('host_player_id', friendIds)
          .order('created_at', { ascending: false })
          .limit(25)
      : { data: [] };

    const mySeats = (rawMySeats || []).filter((s) => !s.is_ai || s.was_human || s.is_spectator);
    const joinedGameIds = new Set(mySeats.map((s) => s.game_id));
    const seatGameIdList = Array.from(joinedGameIds);

    const { data: myJoinedGames } = seatGameIdList.length
      ? await supabase
          .from('games')
          .select('id, room_code, team_size, is_public, allow_spectators, spectator_state, status, claimed_sets, host_player_id, created_at')
          .in('id', seatGameIdList)
      : { data: [] };

    const privMap = new Map<string, Omit<RoomEntry, 'host_location' | 'host_handle' | 'seated_count' | 'human_count'>>();
    (myHostedPriv || []).forEach((g) => {
      privMap.set(g.id, {
        ...g,
        is_joined: joinedGameIds.has(g.id),
        visibility: resolveRoomVisibility(g.is_public, g.spectator_state as SpectatorState | null),
      });
    });
    (myJoinedGames || []).forEach((g) => {
      if (!g.is_public && !blockerSet.has(g.host_player_id)) {
        privMap.set(g.id, {
          ...g,
          is_joined: true,
          visibility: resolveRoomVisibility(g.is_public, g.spectator_state as SpectatorState | null),
        });
      }
    });

    // Private-with-friends rooms hosted by accepted friends
    const friendsOnlyMap = new Map<string, Omit<RoomEntry, 'host_location' | 'host_handle' | 'seated_count' | 'human_count'>>();
    (friendsHostedGames || []).forEach((g) => {
      const vis = resolveRoomVisibility(g.is_public, g.spectator_state as SpectatorState | null);
      if (vis === 'friends' && !blockerSet.has(g.host_player_id) && g.status !== 'completed' && g.status !== 'finished') {
        friendsOnlyMap.set(g.id, {
          ...g,
          is_joined: joinedGameIds.has(g.id),
          visibility: vis,
        });
      }
    });

    const visibleGameIds = Array.from(
      new Set([
        ...(rooms || []).map((r) => r.id),
        ...Array.from(privMap.keys()),
        ...Array.from(friendsOnlyMap.keys()),
      ])
    );

    const { data: allSeatStats } = visibleGameIds.length
      ? await supabase
          .from('game_players')
          .select('game_id, team, is_ai, is_spectator')
          .in('game_id', visibleGameIds)
      : { data: [] };

    const roomStatsMap = new Map<string, { seated: number; humans: number }>();
    (allSeatStats || []).forEach((row) => {
      const cur = roomStatsMap.get(row.game_id) || { seated: 0, humans: 0 };
      if (row.team && !row.is_spectator) cur.seated += 1;
      if (!row.is_ai && !row.is_spectator) cur.humans += 1;
      roomStatsMap.set(row.game_id, cur);
    });

    const hostIds = new Set<string>();
    (rooms || []).forEach((r) => r.host_player_id && hostIds.add(r.host_player_id));
    privMap.forEach((r) => r.host_player_id && hostIds.add(r.host_player_id));
    friendsOnlyMap.forEach((r) => r.host_player_id && hostIds.add(r.host_player_id));
    (invites || []).forEach((i) => {
      const g = i.games as unknown as { host_player_id?: string } | null;
      if (g?.host_player_id) hostIds.add(g.host_player_id);
      if (i.from_user_id) hostIds.add(i.from_user_id);
    });

    const hostIdArr = Array.from(hostIds);
    const { data: profiles } = hostIdArr.length
      ? await supabase.from('player_profiles').select('id, username, user_id_handle, location').in('id', hostIdArr)
      : { data: [] };

    const profileMap = new Map((profiles || []).map((p) => [p.id, p]));
    const getHostHandle = (pid: string) => {
      const p = profileMap.get(pid);
      return p?.user_id_handle || p?.username || 'unknown';
    };
    const getHostLocation = (pid: string) => {
      if (pid === userId && !getUserPreferences().showLocationInLobby) return DEFAULT_LOCATION;
      return profileMap.get(pid)?.location?.trim() || DEFAULT_LOCATION;
    };

    const hostedSet = new Set<string>();
    const inProgressHostedIds: string[] = [];

    if (rooms) {
      setPublicRooms(
        rooms
          .filter((r) => !blockerSet.has(r.host_player_id))
          .map((r) => {
            if (r.host_player_id === userId) {
              hostedSet.add(r.id);
              if (r.status === 'in_progress') inProgressHostedIds.push(r.id);
            }
            const stats = roomStatsMap.get(r.id) || { seated: 0, humans: 0 };
            return {
              ...r,
              is_joined: joinedGameIds.has(r.id),
              host_handle: getHostHandle(r.host_player_id),
              host_location: getHostLocation(r.host_player_id),
              seated_count: stats.seated,
              human_count: stats.humans,
              visibility: 'public',
            };
          })
      );
    }

    setFriendRooms(
      Array.from(friendsOnlyMap.values())
        .map((r) => {
          const stats = roomStatsMap.get(r.id) || { seated: 0, humans: 0 };
          return {
            ...r,
            host_handle: getHostHandle(r.host_player_id),
            host_location: getHostLocation(r.host_player_id),
            seated_count: stats.seated,
            human_count: stats.humans,
          };
        })
        .sort((a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime())
    );

    const privList: RoomEntry[] = Array.from(privMap.values())
      .map((r) => {
        if (r.host_player_id === userId) {
          hostedSet.add(r.id);
          if (r.status === 'in_progress') inProgressHostedIds.push(r.id);
        }
        const stats = roomStatsMap.get(r.id) || { seated: 0, humans: 0 };
        return {
          ...r,
          host_handle: getHostHandle(r.host_player_id),
          host_location: getHostLocation(r.host_player_id),
          seated_count: stats.seated,
          human_count: stats.humans,
        };
      })
      .sort((a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime());

    setMyPrivateRooms(privList);
    setMyHostedRoomIds(hostedSet);

    if (inProgressHostedIds.length > 0) {
      const { data: otherHumans } = await supabase
        .from('game_players')
        .select('game_id')
        .in('game_id', inProgressHostedIds)
        .eq('is_ai', false)
        .eq('is_spectator', false)
        .neq('player_id', userId);
      setBlockedDeleteRoomIds(new Set((otherHumans || []).map((row) => row.game_id)));
    } else {
      setBlockedDeleteRoomIds(new Set());
    }

    if (invites) {
      const waitingInvites = invites.filter((i) => {
        const g = i.games as unknown as { status: string; host_player_id: string } | null;
        return g && g.status === 'waiting' && !blockerSet.has(g.host_player_id);
      });
      setInvitedRooms(
        waitingInvites.map((i) => {
          const g = i.games as unknown as { id: string; room_code: string; team_size: number; is_public: boolean; allow_spectators?: boolean; host_player_id: string };
          return {
            id: g.id,
            room_code: g.room_code,
            team_size: g.team_size,
            is_public: g.is_public,
            allow_spectators: g.allow_spectators,
            from_user_id: i.from_user_id,
            inviter_name: profileMap.get(i.from_user_id)?.username || 'A friend',
            host_handle: getHostHandle(g.host_player_id),
            host_location: getHostLocation(g.host_player_id),
          };
        })
      );
    } else {
      setInvitedRooms([]);
    }
  };

  useEffect(() => {
    loadRooms();
    loadLeaderboard();
    touchLastSeen(userId);
    const iv = window.setInterval(() => {
      touchLastSeen(userId);
      loadRooms();
    }, 20_000);
    const ch = supabase
      .channel('lobby-rooms')
      .on('postgres_changes', { event: '*', schema: 'public', table: 'games' }, loadRooms)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'game_players' }, loadRooms)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'blocked_users' }, loadRooms)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'friendships' }, loadRooms)
      .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'game_invites', filter: `to_user_id=eq.${userId}` }, loadRooms)
      .subscribe();
    return () => {
      window.clearInterval(iv);
      supabase.removeChannel(ch);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [userId]);

  const handleCreateRoom = async () => {
    setBusy(true);
    setErrorMsg('');
    try {
      const roomCode = generateRoomCode();
      const { data: game, error } = await supabase
        .from('games')
        .insert({
          room_code: roomCode,
          is_public: roomVisibility === 'public',
          allow_spectators: allowSpectators,
          spectator_state: { room_visibility: roomVisibility },
          team_size: teamSize,
          host_player_id: userId,
          status: 'waiting',
          turn_seconds: turnSeconds,
          ai_difficulty: aiDifficulty,
        })
        .select()
        .single();
      if (error || !game) throw error || new Error('Failed to create room');

      await supabase.from('game_players').insert({
        game_id: game.id,
        player_id: userId,
        display_name: username || 'Host',
        team: null,
        is_ready: false,
        is_ai: false,
        was_human: true,
        human_name: username || 'Host',
        is_spectator: false,
        spectator_status: 'approved',
      });

      onEnterRoom(game.id);
    } catch (err: unknown) {
      setErrorMsg(err instanceof Error ? err.message : 'Could not create room');
    } finally {
      setBusy(false);
    }
  };

  const handleJoinByCode = async (codeOverride?: string, asSpectator = false) => {
    const code = (codeOverride ?? joinCode).trim().toUpperCase();
    if (!code) return;
    const wasInVisibleList =
      publicRooms.some((r) => r.room_code === code) ||
      friendRooms.some((r) => r.room_code === code) ||
      myPrivateRooms.some((r) => r.room_code === code) ||
      invitedRooms.some((r) => r.room_code === code);

    setBusy(true);
    setErrorMsg('');
    try {
      const { data: game, error } = await supabase
        .from('games')
        .select('id, status, team_size, host_player_id, allow_spectators, spectator_state')
        .eq('room_code', code)
        .maybeSingle();

      if (error || !game) {
        const deletedMsg = wasInVisibleList
          ? 'This room was deleted by the host. Refreshing room list...'
          : 'This room was deleted by the host or does not exist.';
        await loadRooms();
        window.alert(deletedMsg);
        throw new Error(deletedMsg);
      }

      const { data: blockRow } = await supabase
        .from('blocked_users')
        .select('id')
        .eq('blocker_id', game.host_player_id)
        .eq('blocked_id', userId)
        .maybeSingle();

      if (blockRow) {
        await loadRooms();
        throw new Error('You are banned/blocked from rooms hosted by this player.');
      }

      const specState = (game.spectator_state || {}) as SpectatorState;
      const deniedCount = specState.denied_spectator_counts?.[userId] || 0;
      if (deniedCount > 3) {
        throw new Error('You cannot join this room because spectator requests were denied more than 3 times.');
      }

      const leftPermanently = Boolean(specState.left_permanently_ids?.includes(userId));

      const { data: allMySeats } = await supabase
        .from('game_players')
        .select('id, is_ai, was_human, is_spectator')
        .eq('game_id', game.id)
        .eq('player_id', userId);

      const existing = (allMySeats || []).find((s) => !s.is_ai || s.was_human || s.is_spectator);

      if (leftPermanently && (!existing || existing.is_ai)) {
        if (!game.allow_spectators) {
          throw new Error('Your seat was taken over by a spectator and spectators are not enabled in this room.');
        }
        const existingSpec = (allMySeats || []).find((s) => s.is_spectator);
        if (!existingSpec) {
          await supabase.from('game_players').insert({
            game_id: game.id,
            player_id: userId,
            display_name: username || 'Spectator',
            team: null,
            is_ready: false,
            is_ai: false,
            was_human: false,
            is_spectator: true,
            spectator_status: game.status === 'waiting' ? 'approved' : 'pending',
          });
        }
        onEnterRoom(game.id);
        return;
      }

      if (game.status === 'waiting') {
        if (asSpectator && !game.allow_spectators) {
          throw new Error('Spectators are not allowed in this room.');
        }
        if (!existing) {
          await supabase.from('game_players').insert({
            game_id: game.id,
            player_id: userId,
            display_name: username || 'Guest',
            team: null,
            is_ready: false,
            is_ai: false,
            was_human: !asSpectator,
            human_name: username || 'Guest',
            is_spectator: asSpectator,
            spectator_status: 'approved',
          });
        }
        onEnterRoom(game.id);
        return;
      }

      if (game.status === 'in_progress') {
        if (existing && !existing.is_spectator && !leftPermanently) {
          onEnterRoom(game.id);
          return;
        }
        if (existing && existing.is_spectator) {
          onEnterRoom(game.id);
          return;
        }
        if (!game.allow_spectators) {
          throw new Error('Game already started');
        }
        await supabase.from('game_players').insert({
          game_id: game.id,
          player_id: userId,
          display_name: username || 'Spectator',
          team: null,
          is_ready: false,
          is_ai: false,
          was_human: false,
          is_spectator: true,
          spectator_status: 'pending',
        });
        onEnterRoom(game.id);
        return;
      }

      throw new Error('This match has already ended.');
    } catch (err: unknown) {
      setErrorMsg(err instanceof Error ? err.message : 'Could not join room');
    } finally {
      setBusy(false);
    }
  };

  // Auto-join when arriving via a shareable invite link (?join=ROOMCODE)
  useEffect(() => {
    const code = pendingJoinCode?.trim().toUpperCase();
    if (!code || autoJoinHandledRef.current === code) return;
    autoJoinHandledRef.current = code;
    setJoinCode(code);
    handleJoinByCode(code, false).finally(() => {
      onPendingJoinHandled?.();
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pendingJoinCode, userId]);

  const handleJoinInvited = async (roomId: string, asSpectator = false) => {
    const game = invitedRooms.find((r) => r.id === roomId);
    if (!game) {
      window.alert('This room was deleted by the host.');
      await loadRooms();
      return;
    }
    await handleJoinByCode(game.room_code, asSpectator);
  };

  const handleDeleteRoom = async (roomId: string) => {
    if (blockedDeleteRoomIds.has(roomId)) return;
    setBusy(true);
    setErrorMsg('');
    try {
      const { data, error } = await supabase.from('games').delete().eq('id', roomId).select('id');
      if (error) throw error;
      if (!data || data.length === 0) {
        setErrorMsg('Cannot delete room while other human players are still active.');
      }
      await loadRooms();
    } catch (err: unknown) {
      setErrorMsg(err instanceof Error ? err.message : 'Could not delete room');
    } finally {
      setBusy(false);
    }
  };

  const handleShareRow = async (roomId: string, roomCode: string) => {
    const res = await shareRoomInvite(roomCode);
    if (res === 'copied') {
      setCopiedRoomId(roomId);
      setTimeout(() => setCopiedRoomId((cur) => (cur === roomId ? null : cur)), 1800);
    }
  };

  const statusBadge = (label: RoomDisplayStatus) => {
    if (label === 'recruiting') {
      return (
        <span className="lit-breathe inline-block px-2 py-0.5 rounded-full text-[10px] font-bold bg-emerald-500/15 text-emerald-400 border border-emerald-500/40">
          recruiting
        </span>
      );
    }
    if (label === 'waiting') {
      return (
        <span className="lit-heartbeat inline-block px-2 py-0.5 rounded-full text-[10px] font-bold bg-amber-500/15 text-amber-300 border border-amber-400/50">
          waiting
        </span>
      );
    }
    if (label === 'game in progress') {
      return (
        <span className="lit-wave inline-block px-2 py-0.5 rounded-full text-[10px] font-bold bg-rose-500/15 text-rose-400 border border-rose-500/45">
          game in progress
        </span>
      );
    }
    return (
      <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-slate-700 text-slate-300 border border-slate-600">
        game over
      </span>
    );
  };

  const visibilityBadge = (vis: RoomVisibility) => {
    if (vis === 'friends') {
      return (
        <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[10px] font-semibold bg-sky-500/15 text-sky-300 border border-sky-500/35">
          <Users className="w-2.5 h-2.5" />
          Friends
        </span>
      );
    }
    if (vis === 'invite') {
      return (
        <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[10px] font-semibold bg-amber-500/15 text-amber-300 border border-amber-500/35">
          <Lock className="w-2.5 h-2.5" />
          Invite Only
        </span>
      );
    }
    return null;
  };

  const renderRoomRow = (r: RoomEntry, variant: 'public' | 'private' | 'friend' = 'public') => {
    const isMine = myHostedRoomIds.has(r.id);
    const canDelete = isMine && !blockedDeleteRoomIds.has(r.id);
    const capacity = r.team_size * 2;
    const statusLabel = getRoomStatusLabel(r.status, r.seated_count, capacity, r.claimed_sets);
    const deniedCount = r.spectator_state?.denied_spectator_counts?.[userId] || 0;
    const canJoinAsPlayer =
      statusLabel === 'recruiting' ||
      statusLabel === 'waiting' ||
      (statusLabel === 'game in progress' && Boolean(r.is_joined));
    const canSpectate =
      Boolean(r.allow_spectators) &&
      !r.is_joined &&
      deniedCount <= 3 &&
      (statusLabel === 'recruiting' || statusLabel === 'waiting' || statusLabel === 'game in progress');
    const showHumansRatio = statusLabel === 'recruiting' || statusLabel === 'waiting';

    const rowCls =
      variant === 'private'
        ? 'bg-amber-500/5 border-amber-500/30'
        : variant === 'friend'
          ? 'bg-sky-500/10 border-sky-500/35'
          : 'bg-slate-800/70 border-slate-700';

    return (
      <div
        key={r.id}
        className={`flex flex-wrap items-center justify-between gap-2 rounded-xl px-3 py-2.5 border ${rowCls}`}
      >
        <div className="min-w-0 space-y-0.5">
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-sm font-bold text-white tracking-wider">{r.room_code}</span>
            {statusBadge(statusLabel)}
            {visibilityBadge(r.visibility)}
            {r.allow_spectators && (
              <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[10px] font-semibold bg-teal-500/15 text-teal-300 border border-teal-500/30">
                <Eye className="w-2.5 h-2.5" />
                Spectators
              </span>
            )}
            {variant === 'private' && (
              <span className="px-1.5 py-0.5 rounded text-[10px] font-semibold bg-slate-800 text-amber-300 border border-amber-500/30">
                {isMine ? 'Host' : 'Joined'}
              </span>
            )}
          </div>
          <div className="text-[11px] text-slate-400 flex items-center gap-1.5 flex-wrap">
            <span>Capacity: {capacity}</span>
            {showHumansRatio && (
              <>
                <span>·</span>
                <span className="text-teal-200 font-semibold">{r.human_count}/{capacity} Humans</span>
              </>
            )}
            <span>·</span>
            <span className="text-amber-200/90 font-medium">Host: @{r.host_handle}</span>
            <span>·</span>
            <span className="inline-flex items-center gap-1 text-teal-300/90">
              <MapPin className="w-3 h-3" />
              {r.host_location}
            </span>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-1.5 flex-shrink-0">
          <button
            type="button"
            onClick={() => handleShareRow(r.id, r.room_code)}
            title="Share invite link"
            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-[11px] font-bold bg-slate-800 hover:bg-slate-700 text-slate-200 border border-slate-600"
          >
            <Share2 className="w-3 h-3" />
            {copiedRoomId === r.id ? 'Copied!' : 'Invite'}
          </button>
          {canDelete && (
            <button
              onClick={() => handleDeleteRoom(r.id)}
              disabled={busy}
              className="px-2.5 py-1 rounded-lg text-[11px] font-bold bg-rose-600/20 hover:bg-rose-600/40 text-rose-300 border border-rose-500/40"
            >
              Delete
            </button>
          )}
          {canSpectate && (
            <button
              disabled={busy}
              onClick={() => handleJoinByCode(r.room_code, true)}
              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-[11px] font-bold bg-slate-700 hover:bg-slate-600 text-teal-200 border border-teal-500/40"
            >
              <Eye className="w-3 h-3" />
              Spectate
            </button>
          )}
          <button
            disabled={!canJoinAsPlayer || busy}
            onClick={() => handleJoinByCode(r.room_code, false)}
            className="px-3 py-1 rounded-lg text-xs font-bold bg-teal-600 hover:bg-teal-500 text-white disabled:bg-slate-700 disabled:text-slate-500 disabled:cursor-not-allowed"
          >
            {r.is_joined ? 'Enter' : 'Join'}
          </button>
        </div>
      </div>
    );
  };

  return (
    <div
      className={
        isWide
          ? 'w-full max-w-[1680px] mx-auto px-3 sm:px-5 lg:px-6 py-3 sm:py-4 space-y-3 sm:space-y-4'
          : 'w-full max-w-xl mx-auto px-3 sm:px-4 py-3 sm:py-4 space-y-3 sm:space-y-4'
      }
    >
      <style>{`
        @keyframes litBreathe {
          0%, 100% { opacity: 0.72; transform: scale(0.98); }
          50% { opacity: 1; transform: scale(1.03); }
        }
        @keyframes litHeartbeat {
          0%, 100% { transform: scale(1); }
          14% { transform: scale(1.07); }
          28% { transform: scale(1); }
          42% { transform: scale(1.05); }
          70% { transform: scale(1); }
        }
        @keyframes litWave {
          0%, 100% { transform: translateY(0px) rotate(0deg); }
          25% { transform: translateY(-1.5px) rotate(-1deg); }
          75% { transform: translateY(1.5px) rotate(1deg); }
        }
        .lit-breathe { animation: litBreathe 3.2s ease-in-out infinite; }
        .lit-heartbeat { animation: litHeartbeat 1.6s ease-in-out infinite; }
        .lit-wave { animation: litWave 2.4s ease-in-out infinite; }
      `}</style>

      <div className="bg-slate-900 border border-slate-800 rounded-2xl px-4 py-3 sm:px-5 sm:py-3.5 shadow-xl space-y-2.5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2.5">
            <h2 className="text-lg sm:text-xl font-extrabold text-white">{t(lang, 'lobbyTitle')}</h2>
            <span className="inline-block px-2.5 py-0.5 rounded-full text-[11px] font-semibold bg-teal-500/15 text-teal-300 border border-teal-500/30">
              Signed in as @{username}
            </span>
          </div>

          <div className="flex flex-wrap items-center gap-2 sm:gap-3">
            <div className="flex items-center gap-1.5">
              <label className="text-xs text-slate-400 font-semibold">Name:</label>
              <input
                value={nameInput}
                onChange={(e) => setNameInput(e.target.value)}
                maxLength={16}
                className="w-28 sm:w-36 bg-slate-800 border border-slate-700 rounded-xl px-2.5 py-1 text-xs sm:text-sm text-white focus:outline-none focus:ring-2 focus:ring-teal-500"
              />
              <button
                onClick={saveDisplayName}
                className="px-2.5 py-1 rounded-xl text-xs font-bold bg-slate-800 hover:bg-slate-700 text-amber-300 border border-amber-500/40"
              >
                {nameSaved ? 'Saved!' : 'Save'}
              </button>
            </div>

            <div className="flex items-center gap-1.5">
              <MapPin className="w-3.5 h-3.5 text-teal-400 flex-shrink-0" />
              <label className="text-xs text-slate-400 hidden sm:inline">Location:</label>
              <input
                value={myLocation}
                onChange={(e) => setMyLocation(e.target.value)}
                placeholder={DEFAULT_LOCATION}
                maxLength={32}
                className="w-32 sm:w-40 bg-slate-800 border border-slate-700 rounded-xl px-2.5 py-1 text-xs text-white focus:outline-none focus:ring-2 focus:ring-teal-500"
              />
              <button
                onClick={saveLocation}
                className="px-2.5 py-1 rounded-xl text-xs font-bold bg-slate-800 hover:bg-slate-700 text-teal-300 border border-teal-500/40"
              >
                {locationSaved ? 'Saved!' : 'Save'}
              </button>
            </div>

            <div className="inline-flex items-center bg-slate-800 border border-slate-700 rounded-lg p-0.5 text-[11px] font-bold">
              <button
                type="button"
                onClick={() => toggleLayoutMode('wide')}
                className={`px-2.5 py-1 rounded-md transition ${
                  isWide ? 'bg-teal-600 text-white shadow' : 'text-slate-400 hover:text-white'
                }`}
              >
                Wide
              </button>
              <button
                type="button"
                onClick={() => toggleLayoutMode('mobile')}
                className={`px-2.5 py-1 rounded-md transition ${
                  !isWide ? 'bg-teal-600 text-white shadow' : 'text-slate-400 hover:text-white'
                }`}
              >
                Mobile
              </button>
            </div>
          </div>
        </div>

        {errorMsg && (
          <div className="rounded-xl bg-rose-500/15 border border-rose-500/40 px-3 py-2 text-xs text-rose-200">
            {errorMsg}
          </div>
        )}
      </div>

      <div
        className={
          isWide
            ? 'grid grid-cols-1 md:grid-cols-2 lg:grid-cols-12 gap-3 sm:gap-4 items-start'
            : 'grid grid-cols-1 gap-3 sm:gap-4 items-start'
        }
      >
        <div className={isWide ? 'lg:col-span-4 space-y-3 sm:space-y-4' : 'space-y-3 sm:space-y-4'}>
          <div className="bg-slate-900 border border-slate-800 rounded-2xl p-4 sm:p-5 space-y-3.5">
            <h3 className="text-base font-bold text-white">{t(lang, 'createRoom')}</h3>
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => setTeamSize(3)}
                className={`py-2 rounded-xl text-xs font-semibold border ${teamSize === 3 ? 'border-teal-500 bg-teal-500/20 text-teal-200' : 'border-slate-700 bg-slate-800 text-slate-300'}`}
              >
                6 Players (3v3)
              </button>
              <button
                type="button"
                onClick={() => setTeamSize(4)}
                className={`py-2 rounded-xl text-xs font-semibold border ${teamSize === 4 ? 'border-teal-500 bg-teal-500/20 text-teal-200' : 'border-slate-700 bg-slate-800 text-slate-300'}`}
              >
                8 Players (4v4)
              </button>
            </div>

            <div className="space-y-1.5">
              <div className="text-[11px] font-semibold text-slate-400">Room Privacy</div>
              <div className="grid grid-cols-3 gap-1.5">
                <button
                  type="button"
                  onClick={() => setRoomVisibility('public')}
                  className={`py-2 px-1 rounded-xl text-[11px] font-semibold border ${
                    roomVisibility === 'public'
                      ? 'border-teal-500 bg-teal-500/20 text-teal-200'
                      : 'border-slate-700 bg-slate-800 text-slate-300'
                  }`}
                >
                  Public
                </button>
                <button
                  type="button"
                  onClick={() => setRoomVisibility('invite')}
                  className={`py-2 px-1 rounded-xl text-[11px] font-semibold border ${
                    roomVisibility === 'invite'
                      ? 'border-amber-400 bg-amber-500/20 text-amber-200'
                      : 'border-slate-700 bg-slate-800 text-slate-300'
                  }`}
                >
                  Private (Invite)
                </button>
                <button
                  type="button"
                  onClick={() => setRoomVisibility('friends')}
                  className={`py-2 px-1 rounded-xl text-[11px] font-semibold border ${
                    roomVisibility === 'friends'
                      ? 'border-sky-400 bg-sky-500/20 text-sky-200'
                      : 'border-slate-700 bg-slate-800 text-slate-300'
                  }`}
                >
                  Friends
                </button>
              </div>
              <div className="text-[10px] text-slate-400">
                {roomVisibility === 'public'
                  ? 'Visible to everyone in the Lobby. Shareable invite link works too.'
                  : roomVisibility === 'invite'
                    ? 'Hidden from the Lobby. Players join only by room code or invite link.'
                    : 'Your friends see it in their Lobby and can join anytime. Others can join with the code or invite link.'}
              </div>
            </div>

            <button
              type="button"
              onClick={() => setAllowSpectators((v) => !v)}
              className={`w-full flex items-center justify-between px-3 py-2 rounded-xl text-xs font-semibold border ${
                allowSpectators
                  ? 'border-teal-500/60 bg-teal-500/15 text-teal-200'
                  : 'border-slate-700 bg-slate-800 text-slate-400'
              }`}
            >
              <span className="flex items-center gap-2">
                <Eye className="w-3.5 h-3.5" />
                Include Spectators
              </span>
              <span className="font-bold">{allowSpectators ? 'ON' : 'OFF'}</span>
            </button>

            <div className="grid grid-cols-2 gap-2 text-xs">
              <div>
                <label className="block text-[11px] text-slate-400 mb-1">Turn Timer</label>
                <select
                  value={turnSeconds}
                  onChange={(e) => setTurnSeconds(Number(e.target.value))}
                  className="w-full bg-slate-800 border border-slate-700 rounded-xl px-2.5 py-1.5 text-white"
                >
                  <option value={0}>Off</option>
                  <option value={30}>30 seconds</option>
                  <option value={45}>45 seconds</option>
                  <option value={60}>60 seconds</option>
                </select>
              </div>
              <div>
                <label className="block text-[11px] text-slate-400 mb-1">AI Difficulty</label>
                <select
                  value={aiDifficulty}
                  onChange={(e) => setAiDifficulty(e.target.value as AIDifficulty)}
                  className="w-full bg-slate-800 border border-slate-700 rounded-xl px-2.5 py-1.5 text-white"
                >
                  <option value="casual">Casual</option>
                  <option value="smart">Smart</option>
                  <option value="ruthless">Ruthless</option>
                </select>
              </div>
            </div>

            <button
              disabled={busy}
              onClick={handleCreateRoom}
              className="w-full py-3 rounded-xl font-bold text-sm bg-teal-600 hover:bg-teal-500 text-white shadow transition disabled:opacity-50"
            >
              {t(lang, 'createRoom')}
            </button>
          </div>

          <BlockedUsersPanel userId={userId} />
        </div>

        <div className={isWide ? 'lg:col-span-5 space-y-3 sm:space-y-4' : 'space-y-3 sm:space-y-4'}>
          <div className="bg-slate-900 border border-slate-800 rounded-2xl p-4 sm:p-5 space-y-4 h-fit">
            <h3 className="text-base font-bold text-white">{t(lang, 'joinRoom')}</h3>
            <div className="flex flex-col sm:flex-row gap-2">
              <input
                value={joinCode}
                onChange={(e) => setJoinCode(e.target.value.toUpperCase())}
                placeholder="6-Digit Room Code"
                maxLength={6}
                className="w-full sm:flex-1 min-w-0 bg-slate-800 border border-slate-700 rounded-xl px-3 py-2 text-sm uppercase tracking-widest text-white"
              />
              <div className="grid grid-cols-2 sm:flex gap-2 flex-shrink-0">
                <button
                  disabled={busy || !joinCode.trim()}
                  onClick={() => handleJoinByCode(undefined, false)}
                  className="px-4 py-2 rounded-xl font-bold text-sm bg-amber-500 hover:bg-amber-400 text-slate-950 disabled:opacity-40"
                >
                  Join
                </button>
                <button
                  disabled={busy || !joinCode.trim()}
                  onClick={() => handleJoinByCode(undefined, true)}
                  title="Join as Spectator"
                  className="px-3 py-2 rounded-xl font-bold text-xs bg-slate-800 hover:bg-slate-700 text-teal-200 border border-teal-500/40 disabled:opacity-40"
                >
                  Spectate
                </button>
              </div>
            </div>

            <ShareLinkButton />

            {friendRooms.length > 0 && (
              <div>
                <div className="text-xs font-semibold uppercase tracking-wider text-sky-300 mb-2 flex items-center gap-1.5">
                  <Users className="w-3.5 h-3.5" />
                  Friends&apos; Rooms ({friendRooms.length})
                </div>
                <div className="space-y-2 max-h-56 overflow-y-auto">
                  {friendRooms.map((r) => renderRoomRow(r, 'friend'))}
                </div>
              </div>
            )}

            {invitedRooms.length > 0 && (
              <div>
                <div className="text-xs font-semibold uppercase tracking-wider text-teal-300 mb-2">Direct Invites</div>
                <div className="space-y-2">
                  {invitedRooms.map((r) => (
                    <div key={r.id} className="flex flex-wrap items-center justify-between gap-2 rounded-xl px-3 py-2 border bg-teal-500/10 border-teal-500/40">
                      <div className="min-w-0">
                        <div className="flex items-center gap-2">
                          <span className="text-sm font-bold text-white tracking-wider">{r.room_code}</span>
                          <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-teal-500/20 text-teal-300 border border-teal-500/40">
                            Invited
                          </span>
                        </div>
                        <div className="text-[11px] text-slate-400">
                          Capacity: {r.team_size * 2} · Host: @{r.host_handle} · invited by {r.inviter_name} · {r.host_location}
                        </div>
                      </div>
                      <div className="flex flex-wrap items-center gap-1.5">
                        {r.allow_spectators && (
                          <button
                            onClick={() => handleJoinInvited(r.id, true)}
                            className="px-2.5 py-1 rounded-lg text-[11px] font-bold bg-slate-800 text-teal-200 border border-teal-500/40"
                          >
                            Spectate
                          </button>
                        )}
                        <button
                          onClick={() => handleJoinInvited(r.id, false)}
                          className="px-3 py-1 rounded-lg text-xs font-bold bg-teal-600 hover:bg-teal-500 text-white"
                        >
                          Join
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            )}

            <div>
              <div className="text-xs font-semibold uppercase tracking-wider text-amber-300 mb-2 flex items-center gap-1.5">
                <Lock className="w-3.5 h-3.5" />
                Your Private Rooms ({myPrivateRooms.length})
              </div>
              <div className="space-y-2 max-h-56 overflow-y-auto">
                {myPrivateRooms.length === 0 ? (
                  <div className="text-xs text-slate-500 py-3 text-center border border-dashed border-slate-800 rounded-xl">
                    No private rooms created or joined yet.
                  </div>
                ) : (
                  myPrivateRooms.map((r) => renderRoomRow(r, 'private'))
                )}
              </div>
            </div>

            <div>
              <div className="text-xs font-semibold uppercase tracking-wider text-slate-400 mb-2">
                Public Rooms ({publicRooms.length})
              </div>
              <div className="space-y-2 max-h-64 overflow-y-auto">
                {publicRooms.length === 0 && (
                  <div className="text-xs text-slate-500 py-3 text-center border border-dashed border-slate-800 rounded-xl">
                    No public rooms yet. Create one!
                  </div>
                )}
                {publicRooms.map((r) => renderRoomRow(r, 'public'))}
              </div>
            </div>
          </div>

          <div className="bg-slate-900 border border-slate-800 rounded-2xl p-4 space-y-3">
            <div className="flex items-center gap-2 text-sm font-bold text-amber-300">
              <Trophy className="w-4 h-4" />
              {t(lang, 'leaderboard')}
            </div>
            {leaders.length === 0 ? (
              <div className="text-xs text-slate-500 py-3 text-center border border-dashed border-slate-800 rounded-xl">
                Finish an online match to appear on the leaderboard!
              </div>
            ) : (
              <div className="space-y-1.5 max-h-48 overflow-y-auto">
                {leaders.map((l, idx) => (
                  <div key={l.id} className="flex items-center justify-between gap-2 rounded-xl bg-slate-800/60 border border-slate-800 px-2.5 py-1.5 text-xs">
                    <div className="flex items-center gap-1.5 min-w-0">
                      <span className="w-5 text-center font-extrabold text-amber-300">#{idx + 1}</span>
                      <div className="truncate">
                        <span className="font-bold text-white">{l.username}</span>
                        {l.user_id_handle && <span className="text-slate-400 ml-1">@{l.user_id_handle}</span>}
                      </div>
                    </div>
                    <div className="flex items-center gap-1.5 flex-shrink-0 text-[11px]">
                      <span className="font-bold text-emerald-300">{l.wins}W</span>
                      <span className="font-bold text-amber-300">{l.total_points}p</span>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>

        <div className={isWide ? 'md:col-span-2 lg:col-span-3 space-y-3 sm:space-y-4' : 'space-y-3 sm:space-y-4'}>
          <FriendsPanel userId={userId} refreshKey={0} />
        </div>
      </div>
    </div>
  );
}
