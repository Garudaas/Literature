import { VoiceChat } from './VoiceChat';
import { useEffect, useRef, useState } from 'react';
import confetti from 'canvas-confetti';
import { Eye, Mic, MicOff } from 'lucide-react';
import { supabase } from '../lib/supabase';
import { AIDifficulty, ALL_SETS, cardLabel, chooseIntelligentAIMove, computeTeamScores, getSuitMeta, groupCardsByHierarchy, parseCardTokens, sortCards } from '../lib/gameLogic';
import { sound } from '../lib/soundEngine';
import { getUserPreferences } from './SettingsPage';
import { t } from '../lib/i18n';
import { VoiceChat, VoiceStatusBadge, VoiceUserStatus } from './VoiceChat';
import { useEffect, useRef, useState } from 'react';
import { Eye, Mic, MicOff, Volume2, VolumeX } from 'lucide-react';
import { supabase } from '../lib/supabase';
import { AIDifficulty, buildShuffledDeck } from '../lib/gameLogic';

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

export function WaitingRoom({ gameId, userId, onLeave, onGameStarted }: WaitingRoomProps) {
  const [game, setGame] = useState<GameRow | null>(null);
  const [players, setPlayers] = useState<PlayerRow[]>([]);
  const [copied, setCopied] = useState(false);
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
  const channelRef = useRef<ReturnType<typeof supabase.channel> | null>(null);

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
  const me = players.find((p) => p.player_id === userId && !p.is_ai);
  const myForceMuted = !isHost && Boolean(me?.is_muted_by_host || mutedAll);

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
    if (!isHost) return;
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
    <div className="max-w-3xl mx-auto p-4 sm:p-6 space-y-5">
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
          <div className="text-xs text-slate-400">Room Code ({game.is_public ? 'Public' : 'Private'})</div>
          <div className="flex items-center gap-2 mt-0.5">
            <span className="text-2xl font-extrabold tracking-widest text-teal-300">{game.room_code}</span>
            <button
              onClick={() => { navigator.clipboard?.writeText(game.room_code); setCopied(true); setTimeout(() => setCopied(false), 1500); }}
              className="px-2.5 py-1 rounded-lg text-xs font-semibold bg-slate-800 hover:bg-slate-700 text-slate-200 border border-slate-700"
            >
              {copied ? 'Copied!' : 'Copy'}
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
        </div>
      </div>

      {/* Room Rules */}
      <div className="bg-slate-900 border border-slate-800 rounded-2xl px-4 py-3 flex flex-wrap items-center justify-between gap-3 text-xs">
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

      <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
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
interface SeatPlayer {
  id: string;
  player_id: string;
  display_name: string;
  team: 'A' | 'B' | null;
  is_ai: boolean;
  was_human?: boolean;
  human_name?: string | null;
  is_spectator?: boolean;
  spectator_status?: string;
  is_muted_by_host?: boolean;
  no_requests?: boolean;
  seat_position: number;
}

interface CardRow {
  id: string;
  owner_seat_id: string;
  suit: string;
  rank: string;
  set_key: string;
  is_on_table: boolean;
  claimed_by_team: string | null;
}

interface PendingCall {
  callerSeatId: string;
  targetSeatId: string;
  setKey: string;
  suit: string;
  rank: string;
  isIntraTeam: boolean;
  targetHasCard: boolean;
  status: 'awaiting_target' | 'collected' | 'missed' | 'tick' | 'wrong_reveal';
  revealOwners?: Array<{ rank: string; suit: string; ownerName: string; ownerTeam?: 'A' | 'B' }>;
}

interface PauseState {
  leftSeatId: string;
  leftPlayerId: string;
  leftPlayerName: string;
  pausedAt: string;
  soloHuman: boolean;
}

interface SpectatorState {
  muted_all?: boolean;
  denied_spectator_counts?: Record<string, number>;
  denied_replace_counts?: Record<string, number>;
  left_permanently_ids?: string[];
}

interface ReplaceRequestPayload {
  action: 'spec_request_replace' | 'host_invite_replace' | 'replace_denied';
  specRowId: string;
  specPlayerId: string;
  specName: string;
  aiSeatId?: string;
  aiName?: string;
  team?: 'A' | 'B';
}

interface GameTableProps {
  gameId: string;
  userId: string;
  onExit: () => void;
}

const QUICK_REACTIONS = [
  '👏 Nice steal!',
  '🔥 Great call!',
  '🤔 Thinking...',
  '😅 Unlucky!',
  '🎯 Sharp memory!',
  '🏆 GG!',
];

function ColoredCardText({ text }: { text: string }) {
  return (
    <>
      {parseCardTokens(text).map((tok, i) =>
        tok.colorClass ? (
          <span key={i} className={`inline-block px-1.5 py-0.5 mx-0.5 rounded bg-white font-bold ${tok.colorClass}`}>
            {tok.text}
          </span>
        ) : (
          <span key={i}>{tok.text}</span>
        )
      )}
    </>
  );
}

const teamCardStyle = (team: 'A' | 'B', active = false) =>
  team === 'A'
    ? active
      ? 'bg-amber-500/30 border-amber-300 ring-2 ring-amber-400/60 text-amber-200'
      : 'bg-amber-500/15 border-amber-500/40 text-amber-300 hover:bg-amber-500/25'
    : active
      ? 'bg-sky-500/30 border-sky-300 ring-2 ring-sky-400/60 text-sky-200'
      : 'bg-sky-500/15 border-sky-500/40 text-sky-300 hover:bg-sky-500/25';

const teamBadgeStyle = (team?: 'A' | 'B' | null) =>
  team === 'A'
    ? 'bg-amber-500/20 border-amber-500/40 text-amber-300'
    : 'bg-sky-500/20 border-sky-500/40 text-sky-300';

export function GameTable({ gameId, userId, onExit }: GameTableProps) {
  const prefs = getUserPreferences();
  const lang = prefs.guideLang;
  const largeCards = prefs.cardSize === 'large';

  const [players, setPlayers] = useState<SeatPlayer[]>([]);
  const [cards, setCards] = useState<CardRow[]>([]);
  const [moves, setMoves] = useState<Array<{ id: string; message: string; tone: string }>>([]);
  const [currentTurnSeatId, setCurrentTurnSeatId] = useState<string | null>(null);
  const [pendingCall, setPendingCall] = useState<PendingCall | null>(null);
  const [claimedSets, setClaimedSets] = useState<Record<string, 'A' | 'B'>>({});
  const [hostPlayerId, setHostPlayerId] = useState<string>('');
  const [turnSeconds, setTurnSeconds] = useState<number>(0);
  const [aiDifficulty, setAiDifficulty] = useState<AIDifficulty>('smart');
  const [pauseState, setPauseState] = useState<PauseState | null>(null);
  const [spectatorState, setSpectatorState] = useState<SpectatorState>({});
  const [pauseCountdown, setPauseCountdown] = useState<number>(60);
  const [onlineUserIds, setOnlineUserIds] = useState<Set<string>>(new Set());
  const [timeLeft, setTimeLeft] = useState<number | null>(null);
  const [reactionToast, setReactionToast] = useState<{ id: number; sender: string; text: string } | null>(null);
  const [selectedSetKey, setSelectedSetKey] = useState<string | null>(null);
  const [selectedRank, setSelectedRank] = useState<string | null>(null);
  const [selectedTargetSeatId, setSelectedTargetSeatId] = useState<string | null>(null);
  const [muted, setMuted] = useState(() => prefs.soundMuted);
  const [mobileView, setMobileView] = useState(() => window.innerWidth < 640);
  const [aiPaused, setAiPaused] = useState(false);
  const [aiSpeedMs, setAiSpeedMs] = useState(() => prefs.defaultAiSpeedMs);
  const [dealingAnimDone, setDealingAnimDone] = useState(false);
  const [incomingSpecReplaceReq, setIncomingSpecReplaceReq] = useState<ReplaceRequestPayload | null>(null);
  const [incomingHostInvite, setIncomingHostInvite] = useState<ReplaceRequestPayload | null>(null);
  const [inviteSpecTarget, setInviteSpecTarget] = useState<SeatPlayer | null>(null);
  const [replaceRequested, setReplaceRequested] = useState(false);

  const lastStatusRef = useRef<string>('');
  const dealPlayedRef = useRef(false);
  const statsRecordedRef = useRef(false);
  const reclaimedRef = useRef(false);
  const leavingPermRef = useRef(false);
  const wasPresentRef = useRef(false);
  const channelRef = useRef<ReturnType<typeof supabase.channel> | null>(null);
  const playersRef = useRef<SeatPlayer[]>([]);
  const pauseStateRef = useRef<PauseState | null>(null);
  const hostIdRef = useRef<string>('');

  useEffect(() => {
    playersRef.current = players;
  }, [players]);

  useEffect(() => {
    pauseStateRef.current = pauseState;
  }, [pauseState]);

  useEffect(() => {
    hostIdRef.current = hostPlayerId;
  }, [hostPlayerId]);

  useEffect(() => {
    sound.setMuted(prefs.soundMuted);
  }, []);

  const loadAll = async () => {
    const [{ data: g }, { data: p }, { data: c }, { data: m }] = await Promise.all([
      supabase.from('games').select('*').eq('id', gameId).single(),
      supabase.from('game_players').select('*').eq('game_id', gameId).order('seat_position'),
      supabase.from('game_cards').select('*').eq('game_id', gameId),
      supabase.from('game_moves').select('*').eq('game_id', gameId).order('created_at', { ascending: false }).limit(50),
    ]);
    if (g) {
      setCurrentTurnSeatId(g.current_turn_player_id);
      setPendingCall(g.pending_call);
      setClaimedSets(g.claimed_sets || {});
      setHostPlayerId(g.host_player_id);
      setTurnSeconds(g.turn_seconds ?? 0);
      setAiDifficulty((g.ai_difficulty as AIDifficulty) || 'smart');
      setPauseState(g.pause_state ?? null);
      setSpectatorState((g.spectator_state || {}) as SpectatorState);

      const sig = g.pending_call ? `${g.pending_call.callerSeatId}_${g.pending_call.rank}_${g.pending_call.status}` : '';
      if (sig && sig !== lastStatusRef.current) {
        lastStatusRef.current = sig;
        const st = g.pending_call.status;
        if (st === 'awaiting_target') {
          if (g.pending_call.isIntraTeam) sound.intraAsk();
          else sound.ask();
        } else if (st === 'collected') sound.collected();
        else if (st === 'missed') sound.missed();
        else if (st === 'tick') {
          sound.tick();
          sound.victory();
          confetti({ particleCount: 90, spread: 70, origin: { y: 0.6 } });
        } else if (st === 'wrong_reveal') sound.sadWrong();
      }
    }
    if (p) {
      setPlayers(p);
      const mine = p.some((row) => row.player_id === userId && (!row.is_ai || row.was_human || row.is_spectator));
      if (mine) wasPresentRef.current = true;
      else if (wasPresentRef.current && !leavingPermRef.current) {
        onExit();
      }
    }
    if (c) setCards(c);
    if (m) setMoves(m);
  };

  useEffect(() => {
    loadAll();
    const ch = supabase
      .channel(`game_${gameId}`, { config: { presence: { key: userId } } })
      .on('postgres_changes', { event: '*', schema: 'public', table: 'games', filter: `id=eq.${gameId}` }, loadAll)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'game_players', filter: `game_id=eq.${gameId}` }, loadAll)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'game_cards', filter: `game_id=eq.${gameId}` }, loadAll)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'game_moves', filter: `game_id=eq.${gameId}` }, loadAll)
      .on('broadcast', { event: 'reaction' }, ({ payload }) => {
        if (!payload?.text) return;
        const id = Date.now();
        setReactionToast({ id, sender: payload.sender || 'Player', text: payload.text });
        window.setTimeout(() => {
          setReactionToast((cur) => (cur?.id === id ? null : cur));
        }, 3200);
      })
      .on('broadcast', { event: 'spectator_replace' }, ({ payload }) => {
        const req = payload as ReplaceRequestPayload;
        if (!req) return;
        if (req.action === 'spec_request_replace' && userId === hostIdRef.current) {
          setIncomingSpecReplaceReq(req);
        } else if (req.action === 'host_invite_replace' && req.specPlayerId === userId) {
          setIncomingHostInvite(req);
        } else if (req.action === 'replace_denied' && req.specPlayerId === userId) {
          setReplaceRequested(false);
          loadAll();
        }
      })
      .on('presence', { event: 'sync' }, () => {
        const state = ch.presenceState();
        setOnlineUserIds(new Set(Object.keys(state)));
      })
      .on('presence', { event: 'leave' }, async ({ key }) => {
        if (!key || key === userId) return;
        const list = playersRef.current;
        const leftSeat = list.find((p) => p.player_id === key && !p.is_ai && !p.is_spectator && Boolean(p.team));
        if (!leftSeat || pauseStateRef.current) return;
        const remainingHumans = list.filter((p) => !p.is_ai && !p.is_spectator && Boolean(p.team) && p.player_id !== key);
        const soloHuman = remainingHumans.length === 0;
        const nextPause: PauseState = {
          leftSeatId: leftSeat.id,
          leftPlayerId: leftSeat.player_id,
          leftPlayerName: leftSeat.human_name || leftSeat.display_name,
          pausedAt: new Date().toISOString(),
          soloHuman,
        };
        await supabase.from('games').update({ pause_state: nextPause }).eq('id', gameId);
      })
      .subscribe(async (status) => {
        if (status === 'SUBSCRIBED') {
          await ch.track({ user_id: userId, joined_at: new Date().toISOString() });
        }
      });

    channelRef.current = ch;
    return () => {
      supabase.removeChannel(ch);
      channelRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [gameId, userId]);

  const seatedPlayers = players.filter((p) => !p.is_spectator && (p.team === 'A' || p.team === 'B'));
  const aiSeats = seatedPlayers.filter((p) => p.is_ai);
  const approvedSpectators = players.filter((p) => !p.is_ai && p.is_spectator && p.spectator_status !== 'pending');
  const pendingSpectators = players.filter((p) => !p.is_ai && p.is_spectator && p.spectator_status === 'pending');

  useEffect(() => {
    if (seatedPlayers.length > 0 && !dealPlayedRef.current) {
      dealPlayedRef.current = true;
      const tmr = setTimeout(() => {
        sound.dealBurst(Math.min(seatedPlayers.length * 2, 12));
        setDealingAnimDone(true);
      }, 900);
      return () => clearTimeout(tmr);
    }
  }, [seatedPlayers.length]);

  useEffect(() => {
    if (selectedSetKey && claimedSets[selectedSetKey]) {
      setSelectedSetKey(null);
      setSelectedRank(null);
      setSelectedTargetSeatId(null);
    }
  }, [claimedSets, selectedSetKey]);

  const myRow = players.find((p) => p.player_id === userId && (!p.is_ai || p.was_human || p.is_spectator));
  const isSpectator = Boolean(myRow?.is_spectator);
  const isPendingSpectator = Boolean(isSpectator && myRow?.spectator_status === 'pending');
  const mySeat = isSpectator ? undefined : myRow;
  const myHand = mySeat ? cards.filter((c) => c.owner_seat_id === mySeat.id && !c.is_on_table && !c.claimed_by_team) : [];
  const tableCards = sortCards(cards.filter((c) => c.is_on_table && !c.claimed_by_team));

  useEffect(() => {
    if (!mySeat || reclaimedRef.current || leavingPermRef.current) return;
    if (spectatorState.left_permanently_ids?.includes(userId)) return;
    const needsUnpause = pauseState?.leftPlayerId === userId;
    const needsReclaim = mySeat.is_ai && mySeat.was_human;
    if (!needsUnpause && !needsReclaim) return;

    reclaimedRef.current = true;
    (async () => {
      const cleanName = mySeat.human_name || mySeat.display_name.replace(/ \(AI\)$/, '');
      if (needsReclaim) {
        await supabase
          .from('game_players')
          .update({ is_ai: false, display_name: cleanName })
          .eq('id', mySeat.id);
      }
      if (needsUnpause) {
        await supabase.from('games').update({ pause_state: null }).eq('id', gameId);
      }
      await supabase.from('game_moves').insert({
        game_id: gameId,
        message: `✅ ${cleanName} rejoined the game!`,
        tone: 'success',
      });
      await loadAll();
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mySeat?.id, mySeat?.is_ai, pauseState?.leftPlayerId]);

  const onlineHumanSeats = seatedPlayers.filter((p) => !p.is_ai && onlineUserIds.has(p.player_id));
  const hostSeat = seatedPlayers.find((p) => p.player_id === hostPlayerId && !p.is_ai);
  const aiRunnerId =
    hostSeat && onlineUserIds.has(hostSeat.player_id)
      ? hostSeat.player_id
      : onlineHumanSeats[0]?.player_id || hostPlayerId;

  const isHost = userId === hostPlayerId;
  const { pointsA, pointsB, setsA, setsB, totalClaimed } = computeTeamScores(claimedSets);
  const matchOver = totalClaimed === 8 && !pendingCall;
  const isPausedByLeave = Boolean(pauseState);
  const isMyTurn = Boolean(mySeat && !mySeat.is_ai && currentTurnSeatId === mySeat.id && !pendingCall && dealingAnimDone && !isPausedByLeave);
  const isLockedToTable = tableCards.length > 0;
  const activeTableSetKey = isLockedToTable ? tableCards[0].set_key : null;

  const mutedAll = Boolean(spectatorState.muted_all);
  const myForceMuted = isSpectator
    ? Boolean(myRow?.is_muted_by_host || mutedAll)
    : !isHost && mutedAll;

  const myDeniedReplaceCount = spectatorState.denied_replace_counts?.[userId] || 0;
  const canRequestReplaceAI =
    isSpectator &&
    !isPendingSpectator &&
    aiSeats.length > 0 &&
    !myRow?.no_requests &&
    myDeniedReplaceCount <= 3;

  useEffect(() => {
    if (!pauseState) {
      setPauseCountdown(60);
      return;
    }
    if (pauseState.soloHuman) return;

    const updateClock = () => {
      const elapsed = Math.floor((Date.now() - new Date(pauseState.pausedAt).getTime()) / 1000);
      const rem = Math.max(0, 60 - elapsed);
      setPauseCountdown(rem);
      if (rem === 0 && userId === aiRunnerId) {
        const leftName = pauseState.leftPlayerName;
        const leftId = pauseState.leftSeatId;
        (async () => {
          await supabase
            .from('game_players')
            .update({ is_ai: true, was_human: true, human_name: leftName, display_name: `${leftName} (AI)` })
            .eq('id', leftId);
          await supabase.from('games').update({ pause_state: null }).eq('id', gameId);
          await supabase.from('game_moves').insert({
            game_id: gameId,
            message: `🤖 ${leftName} (AI) replaced ${leftName}. Game resumed.`,
            tone: 'info',
          });
        })();
      }
    };

    updateClock();
    const iv = window.setInterval(updateClock, 1000);
    return () => window.clearInterval(iv);
  }, [pauseState, userId, aiRunnerId, gameId]);

  useEffect(() => {
    if (!matchOver || userId !== aiRunnerId || statsRecordedRef.current) return;
    statsRecordedRef.current = true;
    const winTeam = pointsA > pointsB ? 'A' : pointsB > pointsA ? 'B' : 'DRAW';
    supabase
      .rpc('record_match_stats', {
        p_game_id: gameId,
        p_winning_team: winTeam,
        p_points_a: pointsA,
        p_points_b: pointsB,
        p_sets_a: setsA,
        p_sets_b: setsB,
      })
      .then(() => {});
  }, [matchOver, userId, aiRunnerId, gameId, pointsA, pointsB, setsA, setsB]);

  useEffect(() => {
    if (!turnSeconds || !dealingAnimDone || pendingCall || matchOver || !currentTurnSeatId || isPausedByLeave) {
      setTimeLeft(null);
      return;
    }
    setTimeLeft(turnSeconds);
    const iv = window.setInterval(() => {
      setTimeLeft((prev) => (prev !== null && prev > 0 ? prev - 1 : 0));
    }, 1000);
    return () => window.clearInterval(iv);
  }, [turnSeconds, dealingAnimDone, pendingCall, matchOver, currentTurnSeatId, isPausedByLeave]);

  useEffect(() => {
    if (timeLeft !== 0 || !turnSeconds || pendingCall || matchOver || isPausedByLeave) return;
    const activeTurnPlayer = seatedPlayers.find((p) => p.id === currentTurnSeatId);
    if (!activeTurnPlayer || !activeTurnPlayer.team) return;
    const shouldAct = activeTurnPlayer.id === mySeat?.id || (!activeTurnPlayer.is_ai && userId === aiRunnerId);
    if (!shouldAct) return;

    const hand = cards.filter((c) => c.owner_seat_id === activeTurnPlayer.id && !c.is_on_table && !c.claimed_by_team);
    const countFor = (seatId: string) =>
      cards.filter((c) => c.owner_seat_id === seatId && !c.is_on_table && !c.claimed_by_team).length;

    const move = chooseIntelligentAIMove({
      aiPlayer: { id: activeTurnPlayer.id, name: activeTurnPlayer.display_name, team: activeTurnPlayer.team, cardCount: hand.length },
      allPlayers: seatedPlayers.map((p) => ({ id: p.id, name: p.display_name, team: p.team!, cardCount: countFor(p.id) })),
      aiHand: hand.map((c) => ({ setKey: c.set_key, rank: c.rank })),
      tableCards: tableCards.map((c) => ({ setKey: c.set_key, rank: c.rank })),
      claimedSets,
      lockedSetKey: activeTableSetKey,
      moveMessagesNewestFirst: moves.map((m) => m.message),
      difficulty: aiDifficulty,
    });
    if (move) {
      const target = seatedPlayers.find((p) => p.id === String(move.targetId));
      if (target) initiateCall(activeTurnPlayer, target, move.setKey, move.rank);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [timeLeft]);

  useEffect(() => {
    const activeTurnPlayer = seatedPlayers.find((p) => p.id === currentTurnSeatId);
    if (!dealingAnimDone || aiPaused || isPausedByLeave || userId !== aiRunnerId) return;

    if (!pendingCall && activeTurnPlayer?.is_ai && activeTurnPlayer.team) {
      const timer = setTimeout(async () => {
        const aiHand = cards.filter((c) => c.owner_seat_id === activeTurnPlayer.id && !c.is_on_table && !c.claimed_by_team);
        const countFor = (seatId: string) =>
          cards.filter((c) => c.owner_seat_id === seatId && !c.is_on_table && !c.claimed_by_team).length;

        const move = chooseIntelligentAIMove({
          aiPlayer: { id: activeTurnPlayer.id, name: activeTurnPlayer.display_name, team: activeTurnPlayer.team!, cardCount: aiHand.length },
          allPlayers: seatedPlayers.map((p) => ({ id: p.id, name: p.display_name, team: p.team!, cardCount: countFor(p.id) })),
          aiHand: aiHand.map((c) => ({ setKey: c.set_key, rank: c.rank })),
          tableCards: tableCards.map((c) => ({ setKey: c.set_key, rank: c.rank })),
          claimedSets,
          lockedSetKey: activeTableSetKey,
          moveMessagesNewestFirst: moves.map((m) => m.message),
          difficulty: aiDifficulty,
        });
        if (!move) return;
        const target = seatedPlayers.find((p) => p.id === String(move.targetId));
        if (!target) return;
        await initiateCall(activeTurnPlayer, target, move.setKey, move.rank);
      }, aiSpeedMs);
      return () => clearTimeout(timer);
    }

    if (pendingCall && pendingCall.status === 'awaiting_target') {
      const targetSeat = seatedPlayers.find((p) => p.id === pendingCall.targetSeatId);
      if (targetSeat?.is_ai) {
        const timer = setTimeout(() => resolveTargetAction(pendingCall), Math.max(800, aiSpeedMs - 300));
        return () => clearTimeout(timer);
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [currentTurnSeatId, pendingCall, aiPaused, isPausedByLeave, aiSpeedMs, dealingAnimDone, seatedPlayers.length, cards.length, aiDifficulty, aiRunnerId]);

  const updateSpectatorState = async (next: SpectatorState) => {
    setSpectatorState(next);
    await supabase.from('games').update({ spectator_state: next }).eq('id', gameId);
  };

  const handleHostSpectatorDecision = async (
    spec: SeatPlayer,
    decision: 'allow' | 'deny' | 'allow_muted' | 'no_requests'
  ) => {
    if (!isHost) return;
    if (decision === 'deny') {
      const prevCounts = spectatorState.denied_spectator_counts || {};
      const nextCount = (prevCounts[spec.player_id] || 0) + 1;
      await updateSpectatorState({
        ...spectatorState,
        denied_spectator_counts: { ...prevCounts, [spec.player_id]: nextCount },
      });
      await supabase.from('game_players').delete().eq('id', spec.id);
      await loadAll();
      return;
    }

    const mutedByHost = decision === 'allow_muted' || decision === 'no_requests' || mutedAll;
    const noReqs = decision === 'no_requests';
    await supabase
      .from('game_players')
      .update({
        spectator_status: 'approved',
        is_muted_by_host: mutedByHost,
        no_requests: noReqs,
      })
      .eq('id', spec.id);
    await loadAll();
  };

  const toggleHostMuteAll = async () => {
    if (!isHost) return;
    const nextMutedAll = !mutedAll;
    await updateSpectatorState({ ...spectatorState, muted_all: nextMutedAll });
  };

  const toggleHostMuteSpectator = async (spec: SeatPlayer) => {
    if (!isHost) return;
    await supabase
      .from('game_players')
      .update({ is_muted_by_host: !spec.is_muted_by_host })
      .eq('id', spec.id);
    await loadAll();
  };

  const performSpectatorReplaceAI = async (specRow: SeatPlayer, aiSeat: SeatPlayer) => {
    let nextState = { ...spectatorState };
    // If an earlier human left and AI replaced them, lock that human out of becoming a player again
    if (aiSeat.was_human && aiSeat.player_id) {
      const prevLeft = new Set(nextState.left_permanently_ids || []);
      prevLeft.add(aiSeat.player_id);
      nextState = { ...nextState, left_permanently_ids: Array.from(prevLeft) };
    }

    await supabase
      .from('game_players')
      .update({
        player_id: specRow.player_id,
        display_name: specRow.display_name,
        is_ai: false,
        was_human: true,
        human_name: specRow.display_name,
        is_spectator: false,
      })
      .eq('id', aiSeat.id);

    await supabase
      .from('game_cards')
      .update({ player_id: specRow.player_id })
      .eq('game_id', gameId)
      .eq('owner_seat_id', aiSeat.id);

    await supabase.from('game_players').delete().eq('id', specRow.id);
    await updateSpectatorState(nextState);

    await supabase.from('game_moves').insert({
      game_id: gameId,
      message: `👀 ${specRow.display_name} replaced ${aiSeat.display_name} and joined the match!`,
      tone: 'success',
    });
    setIncomingSpecReplaceReq(null);
    setIncomingHostInvite(null);
    setInviteSpecTarget(null);
    await loadAll();
  };

  const sendSpectatorReplaceRequest = async () => {
    if (!canRequestReplaceAI || !myRow) return;
    setReplaceRequested(true);
    await channelRef.current?.send({
      type: 'broadcast',
      event: 'spectator_replace',
      payload: {
        action: 'spec_request_replace',
        specRowId: myRow.id,
        specPlayerId: userId,
        specName: myRow.display_name,
      } satisfies ReplaceRequestPayload,
    });
  };

  const denySpectatorReplaceRequest = async (req: ReplaceRequestPayload) => {
    const prevCounts = spectatorState.denied_replace_counts || {};
    const nextCount = (prevCounts[req.specPlayerId] || 0) + 1;
    await updateSpectatorState({
      ...spectatorState,
      denied_replace_counts: { ...prevCounts, [req.specPlayerId]: nextCount },
    });
    await channelRef.current?.send({
      type: 'broadcast',
      event: 'spectator_replace',
      payload: { ...req, action: 'replace_denied' } satisfies ReplaceRequestPayload,
    });
    setIncomingSpecReplaceReq(null);
  };

  const sendHostInviteReplace = async (spec: SeatPlayer, aiSeat: SeatPlayer) => {
    await channelRef.current?.send({
      type: 'broadcast',
      event: 'spectator_replace',
      payload: {
        action: 'host_invite_replace',
        specRowId: spec.id,
        specPlayerId: spec.player_id,
        specName: spec.display_name,
        aiSeatId: aiSeat.id,
        aiName: aiSeat.display_name,
        team: aiSeat.team || 'A',
      } satisfies ReplaceRequestPayload,
    });
    setInviteSpecTarget(null);
  };

  const handleGoToLobby = async () => {
    if (mySeat && !matchOver && !mySeat.is_ai) {
      const remainingHumans = seatedPlayers.filter((p) => !p.is_ai && p.id !== mySeat.id);
      const soloHuman = remainingHumans.length === 0;
      const cleanName = mySeat.human_name || mySeat.display_name;
      await supabase
        .from('games')
        .update({
          pause_state: {
            leftSeatId: mySeat.id,
            leftPlayerId: userId,
            leftPlayerName: cleanName,
            pausedAt: new Date().toISOString(),
            soloHuman,
          },
        })
        .eq('id', gameId);
      await supabase.from('game_moves').insert({
        game_id: gameId,
        message: `⏸ ${cleanName} went to Lobby — game paused.`,
        tone: 'danger',
      });
    }
    onExit();
  };

  const handleLeaveGamePermanently = async () => {
    leavingPermRef.current = true;
    if (isSpectator && myRow) {
      await supabase.from('game_players').delete().eq('id', myRow.id);
      onExit();
      return;
    }
    if (mySeat) {
      const cleanName = mySeat.human_name || mySeat.display_name.replace(/ \(AI\)$/, '');
      await supabase
        .from('game_players')
        .update({
          is_ai: true,
          was_human: true,
          human_name: cleanName,
          display_name: `${cleanName} (AI)`,
        })
        .eq('id', mySeat.id);
      if (pauseState?.leftPlayerId === userId) {
        await supabase.from('games').update({ pause_state: null }).eq('id', gameId);
      }
      await supabase.from('game_moves').insert({
        game_id: gameId,
        message: `🚪 ${cleanName} left the game. ${cleanName} (AI) took over permanently.`,
        tone: 'info',
      });
    }
    onExit();
  };

  const initiateCall = async (caller: SeatPlayer, target: SeatPlayer, setKey: string, rank: string) => {
    if (claimedSets[setKey]) return;
    const setObj = ALL_SETS.find((s) => s.key === setKey);
    if (!setObj) return;
    const isIntraTeam = caller.team === target.team;

    if (isIntraTeam && tableCards.length === 0) {
      await supabase
        .from('game_cards')
        .update({ is_on_table: true })
        .eq('game_id', gameId)
        .eq('owner_seat_id', caller.id)
        .eq('set_key', setKey);
    }

    const actualHolder = cards.find((c) => c.set_key === setKey && c.rank === rank && !c.is_on_table && !c.claimed_by_team);
    const targetHasCard = actualHolder?.owner_seat_id === target.id;

    const newPending: PendingCall = {
      callerSeatId: caller.id,
      targetSeatId: target.id,
      setKey,
      suit: setObj.suit,
      rank,
      isIntraTeam,
      targetHasCard,
      status: 'awaiting_target',
    };

    await supabase.from('games').update({ pending_call: newPending }).eq('id', gameId);
    await supabase.from('game_moves').insert({
      game_id: gameId,
      message: `${caller.display_name} asks ${target.display_name} for ${cardLabel(setObj.suit, rank)}.`,
      tone: 'neutral',
    });

    setSelectedSetKey(null);
    setSelectedRank(null);
    setSelectedTargetSeatId(null);
  };

  const resolveTargetAction = async (pcOverride?: PendingCall) => {
    const pc = pcOverride || pendingCall;
    if (!pc || pc.status !== 'awaiting_target') return;
    const caller = seatedPlayers.find((p) => p.id === pc.callerSeatId)!;
    const target = seatedPlayers.find((p) => p.id === pc.targetSeatId)!;
    const setObj = ALL_SETS.find((s) => s.key === pc.setKey)!;

    if (pc.targetHasCard) {
      if (pc.isIntraTeam) {
        await supabase
          .from('game_cards')
          .update({ is_on_table: true })
          .eq('game_id', gameId)
          .eq('set_key', pc.setKey)
          .eq('rank', pc.rank);
      } else {
        await supabase
          .from('game_cards')
          .update({ owner_seat_id: caller.id })
          .eq('game_id', gameId)
          .eq('set_key', pc.setKey)
          .eq('rank', pc.rank);
      }

      const { data: latestCards } = await supabase.from('game_cards').select('*').eq('game_id', gameId).eq('set_key', pc.setKey);
      const setCardsNow = latestCards || [];
      const allOnTable = pc.isIntraTeam && setCardsNow.every((c) => c.is_on_table);
      const callerHasAll6 = !pc.isIntraTeam && setCardsNow.every((c) => c.owner_seat_id === caller.id);

      if (allOnTable || callerHasAll6) {
        const callerTeam = caller.team || 'A';
        const nextClaimed = { ...claimedSets, [pc.setKey]: callerTeam };
        await supabase.from('game_cards').update({ claimed_by_team: callerTeam, is_on_table: false }).eq('game_id', gameId).eq('set_key', pc.setKey);
        await supabase.from('games').update({ pending_call: { ...pc, status: 'tick' }, claimed_sets: nextClaimed }).eq('id', gameId);
        await supabase.from('game_moves').insert({
          game_id: gameId,
          message: `🎉 ${caller.display_name}'s team collected ${setObj.label} (+${setObj.points} pts)!`,
          tone: 'success',
        });
        setTimeout(async () => {
          await supabase.from('games').update({ pending_call: null }).eq('id', gameId);
        }, 3000);
      } else {
        await supabase.from('games').update({ pending_call: { ...pc, status: 'collected' } }).eq('id', gameId);
        await supabase.from('game_moves').insert({
          game_id: gameId,
          message: `✅ ${target.display_name} handed over ${cardLabel(pc.suit, pc.rank)} to ${caller.display_name}.`,
          tone: 'success',
        });
        setTimeout(async () => {
          await supabase.from('games').update({ pending_call: null }).eq('id', gameId);
        }, 3000);
      }
    } else if (pc.isIntraTeam) {
      const revealOwners = cards
        .filter((c) => c.set_key === pc.setKey && !c.is_on_table && !c.claimed_by_team)
        .map((c) => {
          const owner = seatedPlayers.find((p) => p.id === c.owner_seat_id);
          return {
            rank: c.rank,
            suit: c.suit,
            ownerName: owner?.display_name || 'Unknown',
            ownerTeam: owner?.team || undefined,
          };
        });

      await supabase.from('games').update({ pending_call: { ...pc, status: 'wrong_reveal', revealOwners } }).eq('id', gameId);
      await supabase.from('game_moves').insert({
        game_id: gameId,
        message: `❌ Wrong team call! ${target.display_name} did NOT have ${cardLabel(pc.suit, pc.rank)}. Set forfeited (+${setObj.points} pts to opponents)!`,
        tone: 'danger',
      });
    } else {
      await supabase.from('games').update({ pending_call: { ...pc, status: 'missed' } }).eq('id', gameId);
      await supabase.from('game_moves').insert({
        game_id: gameId,
        message: `❌ ${target.display_name} does not have ${cardLabel(pc.suit, pc.rank)}. Turn passes to ${target.display_name}.`,
        tone: 'danger',
      });
      setTimeout(async () => {
        await supabase.from('games').update({ pending_call: null, current_turn_player_id: target.id }).eq('id', gameId);
      }, 3000);
    }
  };

  const closeWrongReveal = async () => {
    if (!pendingCall) return;
    const caller = seatedPlayers.find((p) => p.id === pendingCall.callerSeatId)!;
    const oppTeam: 'A' | 'B' = caller.team === 'A' ? 'B' : 'A';
    const nextClaimed = { ...claimedSets, [pendingCall.setKey]: oppTeam };
    await supabase.from('game_cards').update({ claimed_by_team: oppTeam, is_on_table: false }).eq('game_id', gameId).eq('set_key', pendingCall.setKey);
    const nextOpp = seatedPlayers.find((p) => p.team === oppTeam);
    sound.joyfulTrumpet();
    await supabase
      .from('games')
      .update({
        pending_call: null,
        claimed_sets: nextClaimed,
        current_turn_player_id: nextOpp?.id || currentTurnSeatId,
      })
      .eq('id', gameId);
  };

  const sendReaction = (text: string) => {
    const sender = myRow?.display_name || 'Player';
    const id = Date.now();
    setReactionToast({ id, sender, text });
    window.setTimeout(() => {
      setReactionToast((cur) => (cur?.id === id ? null : cur));
    }, 3200);
    channelRef.current?.send({
      type: 'broadcast',
      event: 'reaction',
      payload: { sender, text },
    });
  };

  const activeSetKey = activeTableSetKey || selectedSetKey;
  const isSetStillOpen = activeSetKey ? !claimedSets[activeSetKey] : false;
  const activeSetObj = activeSetKey && isSetStillOpen ? ALL_SETS.find((s) => s.key === activeSetKey) : null;
  const heldInActiveSet = activeSetObj ? myHand.filter((c) => c.set_key === activeSetObj.key).map((c) => c.rank) : [];
  const tableRanksInSet = activeSetObj ? tableCards.filter((c) => c.set_key === activeSetObj.key).map((c) => c.rank) : [];
  const allHeldOrTable = [...heldInActiveSet, ...tableRanksInSet];

  const teamAPlayers = seatedPlayers.filter((p) => p.team === 'A');
  const teamBPlayers = seatedPlayers.filter((p) => p.team === 'B');
  const myTeam: 'A' | 'B' = mySeat?.team || 'A';
  const oppTeam: 'A' | 'B' = myTeam === 'A' ? 'B' : 'A';
  const oppTargets = seatedPlayers.filter((p) => p.team === oppTeam);
  const mateTargets = seatedPlayers.filter((p) => p.team === myTeam && p.id !== mySeat?.id);

  const maxPointsWinner = pointsA > pointsB ? t(lang, 'teamGold') : pointsB > pointsA ? t(lang, 'teamCobalt') : 'Tie';
  const maxSuitesWinner = setsA > setsB ? t(lang, 'teamGold') : setsB > setsA ? t(lang, 'teamCobalt') : 'Tie';

  const callerPlayer = pendingCall ? seatedPlayers.find((p) => p.id === pendingCall.callerSeatId) : mySeat;
  const targetPlayer = pendingCall
    ? seatedPlayers.find((p) => p.id === pendingCall.targetSeatId)
    : seatedPlayers.find((p) => p.id === selectedTargetSeatId);
  const isTargetMe = Boolean(pendingCall && mySeat && pendingCall.targetSeatId === mySeat.id && pendingCall.status === 'awaiting_target' && !isPausedByLeave);
  const myHandRows = groupCardsByHierarchy(myHand);

  const handleCallClick = () => {
    const target = seatedPlayers.find((p) => p.id === selectedTargetSeatId);
    if (!mySeat || !target || !activeSetObj || !selectedRank) return;
    if (target.team === mySeat.team && getUserPreferences().confirmIntraCall) {
      const ok = window.confirm(
        `Call teammate ${target.display_name} for ${cardLabel(activeSetObj.suit, selectedRank)}? A wrong teammate call forfeits the entire set.`
      );
      if (!ok) return;
    }
    initiateCall(mySeat, target, activeSetObj.key, selectedRank);
  };

  if (isPendingSpectator) {
    return (
      <div className="min-h-screen flex items-center justify-center p-4">
        <div className="max-w-md w-full bg-slate-900 border border-teal-500/50 rounded-3xl p-6 text-center space-y-4 shadow-2xl">
          <Eye className="w-10 h-10 text-teal-300 mx-auto animate-pulse" />
          <h3 className="text-lg font-extrabold text-white">Spectator Request Sent</h3>
          <p className="text-sm text-slate-300">
            Waiting for the host to approve your request to spectate this match...
          </p>
          <button
            onClick={handleLeaveGamePermanently}
            className="px-4 py-2 rounded-xl text-xs font-bold bg-slate-800 hover:bg-slate-700 text-slate-200 border border-slate-700"
          >
            Return to Lobby
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className={`min-h-screen p-3 sm:p-5 mx-auto space-y-3 ${mobileView ? 'max-w-md' : 'max-w-7xl'}`}>
      {/* Host Alert: Pending Spectator Join Request */}
      {isHost && pendingSpectators.length > 0 && (
        <div className="fixed inset-0 z-50 bg-slate-950/80 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="max-w-md w-full bg-slate-900 border border-teal-400/70 rounded-3xl p-6 space-y-4 shadow-2xl text-center">
            <h3 className="text-lg font-extrabold text-teal-300">Spectator Join Request</h3>
            <p className="text-sm text-slate-200">
              <strong>{pendingSpectators[0].display_name}</strong> is trying to become a spectator of the game.
            </p>
            <div className="grid grid-cols-2 gap-2 pt-2">
              <button
                onClick={() => handleHostSpectatorDecision(pendingSpectators[0], 'allow')}
                className="py-2.5 px-3 rounded-xl text-xs font-bold bg-emerald-600 hover:bg-emerald-500 text-white"
              >
                Allow
              </button>
              <button
                onClick={() => handleHostSpectatorDecision(pendingSpectators[0], 'deny')}
                className="py-2.5 px-3 rounded-xl text-xs font-bold bg-rose-600/30 hover:bg-rose-600/50 text-rose-200 border border-rose-500/40"
              >
                Deny
              </button>
              <button
                onClick={() => handleHostSpectatorDecision(pendingSpectators[0], 'allow_muted')}
                className="py-2.5 px-3 rounded-xl text-xs font-bold bg-amber-500/20 hover:bg-amber-500/35 text-amber-200 border border-amber-500/40"
              >
                Allow Muted
              </button>
              <button
                onClick={() => handleHostSpectatorDecision(pendingSpectators[0], 'no_requests')}
                className="py-2.5 px-3 rounded-xl text-xs font-bold bg-slate-800 hover:bg-slate-700 text-slate-200 border border-slate-700"
              >
                No Requests
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Host Alert: Spectator requesting to replace an AI */}
      {isHost && incomingSpecReplaceReq && (
        <div className="fixed inset-0 z-50 bg-slate-950/80 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="max-w-sm w-full bg-slate-900 border border-amber-400/70 rounded-3xl p-5 space-y-3 shadow-2xl">
            <h3 className="text-base font-extrabold text-amber-300">Replace AI Request</h3>
            <p className="text-xs text-slate-200">
              <strong>{incomingSpecReplaceReq.specName}</strong> requests to replace an AI player. Choose an AI seat or deny:
            </p>
            <div className="space-y-1.5">
              {aiSeats.map((ai) => {
                const specRow = approvedSpectators.find((s) => s.id === incomingSpecReplaceReq.specRowId);
                return (
                  <button
                    key={ai.id}
                    onClick={() => specRow && performSpectatorReplaceAI(specRow, ai)}
                    className="w-full text-left px-3 py-2 rounded-xl bg-slate-800 hover:bg-teal-600/30 border border-slate-700 text-xs font-bold text-white"
                  >
                    Replace {ai.display_name} ({ai.team === 'A' ? 'Team Gold' : 'Team Cobalt'})
                  </button>
                );
              })}
            </div>
            <button
              onClick={() => denySpectatorReplaceRequest(incomingSpecReplaceReq)}
              className="w-full py-2 rounded-xl text-xs font-bold bg-rose-600/30 hover:bg-rose-600/50 text-rose-200 border border-rose-500/40"
            >
              Deny Request
            </button>
          </div>
        </div>
      )}

      {/* Host Modal: Pick which AI to offer a Spectator */}
      {isHost && inviteSpecTarget && (
        <div className="fixed inset-0 z-50 bg-slate-950/80 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="max-w-sm w-full bg-slate-900 border border-teal-500/60 rounded-2xl p-5 space-y-3 shadow-2xl">
            <div className="text-sm font-bold text-white">
              Ask {inviteSpecTarget.display_name} to replace which AI?
            </div>
            <div className="space-y-1.5">
              {aiSeats.map((ai) => (
                <button
                  key={ai.id}
                  onClick={() => sendHostInviteReplace(inviteSpecTarget, ai)}
                  className="w-full text-left px-3 py-2 rounded-xl bg-slate-800 hover:bg-teal-600/30 border border-slate-700 text-xs font-bold text-white"
                >
                  {ai.display_name} ({ai.team === 'A' ? 'Team Gold' : 'Team Cobalt'})
                </button>
              ))}
            </div>
            <button
              onClick={() => setInviteSpecTarget(null)}
              className="w-full py-2 rounded-xl text-xs font-semibold bg-slate-800 text-slate-300"
            >
              Cancel
            </button>
          </div>
        </div>
      )}

      {/* Spectator Alert: Host invited them to replace an AI */}
      {isSpectator && incomingHostInvite && (
        <div className="fixed inset-0 z-50 bg-slate-950/80 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="max-w-md w-full bg-slate-900 border border-teal-400/70 rounded-3xl p-6 space-y-4 shadow-2xl text-center">
            <h3 className="text-lg font-extrabold text-teal-300">Join Match as Player?</h3>
            <p className="text-sm text-slate-200">
              The host invites you to replace <strong>{incomingHostInvite.aiName}</strong> on{' '}
              <strong>{incomingHostInvite.team === 'A' ? 'Team Gold' : 'Team Cobalt'}</strong>.
            </p>
            <div className="grid grid-cols-2 gap-2.5 pt-2">
              <button
                onClick={() => {
                  const aiSeat = aiSeats.find((a) => a.id === incomingHostInvite.aiSeatId);
                  if (aiSeat && myRow) performSpectatorReplaceAI(myRow, aiSeat);
                  else setIncomingHostInvite(null);
                }}
                className="py-2.5 px-4 rounded-xl text-xs font-bold bg-emerald-600 hover:bg-emerald-500 text-white"
              >
                Accept &amp; Play
              </button>
              <button
                onClick={() => setIncomingHostInvite(null)}
                className="py-2.5 px-4 rounded-xl text-xs font-bold bg-slate-800 hover:bg-slate-700 text-slate-200 border border-slate-700"
              >
                Stay Spectator
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Breathing Pause Overlay when a player/host leaves */}
      {pauseState && !matchOver && (
        <div className="fixed inset-0 z-50 bg-slate-950/80 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="max-w-md w-full rounded-3xl border-2 border-amber-400/80 bg-slate-900/95 p-6 sm:p-8 text-center space-y-4 shadow-[0_0_50px_rgba(251,191,36,0.28)] animate-pulse">
            <div className="text-xs font-bold uppercase tracking-[0.2em] text-amber-300">Match Paused</div>
            <div className="text-xl sm:text-2xl font-extrabold text-white">
              {pauseState.leftPlayerName} left - Game paused.
            </div>
            {pauseState.soloHuman ? (
              <div className="text-sm font-semibold text-teal-300">
                Waiting for {pauseState.leftPlayerName} to rejoin the room...
              </div>
            ) : (
              <div className="space-y-1">
                <div className="text-3xl sm:text-4xl font-black text-amber-300">{pauseCountdown}s</div>
                <div className="text-xs text-slate-300">
                  Waiting for {pauseState.leftPlayerName} to rejoin — otherwise AI takes over.
                </div>
              </div>
            )}
            <div className="flex flex-wrap items-center justify-center gap-2 pt-2">
              <button
                onClick={onExit}
                className="px-4 py-2 rounded-xl text-xs font-bold bg-slate-800 hover:bg-slate-700 text-slate-200 border border-slate-700"
              >
                Go to Lobby
              </button>
              {mySeat && (
                <button
                  onClick={handleLeaveGamePermanently}
                  className="px-4 py-2 rounded-xl text-xs font-bold bg-rose-600/30 hover:bg-rose-600/50 text-rose-200 border border-rose-500/50"
                >
                  Leave Game
                </button>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Header Controls */}
      <div className="flex flex-wrap items-center justify-between gap-2 bg-slate-900 border border-slate-800 rounded-2xl px-4 py-2.5">
        <div className="flex items-center gap-2">
          <span className="font-bold text-white text-sm sm:text-base">Literature Table</span>
          {isSpectator && (
            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold bg-teal-500/20 text-teal-300 border border-teal-500/40">
              <Eye className="w-3 h-3" />
              Spectator
            </span>
          )}
          {timeLeft !== null && (
            <span
              className={`px-2 py-0.5 rounded-full text-xs font-extrabold border ${
                timeLeft <= 10
                  ? 'bg-rose-500/20 border-rose-400 text-rose-300 animate-pulse'
                  : 'bg-teal-500/20 border-teal-400/50 text-teal-200'
              }`}
            >
              ⏱ {timeLeft}s
            </span>
          )}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {isHost && (
            <button
              onClick={toggleHostMuteAll}
              className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-[11px] font-bold border ${
                mutedAll
                  ? 'bg-rose-500/20 border-rose-500/40 text-rose-200'
                  : 'bg-slate-800 border-slate-700 text-slate-200'
              }`}
            >
              {mutedAll ? <MicOff className="w-3 h-3" /> : <Mic className="w-3 h-3" />}
              {mutedAll ? 'Unmute All' : 'Mute All'}
            </button>
          )}
          {userId === aiRunnerId && seatedPlayers.some((p) => p.is_ai) && (
            <>
              <button onClick={() => setAiPaused((v) => !v)} className={`px-2.5 py-1 rounded-lg text-[11px] font-semibold ${aiPaused ? 'bg-emerald-600 text-white' : 'bg-amber-500/20 text-amber-300 border border-amber-500/40'}`}>
                {aiPaused ? 'Resume AI' : 'Pause AI'}
              </button>
              <select value={aiSpeedMs} onChange={(e) => setAiSpeedMs(Number(e.target.value))} className="bg-slate-800 border border-slate-700 text-[11px] rounded-lg px-2 py-1 text-slate-200">
                <option value={2200}>Slow</option>
                <option value={1500}>Normal</option>
                <option value={800}>Fast</option>
              </select>
            </>
          )}
          <VoiceChat
            roomChannel={`voice_game_${gameId}`}
            userId={userId}
            displayName={myRow?.display_name || 'Player'}
            forceMuted={myForceMuted}
          />
          <button onClick={() => { const next = !muted; setMuted(next); sound.setMuted(next); }} className="px-2.5 py-1 rounded-lg text-[11px] font-semibold bg-slate-800 text-slate-200">
            {muted ? '🔇' : '🔊'}
          </button>
          <div className="flex bg-slate-800 rounded-lg p-0.5 border border-slate-700">
            <button onClick={() => setMobileView(false)} className={`px-2 py-0.5 rounded text-[11px] font-semibold ${!mobileView ? 'bg-teal-600 text-white' : 'text-slate-300'}`}>Desktop</button>
            <button onClick={() => setMobileView(true)} className={`px-2 py-0.5 rounded text-[11px] font-semibold ${mobileView ? 'bg-teal-600 text-white' : 'text-slate-300'}`}>Mobile</button>
          </div>
          <button onClick={handleGoToLobby} className="px-2.5 py-1 rounded-lg text-[11px] font-semibold bg-slate-800 text-slate-200 border border-slate-700">
            Lobby
          </button>
          {(mySeat || isSpectator) && (
            <button onClick={handleLeaveGamePermanently} className="px-2.5 py-1 rounded-lg text-[11px] font-bold bg-rose-600/25 hover:bg-rose-600/45 text-rose-200 border border-rose-500/40">
              {isSpectator ? 'Leave' : 'Leave Game'}
            </button>
          )}
        </div>
      </div>

      {/* Host Spectator Management Bar */}
      {isHost && approvedSpectators.length > 0 && (
        <div className="bg-slate-900 border border-teal-500/35 rounded-2xl px-4 py-2.5 space-y-2">
          <div className="text-[11px] font-bold uppercase tracking-wider text-teal-300 flex items-center gap-1.5">
            <Eye className="w-3.5 h-3.5" />
            Spectators ({approvedSpectators.length})
          </div>
          <div className="flex flex-wrap gap-2">
            {approvedSpectators.map((spec) => (
              <div key={spec.id} className="flex items-center gap-1.5 bg-slate-800/80 border border-slate-700 rounded-xl px-2.5 py-1.5 text-xs">
                <span className="font-bold text-white">{spec.display_name}</span>
                {spec.no_requests && (
                  <span className="px-1.5 py-0.5 rounded text-[9px] font-bold bg-slate-700 text-slate-300">No Requests</span>
                )}
                <button
                  onClick={() => toggleHostMuteSpectator(spec)}
                  className={`px-2 py-0.5 rounded text-[10px] font-bold ${
                    spec.is_muted_by_host ? 'bg-rose-600/30 text-rose-200' : 'bg-slate-700 text-slate-200'
                  }`}
                >
                  {spec.is_muted_by_host ? 'Unmute' : 'Mute'}
                </button>
                {aiSeats.length > 0 && !spec.no_requests && (
                  <button
                    onClick={() =>
                      aiSeats.length === 1
                        ? sendHostInviteReplace(spec, aiSeats[0])
                        : setInviteSpecTarget(spec)
                    }
                    className="px-2 py-0.5 rounded text-[10px] font-bold bg-teal-600/30 hover:bg-teal-600/50 text-teal-200 border border-teal-500/40"
                  >
                    Ask to Replace AI
                  </button>
                )}
              </div>
            ))}
          </div>
        </div>
      )}

      {reactionToast && (
        <div className="rounded-xl bg-amber-500/20 border border-amber-400/60 px-4 py-2 text-center text-xs font-bold text-amber-100 shadow-lg">
          <span className="text-amber-300">{reactionToast.sender}:</span> {reactionToast.text}
        </div>
      )}

      {matchOver && (
        <div className="bg-slate-900 border-2 border-amber-400/70 rounded-2xl p-4 sm:p-5 text-center space-y-3 shadow-2xl">
          <div className="text-xs font-bold uppercase tracking-widest text-teal-300">{t(lang, 'matchComplete')}</div>
          <div className="text-xl sm:text-2xl font-extrabold text-amber-300">
            {maxPointsWinner === 'Tie' ? 'Match Drawn on Points (30 – 30)!' : `🏆 ${maxPointsWinner} Wins the Match!`}
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 max-w-2xl mx-auto text-left">
            <div className="rounded-xl border border-amber-500/40 bg-amber-500/10 p-3 space-y-1">
              <div className="text-[11px] font-bold uppercase tracking-wider text-amber-300">Maximum points gathered</div>
              <div className="text-sm font-extrabold text-white">
                {maxPointsWinner === 'Tie' ? `Tie (${pointsA} – ${pointsB} pts)` : `${maxPointsWinner} (${Math.max(pointsA, pointsB)} pts vs ${Math.min(pointsA, pointsB)} pts)`}
              </div>
              <div className="text-[11px] text-slate-400">Gold: {pointsA} pts · Cobalt: {pointsB} pts (Major = 10, Minor = 5)</div>
            </div>
            <div className="rounded-xl border border-sky-500/40 bg-sky-500/10 p-3 space-y-1">
              <div className="text-[11px] font-bold uppercase tracking-wider text-sky-300">Maximum suites collected</div>
              <div className="text-sm font-extrabold text-white">
                {maxSuitesWinner === 'Tie' ? `Tie (${setsA} – ${setsB} suites)` : `${maxSuitesWinner} (${Math.max(setsA, setsB)} vs ${Math.min(setsA, setsB)} suites)`}
              </div>
              <div className="text-[11px] text-slate-400">Gold: {setsA} suites · Cobalt: {setsB} suites</div>
            </div>
          </div>
        </div>
      )}

      {/* Top Line: Player's Hand OR Spectator Banner */}
      {isSpectator ? (
        <div className="bg-slate-900 border border-teal-500/35 rounded-2xl p-4 flex flex-wrap items-center justify-between gap-3">
          <div className="space-y-0.5">
            <div className="text-sm font-bold text-teal-300 flex items-center gap-2">
              <Eye className="w-4 h-4" />
              Spectating Live Match
            </div>
            <div className="text-xs text-slate-400">
              {myRow?.no_requests
                ? 'You were admitted with No Requests (muted, cannot convert to player).'
                : myDeniedReplaceCount > 3
                  ? 'Replace-AI requests are deactivated after more than 3 denials.'
                  : 'You are watching the live table.'}
            </div>
          </div>
          {aiSeats.length > 0 && (
            <button
              disabled={!canRequestReplaceAI || replaceRequested}
              onClick={sendSpectatorReplaceRequest}
              className="px-4 py-2 rounded-xl text-xs font-bold bg-teal-600 hover:bg-teal-500 text-white disabled:bg-slate-800 disabled:text-slate-500 disabled:cursor-not-allowed"
            >
              {replaceRequested ? 'Replace Request Sent...' : 'Request to Replace AI'}
            </button>
          )}
        </div>
      ) : (
        <div className="bg-slate-900 border border-slate-800 rounded-2xl p-3">
          <div className="flex items-center gap-2 mb-2">
            <span className={`px-2 py-0.5 rounded-md border text-xs font-bold uppercase tracking-wider ${teamBadgeStyle(mySeat?.team)}`}>
              {mySeat?.display_name || 'Your'}&apos;s Hand ({myHand.length} cards)
            </span>
          </div>
          <div className="space-y-3">
            {myHandRows.map((row) => (
              <div key={row.type} className="mobile-hand flex flex-wrap items-center gap-y-2">
                {row.groups.map((grp, idx) => (
                  <div key={grp.set.key} className="flex items-center">
                    {idx > 0 && <div className="w-3 sm:w-5 flex-shrink-0" aria-hidden="true" />}
                    <div className="flex gap-1.5">
                      {grp.cards.map((c) => {
                        const sm = getSuitMeta(c.suit);
                        return (
                          <div
                            key={c.id}
                            className={`playing-card flex-shrink-0 rounded-xl bg-white border border-slate-300 flex flex-col items-center justify-center shadow ${sm.color} ${
                              largeCards ? 'w-14 h-20 sm:w-16 sm:h-24' : 'w-12 h-[68px] sm:w-14 sm:h-20'
                            }`}
                          >
                            <span className={`${largeCards ? 'text-lg sm:text-xl' : 'text-base sm:text-lg'} font-extrabold leading-none`}>{c.rank}</span>
                            <span className={`${largeCards ? 'text-2xl sm:text-3xl' : 'text-xl sm:text-2xl'} leading-none mt-0.5`}>{sm.symbol}</span>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                ))}
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Scores & 8-Set Status Board */}
      <div className={`grid gap-3 ${mobileView ? 'grid-cols-1' : 'grid-cols-1 lg:grid-cols-12'}`}>
        <div className={`${mobileView ? '' : 'lg:col-span-4'} grid grid-cols-2 gap-2`}>
          <div className="bg-amber-500/15 border border-amber-500/40 rounded-xl px-3 py-2 flex justify-between items-center gap-2">
            <div>
              <div className="text-xs sm:text-sm font-bold text-amber-300">{t(lang, 'teamGold')}</div>
              <div className="text-[10px] text-amber-200/75">{setsA} {setsA === 1 ? 'suite' : 'suites'}</div>
            </div>
            <div className="text-right">
              <div className="text-xl sm:text-2xl font-extrabold text-amber-300 leading-none">{pointsA}</div>
              <div className="text-[10px] font-semibold text-amber-200/75">pts</div>
            </div>
          </div>
          <div className="bg-sky-500/15 border border-sky-500/40 rounded-xl px-3 py-2 flex justify-between items-center gap-2">
            <div>
              <div className="text-xs sm:text-sm font-bold text-sky-300">{t(lang, 'teamCobalt')}</div>
              <div className="text-[10px] text-sky-200/75">{setsB} {setsB === 1 ? 'suite' : 'suites'}</div>
            </div>
            <div className="text-right">
              <div className="text-xl sm:text-2xl font-extrabold text-sky-300 leading-none">{pointsB}</div>
              <div className="text-[10px] font-semibold text-sky-200/75">pts</div>
            </div>
          </div>
        </div>
        <div className={`${mobileView ? '' : 'lg:col-span-8'} bg-slate-900 border border-slate-800 rounded-xl p-2 grid grid-cols-4 gap-1.5 sm:gap-2`}>
          {ALL_SETS.map((s) => {
            const w = claimedSets[s.key];
            return (
              <div key={s.key} className={`rounded-lg border px-1 py-2 text-center ${w === 'A' ? 'bg-amber-500/20 border-amber-400 text-amber-300' : w === 'B' ? 'bg-sky-500/20 border-sky-400 text-sky-300' : 'bg-slate-800/70 border-slate-700 text-slate-500 opacity-60'}`}>
                <div className="text-base sm:text-lg leading-none whitespace-nowrap">{s.shortSymbol.replace(' ', '')}</div>
                <div className="text-[11px] sm:text-xs font-semibold mt-1 leading-tight">
                  {mobileView ? (s.type === 'major' ? 'Major (10)' : 'Minor (5)') : <><span className="sm:hidden">{s.type === 'major' ? 'Major' : 'Minor'}</span><span className="hidden sm:inline">{s.label} ({s.points})</span></>}
                </div>
              </div>
            );
          })}
        </div>
      </div>

      {/* Main Arena + Move Feed */}
      <div className={`grid gap-3 ${mobileView ? 'grid-cols-1' : 'grid-cols-1 lg:grid-cols-12'}`}>
        <div className={`${mobileView ? '' : 'lg:col-span-8'} space-y-3`}>
          <div className="felt-table rounded-2xl border border-teal-800/70 p-3 sm:p-4 space-y-3">
            <div className={`grid gap-3 ${mobileView ? 'grid-cols-1' : 'grid-cols-1 sm:grid-cols-2'}`}>
              <div className="space-y-1.5">
                <div className="text-[11px] font-bold uppercase tracking-wider text-amber-400">{t(lang, 'teamGold')}</div>
                <div className="grid grid-cols-2 gap-1.5">
                  {teamAPlayers.map((p) => (
                    <div key={p.id} className={`rounded-xl border px-2.5 py-2 text-xs transition ${teamCardStyle('A', p.id === currentTurnSeatId)}`}>
                      <div className="font-bold truncate">{p.display_name}</div>
                      <div className="text-[10px] text-amber-200/70">{cards.filter((c) => c.owner_seat_id === p.id && !c.is_on_table && !c.claimed_by_team).length} cards</div>
                    </div>
                  ))}
                </div>
              </div>
              <div className="space-y-1.5">
                <div className="text-[11px] font-bold uppercase tracking-wider text-sky-400">{t(lang, 'teamCobalt')}</div>
                <div className="grid grid-cols-2 gap-1.5">
                  {teamBPlayers.map((p) => (
                    <div key={p.id} className={`rounded-xl border px-2.5 py-2 text-xs transition ${teamCardStyle('B', p.id === currentTurnSeatId)}`}>
                      <div className="font-bold truncate">{p.display_name}</div>
                      <div className="text-[10px] text-sky-200/70">{cards.filter((c) => c.owner_seat_id === p.id && !c.is_on_table && !c.claimed_by_team).length} cards</div>
                    </div>
                  ))}
                </div>
              </div>
            </div>

            {!dealingAnimDone && (
              <div className="bg-slate-950/80 border border-slate-700 rounded-2xl p-4 text-center text-sm font-bold text-teal-200">
                Dealing 48 cards...
              </div>
            )}

            {dealingAnimDone && (pendingCall || isMyTurn) && !matchOver && (
              <div className="bg-slate-950/85 border border-slate-700 rounded-2xl p-4 text-center space-y-1.5">
                {callerPlayer && (
                  <div className={`inline-block px-3 py-1 rounded-lg border text-sm font-extrabold anim-step ${teamBadgeStyle(callerPlayer.team)}`}>
                    {callerPlayer.display_name}
                  </div>
                )}
                <div className="text-[11px] uppercase tracking-widest text-slate-400">Asks</div>
                {(pendingCall || selectedRank) && (pendingCall || activeSetObj) && (
                  <div className={`mx-auto w-20 h-28 sm:w-24 sm:h-32 rounded-xl bg-white border-2 flex flex-col items-center justify-center relative overflow-hidden anim-step ${
                    getSuitMeta(pendingCall ? pendingCall.suit : activeSetObj!.suit).color
                  } ${
                    pendingCall?.status === 'collected' || pendingCall?.status === 'tick' ? 'glow-green' : pendingCall?.status === 'missed' || pendingCall?.status === 'wrong_reveal' ? 'glow-red' : 'border-slate-300'
                  }`}>
                    <span className="text-2xl sm:text-3xl font-extrabold leading-none">{pendingCall ? pendingCall.rank : selectedRank}</span>
                    <span className="text-3xl sm:text-4xl leading-none mt-1">{getSuitMeta(pendingCall ? pendingCall.suit : activeSetObj!.suit).symbol}</span>
                    {pendingCall && pendingCall.status !== 'awaiting_target' && (
                      <div className={`absolute inset-0 flex items-center justify-center font-extrabold uppercase ${
                        pendingCall.status === 'collected' ? 'bg-emerald-900/75 text-emerald-200 text-xs'
                        : pendingCall.status === 'missed' ? 'bg-rose-900/75 text-rose-200 text-xs'
                        : pendingCall.status === 'tick' ? 'bg-emerald-900/70 text-emerald-300 text-4xl'
                        : 'bg-rose-900/70 text-rose-300 text-4xl'
                      }`}>
                        {pendingCall.status === 'collected' ? 'Collected' : pendingCall.status === 'missed' ? 'Not Found' : pendingCall.status === 'tick' ? '✓' : '✕'}
                      </div>
                    )}
                  </div>
                )}
                {targetPlayer && (
                  <>
                    <div className="text-[11px] uppercase tracking-widest text-slate-400 anim-step">from</div>
                    <div className={`inline-block px-3 py-1 rounded-lg border text-sm font-extrabold anim-step ${teamBadgeStyle(targetPlayer.team)}`}>
                      {targetPlayer.display_name}
                    </div>
                  </>
                )}
                {isTargetMe && (
                  <div>
                    <button onClick={() => resolveTargetAction()} className="mt-2 px-4 py-2 rounded-xl font-bold text-xs bg-amber-500 hover:bg-amber-400 text-slate-950">
                      {pendingCall!.targetHasCard ? 'Surrender Card' : "I Don't Have It (Take Turn)"}
                    </button>
                  </div>
                )}
                {pendingCall?.status === 'wrong_reveal' && (
                  <div className="mt-3 pt-3 border-t border-rose-500/40 text-left max-w-md mx-auto space-y-2">
                    <div className="text-xs font-bold text-rose-300 uppercase">Remaining Cards &amp; Actual Owners</div>
                    {pendingCall.revealOwners?.map((ro, i) => {
                      const ownerTeam = ro.ownerTeam || seatedPlayers.find((p) => p.display_name === ro.ownerName)?.team || undefined;
                      return (
                        <div key={i} className={`flex justify-between items-center border rounded-lg px-2.5 py-1.5 text-xs ${teamBadgeStyle(ownerTeam)}`}>
                          <span className={`font-extrabold bg-white px-2.5 py-0.5 rounded text-sm sm:text-base ${getSuitMeta(ro.suit).color}`}>{ro.rank}{getSuitMeta(ro.suit).symbol}</span>
                          <span>Held by <strong className="font-extrabold">{ro.ownerName}</strong></span>
                        </div>
                      );
                    })}
                    <button onClick={closeWrongReveal} className="w-full py-2 rounded-xl font-bold text-xs bg-rose-600 hover:bg-rose-500 text-white">Close &amp; Pass Turn</button>
                  </div>
                )}
              </div>
            )}

            {tableCards.length > 0 && (
              <div className="bg-amber-500/10 border border-amber-400/40 rounded-xl p-3">
                <div className="text-xs font-bold text-amber-300 mb-2">Open Table Collection ({tableCards.length}/6)</div>
                <div className="flex flex-wrap gap-2">
                  {tableCards.map((c) => (
                    <div key={c.id} className={`anim-fly-table w-12 h-16 sm:w-14 sm:h-20 rounded-lg bg-white border border-amber-400 flex flex-col items-center justify-center ${getSuitMeta(c.suit).color}`}>
                      <span className="text-base sm:text-lg font-extrabold leading-none">{c.rank}</span>
                      <span className="text-xl sm:text-2xl leading-none mt-0.5">{getSuitMeta(c.suit).symbol}</span>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>

          <div className="bg-slate-900 border border-slate-800 rounded-2xl px-3 py-2 flex flex-wrap items-center gap-1.5">
            <span className="text-[11px] font-semibold text-slate-400 mr-1">{t(lang, 'quickReactions')}:</span>
            {QUICK_REACTIONS.map((rx) => (
              <button
                key={rx}
                type="button"
                onClick={() => sendReaction(rx)}
                className="px-2.5 py-1 rounded-full text-[11px] font-semibold bg-slate-800 hover:bg-slate-700 text-slate-200 border border-slate-700 transition"
              >
                {rx}
              </button>
            ))}
          </div>

          {!isSpectator && (
            <div className={`bg-slate-900 border border-slate-800 rounded-2xl p-4 space-y-3 ${!isMyTurn || matchOver ? 'opacity-50 pointer-events-none' : ''}`}>
              <div className="text-sm font-bold text-white">{matchOver ? 'Match Completed' : isMyTurn ? t(lang, 'yourTurn') : t(lang, 'waitingTurn')}</div>
              <div className="grid grid-cols-4 gap-1.5 sm:gap-2">
                {ALL_SETS.map((s) => {
                  const legal = isLockedToTable ? activeTableSetKey === s.key : !claimedSets[s.key] && myHand.some((c) => c.set_key === s.key);
                  return (
                    <button
                      key={s.key}
                      disabled={!legal}
                      onClick={() => { setSelectedSetKey(s.key); setSelectedRank(null); }}
                      className={`px-1.5 py-2.5 rounded-xl border font-semibold ${
                        activeSetKey === s.key ? 'bg-teal-600 border-teal-400 text-white' : legal ? 'bg-slate-800 border-slate-700 text-slate-200' : 'bg-slate-900 border-slate-800 text-slate-600 opacity-50'
                      }`}
                    >
                      <div className="text-base sm:text-lg leading-none whitespace-nowrap">{s.shortSymbol.replace(' ', '')}</div>
                      <div className="text-[11px] sm:text-xs font-semibold mt-1 leading-tight">
                        {mobileView ? (s.type === 'major' ? 'Major' : 'Minor') : <><span className="sm:hidden">{s.type === 'major' ? 'Major' : 'Minor'}</span><span className="hidden sm:inline">{s.label}</span></>}
                      </div>
                    </button>
                  );
                })}
              </div>

              {activeSetObj && (
                <div className={`grid gap-4 pt-2 border-t border-slate-800 ${mobileView ? 'grid-cols-1' : 'grid-cols-1 md:grid-cols-2'}`}>
                  <div className="space-y-2">
                    <div className="text-[11px] text-slate-400">Callable Cards (Click one):</div>
                    <div className="flex flex-wrap gap-1.5">
                      {activeSetObj.ranks.filter((r) => !allHeldOrTable.includes(r)).map((r) => (
                        <button
                          key={r}
                          onClick={() => setSelectedRank(r)}
                          className={`${largeCards ? 'px-4 py-3 text-lg sm:text-xl' : 'px-3.5 py-2.5 text-base sm:text-lg'} rounded-lg font-extrabold border ${selectedRank === r ? 'bg-teal-500 text-white border-teal-300' : `bg-white border-slate-300 ${getSuitMeta(activeSetObj.suit).color}`}`}
                        >
                          {r}<span className={`${largeCards ? 'text-xl sm:text-2xl' : 'text-lg sm:text-xl'} ml-0.5`}>{getSuitMeta(activeSetObj.suit).symbol}</span>
                        </button>
                      ))}
                    </div>
                    <div className="text-[11px] text-slate-500">Your Cards in This Set (Inactive):</div>
                    <div className="flex flex-wrap gap-1.5">
                      {heldInActiveSet.map((r) => (
                        <span key={r} className={`px-3 py-1.5 rounded-lg text-sm font-bold bg-white/90 border border-slate-600 opacity-60 ${getSuitMeta(activeSetObj.suit).color}`}>
                          {r}{getSuitMeta(activeSetObj.suit).symbol}
                        </span>
                      ))}
                    </div>
                  </div>

                  <div className="space-y-2.5">
                    <div>
                      <div className={`text-[11px] font-semibold mb-1 ${oppTeam === 'A' ? 'text-amber-400' : 'text-sky-400'}`}>
                        {oppTeam === 'A' ? t(lang, 'teamGold') : t(lang, 'teamCobalt')} (Opponents)
                      </div>
                      <div className="flex flex-wrap gap-1.5">
                        {oppTargets.map((p) => {
                          const cnt = cards.filter((c) => c.owner_seat_id === p.id && !c.is_on_table && !c.claimed_by_team).length;
                          const lockedOut = isLockedToTable || cnt === 0;
                          return (
                            <button
                              key={p.id}
                              disabled={lockedOut}
                              onClick={() => setSelectedTargetSeatId(p.id)}
                              className={`px-3 py-1.5 rounded-lg text-xs font-bold border transition ${
                                lockedOut ? 'bg-slate-900 border-slate-800 text-slate-600 opacity-40' : teamCardStyle(oppTeam, selectedTargetSeatId === p.id)
                              }`}
                            >
                              {p.display_name} ({cnt})
                            </button>
                          );
                        })}
                      </div>
                    </div>
                    <div>
                      <div className={`text-[11px] font-semibold mb-1 ${myTeam === 'A' ? 'text-amber-400' : 'text-sky-400'}`}>
                        {myTeam === 'A' ? t(lang, 'teamGold') : t(lang, 'teamCobalt')} (Teammates)
                      </div>
                      <div className="flex flex-wrap gap-1.5">
                        {mateTargets.map((p) => {
                          const cnt = cards.filter((c) => c.owner_seat_id === p.id && !c.is_on_table && !c.claimed_by_team).length;
                          const lockedOut = cnt === 0;
                          return (
                            <button
                              key={p.id}
                              disabled={lockedOut}
                              onClick={() => setSelectedTargetSeatId(p.id)}
                              className={`px-3 py-1.5 rounded-lg text-xs font-bold border transition ${
                                lockedOut ? 'bg-slate-900 border-slate-800 text-slate-600 opacity-40' : teamCardStyle(myTeam, selectedTargetSeatId === p.id)
                              }`}
                            >
                              {p.display_name} ({cnt})
                            </button>
                          );
                        })}
                      </div>
                    </div>
                    <button
                      disabled={!selectedRank || !selectedTargetSeatId}
                      onClick={handleCallClick}
                      className="w-full py-2.5 rounded-xl font-bold text-sm bg-teal-600 hover:bg-teal-500 text-white disabled:bg-slate-800 disabled:text-slate-500"
                    >
                      {t(lang, 'callBtn')}
                    </button>
                  </div>
                </div>
              )}
            </div>
          )}
        </div>

        {/* Live Move Feed */}
        <aside className={`${mobileView ? '' : 'lg:col-span-4'} bg-slate-900 border border-slate-800 rounded-2xl p-4 space-y-2 max-h-[540px] overflow-y-auto`}>
          <div className="text-sm font-bold text-white border-b border-slate-800 pb-2">{t(lang, 'liveMoveFeed')}</div>
          {moves.map((m) => (
            <div key={m.id} className="text-xs rounded-lg bg-slate-800/70 border border-slate-700/60 px-2.5 py-2 text-slate-200">
              <ColoredCardText text={m.message} />
            </div>
          ))}
        </aside>
      </div>
    </div>
  );
}
