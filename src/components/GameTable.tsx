import { VoiceChat } from './VoiceChat';
import { useEffect, useRef, useState } from 'react';
import confetti from 'canvas-confetti';
import { supabase } from '../lib/supabase';
import { AIDifficulty, ALL_SETS, cardLabel, chooseIntelligentAIMove, computeTeamScores, getSuitMeta, groupCardsByHierarchy, parseCardTokens, sortCards } from '../lib/gameLogic';
import { sound } from '../lib/soundEngine';
import { getUserPreferences } from './SettingsPage';
import { t } from '../lib/i18n';

interface SeatPlayer {
  id: string;
  player_id: string;
  display_name: string;
  team: 'A' | 'B';
  is_ai: boolean;
  was_human?: boolean;
  human_name?: string | null;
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

const teamBadgeStyle = (team?: 'A' | 'B') =>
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

  const lastStatusRef = useRef<string>('');
  const dealPlayedRef = useRef(false);
  const statsRecordedRef = useRef(false);
  const reclaimedRef = useRef(false);
  const leavingPermRef = useRef(false);
  const channelRef = useRef<ReturnType<typeof supabase.channel> | null>(null);
  const playersRef = useRef<SeatPlayer[]>([]);
  const pauseStateRef = useRef<PauseState | null>(null);

  useEffect(() => {
    playersRef.current = players;
  }, [players]);

  useEffect(() => {
    pauseStateRef.current = pauseState;
  }, [pauseState]);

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
    if (p) setPlayers(p);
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
      .on('presence', { event: 'sync' }, () => {
        const state = ch.presenceState();
        setOnlineUserIds(new Set(Object.keys(state)));
      })
      .on('presence', { event: 'leave' }, async ({ key }) => {
        if (!key || key === userId) return;
        const list = playersRef.current;
        const leftSeat = list.find((p) => p.player_id === key && !p.is_ai);
        if (!leftSeat || pauseStateRef.current) return;
        const remainingHumans = list.filter((p) => !p.is_ai && p.player_id !== key);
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
  }, [gameId, userId]);

  useEffect(() => {
    if (players.length > 0 && !dealPlayedRef.current) {
      dealPlayedRef.current = true;
      const tmr = setTimeout(() => {
        sound.dealBurst(Math.min(players.length * 2, 12));
        setDealingAnimDone(true);
      }, 900);
      return () => clearTimeout(tmr);
    }
  }, [players.length]);

  useEffect(() => {
    if (selectedSetKey && claimedSets[selectedSetKey]) {
      setSelectedSetKey(null);
      setSelectedRank(null);
      setSelectedTargetSeatId(null);
    }
  }, [claimedSets, selectedSetKey]);

  const mySeat = players.find((p) => p.player_id === userId && (!p.is_ai || p.was_human));
  const myHand = mySeat ? cards.filter((c) => c.owner_seat_id === mySeat.id && !c.is_on_table && !c.claimed_by_team) : [];
  const tableCards = sortCards(cards.filter((c) => c.is_on_table && !c.claimed_by_team));

  useEffect(() => {
    if (!mySeat || reclaimedRef.current || leavingPermRef.current) return;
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
  }, [mySeat?.id, mySeat?.is_ai, pauseState?.leftPlayerId]);

  const onlineHumanSeats = players.filter((p) => !p.is_ai && onlineUserIds.has(p.player_id));
  const hostSeat = players.find((p) => p.player_id === hostPlayerId && !p.is_ai);
  const aiRunnerId =
    hostSeat && onlineUserIds.has(hostSeat.player_id)
      ? hostSeat.player_id
      : onlineHumanSeats[0]?.player_id || hostPlayerId;

  const { pointsA, pointsB, setsA, setsB, totalClaimed } = computeTeamScores(claimedSets);
  const matchOver = totalClaimed === 8 && !pendingCall;
  const isPausedByLeave = Boolean(pauseState);
  const isMyTurn = Boolean(mySeat && !mySeat.is_ai && currentTurnSeatId === mySeat.id && !pendingCall && dealingAnimDone && !isPausedByLeave);
  const isLockedToTable = tableCards.length > 0;
  const activeTableSetKey = isLockedToTable ? tableCards[0].set_key : null;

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
    const activeTurnPlayer = players.find((p) => p.id === currentTurnSeatId);
    if (!activeTurnPlayer) return;
    const shouldAct = activeTurnPlayer.id === mySeat?.id || (!activeTurnPlayer.is_ai && userId === aiRunnerId);
    if (!shouldAct) return;

    const hand = cards.filter((c) => c.owner_seat_id === activeTurnPlayer.id && !c.is_on_table && !c.claimed_by_team);
    const countFor = (seatId: string) =>
      cards.filter((c) => c.owner_seat_id === seatId && !c.is_on_table && !c.claimed_by_team).length;

    const move = chooseIntelligentAIMove({
      aiPlayer: { id: activeTurnPlayer.id, name: activeTurnPlayer.display_name, team: activeTurnPlayer.team, cardCount: hand.length },
      allPlayers: players.map((p) => ({ id: p.id, name: p.name, team: p.team, cardCount: countFor(p.id) })),
      aiHand: hand.map((c) => ({ setKey: c.set_key, rank: c.rank })),
      tableCards: tableCards.map((c) => ({ setKey: c.set_key, rank: c.rank })),
      claimedSets,
      lockedSetKey: activeTableSetKey,
      moveMessagesNewestFirst: moves.map((m) => m.message),
      difficulty: aiDifficulty,
    });
    if (move) {
      const target = players.find((p) => p.id === String(move.targetId));
      if (target) initiateCall(activeTurnPlayer, target, move.setKey, move.rank);
    }
  }, [timeLeft]);

  useEffect(() => {
    const activeTurnPlayer = players.find((p) => p.id === currentTurnSeatId);
    if (!dealingAnimDone || aiPaused || isPausedByLeave || userId !== aiRunnerId) return;

    if (!pendingCall && activeTurnPlayer?.is_ai) {
      const timer = setTimeout(async () => {
        const aiHand = cards.filter((c) => c.owner_seat_id === activeTurnPlayer.id && !c.is_on_table && !c.claimed_by_team);
        const countFor = (seatId: string) =>
          cards.filter((c) => c.owner_seat_id === seatId && !c.is_on_table && !c.claimed_by_team).length;

        const move = chooseIntelligentAIMove({
          aiPlayer: { id: activeTurnPlayer.id, name: activeTurnPlayer.display_name, team: activeTurnPlayer.team, cardCount: aiHand.length },
          allPlayers: players.map((p) => ({ id: p.id, name: p.name, team: p.team, cardCount: countFor(p.id) })),
          aiHand: aiHand.map((c) => ({ setKey: c.set_key, rank: c.rank })),
          tableCards: tableCards.map((c) => ({ setKey: c.set_key, rank: c.rank })),
          claimedSets,
          lockedSetKey: activeTableSetKey,
          moveMessagesNewestFirst: moves.map((m) => m.message),
          difficulty: aiDifficulty,
        });
        if (!move) return;
        const target = players.find((p) => p.id === String(move.targetId));
        if (!target) return;
        await initiateCall(activeTurnPlayer, target, move.setKey, move.rank);
      }, aiSpeedMs);
      return () => clearTimeout(timer);
    }

    if (pendingCall && pendingCall.status === 'awaiting_target') {
      const targetSeat = players.find((p) => p.id === pendingCall.targetSeatId);
      if (targetSeat?.is_ai) {
        const timer = setTimeout(() => resolveTargetAction(pendingCall), Math.max(800, aiSpeedMs - 300));
        return () => clearTimeout(timer);
      }
    }
  }, [currentTurnSeatId, pendingCall, aiPaused, isPausedByLeave, aiSpeedMs, dealingAnimDone, players.length, cards.length, aiDifficulty, aiRunnerId]);

  const handleGoToLobby = async () => {
    if (mySeat && !matchOver && !mySeat.is_ai) {
      const remainingHumans = players.filter((p) => !p.is_ai && p.id !== mySeat.id);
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
    if (mySeat) {
      const cleanName = mySeat.human_name || mySeat.display_name.replace(/ \(AI\)$/, '');
      await supabase
        .from('game_players')
        .update({
          is_ai: true,
          was_human: false,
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
    const caller = players.find((p) => p.id === pc.callerSeatId)!;
    const target = players.find((p) => p.id === pc.targetSeatId)!;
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
        const nextClaimed = { ...claimedSets, [pc.setKey]: caller.team };
        await supabase.from('game_cards').update({ claimed_by_team: caller.team, is_on_table: false }).eq('game_id', gameId).eq('set_key', pc.setKey);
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
          const owner = players.find((p) => p.id === c.owner_seat_id);
          return {
            rank: c.rank,
            suit: c.suit,
            ownerName: owner?.display_name || 'Unknown',
            ownerTeam: owner?.team,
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
    const caller = players.find((p) => p.id === pendingCall.callerSeatId)!;
    const oppTeam: 'A' | 'B' = caller.team === 'A' ? 'B' : 'A';
    const nextClaimed = { ...claimedSets, [pendingCall.setKey]: oppTeam };
    await supabase.from('game_cards').update({ claimed_by_team: oppTeam, is_on_table: false }).eq('game_id', gameId).eq('set_key', pendingCall.setKey);
    const nextOpp = players.find((p) => p.team === oppTeam);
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
    const sender = mySeat?.display_name || 'Player';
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

  const teamAPlayers = players.filter((p) => p.team === 'A');
  const teamBPlayers = players.filter((p) => p.team === 'B');
  const myTeam: 'A' | 'B' = mySeat?.team || 'A';
  const oppTeam: 'A' | 'B' = myTeam === 'A' ? 'B' : 'A';
  const oppTargets = players.filter((p) => p.team === oppTeam);
  const mateTargets = players.filter((p) => p.team === myTeam && p.id !== mySeat?.id);

  const maxPointsWinner = pointsA > pointsB ? t(lang, 'teamGold') : pointsB > pointsA ? t(lang, 'teamCobalt') : 'Tie';
  const maxSuitesWinner = setsA > setsB ? t(lang, 'teamGold') : setsB > setsA ? t(lang, 'teamCobalt') : 'Tie';

  const callerPlayer = pendingCall ? players.find((p) => p.id === pendingCall.callerSeatId) : mySeat;
  const targetPlayer = pendingCall
    ? players.find((p) => p.id === pendingCall.targetSeatId)
    : players.find((p) => p.id === selectedTargetSeatId);
  const isTargetMe = Boolean(pendingCall && mySeat && pendingCall.targetSeatId === mySeat.id && pendingCall.status === 'awaiting_target' && !isPausedByLeave);
  const myHandRows = groupCardsByHierarchy(myHand);

  const handleCallClick = () => {
    const target = players.find((p) => p.id === selectedTargetSeatId);
    if (!mySeat || !target || !activeSetObj || !selectedRank) return;
    if (target.team === mySeat.team && getUserPreferences().confirmIntraCall) {
      const ok = window.confirm(
        `Call teammate ${target.display_name} for ${cardLabel(activeSetObj.suit, selectedRank)}? A wrong teammate call forfeits the entire set.`
      );
      if (!ok) return;
    }
    initiateCall(mySeat, target, activeSetObj.key, selectedRank);
  };

  return (
    <div className={`min-h-screen p-3 sm:p-5 mx-auto space-y-3 ${mobileView ? 'max-w-md' : 'max-w-7xl'}`}>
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
          {userId === aiRunnerId && players.some((p) => p.is_ai) && (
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
          <VoiceChat roomChannel={`voice_game_${gameId}`} userId={userId} displayName={mySeat?.display_name || 'Player'} />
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
          {mySeat && (
            <button onClick={handleLeaveGamePermanently} className="px-2.5 py-1 rounded-lg text-[11px] font-bold bg-rose-600/25 hover:bg-rose-600/45 text-rose-200 border border-rose-500/40">
              Leave Game
            </button>
          )}
        </div>
      </div>

      {/* Floating Quick Reaction Toast */}
      {reactionToast && (
        <div className="rounded-xl bg-amber-500/20 border border-amber-400/60 px-4 py-2 text-center text-xs font-bold text-amber-100 shadow-lg">
          <span className="text-amber-300">{reactionToast.sender}:</span> {reactionToast.text}
        </div>
      )}

      {/* Match Result Dual Announcement Banner */}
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

      {/* Top Line: Your Hand */}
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
            {/* Players Grouped by Team */}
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
                      const ownerTeam = ro.ownerTeam || players.find((p) => p.display_name === ro.ownerName)?.team;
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

          {/* Safe Quick Reactions Bar */}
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

          {/* 3-Step Calling Panel */}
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
