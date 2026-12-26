import { VoiceChat, VoiceStatusBadge, VoiceUserStatus } from './VoiceChat';
import { useEffect, useRef, useState } from 'react';
import confetti from 'canvas-confetti';
import { Eye, Mic, MicOff, Music, Phone, UserX, WifiOff } from 'lucide-react';
import { supabase } from '../lib/supabase';
import { AIDifficulty, ALL_SETS, cardLabel, chooseIntelligentAIMove, computeTeamScores, getSuitMeta, groupCardsByHierarchy, parseCardTokens, sortCards } from '../lib/gameLogic';
import { sound } from '../lib/soundEngine';
import { getUserPreferences } from './SettingsPage';
import { t } from '../lib/i18n';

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
  joined_at?: string;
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
  reason?: 'leave' | 'phone';
  source?: 'auto' | 'manual';
  leftSeatId: string;
  leftPlayerId: string;
  leftPlayerName: string;
  pausedAt: string;
  soloHuman: boolean;
}

interface ReplaceRequestPayload {
  action: 'spec_request_replace' | 'host_invite_replace' | 'spec_accept_invite' | 'replace_denied';
  specRowId: string;
  specPlayerId: string;
  specName: string;
  aiSeatId?: string;
  aiName?: string;
  team?: 'A' | 'B';
}

interface SpectatorState {
  muted_all?: boolean;
  denied_spectator_counts?: Record<string, number>;
  denied_replace_counts?: Record<string, number>;
  left_permanently_ids?: string[];
  ai_paused?: boolean;
  ai_paused_by?: string | null;
  ai_speed_ms?: number;
  ai_logic_overrides?: Record<string, AIDifficulty>;
  ai_controller_id?: string | null;
  pending_accept?: ReplaceRequestPayload | null;
}

interface GameTableProps {
  gameId: string;
  userId: string;
  onExit: () => void;
}

const MAJOR_RANK_SET = new Set(['9', '10', 'J', 'Q', 'K', 'A']);

function normalizeCardSuit(suit: string): 'hearts' | 'spades' | 'diamonds' | 'clubs' {
  const s = (suit || '').toLowerCase();
  if (s.startsWith('heart')) return 'hearts';
  if (s.startsWith('spade')) return 'spades';
  if (s.startsWith('diamond')) return 'diamonds';
  return 'clubs';
}

function suitAssetKey(suit: string): 'heart' | 'spade' | 'diamond' | 'clover' {
  const norm = normalizeCardSuit(suit);
  if (norm === 'hearts') return 'heart';
  if (norm === 'spades') return 'spade';
  if (norm === 'diamonds') return 'diamond';
  return 'clover';
}

function getCardImagePath(suit: string, rank: string): string {
  const norm = normalizeCardSuit(suit);
  const tier = MAJOR_RANK_SET.has(String(rank).toUpperCase()) ? 'major' : 'minor';
  return `/icons/cards/${norm}_${tier}_${rank}.png`;
}

function getSuiteCardPath(suit: string, type: 'major' | 'minor', dimmed = false): string {
  return `/icons/suites/${suitAssetKey(suit)}_${type}${dimmed ? '_dim' : ''}.png`;
}

function getSuitEmblemPath(suit: string): string {
  return `/icons/emblems/suit_${suitAssetKey(suit)}.png`;
}

function getRankGlyphPath(type: 'major' | 'minor', rank: string): string {
  return `/icons/ranks/${type}_${rank}.png`;
}

function getAiIconPath(difficulty?: string): string {
  const d = (difficulty || '').toLowerCase();
  if (d.includes('ruthless') || d.includes('hard') || d.includes('expert')) {
    return '/icons/emblems/ai_ruthless.png';
  }
  if (d.includes('smart') || d.includes('medium') || d.includes('inter')) {
    return '/icons/emblems/ai_smart.png';
  }
  return '/icons/emblems/ai_casual.png';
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
  const [phoneCountdown, setPhoneCountdown] = useState<number>(120);
  const [waitPhoneExtended, setWaitPhoneExtended] = useState(false);
  const [onlineUserIds, setOnlineUserIds] = useState(() => new Set<string>());
  const [connectionIssueIds, setConnectionIssueIds] = useState(() => new Set<string>());
  const [distractedUserIds, setDistractedUserIds] = useState(() => new Set<string>());
  const [voiceStatusMap, setVoiceStatusMap] = useState<Record<string, VoiceUserStatus>>({});
  const [localMutedPeerIds, setLocalMutedPeerIds] = useState<string[]>([]);
  const [timeLeft, setTimeLeft] = useState<number | null>(null);
  const [noticeBanner, setNoticeBanner] = useState<{ id: number; sender: string; text: string } | null>(null);
  const [centerReaction, setCenterReaction] = useState<{ id: number; sender: string; text: string } | null>(null);
  const [selectedSetKey, setSelectedSetKey] = useState<string | null>(null);
  const [selectedRank, setSelectedRank] = useState<string | null>(null);
  const [selectedTargetSeatId, setSelectedTargetSeatId] = useState<string | null>(null);
  const [muted, setMuted] = useState(() => prefs.soundMuted);
  const [mobileView, setMobileView] = useState(() => window.innerWidth < 640);
  const [dealingAnimDone, setDealingAnimDone] = useState(false);
  const [incomingSpecReplaceReq, setIncomingSpecReplaceReq] = useState<ReplaceRequestPayload | null>(null);
  const [incomingHostInvite, setIncomingHostInvite] = useState<ReplaceRequestPayload | null>(null);
  const [inviteSpecTarget, setInviteSpecTarget] = useState<SeatPlayer | null>(null);
  const [replaceRequested, setReplaceRequested] = useState(false);

  // Generic-free useRef calls (immune to JSX angle-bracket mis-parsing)
  const lastStatusRef = useRef('');
  const dealPlayedRef = useRef(false);
  const statsRecordedRef = useRef(false);
  const leavingPermRef = useRef(false);
  const channelRef = useRef(null as ReturnType<typeof supabase.channel> | null);
  const playersRef = useRef([] as SeatPlayer[]);
  const pauseStateRef = useRef(null as PauseState | null);
  const spectatorStateRef = useRef({} as SpectatorState);
  const hostIdRef = useRef('');
  const isEffectiveHostRef = useRef(false);
  const isSpectatorRef = useRef(false);
  const onlineIdsRef = useRef(new Set<string>());
  const aiControllerIdRef = useRef('');
  const silentLeaveTimersRef = useRef(new Map<string, number>());
  const graceLeaveTimersRef = useRef(new Map<string, number>());
  const phoneHideTimerRef = useRef(undefined as number | undefined);

  useEffect(() => {
    playersRef.current = players;
  }, [players]);

  useEffect(() => {
    pauseStateRef.current = pauseState;
    if (!pauseState || pauseState.reason !== 'phone') {
      setWaitPhoneExtended(false);
    }
  }, [pauseState]);

  useEffect(() => {
    spectatorStateRef.current = spectatorState;
  }, [spectatorState]);

  useEffect(() => {
    hostIdRef.current = hostPlayerId;
  }, [hostPlayerId]);

  useEffect(() => {
    onlineIdsRef.current = onlineUserIds;
  }, [onlineUserIds]);

  useEffect(() => {
    sound.setMuted(prefs.soundMuted);
  }, [prefs.soundMuted]);

  const showNotice = (sender: string, text: string) => {
    const id = Date.now() + Math.random();
    setNoticeBanner({ id, sender, text });
    window.setTimeout(() => {
      setNoticeBanner((cur) => (cur?.id === id ? null : cur));
    }, 3400);
  };

  const showCenterReaction = (sender: string, text: string) => {
    const id = Date.now() + Math.random();
    setCenterReaction({ id, sender, text });
    window.setTimeout(() => {
      setCenterReaction((cur) => (cur?.id === id ? null : cur));
    }, 2200);
  };

  const loadAll = async () => {
    const [{ data: g }, { data: p }, { data: c }, { data: m }] = await Promise.all([
      supabase.from('games').select('*').eq('id', gameId).single(),
      supabase.from('game_players').select('*').eq('game_id', gameId).order('seat_position'),
      supabase.from('game_cards').select('*').eq('game_id', gameId),
      supabase.from('game_moves').select('*').eq('game_id', gameId).order('created_at', { ascending: false }).limit(50),
    ]);
    const loadedPlayers: SeatPlayer[] = p || [];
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
          const mySeatNow = loadedPlayers.find(
            (row) => row.player_id === userId && !row.is_ai && !row.is_spectator
          );
          if (mySeatNow && g.pending_call.targetSeatId === mySeatNow.id) {
            sound.targetedCallAlert();
          } else if (g.pending_call.isIntraTeam) {
            sound.intraAsk();
          } else {
            sound.ask();
          }
        } else if (st === 'collected') sound.collected();
        else if (st === 'missed') sound.missed();
        else if (st === 'tick') {
          sound.tick();
          sound.victory();
          confetti({ particleCount: 90, spread: 70, origin: { y: 0.6 } });
        } else if (st === 'wrong_reveal') sound.sadWrong();
      }
    }
    if (p) setPlayers(p);
    if (c) setCards(c);
    if (m) setMoves(m);
  };

  const performSpectatorReplaceAI = async (specRow: SeatPlayer, aiSeat: SeatPlayer): Promise<boolean> => {
    const { error: rpcErr } = await supabase.rpc('replace_ai_with_spectator', {
      p_game_id: gameId,
      p_spec_row_id: specRow.id,
      p_ai_seat_id: aiSeat.id,
    });

    if (rpcErr) {
      window.alert(`Could not replace AI: ${rpcErr.message}`);
      return false;
    }

    await supabase.from('game_moves').insert({
      game_id: gameId,
      message: `👀 ${specRow.display_name} replaced ${aiSeat.display_name} and joined the match!`,
      tone: 'success',
    });
    setIncomingSpecReplaceReq(null);
    setIncomingHostInvite(null);
    setInviteSpecTarget(null);
    await loadAll();
    return true;
  };

  const passTurnToPlayer = async (fromSeat: SeatPlayer, toSeat: SeatPlayer) => {
    await supabase
      .from('games')
      .update({ current_turn_player_id: toSeat.id, pending_call: null })
      .eq('id', gameId);
    await supabase.from('game_moves').insert({
      game_id: gameId,
      message: `↪ ${fromSeat.display_name} has no cards left and passed the turn to ${toSeat.display_name}.`,
      tone: 'info',
    });
    setSelectedSetKey(null);
    setSelectedRank(null);
    setSelectedTargetSeatId(null);
    await loadAll();
  };

  const seatedPlayers = players.filter((p) => !p.is_spectator && (p.team === 'A' || p.team === 'B'));
  const aiSeats = seatedPlayers.filter((p) => p.is_ai);
  const approvedSpectators = players.filter((p) => !p.is_ai && p.is_spectator && p.spectator_status !== 'pending');
  const pendingSpectators = players.filter((p) => !p.is_ai && p.is_spectator && p.spectator_status === 'pending');

  const myActivePlayerSeat = players.find((p) => p.player_id === userId && !p.is_ai && !p.is_spectator);
  const mySpectatorRow = players.find((p) => p.player_id === userId && p.is_spectator);
  const myFormerHumanSeat = players.find((p) => p.player_id === userId && p.is_ai && p.was_human);
  const myRow = myActivePlayerSeat || mySpectatorRow || myFormerHumanSeat;

  const isSpectator = Boolean(myRow?.is_spectator);
  const isPendingSpectator = Boolean(isSpectator && myRow?.spectator_status === 'pending');
  const mySeat = isSpectator ? undefined : myRow;
  const myHand = mySeat ? cards.filter((c) => c.owner_seat_id === mySeat.id && !c.is_on_table && !c.claimed_by_team) : [];
  const tableCards = sortCards(cards.filter((c) => c.is_on_table && !c.claimed_by_team));

  const onlineHumansByJoinOrder = [...seatedPlayers]
    .filter((p) => !p.is_ai && onlineUserIds.has(p.player_id))
    .sort((a, b) => new Date(a.joined_at || 0).getTime() - new Date(b.joined_at || 0).getTime());

  const hostSeat = seatedPlayers.find((p) => p.player_id === hostPlayerId && !p.is_ai);
  const hostIsActive = Boolean(hostSeat && onlineUserIds.has(hostSeat.player_id));
  const storedControllerId = spectatorState.ai_controller_id || null;
  const storedControllerOnline = Boolean(
    storedControllerId && onlineHumansByJoinOrder.some((p) => p.player_id === storedControllerId)
  );

  const aiControllerId = hostIsActive
    ? hostPlayerId
    : storedControllerOnline
      ? storedControllerId!
      : onlineHumansByJoinOrder[0]?.player_id || hostPlayerId;

  const aiRunnerId = aiControllerId;
  const isHost = userId === hostPlayerId;
  const isAiController = userId === aiControllerId;
  const isEffectiveHost = isHost || (!hostIsActive && isAiController);
  const canKickHuman = isEffectiveHost;

  useEffect(() => {
    isSpectatorRef.current = isSpectator;
  }, [isSpectator]);

  useEffect(() => {
    isEffectiveHostRef.current = isEffectiveHost;
  }, [isEffectiveHost]);

  useEffect(() => {
    aiControllerIdRef.current = aiControllerId;
  }, [aiControllerId]);

  useEffect(() => {
    if (!isEffectiveHost || !spectatorState.pending_accept) return;
    const req = spectatorState.pending_accept;
    const specRow = players.find((s) => s.id === req.specRowId);
    const aiSeat = players.find((a) => a.id === req.aiSeatId && a.is_ai);
    if (specRow && aiSeat) {
      performSpectatorReplaceAI(specRow, aiSeat);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isEffectiveHost, spectatorState.pending_accept, players.length]);

  useEffect(() => {
    loadAll();
    const isCurrentlyDistracted = () => document.hidden || !document.hasFocus();
    const buildPresencePayload = () => ({
      user_id: userId,
      joined_at: new Date().toISOString(),
      connection_issue: !navigator.onLine,
      distracted: isCurrentlyDistracted(),
    });

    const ch = supabase
      .channel(`game_${gameId}`, { config: { presence: { key: userId } } })
      .on('postgres_changes', { event: '*', schema: 'public', table: 'games', filter: `id=eq.${gameId}` }, loadAll)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'game_players', filter: `game_id=eq.${gameId}` }, loadAll)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'game_cards', filter: `game_id=eq.${gameId}` }, loadAll)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'game_moves', filter: `game_id=eq.${gameId}` }, loadAll)
      .on('broadcast', { event: 'reaction' }, ({ payload }) => {
        if (!payload?.text) return;
        showCenterReaction(payload.sender || 'Player', payload.text);
      })
      .on('broadcast', { event: 'ai_alert' }, ({ payload }) => {
        if (!payload?.text) return;
        showNotice('AI Control', payload.text);
      })
      .on('broadcast', { event: 'spectator_replace' }, ({ payload }) => {
        const req = payload as ReplaceRequestPayload;
        if (!req) return;
        if (req.action === 'spec_request_replace' && isEffectiveHostRef.current) {
          setIncomingSpecReplaceReq(req);
        } else if (req.action === 'host_invite_replace' && req.specPlayerId === userId) {
          setIncomingHostInvite(req);
        } else if (req.action === 'spec_accept_invite' && isEffectiveHostRef.current) {
          const list = playersRef.current;
          const specRow = list.find((s) => s.id === req.specRowId);
          const aiSeat = list.find((a) => a.id === req.aiSeatId && a.is_ai);
          if (specRow && aiSeat) {
            performSpectatorReplaceAI(specRow, aiSeat);
          }
        } else if (req.action === 'replace_denied' && req.specPlayerId === userId) {
          setReplaceRequested(false);
          loadAll();
        }
      })
      .on('broadcast', { event: 'kicked' }, ({ payload }) => {
        if (payload?.playerId === userId) {
          leavingPermRef.current = true;
          window.alert('You were kicked out of this match. An AI took over your seat, and you can only rejoin as a spectator (if spectators are allowed).');
          onExit();
        }
      })
      .on('presence', { event: 'sync' }, () => {
        const state = ch.presenceState();
        const nextIds = new Set(Object.keys(state || {}));
        const issueSet = new Set<string>();
        const distSet = new Set<string>();
        Object.entries(state || {}).forEach(([uid, entries]) => {
          const latest = entries[entries.length - 1] as { connection_issue?: boolean; distracted?: boolean } | undefined;
          if (latest?.connection_issue) issueSet.add(uid);
          if (latest?.distracted) distSet.add(uid);
        });
        setOnlineUserIds(nextIds);
        setConnectionIssueIds(issueSet);
        setDistractedUserIds(distSet);

        nextIds.forEach((uid) => {
          const tmr = silentLeaveTimersRef.current?.get(uid);
          if (tmr) {
            window.clearTimeout(tmr);
            silentLeaveTimersRef.current?.delete(uid);
          }
          const gTmr = graceLeaveTimersRef.current?.get(uid);
          if (gTmr) {
            window.clearTimeout(gTmr);
            graceLeaveTimersRef.current?.delete(uid);
          }
        });
      })
      .on('presence', { event: 'leave' }, async ({ key }) => {
        if (!key || key === userId || isSpectatorRef.current) return;
        const list = playersRef.current;
        const leftSeat = list.find((p) => p.player_id === key && !p.is_ai && !p.is_spectator && Boolean(p.team));
        if (!leftSeat) return;

        if (pauseStateRef.current) {
          if (userId === aiControllerIdRef.current && !silentLeaveTimersRef.current?.has(key)) {
            const leftName = leftSeat.human_name || leftSeat.display_name;
            const tmr = window.setTimeout(async () => {
              silentLeaveTimersRef.current?.delete(key);
              if (onlineIdsRef.current?.has(key)) return;
              await supabase
                .from('game_players')
                .update({ is_ai: true, was_human: true, human_name: leftName, display_name: `${leftName} (AI)` })
                .eq('id', leftSeat.id);
              await supabase.from('game_moves').insert({
                game_id: gameId,
                message: `🤖 ${leftName} (AI) silently replaced ${leftName} while waiting.`,
                tone: 'info',
              });
            }, 60_000);
            silentLeaveTimersRef.current?.set(key, tmr);
          }
          return;
        }

        if (!graceLeaveTimersRef.current?.has(key)) {
          const gTmr = window.setTimeout(async () => {
            graceLeaveTimersRef.current?.delete(key);
            if (onlineIdsRef.current?.has(key) || pauseStateRef.current || isSpectatorRef.current) return;
            const latestList = playersRef.current;
            const latestSeat = latestList.find((p) => p.player_id === key && !p.is_ai && !p.is_spectator && Boolean(p.team));
            if (!latestSeat) return;
            const remainingHumans = latestList.filter((p) => !p.is_ai && !p.is_spectator && Boolean(p.team) && p.player_id !== key);
            const soloHuman = remainingHumans.length === 0;
            const nextPause: PauseState = {
              reason: 'leave',
              leftSeatId: latestSeat.id,
              leftPlayerId: latestSeat.player_id,
              leftPlayerName: latestSeat.human_name || latestSeat.display_name,
              pausedAt: new Date().toISOString(),
              soloHuman,
            };
            await supabase.from('games').update({ pause_state: nextPause }).eq('id', gameId);
          }, 8000);
          graceLeaveTimersRef.current?.set(key, gTmr);
        }
      })
      .subscribe(async (status) => {
        if (status === 'SUBSCRIBED') {
          await ch.track(buildPresencePayload());
        } else if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT') {
          setConnectionIssueIds((prev) => new Set(prev).add(userId));
        }
      });

    const syncPresenceFlags = () => {
      const dist = isCurrentlyDistracted();
      setDistractedUserIds((prev) => {
        const next = new Set(prev);
        if (dist) next.add(userId);
        else next.delete(userId);
        return next;
      });
      if (!navigator.onLine) {
        setConnectionIssueIds((prev) => new Set(prev).add(userId));
      } else {
        setConnectionIssueIds((prev) => {
          const next = new Set(prev);
          next.delete(userId);
          return next;
        });
      }
      ch.track(buildPresencePayload()).catch(() => {});
    };

    window.addEventListener('offline', syncPresenceFlags);
    window.addEventListener('online', syncPresenceFlags);
    window.addEventListener('blur', syncPresenceFlags);
    window.addEventListener('focus', syncPresenceFlags);
    document.addEventListener('visibilitychange', syncPresenceFlags);

    channelRef.current = ch;
    return () => {
      window.removeEventListener('offline', syncPresenceFlags);
      window.removeEventListener('online', syncPresenceFlags);
      window.removeEventListener('blur', syncPresenceFlags);
      window.removeEventListener('focus', syncPresenceFlags);
      document.removeEventListener('visibilitychange', syncPresenceFlags);
      silentLeaveTimersRef.current?.forEach((tmr) => window.clearTimeout(tmr));
      silentLeaveTimersRef.current?.clear();
      graceLeaveTimersRef.current?.forEach((tmr) => window.clearTimeout(tmr));
      graceLeaveTimersRef.current?.clear();
      supabase.removeChannel(ch);
      channelRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [gameId, userId]);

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

  useEffect(() => {
    if (!mySeat || leavingPermRef.current) return;
    if (spectatorState.left_permanently_ids?.includes(userId)) return;
    const needsUnpause = pauseState?.leftPlayerId === userId && pauseState.reason !== 'phone';
    const needsReclaim = mySeat.is_ai && mySeat.was_human;
    if (!needsUnpause && !needsReclaim) return;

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

  useEffect(() => {
    if (!aiControllerId || aiControllerId === storedControllerId) return;
    if (userId !== aiControllerId) return;
    const nextState: SpectatorState = { ...spectatorState, ai_controller_id: aiControllerId };
    setSpectatorState(nextState);
    supabase.from('games').update({ spectator_state: nextState }).eq('id', gameId).then(() => {});
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [aiControllerId, storedControllerId, userId, gameId]);

  const aiPaused = Boolean(spectatorState.ai_paused);
  const aiPausedBy = spectatorState.ai_paused_by || '';
  const aiSpeedMs = spectatorState.ai_speed_ms ?? prefs.defaultAiSpeedMs;
  const aiLogicOverrides = spectatorState.ai_logic_overrides || {};

  const { pointsA, pointsB, setsA, setsB, totalClaimed } = computeTeamScores(claimedSets);
  const matchOver = totalClaimed === 8 && !pendingCall;
  const isPausedByLeave = Boolean(pauseState);
  const isMyTurn = Boolean(mySeat && !mySeat.is_ai && currentTurnSeatId === mySeat.id && !pendingCall && dealingAnimDone && !isPausedByLeave);
  const isLockedToTable = tableCards.length > 0;
  const activeTableSetKey = isLockedToTable ? tableCards[0].set_key : null;

  useEffect(() => {
    if (!mySeat || mySeat.is_ai || matchOver) return;

    const onWindowClose = () => {
      if (leavingPermRef.current) return;
      if (phoneHideTimerRef.current) {
        window.clearTimeout(phoneHideTimerRef.current);
        phoneHideTimerRef.current = undefined;
      }
      channelRef.current?.untrack().catch(() => {});
      if (!pauseStateRef.current) {
        const remainingHumans = playersRef.current.filter((p) => !p.is_ai && !p.is_spectator && Boolean(p.team) && p.player_id !== userId);
        const cleanName = mySeat.human_name || mySeat.display_name;
        const nextPause: PauseState = {
          reason: 'leave',
          leftSeatId: mySeat.id,
          leftPlayerId: userId,
          leftPlayerName: cleanName,
          pausedAt: new Date().toISOString(),
          soloHuman: remainingHumans.length === 0,
        };
        supabase.from('games').update({ pause_state: nextPause }).eq('id', gameId).then(() => {});
      }
    };

    window.addEventListener('pagehide', onWindowClose);
    window.addEventListener('beforeunload', onWindowClose);
    return () => {
      window.removeEventListener('pagehide', onWindowClose);
      window.removeEventListener('beforeunload', onWindowClose);
    };
  }, [mySeat?.id, mySeat?.is_ai, matchOver, gameId, userId]);

  useEffect(() => {
    const isTouchDevice = 'ontouchstart' in window || navigator.maxTouchPoints > 0;
    if (!isTouchDevice || !mySeat || mySeat.is_ai || matchOver) return;

    const onVisibility = () => {
      if (document.hidden) {
        phoneHideTimerRef.current = window.setTimeout(async () => {
          if (!document.hidden || pauseStateRef.current || leavingPermRef.current) return;
          const remainingHumans = playersRef.current.filter((p) => !p.is_ai && !p.is_spectator && Boolean(p.team) && p.player_id !== userId);
          const cleanName = mySeat.human_name || mySeat.display_name;
          const nextPause: PauseState = {
            reason: 'phone',
            source: 'auto',
            leftSeatId: mySeat.id,
            leftPlayerId: userId,
            leftPlayerName: cleanName,
            pausedAt: new Date().toISOString(),
            soloHuman: remainingHumans.length === 0,
          };
          await supabase.from('games').update({ pause_state: nextPause }).eq('id', gameId);
          await supabase.from('game_moves').insert({
            game_id: gameId,
            message: `📞 ${cleanName} is on a phone call. Game paused.`,
            tone: 'info',
          });
        }, 1500);
      } else {
        if (phoneHideTimerRef.current) {
          window.clearTimeout(phoneHideTimerRef.current);
          phoneHideTimerRef.current = undefined;
        }
        const cur = pauseStateRef.current;
        if (cur?.reason === 'phone' && cur.source === 'auto' && cur.leftPlayerId === userId) {
          (async () => {
            await supabase.from('games').update({ pause_state: null }).eq('id', gameId);
            await supabase.from('game_moves').insert({
              game_id: gameId,
              message: `📞 ${cur.leftPlayerName} returned from the call. Game resumed.`,
              tone: 'success',
            });
          })();
        }
      }
    };

    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      if (phoneHideTimerRef.current) window.clearTimeout(phoneHideTimerRef.current);
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, [mySeat?.id, mySeat?.is_ai, matchOver, gameId, userId]);

  const mutedAll = Boolean(spectatorState.muted_all);
  const myForceMuted = isSpectator
    ? Boolean(myRow?.is_muted_by_host || mutedAll)
    : !isEffectiveHost && Boolean(myRow?.is_muted_by_host || mutedAll);

  const myDeniedReplaceCount = spectatorState.denied_replace_counts?.[userId] || 0;
  const canRequestReplaceAI =
    isSpectator &&
    !isPendingSpectator &&
    aiSeats.length > 0 &&
    !myRow?.no_requests &&
    myDeniedReplaceCount <= 3;

  const toggleLocalMutePeer = (peerUserId: string) => {
    setLocalMutedPeerIds((prev) =>
      prev.includes(peerUserId) ? prev.filter((id) => id !== peerUserId) : [...prev, peerUserId]
    );
  };

  const toggleHostMutePlayer = async (target: SeatPlayer) => {
    if (!isEffectiveHost || target.is_ai || target.player_id === userId) return;
    await supabase
      .from('game_players')
      .update({ is_muted_by_host: !target.is_muted_by_host })
      .eq('id', target.id);
    await loadAll();
  };

  const broadcastAndLogAiAlert = async (message: string) => {
    showNotice('AI Control', message);
    await Promise.all([
      channelRef.current?.send({
        type: 'broadcast',
        event: 'ai_alert',
        payload: { text: message },
      }),
      supabase.from('game_moves').insert({
        game_id: gameId,
        message,
        tone: 'info',
      }),
    ]);
  };

  const handleToggleAiPaused = async () => {
    if (isSpectator) return;
    const actor = myRow?.display_name || 'A player';
    const nextPaused = !aiPaused;
    const nextState: SpectatorState = {
      ...spectatorState,
      ai_paused: nextPaused,
      ai_paused_by: nextPaused ? actor : null,
    };
    await updateSpectatorState(nextState);
    await broadcastAndLogAiAlert(
      nextPaused ? `⏸ ${actor} paused AI.` : `▶ ${actor} resumed AI.`
    );
  };

  const handleChangeAiSpeed = async (nextMs: number) => {
    if (isSpectator) return;
    const actor = myRow?.display_name || 'A player';
    const label = nextMs >= 2000 ? 'Slow' : nextMs <= 900 ? 'Fast' : 'Normal';
    const nextState: SpectatorState = {
      ...spectatorState,
      ai_speed_ms: nextMs,
    };
    await updateSpectatorState(nextState);
    await broadcastAndLogAiAlert(`⚡ ${actor} changed AI speed to ${label}.`);
  };

  const handleChangeAiLogic = async (aiSeat: SeatPlayer, nextLogic: AIDifficulty) => {
    if (!isAiController || !aiSeat.is_ai) return;
    const actor = myRow?.display_name || 'Controller';
    const nextOverrides: Record<string, AIDifficulty> = {
      ...aiLogicOverrides,
      [aiSeat.id]: nextLogic,
    };
    await updateSpectatorState({
      ...spectatorState,
      ai_logic_overrides: nextOverrides,
    });
    await broadcastAndLogAiAlert(
      `🧠 ${actor} switched ${aiSeat.display_name}'s logic to ${nextLogic.toUpperCase()}.`
    );
  };

  const handleSetOnPhone = async () => {
    if (!mySeat || mySeat.is_ai || matchOver) return;
    const remainingHumans = seatedPlayers.filter((p) => !p.is_ai && p.id !== mySeat.id);
    const cleanName = mySeat.human_name || mySeat.display_name;
    const nextPause: PauseState = {
      reason: 'phone',
      source: 'manual',
      leftSeatId: mySeat.id,
      leftPlayerId: userId,
      leftPlayerName: cleanName,
      pausedAt: new Date().toISOString(),
      soloHuman: remainingHumans.length === 0,
    };
    await supabase.from('games').update({ pause_state: nextPause }).eq('id', gameId);
    await supabase.from('game_moves').insert({
      game_id: gameId,
      message: `📞 ${cleanName} is on a phone call. Game paused.`,
      tone: 'info',
    });
  };

  const handleResumeFromPhone = async () => {
    if (!pauseState || pauseState.reason !== 'phone') return;
    await supabase.from('games').update({ pause_state: null }).eq('id', gameId);
    await supabase.from('game_moves').insert({
      game_id: gameId,
      message: `📞 ${pauseState.leftPlayerName} is back from the call. Game resumed.`,
      tone: 'success',
    });
  };

  const handleReplacePhoneBusyWithAI = async () => {
    if (!pauseState || pauseState.reason !== 'phone') return;
    const name = pauseState.leftPlayerName;
    await supabase
      .from('game_players')
      .update({ is_ai: true, was_human: true, human_name: name, display_name: `${name} (AI)` })
      .eq('id', pauseState.leftSeatId);
    await supabase.from('games').update({ pause_state: null }).eq('id', gameId);
    await supabase.from('game_moves').insert({
      game_id: gameId,
      message: `🤖 ${name} (AI) replaced ${name} after phone call wait. Game resumed.`,
      tone: 'info',
    });
  };

  const kickOutPlayer = async (target: SeatPlayer) => {
    if (!canKickHuman || target.is_ai || target.player_id === userId) return;
    const cleanName = target.human_name || target.display_name.replace(/ \(AI\)$/, '');
    const prevLeft = new Set(spectatorState.left_permanently_ids || []);
    prevLeft.add(target.player_id);

    await updateSpectatorState({
      ...spectatorState,
      left_permanently_ids: Array.from(prevLeft),
    });

    await supabase
      .from('game_players')
      .update({
        is_ai: true,
        was_human: false,
        display_name: `${cleanName} (AI)`,
      })
      .eq('id', target.id);

    if (pauseState?.leftPlayerId === target.player_id) {
      await supabase.from('games').update({ pause_state: null }).eq('id', gameId);
    }

    await supabase.from('game_moves').insert({
      game_id: gameId,
      message: `⚠️ ${cleanName} was removed from the match. ${cleanName} (AI) took over.`,
      tone: 'danger',
    });

    await channelRef.current?.send({
      type: 'broadcast',
      event: 'kicked',
      payload: { playerId: target.player_id },
    });

    await loadAll();
  };

  useEffect(() => {
    if (!pauseState) {
      setPauseCountdown(60);
      setPhoneCountdown(120);
      return;
    }

    if (pauseState.reason === 'phone') {
      const updatePhoneClock = () => {
        const elapsed = Math.floor((Date.now() - new Date(pauseState.pausedAt).getTime()) / 1000);
        setPhoneCountdown(Math.max(0, 120 - elapsed));
      };
      updatePhoneClock();
      const iv = window.setInterval(updatePhoneClock, 1000);
      return () => window.clearInterval(iv);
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

  const cardCountFor = (seatId: string) =>
    cards.filter((c) => c.owner_seat_id === seatId && !c.is_on_table && !c.claimed_by_team).length;

  useEffect(() => {
    if (timeLeft !== 0 || !turnSeconds || pendingCall || matchOver || isPausedByLeave) return;
    const activeTurnPlayer = seatedPlayers.find((p) => p.id === currentTurnSeatId);
    if (!activeTurnPlayer || !activeTurnPlayer.team) return;
    const shouldAct = activeTurnPlayer.id === mySeat?.id || (!activeTurnPlayer.is_ai && userId === aiRunnerId);
    if (!shouldAct) return;

    const hand = cards.filter((c) => c.owner_seat_id === activeTurnPlayer.id && !c.is_on_table && !c.claimed_by_team);
    if (hand.length === 0) {
      const nextMate = seatedPlayers.find((p) => p.team === activeTurnPlayer.team && p.id !== activeTurnPlayer.id && cardCountFor(p.id) > 0);
      const nextAny = nextMate || seatedPlayers.find((p) => p.id !== activeTurnPlayer.id && cardCountFor(p.id) > 0);
      if (nextAny) passTurnToPlayer(activeTurnPlayer, nextAny);
      return;
    }

    const move = chooseIntelligentAIMove({
      aiPlayer: { id: activeTurnPlayer.id, name: activeTurnPlayer.display_name, team: activeTurnPlayer.team, cardCount: hand.length },
      allPlayers: seatedPlayers.map((p) => ({ id: p.id, name: p.display_name, team: p.team!, cardCount: cardCountFor(p.id) })),
      aiHand: hand.map((c) => ({ setKey: c.set_key, rank: c.rank })),
      tableCards: tableCards.map((c) => ({ setKey: c.set_key, rank: c.rank })),
      claimedSets,
      lockedSetKey: activeTableSetKey,
      moveMessagesNewestFirst: moves.map((m) => m.message),
      difficulty: aiLogicOverrides[activeTurnPlayer.id] || aiDifficulty,
    });
    if (move) {
      const target = seatedPlayers.find((p) => p.id === String(move.targetId));
      if (target) initiateCall(activeTurnPlayer, target, move.setKey, move.rank);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [timeLeft]);

  useEffect(() => {
    const activeTurnPlayer = seatedPlayers.find((p) => p.id === currentTurnSeatId);
    if (!dealingAnimDone || aiPaused || isPausedByLeave || matchOver || userId !== aiRunnerId) return;

    if (!pendingCall && activeTurnPlayer?.is_ai && activeTurnPlayer.team) {
      const timer = setTimeout(async () => {
        const aiHand = cards.filter((c) => c.owner_seat_id === activeTurnPlayer.id && !c.is_on_table && !c.claimed_by_team);
        if (aiHand.length === 0) {
          const nextMate = seatedPlayers.find((p) => p.team === activeTurnPlayer.team && p.id !== activeTurnPlayer.id && cardCountFor(p.id) > 0);
          const nextAny = nextMate || seatedPlayers.find((p) => p.id !== activeTurnPlayer.id && cardCountFor(p.id) > 0);
          if (nextAny) await passTurnToPlayer(activeTurnPlayer, nextAny);
          return;
        }

        const move = chooseIntelligentAIMove({
          aiPlayer: { id: activeTurnPlayer.id, name: activeTurnPlayer.display_name, team: activeTurnPlayer.team!, cardCount: aiHand.length },
          allPlayers: seatedPlayers.map((p) => ({ id: p.id, name: p.display_name, team: p.team!, cardCount: cardCountFor(p.id) })),
          aiHand: aiHand.map((c) => ({ setKey: c.set_key, rank: c.rank })),
          tableCards: tableCards.map((c) => ({ setKey: c.set_key, rank: c.rank })),
          claimedSets,
          lockedSetKey: activeTableSetKey,
          moveMessagesNewestFirst: moves.map((m) => m.message),
          difficulty: aiLogicOverrides[activeTurnPlayer.id] || aiDifficulty,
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
  }, [currentTurnSeatId, pendingCall, aiPaused, isPausedByLeave, matchOver, aiSpeedMs, dealingAnimDone, seatedPlayers.length, cards.length, aiDifficulty, aiRunnerId, spectatorState.ai_logic_overrides]);

  const updateSpectatorState = async (next: SpectatorState) => {
    setSpectatorState(next);
    const { error } = await supabase.from('games').update({ spectator_state: next }).eq('id', gameId);
    if (error) window.alert(`Update error: ${error.message}`);
  };

  const handleHostSpectatorDecision = async (
    spec: SeatPlayer,
    decision: 'allow' | 'deny' | 'allow_muted' | 'no_requests'
  ) => {
    if (!isEffectiveHost) return;
    const { error: rpcErr } = await supabase.rpc('decide_spectator_request', {
      p_game_id: gameId,
      p_spec_row_id: spec.id,
      p_decision: decision,
      p_muted_all: mutedAll,
    });
    if (rpcErr) {
      window.alert(`Could not process spectator request: ${rpcErr.message}`);
      return;
    }
    await loadAll();
  };

  const toggleHostMuteAll = async () => {
    if (!isEffectiveHost) return;
    const nextMutedAll = !mutedAll;
    await updateSpectatorState({ ...spectatorState, muted_all: nextMutedAll });
  };

  const toggleHostMuteSpectator = async (spec: SeatPlayer) => {
    if (!isEffectiveHost) return;
    await supabase
      .from('game_players')
      .update({ is_muted_by_host: !spec.is_muted_by_host })
      .eq('id', spec.id);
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

  const acceptHostInviteReplace = async () => {
    if (!incomingHostInvite) return;
    const req = incomingHostInvite;
    setIncomingHostInvite(null);
    const aiSeat = aiSeats.find((a) => a.id === req.aiSeatId);
    if (aiSeat && myRow) {
      const ok = await performSpectatorReplaceAI(myRow, aiSeat);
      if (ok) return;
    }
    const acceptPayload: ReplaceRequestPayload = {
      ...req,
      action: 'spec_accept_invite',
    };
    await updateSpectatorState({
      ...spectatorStateRef.current,
      pending_accept: acceptPayload,
    });
    await channelRef.current?.send({
      type: 'broadcast',
      event: 'spectator_replace',
      payload: acceptPayload,
    });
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
            reason: 'leave',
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
    const nextOpp = seatedPlayers.find((p) => p.team === oppTeam && cardCountFor(p.id) > 0) || seatedPlayers.find((p) => p.team === oppTeam);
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
    showCenterReaction(sender, text);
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
  const passableMates = mateTargets.filter((p) => cardCountFor(p.id) > 0);
  const passableOpps = oppTargets.filter((p) => cardCountFor(p.id) > 0);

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

  const renderSeatTile = (p: SeatPlayer, team: 'A' | 'B') => {
    const count = cardCountFor(p.id);
    const vStatus = !p.is_ai ? voiceStatusMap[p.player_id] || 'off' : undefined;
    const isHostMuted = !p.is_ai && p.player_id !== hostPlayerId && Boolean(p.is_muted_by_host || mutedAll);
    const isLocalMuted = localMutedPeerIds.includes(p.player_id);
    const isMe = !p.is_ai && p.player_id === userId;
    const seatLogic = aiLogicOverrides[p.id] || aiDifficulty;
    const hasConnIssue =
      !p.is_ai &&
      (connectionIssueIds.has(p.player_id) || (onlineUserIds.size > 0 && !onlineUserIds.has(p.player_id)));
    const isDistracted = !p.is_ai && distractedUserIds.has(p.player_id);

    return (
      <div key={p.id} className={`rounded-xl border px-2.5 py-2 text-xs transition space-y-1 ${teamCardStyle(team, p.id === currentTurnSeatId)}`}>
        <div className="flex items-center justify-between gap-1">
          <div className="flex items-center gap-1.5 min-w-0 flex-wrap">
            {p.is_ai ? (
              <img
                src={getAiIconPath(seatLogic)}
                alt={seatLogic}
                className="w-4 h-4 object-contain flex-shrink-0"
                draggable={false}
              />
            ) : (
              <VoiceStatusBadge status={vStatus} hostMuted={isHostMuted} />
            )}
            <span className={`font-bold truncate ${isDistracted ? 'lit-siren font-extrabold' : ''}`}>
              {p.display_name}
            </span>
            {hasConnIssue && (
              <span title="Connection issue / disconnected">
                <WifiOff className="w-3.5 h-3.5 text-rose-400 animate-pulse flex-shrink-0" />
              </span>
            )}
            {isDistracted && (
              <img
                src="/icons/emblems/status_away.png"
                alt="Player distracted"
                title="Player distracted"
                className="h-4 w-auto object-contain flex-shrink-0"
                draggable={false}
              />
            )}
          </div>
          {!p.is_ai && !isMe && (
            <div className="flex items-center gap-1 flex-shrink-0">
              <button
                onClick={() => toggleLocalMutePeer(p.player_id)}
                title={isLocalMuted ? 'Unmute for me' : 'Mute for me'}
                className={`p-0.5 rounded border ${
                  isLocalMuted ? 'bg-rose-500/25 border-rose-500/50 text-rose-200' : 'bg-slate-900/50 border-slate-700 text-slate-300'
                }`}
              >
                {isLocalMuted ? <span className="text-[10px] leading-none">🔇</span> : <span className="text-[10px] leading-none">🎧</span>}
              </button>
              {isEffectiveHost && p.player_id !== hostPlayerId && (
                <button
                  onClick={() => toggleHostMutePlayer(p)}
                  title={p.is_muted_by_host ? 'Host Unmute' : 'Host Mute'}
                  className={`p-0.5 rounded border ${
                    p.is_muted_by_host ? 'bg-rose-600/35 border-rose-500/60 text-rose-200' : 'bg-slate-900/50 border-slate-700 text-slate-300'
                  }`}
                >
                  {p.is_muted_by_host ? <MicOff className="w-3 h-3" /> : <Mic className="w-3 h-3" />}
                </button>
              )}
              {canKickHuman && p.player_id !== hostPlayerId && (
                <button
                  onClick={() => kickOutPlayer(p)}
                  title="Kick player from match"
                  className="p-0.5 rounded border bg-rose-600/25 hover:bg-rose-600/50 border-rose-500/40 text-rose-200"
                >
                  <UserX className="w-3 h-3" />
                </button>
              )}
            </div>
          )}
        </div>
        <div className="flex items-center justify-between gap-1">
          <div className={`text-[10px] ${team === 'A' ? 'text-amber-200/70' : 'text-sky-200/70'}`}>{count} cards</div>
          {p.is_ai && isAiController && (
            <select
              value={seatLogic}
              onChange={(e) => handleChangeAiLogic(p, e.target.value as AIDifficulty)}
              title="Change this AI's thinking logic"
              className="bg-slate-900/80 border border-slate-700 text-[10px] rounded px-1 py-0.5 text-slate-200"
            >
              <option value="casual">Casual</option>
              <option value="smart">Smart</option>
              <option value="ruthless">Ruthless</option>
            </select>
          )}
        </div>
      </div>
    );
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
      <style>{`
        @keyframes litPoliceSiren {
          0%, 49% {
            color: #ff3b3b;
            text-shadow: 0 0 8px rgba(255, 59, 59, 0.9);
          }
          50%, 100% {
            color: #3b82f6;
            text-shadow: 0 0 8px rgba(59, 130, 246, 0.9);
          }
        }
        @keyframes litReactionPop {
          0% {
            opacity: 0;
            transform: scale(0.55) translateY(20px);
          }
          18% {
            opacity: 1;
            transform: scale(1.08) translateY(-4px);
          }
          30% {
            opacity: 1;
            transform: scale(1) translateY(0);
          }
          78% {
            opacity: 1;
            transform: scale(1) translateY(-6px);
          }
          100% {
            opacity: 0;
            transform: scale(0.88) translateY(-28px);
          }
        }
        .lit-siren {
          animation: litPoliceSiren 0.6s steps(1, end) infinite;
        }
        .lit-reaction-pop {
          animation: litReactionPop 2.2s cubic-bezier(0.22, 1, 0.36, 1) forwards;
        }
      `}</style>

      {/* Center-Screen Animated Quick Reaction Overlay */}
      {centerReaction && (
        <div
          key={centerReaction.id}
          className="fixed inset-0 z-50 pointer-events-none flex items-center justify-center p-4"
        >
          <div className="lit-reaction-pop rounded-3xl bg-slate-900/92 border-2 border-amber-400/90 px-7 py-5 shadow-[0_0_60px_rgba(251,191,36,0.45)] text-center space-y-1 backdrop-blur-sm">
            <div className="text-xs font-extrabold uppercase tracking-widest text-amber-300">
              {centerReaction.sender}
            </div>
            <div className="text-2xl sm:text-4xl font-black text-white whitespace-nowrap">
              {centerReaction.text}
            </div>
          </div>
        </div>
      )}

      {/* Special Fixed Screen Overlay ONLY for the Targeted Player Being Called */}
      {isTargetMe && pendingCall && callerPlayer && (
        <div className="fixed inset-0 z-50 bg-slate-950/80 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="max-w-sm w-full bg-slate-900 border-2 border-amber-400 rounded-3xl p-6 text-center space-y-4 shadow-[0_0_50px_rgba(251,191,36,0.35)]">
            <div className="text-xs font-bold uppercase tracking-widest text-amber-300">
              {pendingCall.isIntraTeam ? 'Teammate Call!' : 'You Are Being Called!'}
            </div>
            <div className={`inline-block px-3 py-1 rounded-lg border text-sm font-extrabold ${teamBadgeStyle(callerPlayer.team)}`}>
              {callerPlayer.display_name}
            </div>
            <div className="text-xs uppercase tracking-widest text-slate-400">asks you for</div>
            <div className="mx-auto w-28 aspect-[2/3] rounded-xl overflow-hidden border-2 border-amber-400 shadow-[0_0_24px_rgba(251,191,36,0.45)] lit-stage-card">
              <img
                src={getCardImagePath(pendingCall.suit, pendingCall.rank)}
                alt={cardLabel(pendingCall.suit, pendingCall.rank)}
                className="w-full h-full object-cover select-none"
                draggable={false}
              />
            </div>
            <button
              onClick={() => resolveTargetAction()}
              className={`w-full py-3 px-4 rounded-xl font-extrabold text-sm shadow-lg ${
                pendingCall.targetHasCard
                  ? 'bg-emerald-500 hover:bg-emerald-400 text-slate-950'
                  : 'bg-amber-500 hover:bg-amber-400 text-slate-950'
              }`}
            >
              {pendingCall.targetHasCard ? 'Surrender Card' : "I Don't Have It (Take Turn)"}
            </button>
          </div>
        </div>
      )}

      {/* Host / Acting Host Alert: Pending Spectator Join Request */}
      {isEffectiveHost && pendingSpectators.length > 0 && (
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
      {isEffectiveHost && incomingSpecReplaceReq && (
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
      {isEffectiveHost && inviteSpecTarget && (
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
                onClick={acceptHostInviteReplace}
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

      {/* Pause Overlay (Phone Call OR Player Left / Disconnected) */}
      {pauseState && !matchOver && (
        <div className="fixed inset-0 z-50 bg-slate-950/80 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="max-w-md w-full rounded-3xl border-2 border-amber-400/80 bg-slate-900/95 p-6 sm:p-8 text-center space-y-4 shadow-[0_0_50px_rgba(251,191,36,0.28)] animate-pulse">
            {pauseState.reason === 'phone' ? (
              <>
                <div className="text-xs font-bold uppercase tracking-[0.2em] text-teal-300 flex items-center justify-center gap-1.5">
                  <Phone className="w-3.5 h-3.5" />
                  On Phone Call
                </div>
                <div className="text-xl sm:text-2xl font-extrabold text-white">
                  {pauseState.leftPlayerName} is on a phone call. Game paused. Please wait.
                </div>

                {userId === pauseState.leftPlayerId && (
                  <button
                    onClick={handleResumeFromPhone}
                    className="w-full py-3 px-4 rounded-xl text-sm font-extrabold bg-emerald-600 hover:bg-emerald-500 text-white shadow-lg"
                  >
                    I&apos;m Back (Resume Game)
                  </button>
                )}

                {isAiController && userId !== pauseState.leftPlayerId && !waitPhoneExtended && (
                  phoneCountdown > 0 ? (
                    <div className="space-y-1 pt-1">
                      <div className="text-2xl font-black text-amber-300">{phoneCountdown}s</div>
                      <div className="text-[11px] text-slate-400">
                        Controller view: AI replacement option unlocks after 2 minutes.
                      </div>
                    </div>
                  ) : (
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 pt-2">
                      <button
                        onClick={handleReplacePhoneBusyWithAI}
                        className="py-2.5 px-3 rounded-xl text-xs font-bold bg-amber-500 hover:bg-amber-400 text-slate-950"
                      >
                        Replace with AI &amp; Continue
                      </button>
                      <button
                        onClick={() => setWaitPhoneExtended(true)}
                        className="py-2.5 px-3 rounded-xl text-xs font-bold bg-slate-800 hover:bg-slate-700 text-slate-200 border border-slate-700"
                      >
                        Wait Till Returns
                      </button>
                    </div>
                  )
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
              </>
            ) : (
              <>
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
              </>
            )}
          </div>
        </div>
      )}

      {/* Header Controls */}
      <div className="flex flex-wrap items-center justify-between gap-2 bg-slate-900 border border-slate-800 rounded-2xl px-4 py-2.5">
        <div className="flex items-center gap-2">
          <span className="font-ornate font-bold text-amber-200 text-sm sm:text-base tracking-wide">Literature Table</span>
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
          {!isSpectator && mySeat && !matchOver && (
            <button
              onClick={handleSetOnPhone}
              title="Pause match while you take a phone call"
              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-[11px] font-bold bg-teal-600/20 hover:bg-teal-600/35 text-teal-200 border border-teal-500/40"
            >
              <Phone className="w-3 h-3" />
              On Phone
            </button>
          )}
          {isEffectiveHost && (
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
          {!isSpectator && seatedPlayers.some((p) => p.is_ai) && (
            <>
              <button
                onClick={handleToggleAiPaused}
                className={`px-2.5 py-1 rounded-lg text-[11px] font-semibold ${
                  aiPaused
                    ? 'bg-emerald-600 text-white animate-pulse'
                    : 'bg-amber-500/20 text-amber-300 border border-amber-500/40'
                }`}
              >
                {aiPaused ? 'Resume AI' : 'Pause AI'}
              </button>
              <select
                value={aiSpeedMs}
                onChange={(e) => handleChangeAiSpeed(Number(e.target.value))}
                className="bg-slate-800 border border-slate-700 text-[11px] rounded-lg px-2 py-1 text-slate-200"
              >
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
            localMutedPeerIds={localMutedPeerIds}
            onStatusMapChange={setVoiceStatusMap}
          />
          <button
            onClick={() => {
              const next = !muted;
              setMuted(next);
              sound.setMuted(next);
            }}
            title={muted ? 'Unmute Game Sound Effects' : 'Mute Game Sound Effects'}
            className={`inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-[11px] font-bold border ${
              muted
                ? 'bg-rose-500/20 border-rose-500/40 text-rose-300'
                : 'bg-slate-800 border-slate-700 text-slate-200'
            }`}
          >
            <Music className="w-3 h-3" />
            <span>{muted ? 'SFX On' : 'SFX Off'}</span>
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

      {/* Visible Banner When AI Is Paused */}
      {aiPaused && !matchOver && (
        <div className="rounded-xl bg-amber-500/15 border border-amber-400/60 px-4 py-2 flex flex-wrap items-center justify-between gap-2 text-xs font-bold text-amber-200">
          <span>⏸ AI is currently paused{aiPausedBy ? ` by ${aiPausedBy}` : ''}.</span>
          {!isSpectator && (
            <button
              onClick={handleToggleAiPaused}
              className="px-3 py-1 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-[11px] font-bold"
            >
              Resume AI
            </button>
          )}
        </div>
      )}

      {/* Spectators Bar */}
      {approvedSpectators.length > 0 && (
        <div className="bg-slate-900 border border-teal-500/35 rounded-2xl px-4 py-2.5 space-y-2">
          <div className="text-[11px] font-bold uppercase tracking-wider text-teal-300 flex items-center gap-1.5">
            <Eye className="w-3.5 h-3.5" />
            Spectators ({approvedSpectators.length})
          </div>
          <div className="flex flex-wrap gap-2">
            {approvedSpectators.map((spec) => (
              <div key={spec.id} className="flex items-center gap-1.5 bg-slate-800/80 border border-slate-700 rounded-xl px-2.5 py-1.5 text-xs">
                <VoiceStatusBadge
                  status={voiceStatusMap[spec.player_id] || 'off'}
                  hostMuted={Boolean(spec.is_muted_by_host || mutedAll)}
                />
                <span className="font-bold text-white">{spec.display_name}</span>
                {spec.no_requests && (
                  <span className="px-1.5 py-0.5 rounded text-[9px] font-bold bg-slate-700 text-slate-300">No Requests</span>
                )}
                {spec.player_id !== userId && (
                  <button
                    onClick={() => toggleLocalMutePeer(spec.player_id)}
                    title={localMutedPeerIds.includes(spec.player_id) ? 'Unmute for me' : 'Mute for me'}
                    className={`p-1 rounded border ${
                      localMutedPeerIds.includes(spec.player_id) ? 'bg-rose-500/25 border-rose-500/40 text-rose-200' : 'bg-slate-700 border-slate-600 text-slate-200'
                    }`}
                  >
                    {localMutedPeerIds.includes(spec.player_id) ? <span className="text-[10px] leading-none">🔇</span> : <span className="text-[10px] leading-none">🎧</span>}
                  </button>
                )}
                {isEffectiveHost && (
                  <>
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
                  </>
                )}
              </div>
            ))}
          </div>
        </div>
      )}

      {noticeBanner && (
        <div className="rounded-xl bg-amber-500/20 border border-amber-400/60 px-4 py-2 text-center text-xs font-bold text-amber-100 shadow-lg">
          <span className="text-amber-300">{noticeBanner.sender}:</span> {noticeBanner.text}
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
        <div className="bg-slate-900 border border-amber-500/25 rounded-2xl p-3">
          <div className="flex items-center gap-2 mb-2">
            <span className={`px-2 py-0.5 rounded-md border text-xs font-bold uppercase tracking-wider ${teamBadgeStyle(mySeat?.team)}`}>
              {mySeat?.display_name || 'Your'}&apos;s Hand ({myHand.length} cards)
            </span>
          </div>
          {myHand.length === 0 ? (
            <div className="text-xs text-slate-400 py-2">You have no cards left in hand.</div>
          ) : (
            <div className="space-y-2.5">
              {myHandRows.map((row) => {
                const isMajorRow = row.type === 'major';
                return (
                  <div
                    key={row.type}
                    className={`rounded-xl border p-2 mobile-hand flex flex-wrap items-center gap-y-2 ${
                      isMajorRow
                        ? 'bg-gradient-to-br from-[#4a0e1f]/75 to-[#24060e]/85 border-rose-500/35'
                        : 'bg-gradient-to-br from-[#0e2046]/75 to-[#071024]/85 border-sky-400/30'
                    }`}
                  >
                    {row.groups.map((grp, idx) => (
                      <div key={grp.set.key} className="flex items-center">
                        {idx > 0 && <div className="w-3 sm:w-5 flex-shrink-0" aria-hidden="true" />}
                        <div className="flex gap-1.5">
                          {grp.cards.map((c, cIdx) => (
                            <div
                              key={c.id}
                              className={`lit-card-enter flex-shrink-0 rounded-lg overflow-hidden border border-amber-300/30 shadow-lg hover:-translate-y-1 transition-transform aspect-[2/3] ${
                                largeCards ? 'w-14 sm:w-16' : 'w-12 sm:w-14'
                              }`}
                              style={{ animationDelay: `${Math.min(cIdx * 20, 180)}ms` }}
                            >
                              <img
                                src={getCardImagePath(c.suit, c.rank)}
                                alt={cardLabel(c.suit, c.rank)}
                                className="w-full h-full object-cover select-none"
                                draggable={false}
                              />
                            </div>
                          ))}
                        </div>
                      </div>
                    ))}
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* Scoreboard & 8 Royal Suite Slots (Rule 1.5) */}
      <div className={`grid gap-3 ${mobileView ? 'grid-cols-1' : 'grid-cols-1 lg:grid-cols-12'}`}>
        <div className={`${mobileView ? '' : 'lg:col-span-4'} grid grid-cols-2 gap-2`}>
          <div className="bg-amber-500/15 border border-amber-500/40 rounded-xl px-3 py-2 flex justify-between items-center gap-2">
            <div>
              <div className="text-xs sm:text-sm font-ornate font-bold text-amber-300">{t(lang, 'teamGold')}</div>
              <div className="text-[10px] text-amber-200/75">{setsA} {setsA === 1 ? 'suite' : 'suites'}</div>
            </div>
            <div className="text-right">
              <div className="text-xl sm:text-2xl font-extrabold text-amber-300 leading-none">{pointsA}</div>
              <div className="text-[10px] font-semibold text-amber-200/75">pts</div>
            </div>
          </div>
          <div className="bg-sky-500/15 border border-sky-500/40 rounded-xl px-3 py-2 flex justify-between items-center gap-2">
            <div>
              <div className="text-xs sm:text-sm font-ornate font-bold text-sky-300">{t(lang, 'teamCobalt')}</div>
              <div className="text-[10px] text-sky-200/75">{setsB} {setsB === 1 ? 'suite' : 'suites'}</div>
            </div>
            <div className="text-right">
              <div className="text-xl sm:text-2xl font-extrabold text-sky-300 leading-none">{pointsB}</div>
              <div className="text-[10px] font-semibold text-sky-200/75">pts</div>
            </div>
          </div>
        </div>
        <div className={`${mobileView ? '' : 'lg:col-span-8'} bg-slate-900 border border-slate-800 rounded-xl p-2 grid grid-cols-4 sm:grid-cols-8 gap-1.5`}>
          {ALL_SETS.map((s) => {
            const w = claimedSets[s.key];
            const isClaimed = Boolean(w);
            const isMine = w === myTeam;
            const slotStateClass = isClaimed
              ? isMine
                ? 'lit-score-claimed'
                : 'lit-score-other'
              : 'lit-score-unclaimed';
            const borderClass =
              w === 'A'
                ? 'border-amber-400 bg-amber-500/20'
                : w === 'B'
                  ? 'border-sky-400 bg-sky-500/20'
                  : 'border-slate-700 bg-slate-800/40';

            return (
              <div
                key={s.key}
                title={`${s.label} (${s.points} pts)${w ? ` — Claimed by ${w === 'A' ? 'Team Gold' : 'Team Cobalt'}` : ''}`}
                className={`rounded-lg border p-1 text-center flex flex-col items-center gap-1 ${borderClass}`}
              >
                <div className={`w-9 sm:w-10 aspect-[2/3] rounded overflow-hidden ${slotStateClass}`}>
                  <img
                    src={getSuiteCardPath(s.suit, s.type as 'major' | 'minor', !isClaimed)}
                    alt={s.label}
                    className="w-full h-full object-cover select-none"
                    draggable={false}
                  />
                </div>
                <div className="text-[9px] font-semibold leading-none text-slate-300 truncate w-full">
                  {s.type === 'major' ? 'M 10' : 'm 5'}
                </div>
              </div>
            );
          })}
        </div>
      </div>

      <div className={`grid gap-3 ${mobileView ? 'grid-cols-1' : 'grid-cols-1 lg:grid-cols-12'}`}>
        <div className={`${mobileView ? '' : 'lg:col-span-8'} space-y-3`}>
          <div className="felt-table rounded-2xl border border-teal-800/70 p-3 sm:p-4 space-y-3">
            <div className={`grid gap-3 ${mobileView ? 'grid-cols-1' : 'grid-cols-1 sm:grid-cols-2'}`}>
              <div className="space-y-1.5">
                <div className="text-[11px] font-ornate font-bold uppercase tracking-wider text-amber-400">{t(lang, 'teamGold')}</div>
                <div className="grid grid-cols-2 gap-1.5">
                  {teamAPlayers.map((p) => renderSeatTile(p, 'A'))}
                </div>
              </div>
              <div className="space-y-1.5">
                <div className="text-[11px] font-ornate font-bold uppercase tracking-wider text-sky-400">{t(lang, 'teamCobalt')}</div>
                <div className="grid grid-cols-2 gap-1.5">
                  {teamBPlayers.map((p) => renderSeatTile(p, 'B'))}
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
                {myHand.length === 0 && isMyTurn && !pendingCall ? (
                  <div className="text-xs text-amber-300 font-semibold pt-1">
                    No cards left — pass your turn below.
                  </div>
                ) : (
                  <div className="text-[11px] uppercase tracking-widest text-slate-400">Asks</div>
                )}
                {(pendingCall || selectedRank) && (pendingCall || activeSetObj) && (
                  <div
                    className={`mx-auto w-24 sm:w-28 aspect-[2/3] rounded-xl overflow-hidden border-2 relative lit-stage-card ${
                      pendingCall?.status === 'collected' || pendingCall?.status === 'tick'
                        ? 'glow-green border-emerald-400'
                        : pendingCall?.status === 'missed' || pendingCall?.status === 'wrong_reveal'
                          ? 'glow-red border-rose-400'
                          : 'border-amber-400/70'
                    }`}
                  >
                    <img
                      src={getCardImagePath(
                        pendingCall ? pendingCall.suit : activeSetObj!.suit,
                        pendingCall ? pendingCall.rank : selectedRank!
                      )}
                      alt={cardLabel(
                        pendingCall ? pendingCall.suit : activeSetObj!.suit,
                        pendingCall ? pendingCall.rank : selectedRank!
                      )}
                      className="w-full h-full object-cover select-none"
                      draggable={false}
                    />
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
                          <div className="flex items-center gap-2">
                            <img
                              src={getCardImagePath(ro.suit, ro.rank)}
                              alt={cardLabel(ro.suit, ro.rank)}
                              className="w-7 aspect-[2/3] object-cover rounded border border-amber-300/40"
                              draggable={false}
                            />
                            <span className="font-extrabold">{ro.rank}{getSuitMeta(ro.suit).symbol}</span>
                          </div>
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
                    <div key={c.id} className="anim-fly-table w-12 sm:w-14 aspect-[2/3] rounded-lg overflow-hidden border border-amber-400 shadow-lg">
                      <img
                        src={getCardImagePath(c.suit, c.rank)}
                        alt={cardLabel(c.suit, c.rank)}
                        className="w-full h-full object-cover select-none"
                        draggable={false}
                      />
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
            isMyTurn && !matchOver && myHand.length === 0 && mySeat ? (
              <div className="bg-slate-900 border-2 border-amber-400/70 rounded-2xl p-4 space-y-3">
                <div className="text-sm font-extrabold text-amber-300">
                  No Cards Left — Pass Your Turn
                </div>
                <p className="text-xs text-slate-300">
                  {passableMates.length > 0
                    ? 'Choose a teammate who still has cards to continue the turn:'
                    : 'None of your teammates have cards left. Choose an opponent with cards:'}
                </p>
                <div className="flex flex-wrap gap-2">
                  {(passableMates.length > 0 ? passableMates : passableOpps).map((p) => (
                    <button
                      key={p.id}
                      onClick={() => passTurnToPlayer(mySeat, p)}
                      className={`px-4 py-2 rounded-xl text-xs font-extrabold border transition ${teamCardStyle(p.team || myTeam, false)}`}
                    >
                      Pass to {p.display_name} ({cardCountFor(p.id)} cards)
                    </button>
                  ))}
                </div>
              </div>
            ) : (
              <div className={`bg-slate-900 border border-amber-500/25 rounded-2xl p-4 space-y-3 ${!isMyTurn || matchOver ? 'opacity-50 pointer-events-none' : ''}`}>
                <div className="text-sm font-ornate font-bold text-amber-200">{matchOver ? 'Match Completed' : isMyTurn ? t(lang, 'yourTurn') : t(lang, 'waitingTurn')}</div>

                {/* Rule 1.1 & Rule 1.4: Royal Suite Picker with animated glowing emblem on selection */}
                <div className="grid grid-cols-4 sm:grid-cols-8 gap-2 place-items-center">
                  {ALL_SETS.map((s) => {
                    const legal = isLockedToTable ? activeTableSetKey === s.key : !claimedSets[s.key] && myHand.some((c) => c.set_key === s.key);
                    const isSelected = activeSetKey === s.key;
                    const isMajor = s.type === 'major';
                    return (
                      <button
                        key={s.key}
                        type="button"
                        disabled={!legal}
                        onClick={() => { setSelectedSetKey(s.key); setSelectedRank(null); }}
                        className={`relative w-14 sm:w-16 aspect-[2/3] rounded-lg border flex flex-col items-center justify-center p-1 transition-all duration-300 ${
                          isSelected
                            ? 'z-20 lit-suit-selected border-amber-300 bg-slate-950/80'
                            : isMajor
                              ? legal
                                ? 'bg-[#350915]/80 border-rose-500/40 hover:scale-105 cursor-pointer'
                                : 'bg-[#24060e]/60 border-rose-900/40 opacity-45 cursor-not-allowed'
                              : legal
                                ? 'bg-[#0a1733]/80 border-sky-400/35 hover:scale-105 cursor-pointer'
                                : 'bg-[#071024]/60 border-sky-900/40 opacity-45 cursor-not-allowed'
                        }`}
                      >
                        {isSelected ? (
                          <img
                            src={getSuitEmblemPath(s.suit)}
                            alt={`Selected ${s.label}`}
                            className="w-[115%] h-[115%] max-w-none object-contain lit-glow-anim select-none"
                            draggable={false}
                          />
                        ) : (
                          <img
                            src={getSuiteCardPath(s.suit, s.type as 'major' | 'minor', !legal)}
                            alt={s.label}
                            className="w-full h-full object-cover rounded select-none"
                            draggable={false}
                          />
                        )}
                      </button>
                    );
                  })}
                </div>

                {activeSetObj && (
                  <div className={`grid gap-4 pt-2 border-t border-slate-800 ${mobileView ? 'grid-cols-1' : 'grid-cols-1 md:grid-cols-2'}`}>
                    <div className="space-y-2">
                      <div className="text-[11px] text-slate-400">Callable Cards (Click one):</div>
                      <div className="flex flex-wrap items-center gap-2">
                        {activeSetObj.ranks.filter((r) => !allHeldOrTable.includes(r)).map((r) => {
                          const isSelected = selectedRank === r;
                          return (
                            <button
                              key={r}
                              type="button"
                              onClick={() => setSelectedRank(r)}
                              className={`relative w-12 h-14 flex items-center justify-center rounded-lg border transition-all duration-300 ${
                                isSelected
                                  ? 'z-20 lit-rank-selected border-amber-300 bg-slate-950/80'
                                  : activeSetObj.type === 'major'
                                    ? 'bg-[#350915]/70 border-rose-500/40 hover:scale-110'
                                    : 'bg-[#0a1733]/70 border-sky-400/35 hover:scale-110'
                              }`}
                            >
                              <img
                                src={getRankGlyphPath(activeSetObj.type as 'major' | 'minor', r)}
                                alt={r}
                                className={`max-h-10 w-auto object-contain select-none ${
                                  isSelected ? 'lit-rank-glow-anim' : ''
                                }`}
                                draggable={false}
                              />
                            </button>
                          );
                        })}
                      </div>
                      <div className="text-[11px] text-slate-500">Your Cards in This Set (Inactive):</div>
                      <div className="flex flex-wrap gap-1.5">
                        {heldInActiveSet.map((r) => (
                          <div
                            key={r}
                            className="w-9 aspect-[2/3] rounded overflow-hidden border border-slate-600 opacity-55"
                          >
                            <img
                              src={getCardImagePath(activeSetObj.suit, r)}
                              alt={cardLabel(activeSetObj.suit, r)}
                              className="w-full h-full object-cover select-none"
                              draggable={false}
                            />
                          </div>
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
                            const cnt = cardCountFor(p.id);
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
                            const cnt = cardCountFor(p.id);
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
            )
          )}
        </div>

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
