import { VoiceChat, VoiceStatusBadge, VoiceUserStatus } from './VoiceChat';
import { useEffect, useRef, useState } from 'react';
import { Eye, Mic, MicOff, Share2, Volume2, VolumeX } from 'lucide-react';
import { supabase } from '../lib/supabase';
import { AIDifficulty, buildShuffledDeck } from '../lib/gameLogic';

type RoomVisibility = 'public' | 'invite' | 'friends';

interface PlayerRow {
  id: string;
  player_id: string;
  display_name: string;
  team: 'A' | 'B' | null;
  is_ready: boolean;
  is_ai: boolean;
  was_human?: boolean;
  human_name?: string | null;
  is_spectator?: boolean;
  spectator_status?: string;
  is_muted_by_host?: boolean;
}

interface SpectatorState {
  muted_all?: boolean;
  room_visibility?: RoomVisibility;
}

interface GameRow {
  id: string;
  room_code: string;
  is_public: boolean;
  allow_spectators?: boolean;
  spectator_state?: SpectatorState | null;
  team_size: number;
  host_player_id: string;
  status: string;
  turn_seconds?: number;
  ai_difficulty?: AIDifficulty;
}

interface SwapRequestPayload {
  action: 'request' | 'accepted' | 'declined';
  fromRowId: string;
  fromPlayerId: string;
  fromName: string;
  fromTeam: 'A' | 'B';
  toRowId: string;
  toPlayerId: string;
  toName: string;
  toTeam: 'A' | 'B';
}

interface WaitingRoomProps {
  gameId: string;
  userId: string;
  onLeave: () => void;
  onGameStarted: () => void;
}

const AI_NAME_POOL = [
  'Aria (AI)',
  'Liam (AI)',
  'Neha (AI)',
  'Rohan (AI)',
  'Maya (AI)',
  'Dev (AI)',
  'Zara (AI)',
  'Kiran (AI)',
  'Elena (AI)',
  'Noah (AI)',
];

function resolveVisibility(isPublic: boolean, specState?: SpectatorState | null): RoomVisibility {
  if (specState?.room_visibility === 'friends') return 'friends';
  if (specState?.room_visibility === 'invite') return 'invite';
  if (specState?.room_visibility === 'public') return 'public';
  return isPublic ? 'public' : 'invite';
}

export function WaitingRoom({ gameId, userId, onLeave, onGameStarted }: WaitingRoomProps) {
  const [game, setGame] = useState<GameRow | null>(null);
  const [players, setPlayers] = useState<PlayerRow[]>([]);
  const [copied, setCopied] = useState(false);
  const [linkCopied, setLinkCopied] = useState(false);
  const [layoutMode, setLayoutMode] = useState<'wide' | 'mobile'>(() => {
    try {
      const saved = localStorage.getItem('lit_waiting_layout');
      if (saved === 'wide' || saved === 'mobile') return saved;
    } catch {}
    return typeof window !== 'undefined' && window.innerWidth >= 1024 ? 'wide' : 'mobile';
  });

  const toggleLayoutMode = (mode: 'wide' | 'mobile') => {
    setLayoutMode(mode);
    try {
      localStorage.setItem('lit_waiting_layout', mode);
    } catch {}
  };

  const isWide = layoutMode === 'wide';
  const [starting, setStarting] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');
  const [infoMsg, setInfoMsg] = useState('');
  const [seatModalTeam, setSeatModalTeam] = useState<'A' | 'B' | null>(null);
  const [fullAlertDismissed, setFullAlertDismissed] = useState(false);
  const [replaceTargetAi, setReplaceTargetAi] = useState<PlayerRow | null>(null);
  const [incomingSwap, setIncomingSwap] = useState<SwapRequestPayload | null>(null);
  const [pendingSwapToId, setPendingSwapToId] = useState<string | null>(null);
  const [voiceStatusMap, setVoiceStatusMap] = useState<Record<string, VoiceUserStatus>>({});
  const [localMutedPeerIds, setLocalMutedPeerIds] = useState<string[]>([]);
  const wasInRoomRef = useRef(false);
  const channelRef = useRef(null as ReturnType<typeof supabase.channel> | null);

  const loadState = async () => {
    const { data: g } = await supabase.from('games').select('*').eq('id', gameId).single();
    const { data: p } = await supabase.from('game_players').select('*').eq('game_id', gameId).order('joined_at');
    if (g) {
      setGame(g);
      if (g.status === 'in_progress') onGameStarted();
    }
    if (p) {
      setPlayers(p);
      const present = p.some((row) => row.player_id === userId && !row.is_ai);
      if (present) {
        wasInRoomRef.current = true;
      } else if (wasInRoomRef.current) {
        onLeave();
      }
    }
  };

  useEffect(() => {
    loadState();
    const ch = supabase
      .channel(`waiting-${gameId}`)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'games', filter: `id=eq.${gameId}` }, loadState)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'game_players', filter: `game_id=eq.${gameId}` }, loadState)
      .on('broadcast', { event: 'seat_swap' }, ({ payload }) => {
        const req = payload as SwapRequestPayload;
        if (!req) return;
        if (req.action === 'request' && req.toPlayerId === userId) {
          setIncomingSwap(req);
        } else if (req.action === 'accepted' && req.fromPlayerId === userId) {
          setPendingSwapToId(null);
          setInfoMsg(`${req.toName} accepted your seat swap.`);
          loadState();
        } else if (req.action === 'declined' && req.fromPlayerId === userId) {
          setPendingSwapToId(null);
          setInfoMsg(`${req.toName} declined your seat swap request.`);
        }
      })
      .subscribe();
    channelRef.current = ch;

    const poll = setInterval(loadState, 2500);
    return () => {
      clearInterval(poll);
      channelRef.current = null;
      supabase.removeChannel(ch);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [gameId, userId]);

  if (!game) return <div className="p-8 text-center text-slate-400">Loading room...</div>;

  const isHost = game.host_player_id === userId;
  const allowSpectators = Boolean(game.allow_spectators);
  const mutedAll = Boolean(game.spectator_state?.muted_all);
  const visibility = resolveVisibility(game.is_public, game.spectator_state);
  const visibilityLabel =
    visibility === 'public' ? 'Public' : visibility === 'friends' ? 'Private · Friends' : 'Private · Invite Only';
  const me = players.find((p) => p.player_id === userId && !p.is_ai);
  const myForceMuted = !isHost && Boolean(me?.is_muted_by_host || mutedAll);

  const shareInviteLink = async () => {
    const url = `${window.location.origin}/?join=${game.room_code}`;
    const text = `Join my Literature card game room (${game.room_code})!`;
    try {
      if (typeof navigator !== 'undefined' && typeof navigator.share === 'function') {
        await navigator.share({ title: 'Literature Invite', text, url });
        return;
      }
    } catch {
      // fall through to copy
    }
    try {
      await navigator.clipboard?.writeText(url);
      setLinkCopied(true);
      setTimeout(() => setLinkCopied(false), 1800);
    } catch {
      // ignore
    }
  };

  const teamA = players.filter((p) => p.team === 'A' && !p.is_spectator);
  const teamB = players.filter((p) => p.team === 'B' && !p.is_spectator);
  const seatedPlayers = [...teamA, ...teamB];
  const spectators = players.filter((p) => !p.is_ai && p.is_spectator);
  const waitingHumans = players.filter((p) => !p.is_ai && !p.team && !p.is_spectator);
  const allHumans = players.filter((p) => !p.is_ai);

  const requiredTotal = game.team_size * 2;
  const humanSeatedCount = seatedPlayers.filter((p) => !p.is_ai).length;
  const aiSeatedCount = seatedPlayers.filter((p) => p.is_ai).length;
  const hasVacantSeat = seatedPlayers.length < requiredTotal;
  const isFullWithHumans = humanSeatedCount >= requiredTotal;
  const isFullWithAI = !hasVacantSeat && aiSeatedCount > 0;

  const hostHasTeam = Boolean(me?.team && !me?.is_spectator);
  const isBalanced = teamA.length === game.team_size && teamB.length === game.team_size;
  const allSeatedReady = isBalanced && seatedPlayers.every((p) => p.is_ready);
  const canStart = isHost && hostHasTeam && isBalanced && allSeatedReady && !starting;
  const turnSeconds = game.turn_seconds ?? 0;
  const aiDifficulty: AIDifficulty = (game.ai_difficulty as AIDifficulty) || 'smart';

  const toggleLocalMutePeer = (peerUserId: string) => {
    setLocalMutedPeerIds((prev) =>
      prev.includes(peerUserId) ? prev.filter((id) => id !== peerUserId) : [...prev, peerUserId]
    );
  };

  const toggleHostMuteAll = async () => {
    if (!isHost) return;
    const nextState: SpectatorState = { ...(game.spectator_state || {}), muted_all: !mutedAll };
    await supabase.from('games').update({ spectator_state: nextState }).eq('id', game.id);
    await loadState();
  };

  const toggleHostMutePlayer = async (target: PlayerRow) => {
    if (!isHost || target.is_ai || target.player_id === userId) return;
    await supabase
      .from('game_players')
      .update({ is_muted_by_host: !target.is_muted_by_host })
      .eq('id', target.id);
    await loadState();
  };

  const getHumanStatusText = (p: PlayerRow): string => {
    if (p.is_spectator) return 'spectator';
    if (p.team) {
      return p.is_ready ? 'ready to play' : 'took a seat and not ready';
    }
    if (hasVacantSeat) return 'joined and waiting to take a seat';
    if (isFullWithAI) return 'waiting for a vacant seat';
    return 'joined. will wait until game starts';
  };

  const updateRoomOption = async (patch: { turn_seconds?: number; ai_difficulty?: AIDifficulty; allow_spectators?: boolean }) => {
    if (!isHost || game.status !== 'waiting') return;
    const { error } = await supabase.from('games').update(patch).eq('id', game.id);
    if (error) {
      setErrorMsg(error.message);
      return;
    }
    if (patch.allow_spectators === false && spectators.length > 0) {
      await supabase
        .from('game_players')
        .update({ is_spectator: false, team: null, is_ready: false })
        .eq('game_id', game.id)
        .eq('is_spectator', true);
    }
    await loadState();
  };

  const updateTableSize = async (nextSize: 3 | 4) => {
    if (!isHost || game.status !== 'waiting' || game.team_size === nextSize) return;
    setErrorMsg('');
    setInfoMsg('');

    if (nextSize === 3) {
      const trimTeam = async (list: PlayerRow[]) => {
        if (list.length <= 3) return;
        let remaining = list.length;
        const ais = list.filter((p) => p.is_ai).reverse();
        const aiIdsToDelete: string[] = [];
        for (const ai of ais) {
          if (remaining <= 3) break;
          aiIdsToDelete.push(ai.id);
          remaining--;
        }
        if (aiIdsToDelete.length > 0) {
          await supabase.from('game_players').delete().in('id', aiIdsToDelete);
        }
        if (remaining > 3) {
          const humans = list
            .filter((p) => !p.is_ai)
            .sort((a, b) => (a.player_id === game.host_player_id ? -1 : b.player_id === game.host_player_id ? 1 : 0))
            .reverse();
          const humanIdsToUnseat: string[] = [];
          for (const h of humans) {
            if (remaining <= 3) break;
            humanIdsToUnseat.push(h.id);
            remaining--;
          }
          if (humanIdsToUnseat.length > 0) {
            await supabase
              .from('game_players')
              .update({ team: null, is_ready: false })
              .in('id', humanIdsToUnseat);
          }
        }
      };

      await trimTeam(teamA);
      await trimTeam(teamB);
    }

    const { error } = await supabase.from('games').update({ team_size: nextSize }).eq('id', game.id);
    if (error) {
      setErrorMsg(error.message);
    } else {
      setInfoMsg(`Table size changed to ${nextSize === 3 ? '6 Players (3v3)' : '8 Players (4v4)'}.`);
      await loadState();
    }
  };

  const chooseTeam = async (team: 'A' | 'B') => {
    if (!me) return;
    const targetCount = team === 'A' ? teamA.length : teamB.length;
    if (targetCount >= game.team_size) {
      setErrorMsg(`${team === 'A' ? 'Team Gold' : 'Team Cobalt'} is already full.`);
      return;
    }
    setErrorMsg('');
    setInfoMsg('');
    const { error } = await supabase
      .from('game_players')
      .update({ team, is_ready: false, is_spectator: false, was_human: true })
      .eq('id', me.id);
    if (error) {
      setErrorMsg(error.message);
    } else {
      setSeatModalTeam(team);
      await loadState();
    }
  };

  const unseatSelf = async () => {
    if (!me) return;
    setErrorMsg('');
    setInfoMsg('');
    setSeatModalTeam(null);
    const { error } = await supabase.from('game_players').update({ team: null, is_ready: false }).eq('id', me.id);
    if (error) setErrorMsg(error.message);
    else await loadState();
  };

  const toggleSelfSpectator = async (makeSpec: boolean) => {
    if (!me) return;
    if (makeSpec && !allowSpectators) return;
    setErrorMsg('');
    setInfoMsg('');
    setSeatModalTeam(null);
    const { error } = await supabase
      .from('game_players')
      .update({
        is_spectator: makeSpec,
        spectator_status: 'approved',
        team: null,
        is_ready: false,
        was_human: !makeSpec,
      })
      .eq('id', me.id);
    if (error) setErrorMsg(error.message);
    else await loadState();
  };

  const setMyReady = async (ready: boolean) => {
    if (!me) return;
    setErrorMsg('');
    const { error } = await supabase.from('game_players').update({ is_ready: ready }).eq('id', me.id);
    if (error) setErrorMsg(error.message);
    else await loadState();
  };

  const fillEmptyWithAI = async () => {
    if (!isHost) return;
    setErrorMsg('');
    setInfoMsg('');
    const botsNeededA = Math.max(0, game.team_size - teamA.length);
    const botsNeededB = Math.max(0, game.team_size - teamB.length);
    const usedNames = new Set(players.map((p) => p.display_name));
    const availableNames = AI_NAME_POOL.filter((n) => !usedNames.has(n));

    let extraCounter = 1;
    const takeUniqueBotName = () => {
      if (availableNames.length > 0) {
        const picked = availableNames.shift()!;
        usedNames.add(picked);
        return picked;
      }
      while (usedNames.has(`Bot ${extraCounter} (AI)`)) extraCounter++;
      const fallback = `Bot ${extraCounter++} (AI)`;
      usedNames.add(fallback);
      return fallback;
    };

    const inserts: Array<Record<string, unknown>> = [];
    for (let i = 0; i < botsNeededA; i++) {
      inserts.push({
        game_id: game.id,
        player_id: userId,
        display_name: takeUniqueBotName(),
        team: 'A',
        is_ready: true,
        is_ai: true,
        was_human: false,
        is_spectator: false,
      });
    }
    for (let i = 0; i < botsNeededB; i++) {
      inserts.push({
        game_id: game.id,
        player_id: userId,
        display_name: takeUniqueBotName(),
        team: 'B',
        is_ready: true,
        is_ai: true,
        was_human: false,
        is_spectator: false,
      });
    }
    if (inserts.length > 0) {
      const { error } = await supabase.from('game_players').insert(inserts);
      if (error) setErrorMsg(error.message);
      else await loadState();
    }
  };

  const requestSeatSwap = async (target: PlayerRow) => {
    if (!me || !me.team || !target.team || target.team === me.team) return;
    setErrorMsg('');
    setInfoMsg('');

    if (target.is_ai) {
      const myOldTeam = me.team;
      const targetTeam = target.team;
      const { error: e1 } = await supabase.from('game_players').update({ team: myOldTeam, is_ready: true }).eq('id', target.id);
      if (e1) {
        setErrorMsg(e1.message);
        return;
      }
      const { error: e2 } = await supabase.from('game_players').update({ team: targetTeam, is_ready: false }).eq('id', me.id);
      if (e2) setErrorMsg(e2.message);
      else {
        setSeatModalTeam(targetTeam);
        await loadState();
      }
      return;
    }

    const payload: SwapRequestPayload = {
      action: 'request',
      fromRowId: me.id,
      fromPlayerId: me.player_id,
      fromName: me.display_name,
      fromTeam: me.team,
      toRowId: target.id,
      toPlayerId: target.player_id,
      toName: target.display_name,
      toTeam: target.team,
    };
    setPendingSwapToId(target.id);
    setInfoMsg(`Seat swap request sent to ${target.display_name}.`);
    await channelRef.current?.send({
      type: 'broadcast',
      event: 'seat_swap',
      payload,
    });
  };

  const respondSeatSwap = async (accept: boolean) => {
    if (!incomingSwap || !me) return;
    setErrorMsg('');
    if (accept) {
      const { error: e1 } = await supabase
        .from('game_players')
        .update({ team: incomingSwap.toTeam, is_ready: false })
        .eq('id', incomingSwap.fromRowId);
      if (e1) {
        setErrorMsg(e1.message);
        return;
      }
      const { error: e2 } = await supabase
        .from('game_players')
        .update({ team: incomingSwap.fromTeam, is_ready: false })
        .eq('id', incomingSwap.toRowId);
      if (e2) {
        setErrorMsg(e2.message);
        return;
      }
      await channelRef.current?.send({
        type: 'broadcast',
        event: 'seat_swap',
        payload: { ...incomingSwap, action: 'accepted' } satisfies SwapRequestPayload,
      });
      setIncomingSwap(null);
      await loadState();
    } else {
      await channelRef.current?.send({
        type: 'broadcast',
        event: 'seat_swap',
        payload: { ...incomingSwap, action: 'declined' } satisfies SwapRequestPayload,
      });
      setIncomingSwap(null);
    }
  };

  const hostDismissPlayer = async (target: PlayerRow) => {
    if (!isHost) return;
    setErrorMsg('');
    const { error } = await supabase.from('game_players').delete().eq('id', target.id);
    if (error) setErrorMsg(error.message);
    else await loadState();
  };

  const hostUnseatHuman = async (target: PlayerRow) => {
    if (!isHost || target.is_ai) return;
    setErrorMsg('');
    const { error } = await supabase.from('game_players').update({ team: null, is_ready: false }).eq('id', target.id);
    if (error) setErrorMsg(error.message);
    else await loadState();
  };

  const hostSeatWaitingHuman = async (humanRow: PlayerRow, team: 'A' | 'B') => {
    if (!isHost || humanRow.is_ai) return;
    const count = team === 'A' ? teamA.length : teamB.length;
    if (count >= game.team_size) {
      setErrorMsg(`${team === 'A' ? 'Team Gold' : 'Team Cobalt'} is already full.`);
      return;
    }
    setErrorMsg('');
    const { error } = await supabase
      .from('game_players')
      .update({ team, is_ready: false, is_spectator: false, was_human: true })
      .eq('id', humanRow.id);
    if (error) setErrorMsg(error.message);
    else await loadState();
  };

  const hostSetSpectator = async (humanRow: PlayerRow, makeSpec: boolean) => {
    if (!isHost || humanRow.is_ai) return;
    if (makeSpec && !allowSpectators) return;
    setErrorMsg('');
    const { error } = await supabase
      .from('game_players')
      .update({
        is_spectator: makeSpec,
        spectator_status: 'approved',
        team: null,
        is_ready: false,
        was_human: !makeSpec,
      })
      .eq('id', humanRow.id);
    if (error) setErrorMsg(error.message);
    else await loadState();
  };

  const hostSwitchTeam = async (target: PlayerRow) => {
    if (!isHost || !target.team) return;
    const nextTeam: 'A' | 'B' = target.team === 'A' ? 'B' : 'A';
    const nextCount = nextTeam === 'A' ? teamA.length : teamB.length;
    if (nextCount >= game.team_size) {
      setErrorMsg(`${nextTeam === 'A' ? 'Team Gold' : 'Team Cobalt'} is already full.`);
      return;
    }
    setErrorMsg('');
    const { error } = await supabase
      .from('game_players')
      .update({ team: nextTeam, is_ready: target.is_ai ? true : false })
      .eq('id', target.id);
    if (error) setErrorMsg(error.message);
    else await loadState();
  };

  const hostReplaceAiWithHuman = async (aiRow: PlayerRow, humanRow: PlayerRow) => {
    if (!isHost || !aiRow.is_ai || !aiRow.team) return;
    setErrorMsg('');
    const targetTeam = aiRow.team;
    const { error: delErr } = await supabase.from('game_players').delete().eq('id', aiRow.id);
    if (delErr) {
      setErrorMsg(delErr.message);
      return;
    }
    const { error: upErr } = await supabase
      .from('game_players')
      .update({ team: targetTeam, is_ready: false, is_spectator: false, was_human: true })
      .eq('id', humanRow.id);
    if (upErr) setErrorMsg(upErr.message);
    setReplaceTargetAi(null);
    await loadState();
  };

  const hostBanPlayer = async (target: PlayerRow) => {
    if (!isHost || target.is_ai || target.player_id === userId) return;
    setErrorMsg('');
    await Promise.all([
      supabase
        .from('blocked_users')
        .upsert({ blocker_id: userId, blocked_id: target.player_id }, { onConflict: 'blocker_id,blocked_id' }),
      supabase
        .from('friendships')
        .delete()
        .or(`and(user_id.eq.${userId},friend_id.eq.${target.player_id}),and(user_id.eq.${target.player_id},friend_id.eq.${userId})`),
      supabase
        .from('friend_requests')
        .delete()
        .or(`and(from_user_id.eq.${userId},to_user_id.eq.${target.player_id}),and(from_user_id.eq.${target.player_id},to_user_id.eq.${userId})`),
    ]);
    const { error } = await supabase.from('game_players').delete().eq('id', target.id);
    if (error) setErrorMsg(error.message);
    else await loadState();
  };

  const startGame = async () => {
    if (!canStart) return;
    setStarting(true);
    setErrorMsg('');
    try {
      if (waitingHumans.length > 0) {
        const waitIds = waitingHumans.map((w) => w.id);
        await supabase.from('game_players').delete().in('id', waitIds);
      }

      const ordered: PlayerRow[] = [];
      for (let i = 0; i < game.team_size; i++) {
        ordered.push(teamA[i], teamB[i]);
      }

      for (let i = 0; i < ordered.length; i++) {
        const { error: seatErr } = await supabase
          .from('game_players')
          .update({ seat_position: i })
          .eq('id', ordered[i].id);
        if (seatErr) throw new Error(`Seat update failed: ${seatErr.message}`);
      }

      const deck = buildShuffledDeck();
      const cardRows = deck.map((c, idx) => ({
        game_id: game.id,
        player_id: ordered[idx % ordered.length].player_id,
        owner_seat_id: ordered[idx % ordered.length].id,
        suit: c.suit,
        rank: c.rank,
        set_key: c.setKey,
      }));
      const { error: cardErr } = await supabase.from('game_cards').insert(cardRows);
      if (cardErr) throw new Error(`Dealing cards failed: ${cardErr.message}`);

      const { error: moveErr } = await supabase.from('game_moves').insert({
        game_id: game.id,
        message: `Cards dealt to ${ordered.length} players. Waiting for ${ordered[0].display_name} to call.`,
        tone: 'info',
      });
      if (moveErr) throw new Error(`Move log failed: ${moveErr.message}`);

      const { error: gameErr } = await supabase
        .from('games')
        .update({
          status: 'in_progress',
          current_turn_player_id: ordered[0].id,
        })
        .eq('id', game.id);
      if (gameErr) throw new Error(`Starting game failed: ${gameErr.message}`);

      onGameStarted();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to start game.');
      setStarting(false);
    }
  };

  const leaveRoom = async () => {
    wasInRoomRef.current = false;
    if (me) await supabase.from('game_players').delete().eq('id', me.id);
    onLeave();
  };

  const renderSeatCard = (p: PlayerRow, team: 'A' | 'B') => {
    const isSelfHost = p.player_id === game.host_player_id && !p.is_ai;
    const isMe = !p.is_ai && p.player_id === userId;
    const otherTeam: 'A' | 'B' = team === 'A' ? 'B' : 'A';
    const otherTeamHasSpace = (otherTeam === 'A' ? teamA.length : teamB.length) < game.team_size;
    const canAskSwap = Boolean(me?.team && !me.is_spectator && me.team !== team);
    const textCls = team === 'A' ? 'text-amber-300' : 'text-sky-300';
    const boxCls = team === 'A' ? 'bg-amber-500/15 border-amber-500/35' : 'bg-sky-500/15 border-sky-500/35';
    const vStatus = !p.is_ai ? voiceStatusMap[p.player_id] || 'off' : undefined;
    const isHostMuted = !p.is_ai && p.player_id !== game.host_player_id && Boolean(p.is_muted_by_host || mutedAll);
    const isLocalMuted = localMutedPeerIds.includes(p.player_id);

    return (
      <div key={p.id} className={`border rounded-xl px-3 py-2 text-xs space-y-1.5 ${boxCls}`}>
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-1.5 min-w-0">
            {!p.is_ai && <VoiceStatusBadge status={vStatus} hostMuted={isHostMuted} />}
            <span className={`font-bold truncate ${textCls}`}>
              {p.display_name} {isSelfHost ? '(Host)' : ''}
            </span>
          </div>
          <div className="flex items-center gap-1 flex-shrink-0">
            {!p.is_ai && !isMe && (
              <button
                onClick={() => toggleLocalMutePeer(p.player_id)}
                title={isLocalMuted ? 'Unmute for me' : 'Mute for me'}
                className={`p-1 rounded border ${
                  isLocalMuted
                    ? 'bg-rose-500/20 border-rose-500/40 text-rose-300'
                    : 'bg-slate-800/80 border-slate-700 text-slate-300'
                }`}
              >
                {isLocalMuted ? <VolumeX className="w-3 h-3" /> : <Volume2 className="w-3 h-3" />}
              </button>
            )}
            <span className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${p.is_ready ? 'bg-emerald-500/20 text-emerald-300' : 'bg-slate-800/80 text-slate-400'}`}>
              {p.is_ready ? 'Ready' : 'Not Ready'}
            </span>
          </div>
        </div>

        {!isHost && (isMe || canAskSwap) && (
          <div className="flex flex-wrap gap-1 pt-1 border-t border-slate-800/60">
            {isMe && (
              <>
                {otherTeamHasSpace && (
                  <button
                    onClick={() => chooseTeam(otherTeam)}
                    className="px-2 py-0.5 rounded text-[10px] font-semibold bg-slate-800 hover:bg-slate-700 text-slate-200"
                  >
                    Switch Team
                  </button>
                )}
                <button
                  onClick={unseatSelf}
                  className="px-2 py-0.5 rounded text-[10px] font-semibold bg-amber-600/25 hover:bg-amber-600/45 text-amber-200"
                >
                  Unseat
                </button>
                {allowSpectators && (
                  <button
                    onClick={() => toggleSelfSpectator(true)}
                    className="px-2 py-0.5 rounded text-[10px] font-semibold bg-teal-600/25 hover:bg-teal-600/45 text-teal-200"
                  >
                    Spectate
                  </button>
                )}
              </>
            )}
            {canAskSwap && (
              <button
                disabled={pendingSwapToId === p.id}
                onClick={() => requestSeatSwap(p)}
                className="px-2 py-0.5 rounded text-[10px] font-semibold bg-teal-600/30 hover:bg-teal-600/50 text-teal-200 border border-teal-500/40 disabled:opacity-50"
              >
                {p.is_ai ? 'Swap w/ AI' : pendingSwapToId === p.id ? 'Swap Requested...' : 'Ask to Swap'}
              </button>
            )}
          </div>
        )}

        {isHost && (
          <div className="flex flex-wrap gap-1 pt-1 border-t border-slate-800/60">
            <button
              onClick={() => hostSwitchTeam(p)}
              className="px-2 py-0.5 rounded text-[10px] font-semibold bg-slate-800 hover:bg-slate-700 text-slate-200"
            >
              Switch Team
            </button>
            {p.is_ai ? (
              <>
                {waitingHumans.length > 0 && (
                  <button
                    onClick={() => setReplaceTargetAi(p)}
                    className="px-2 py-0.5 rounded text-[10px] font-semibold bg-teal-600/30 hover:bg-teal-600/50 text-teal-200 border border-teal-500/40"
                  >
                    Replace w/ Human
                  </button>
                )}
                <button
                  onClick={() => hostDismissPlayer(p)}
                  className="px-2 py-0.5 rounded text-[10px] font-semibold bg-rose-600/25 hover:bg-rose-600/45 text-rose-200"
                >
                  Dismiss AI
                </button>
              </>
            ) : (
              <>
                <button
                  onClick={() => hostUnseatHuman(p)}
                  className="px-2 py-0.5 rounded text-[10px] font-semibold bg-amber-600/25 hover:bg-amber-600/45 text-amber-200"
                >
                  Unseat
                </button>
                {!isSelfHost && (
                  <>
                    <button
                      onClick={() => toggleHostMutePlayer(p)}
                      className={`px-2 py-0.5 rounded text-[10px] font-semibold ${
                        p.is_muted_by_host ? 'bg-rose-600/35 text-rose-200' : 'bg-slate-700 text-slate-200'
                      }`}
                    >
                      {p.is_muted_by_host ? 'Unmute Mic' : 'Mute Mic'}
                    </button>
                    <button
                      onClick={() => hostDismissPlayer(p)}
                      className="px-2 py-0.5 rounded text-[10px] font-semibold bg-slate-700 hover:bg-slate-600 text-slate-200"
                    >
                      Remove
                    </button>
                    <button
                      onClick={() => hostBanPlayer(p)}
                      className="px-2 py-0.5 rounded text-[10px] font-semibold bg-rose-600/30 hover:bg-rose-600/50 text-rose-200 border border-rose-500/40"
                    >
                      Ban
                    </button>
                  </>
                )}
              </>
            )}
          </div>
        )}
      </div>
    );
  };

  return (
    <div
      className={
        isWide
          ? 'w-full max-w-[1680px] mx-auto px-3 sm:px-5 lg:px-6 py-3 sm:py-4 space-y-3'
          : 'w-full max-w-xl mx-auto px-3 sm:px-4 py-3 sm:py-4 space-y-3'
      }
    >
      {seatModalTeam && (
        <div className="fixed inset-0 z-50 bg-slate-950/80 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="max-w-md w-full bg-slate-900 border border-amber-400/60 rounded-3xl p-6 space-y-4 shadow-2xl text-center">
            <h3 className="text-lg font-extrabold text-amber-300">Seat Occupied!</h3>
            <p className="text-sm text-slate-200 leading-relaxed">
              You occupied a seat in <strong>{seatModalTeam === 'A' ? 'Team Gold' : 'Team Cobalt'}</strong> team. Click ready whenever you are ready to play. The host can start the game only when you are ready.
            </p>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 pt-2">
              <button
                type="button"
                onClick={async () => {
                  setSeatModalTeam(null);
                  await setMyReady(true);
                }}
                className="py-2.5 px-4 rounded-xl text-xs font-bold bg-emerald-600 hover:bg-emerald-500 text-white"
              >
                I am ready now
              </button>
              <button
                type="button"
                onClick={async () => {
                  setSeatModalTeam(null);
                  await setMyReady(false);
                }}
                className="py-2.5 px-4 rounded-xl text-xs font-bold bg-slate-800 hover:bg-slate-700 text-slate-200 border border-slate-700"
              >
                I will be ready soon
              </button>
            </div>
          </div>
        </div>
      )}

      {incomingSwap && (
        <div className="fixed inset-0 z-50 bg-slate-950/80 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="max-w-md w-full bg-slate-900 border border-teal-400/60 rounded-3xl p-6 space-y-4 shadow-2xl text-center">
            <h3 className="text-lg font-extrabold text-teal-300">Seat Swap Request</h3>
            <p className="text-sm text-slate-200 leading-relaxed">
              <strong>{incomingSwap.fromName}</strong> ({incomingSwap.fromTeam === 'A' ? 'Team Gold' : 'Team Cobalt'}) wants to swap seats with you ({incomingSwap.toTeam === 'A' ? 'Team Gold' : 'Team Cobalt'}).
            </p>
            <div className="grid grid-cols-2 gap-2.5 pt-2">
              <button
                type="button"
                onClick={() => respondSeatSwap(true)}
                className="py-2.5 px-4 rounded-xl text-xs font-bold bg-emerald-600 hover:bg-emerald-500 text-white"
              >
                Accept Swap
              </button>
              <button
                type="button"
                onClick={() => respondSeatSwap(false)}
                className="py-2.5 px-4 rounded-xl text-xs font-bold bg-rose-600/30 hover:bg-rose-600/50 text-rose-200 border border-rose-500/40"
              >
                Decline
              </button>
            </div>
          </div>
        </div>
      )}

      {replaceTargetAi && (
        <div className="fixed inset-0 z-50 bg-slate-950/80 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="max-w-sm w-full bg-slate-900 border border-teal-500/50 rounded-2xl p-5 space-y-3 shadow-2xl">
            <div className="text-sm font-bold text-white">
              Replace {replaceTargetAi.display_name} ({replaceTargetAi.team === 'A' ? 'Team Gold' : 'Team Cobalt'})
            </div>
            <div className="space-y-1.5">
              {waitingHumans.map((h) => (
                <button
                  key={h.id}
                  onClick={() => hostReplaceAiWithHuman(replaceTargetAi, h)}
                  className="w-full text-left px-3 py-2 rounded-xl bg-slate-800 hover:bg-teal-600/30 border border-slate-700 text-xs font-bold text-white"
                >
                  Assign {h.display_name} to this seat
                </button>
              ))}
            </div>
            <button
              onClick={() => setReplaceTargetAi(null)}
              className="w-full py-2 rounded-xl text-xs font-semibold bg-slate-800 text-slate-300"
            >
              Cancel
            </button>
          </div>
        </div>
      )}

      {me && !me.team && !me.is_spectator && isFullWithHumans && !fullAlertDismissed && (
        <div className="bg-amber-500/15 border border-amber-400/60 rounded-2xl px-4 py-3 flex items-center justify-between gap-3">
          <div className="text-xs sm:text-sm font-semibold text-amber-200">
            The room is full. You may stay until game starts.
          </div>
          <button
            onClick={() => setFullAlertDismissed(true)}
            className="px-2.5 py-1 rounded-lg text-[11px] font-bold bg-slate-800 text-slate-200"
          >
            OK
          </button>
        </div>
      )}

      <div className="bg-slate-900 border border-slate-800 rounded-2xl p-5 flex flex-wrap items-center justify-between gap-3">
        <div>
          <div className="text-xs text-slate-400">Room Code ({visibilityLabel})</div>
          <div className="flex flex-wrap items-center gap-2 mt-0.5">
            <span className="text-2xl font-extrabold tracking-widest text-teal-300">{game.room_code}</span>
            <button
              onClick={() => { navigator.clipboard?.writeText(game.room_code); setCopied(true); setTimeout(() => setCopied(false), 1500); }}
              className="px-2.5 py-1 rounded-lg text-xs font-semibold bg-slate-800 hover:bg-slate-700 text-slate-200 border border-slate-700"
            >
              {copied ? 'Copied!' : 'Copy Code'}
            </button>
            <button
              type="button"
              onClick={shareInviteLink}
              className="inline-flex items-center gap-1.5 px-3 py-1 rounded-lg text-xs font-bold bg-teal-600/25 hover:bg-teal-600/40 text-teal-200 border border-teal-400/50"
            >
              <Share2 className="w-3.5 h-3.5" />
              {linkCopied ? 'Link Copied!' : 'Share Invite Link'}
            </button>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {isHost && (
            <button
              onClick={toggleHostMuteAll}
              className={`inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-[11px] font-bold border ${
                mutedAll
                  ? 'bg-rose-500/20 border-rose-500/40 text-rose-200'
                  : 'bg-slate-800 border-slate-700 text-slate-200'
              }`}
            >
              {mutedAll ? <MicOff className="w-3.5 h-3.5" /> : <Mic className="w-3.5 h-3.5" />}
              {mutedAll ? 'Unmute All' : 'Mute All'}
            </button>
          )}
          <VoiceChat
            roomChannel={`voice_wait_${gameId}`}
            userId={userId}
            displayName={me?.display_name || 'Player'}
            forceMuted={myForceMuted}
            localMutedPeerIds={localMutedPeerIds}
            onStatusMapChange={setVoiceStatusMap}
          />
          {isHost && seatedPlayers.length < requiredTotal && (
            <button onClick={fillEmptyWithAI} className="px-3 py-2 rounded-xl text-xs font-bold bg-sky-600 hover:bg-sky-500 text-white">
              Fill Empty Seats with AI
            </button>
          )}
          <button onClick={leaveRoom} className="px-3 py-2 rounded-xl text-xs font-semibold bg-slate-800 hover:bg-slate-700 text-slate-300">
            Leave
          </button>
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

      {/* Room Rules */}
      <div className="bg-slate-900 border border-slate-800 rounded-2xl px-4 py-3 flex flex-wrap items-center justify-between gap-3 text-xs">
        <div className="flex items-center gap-2">
          <span className="text-slate-400 font-semibold">Table Size:</span>
          {isHost ? (
            <div className="flex gap-1">
              {([3, 4] as const).map((sz) => (
                <button
                  key={sz}
                  type="button"
                  onClick={() => updateTableSize(sz)}
                  className={`px-2.5 py-1 rounded-lg font-bold border ${
                    game.team_size === sz
                      ? 'bg-teal-600 border-teal-400 text-white'
                      : 'bg-slate-800 border-slate-700 text-slate-300'
                  }`}
                >
                  {sz === 3 ? '3v3 (6)' : '4v4 (8)'}
                </button>
              ))}
            </div>
          ) : (
            <span className="font-bold text-teal-300">{game.team_size === 3 ? '3v3 (6)' : '4v4 (8)'}</span>
          )}
        </div>

        <div className="flex items-center gap-2">
          <span className="text-slate-400 font-semibold">Turn Timer:</span>
          {isHost ? (
            <div className="flex gap-1">
              {[0, 30, 45, 60].map((sec) => (
                <button
                  key={sec}
                  type="button"
                  onClick={() => updateRoomOption({ turn_seconds: sec })}
                  className={`px-2.5 py-1 rounded-lg font-bold border ${
                    turnSeconds === sec
                      ? 'bg-teal-600 border-teal-400 text-white'
                      : 'bg-slate-800 border-slate-700 text-slate-300'
                  }`}
                >
                  {sec === 0 ? 'Off' : `${sec}s`}
                </button>
              ))}
            </div>
          ) : (
            <span className="font-bold text-teal-300">{turnSeconds === 0 ? 'Off' : `${turnSeconds}s`}</span>
          )}
        </div>

        <div className="flex items-center gap-2">
          <span className="text-slate-400 font-semibold">AI Level:</span>
          {isHost ? (
            <div className="flex gap-1">
              {(['casual', 'smart', 'ruthless'] as const).map((lvl) => (
                <button
                  key={lvl}
                  type="button"
                  onClick={() => updateRoomOption({ ai_difficulty: lvl })}
                  className={`px-2.5 py-1 rounded-lg font-bold capitalize border ${
                    aiDifficulty === lvl
                      ? 'bg-amber-500/20 border-amber-400 text-amber-200'
                      : 'bg-slate-800 border-slate-700 text-slate-300'
                  }`}
                >
                  {lvl}
                </button>
              ))}
            </div>
          ) : (
            <span className="font-bold text-amber-300 capitalize">{aiDifficulty}</span>
          )}
        </div>

        <div className="flex items-center gap-2">
          <span className="text-slate-400 font-semibold flex items-center gap-1">
            <Eye className="w-3.5 h-3.5 text-teal-300" />
            Spectators:
          </span>
          {isHost ? (
            <button
              type="button"
              onClick={() => updateRoomOption({ allow_spectators: !allowSpectators })}
              className={`px-2.5 py-1 rounded-lg font-bold border ${
                allowSpectators
                  ? 'bg-teal-600/30 border-teal-400 text-teal-200'
                  : 'bg-slate-800 border-slate-700 text-slate-400'
              }`}
            >
              {allowSpectators ? 'Allowed' : 'Off'}
            </button>
          ) : (
            <span className="font-bold text-teal-300">{allowSpectators ? 'Allowed' : 'Off'}</span>
          )}
        </div>
      </div>

      {me && allowSpectators && (
        <div className="bg-slate-900 border border-teal-500/35 rounded-2xl px-4 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs">
          <span className="text-slate-300">
            Current role:{' '}
            <strong className={me.is_spectator ? 'text-teal-300' : 'text-amber-300'}>
              {me.is_spectator ? 'Spectator' : 'Player'}
            </strong>
          </span>
          {me.is_spectator ? (
            <button
              type="button"
              onClick={() => toggleSelfSpectator(false)}
              className="px-3 py-1.5 rounded-lg font-bold bg-amber-500 hover:bg-amber-400 text-slate-950"
            >
              Switch to Player
            </button>
          ) : (
            !isHost && (
              <button
                type="button"
                onClick={() => toggleSelfSpectator(true)}
                className="px-3 py-1.5 rounded-lg font-bold bg-slate-800 hover:bg-slate-700 text-teal-200 border border-teal-500/40"
              >
                Switch to Spectator
              </button>
            )
          )}
        </div>
      )}

      {errorMsg && (
        <div className="bg-rose-500/15 border border-rose-500/50 text-rose-300 text-xs font-semibold rounded-xl px-4 py-3">
          {errorMsg}
        </div>
      )}

      {infoMsg && (
        <div className="bg-teal-500/15 border border-teal-500/50 text-teal-200 text-xs font-semibold rounded-xl px-4 py-3">
          {infoMsg}
        </div>
      )}

      <div
        className={
          isWide
            ? 'grid grid-cols-1 md:grid-cols-2 lg:grid-cols-12 gap-3 sm:gap-4 items-start'
            : 'grid grid-cols-1 gap-3 sm:gap-4 items-start'
        }
      >
        <div className={isWide ? 'lg:col-span-8 grid grid-cols-1 sm:grid-cols-2 gap-3 sm:gap-4 items-start' : 'grid grid-cols-1 gap-3 sm:gap-4 items-start'}>
        <div className="bg-slate-900 border border-amber-500/40 rounded-2xl p-4 space-y-3">
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-bold text-amber-400 uppercase tracking-wider">Team Gold ({teamA.length}/{game.team_size})</h3>
            <button
              disabled={teamA.length >= game.team_size || (me?.team === 'A' && !me?.is_spectator)}
              onClick={() => chooseTeam('A')}
              className="px-3 py-1 rounded-lg text-xs font-bold bg-amber-500 hover:bg-amber-400 text-slate-950 disabled:opacity-40"
            >
              Join Gold
            </button>
          </div>
          <div className="space-y-1.5">
            {teamA.map((p) => renderSeatCard(p, 'A'))}
          </div>
        </div>

        <div className="bg-slate-900 border border-sky-500/40 rounded-2xl p-4 space-y-3">
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-bold text-sky-400 uppercase tracking-wider">Team Cobalt ({teamB.length}/{game.team_size})</h3>
            <button
              disabled={teamB.length >= game.team_size || (me?.team === 'B' && !me?.is_spectator)}
              onClick={() => chooseTeam('B')}
              className="px-3 py-1 rounded-lg text-xs font-bold bg-sky-500 hover:bg-sky-400 text-slate-950 disabled:opacity-40"
            >
              Join Cobalt
            </button>
          </div>
          <div className="space-y-1.5">
            {teamB.map((p) => renderSeatCard(p, 'B'))}
          </div>
        </div>
        </div>

        <div className={isWide ? 'md:col-span-2 lg:col-span-4 space-y-3 sm:space-y-4' : 'space-y-3 sm:space-y-4'}>
      {waitingHumans.length > 0 && (
        <div className="bg-slate-900 border border-slate-800 rounded-2xl p-4 space-y-2">
          <div className="text-xs font-bold uppercase tracking-wider text-teal-300">
            Waiting in Lobby ({waitingHumans.length})
          </div>
          <div className="space-y-1.5">
            {waitingHumans.map((h) => (
              <div key={h.id} className="flex flex-wrap items-center justify-between gap-2 bg-slate-800/60 border border-slate-700/60 rounded-xl px-3 py-2 text-xs">
                <div className="flex items-center gap-1.5">
                  <VoiceStatusBadge
                    status={voiceStatusMap[h.player_id] || 'off'}
                    hostMuted={h.player_id !== game.host_player_id && Boolean(h.is_muted_by_host || mutedAll)}
                  />
                  <span className="font-bold text-white">{h.display_name}</span>
                  <span className="text-slate-400 ml-1">— {getHumanStatusText(h)}</span>
                </div>
                {isHost && (
                  <div className="flex flex-wrap gap-1.5">
                    {teamA.length < game.team_size && (
                      <button
                        onClick={() => hostSeatWaitingHuman(h, 'A')}
                        className="px-2 py-0.5 rounded text-[10px] font-semibold bg-amber-500/25 hover:bg-amber-500/45 text-amber-200 border border-amber-500/40"
                      >
                        Seat Gold
                      </button>
                    )}
                    {teamB.length < game.team_size && (
                      <button
                        onClick={() => hostSeatWaitingHuman(h, 'B')}
                        className="px-2 py-0.5 rounded text-[10px] font-semibold bg-sky-500/25 hover:bg-sky-500/45 text-sky-200 border border-sky-500/40"
                      >
                        Seat Cobalt
                      </button>
                    )}
                    {allowSpectators && (
                      <button
                        onClick={() => hostSetSpectator(h, true)}
                        className="px-2 py-0.5 rounded text-[10px] font-semibold bg-teal-600/25 hover:bg-teal-600/45 text-teal-200 border border-teal-500/40"
                      >
                        Make Spectator
                      </button>
                    )}
                    {h.player_id !== userId && (
                      <>
                        <button
                          onClick={() => hostDismissPlayer(h)}
                          className="px-2 py-0.5 rounded text-[10px] font-semibold bg-slate-700 hover:bg-slate-600 text-slate-200"
                        >
                          Remove
                        </button>
                        <button
                          onClick={() => hostBanPlayer(h)}
                          className="px-2 py-0.5 rounded text-[10px] font-semibold bg-rose-600/30 hover:bg-rose-600/50 text-rose-200 border border-rose-500/40"
                        >
                          Ban
                        </button>
                      </>
                    )}
                  </div>
                )}
              </div>
            ))}
          </div>
        </div>
      )}

      {spectators.length > 0 && (
        <div className="bg-slate-900 border border-teal-500/30 rounded-2xl p-4 space-y-2">
          <div className="text-xs font-bold uppercase tracking-wider text-teal-300 flex items-center gap-1.5">
            <Eye className="w-3.5 h-3.5" />
            Spectators ({spectators.length})
          </div>
          <div className="space-y-1.5">
            {spectators.map((s) => (
              <div key={s.id} className="flex flex-wrap items-center justify-between gap-2 bg-slate-800/50 border border-slate-700/60 rounded-xl px-3 py-2 text-xs">
                <div className="flex items-center gap-1.5">
                  <VoiceStatusBadge
                    status={voiceStatusMap[s.player_id] || 'off'}
                    hostMuted={s.player_id !== game.host_player_id && Boolean(s.is_muted_by_host || mutedAll)}
                  />
                  <span className="font-bold text-teal-200">{s.display_name}</span>
                </div>
                {isHost && (
                  <div className="flex flex-wrap gap-1.5">
                    <button
                      onClick={() => hostSetSpectator(s, false)}
                      className="px-2 py-0.5 rounded text-[10px] font-semibold bg-amber-500/20 hover:bg-amber-500/40 text-amber-200"
                    >
                      Make Player
                    </button>
                    {s.player_id !== userId && (
                      <>
                        <button
                          onClick={() => hostDismissPlayer(s)}
                          className="px-2 py-0.5 rounded text-[10px] font-semibold bg-slate-700 hover:bg-slate-600 text-slate-200"
                        >
                          Remove
                        </button>
                        <button
                          onClick={() => hostBanPlayer(s)}
                          className="px-2 py-0.5 rounded text-[10px] font-semibold bg-rose-600/30 hover:bg-rose-600/50 text-rose-200 border border-rose-500/40"
                        >
                          Ban
                        </button>
                      </>
                    )}
                  </div>
                )}
              </div>
            ))}
          </div>
        </div>
      )}

      <div className="bg-slate-900 border border-slate-800 rounded-2xl p-4 space-y-2">
        <div className="text-xs font-bold uppercase tracking-wider text-slate-400">
          Room Status ({allHumans.length} {allHumans.length === 1 ? 'Human' : 'Humans'})
        </div>
        <div className="space-y-1.5">
          {allHumans.map((p) => (
            <div key={p.id} className="flex items-center justify-between gap-2 bg-slate-950/60 border border-slate-800 rounded-xl px-3 py-2 text-xs">
              <div className="flex items-center gap-1.5 min-w-0">
                <VoiceStatusBadge
                  status={voiceStatusMap[p.player_id] || 'off'}
                  hostMuted={p.player_id !== game.host_player_id && Boolean(p.is_muted_by_host || mutedAll)}
                />
                <span className="font-bold text-slate-200 truncate">
                  {p.display_name} {p.player_id === game.host_player_id ? '(Host)' : ''}
                </span>
              </div>
              <span className={`px-2.5 py-0.5 rounded-full text-[10px] font-bold ${
                p.is_spectator
                  ? 'bg-teal-500/20 text-teal-300 border border-teal-500/40'
                  : p.is_ready && p.team
                    ? 'bg-emerald-500/20 text-emerald-300 border border-emerald-500/40'
                    : p.team
                      ? 'bg-amber-500/20 text-amber-300 border border-amber-500/40'
                      : 'bg-slate-800 text-slate-300 border border-slate-700'
              }`}>
                {getHumanStatusText(p)}
              </span>
            </div>
          ))}
        </div>
      </div>
        </div>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-3 bg-slate-900 border border-slate-800 rounded-2xl p-4">
        <button
          disabled={!me?.team || Boolean(me?.is_spectator)}
          onClick={() => setMyReady(!me?.is_ready)}
          className={`px-5 py-2.5 rounded-xl font-bold text-sm transition ${
            me?.is_ready && !me?.is_spectator
              ? 'bg-emerald-600 hover:bg-emerald-500 text-white'
              : 'bg-slate-800 hover:bg-slate-700 text-slate-200 border border-slate-700 disabled:opacity-40'
          }`}
        >
          {me?.is_spectator ? 'Spectating' : me?.is_ready ? '✓ Ready (Click to Unready)' : 'Click Ready'}
        </button>

        {isHost && hostHasTeam && (
          <button
            disabled={!canStart}
            onClick={startGame}
            className="px-6 py-2.5 rounded-xl font-bold text-sm bg-teal-600 hover:bg-teal-500 text-white disabled:bg-slate-800 disabled:text-slate-500 disabled:cursor-not-allowed transition"
          >
            {starting ? 'Starting...' : canStart ? 'Start Game' : `Waiting (${seatedPlayers.filter((p) => p.is_ready).length}/${requiredTotal} Ready)`}
          </button>
        )}
      </div>
    </div>
  );
}
