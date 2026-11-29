import { VoiceChat } from './VoiceChat';
import { useEffect, useRef, useState } from 'react';
import confetti from 'canvas-confetti';
import { supabase } from '../lib/supabase';
import { ALL_SETS, cardLabel, getSuitMeta, parseCardTokens } from '../lib/gameLogic';
import { sound } from '../lib/soundEngine';

interface SeatPlayer {
  id: string;
  player_id: string;
  display_name: string;
  team: 'A' | 'B';
  is_ai: boolean;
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
  revealOwners?: Array<{ rank: string; suit: string; ownerName: string }>;
}

interface GameTableProps {
  gameId: string;
  userId: string;
  onExit: () => void;
}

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

export function GameTable({ gameId, userId, onExit }: GameTableProps) {
  const [players, setPlayers] = useState<SeatPlayer[]>([]);
  const [cards, setCards] = useState<CardRow[]>([]);
  const [moves, setMoves] = useState<Array<{ id: string; message: string; tone: string }>>([]);
  const [currentTurnSeatId, setCurrentTurnSeatId] = useState<string | null>(null);
  const [pendingCall, setPendingCall] = useState<PendingCall | null>(null);
  const [claimedSets, setClaimedSets] = useState<Record<string, 'A' | 'B'>>({});
  const [hostPlayerId, setHostPlayerId] = useState<string>('');
  const [selectedSetKey, setSelectedSetKey] = useState<string | null>(null);
  const [selectedRank, setSelectedRank] = useState<string | null>(null);
  const [selectedTargetSeatId, setSelectedTargetSeatId] = useState<string | null>(null);
  const [muted, setMuted] = useState(false);
  const [mobileView, setMobileView] = useState(() => window.innerWidth < 640);
  const [aiPaused, setAiPaused] = useState(false);
  const [aiSpeedMs, setAiSpeedMs] = useState(1500);
  const [dealingAnimDone, setDealingAnimDone] = useState(false);
  const lastStatusRef = useRef<string>('');
  const dealPlayedRef = useRef(false);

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

      const sig = g.pending_call ? `${g.pending_call.callerSeatId}_${g.pending_call.rank}_${g.pending_call.status}` : '';
      if (sig && sig !== lastStatusRef.current) {
        lastStatusRef.current = sig;
        const st = g.pending_call.status;
        if (st === 'awaiting_target') {
          if (g.pending_call.isIntraTeam) {
            sound.callTeammate();
            sound.startTensionLoop();
          } else {
            sound.callOpponent();
          }
        } else if (st === 'collected' || st === 'tick') {
          sound.happyCard();
        } else if (st === 'missed') {
          sound.fail();
        } else if (st === 'wrong_reveal') {
          sound.sadPathos();
        }
      }
    }
    if (p) setPlayers(p as SeatPlayer[]);
    if (c) setCards(c as CardRow[]);
    if (m) setMoves(m);
  };

  useEffect(() => {
    loadAll();
    const ch = supabase
      .channel(`table-${gameId}`)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'games', filter: `id=eq.${gameId}` }, loadAll)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'game_cards', filter: `game_id=eq.${gameId}` }, loadAll)
      .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'game_moves', filter: `game_id=eq.${gameId}` }, loadAll)
      .subscribe();
    return () => {
      sound.stopTensionLoop();
      supabase.removeChannel(ch);
    };
  }, [gameId]);

  useEffect(() => {
    setSelectedSetKey(null);
    setSelectedRank(null);
    setSelectedTargetSeatId(null);
  }, [currentTurnSeatId, claimedSets]);

  useEffect(() => {
    if (dealPlayedRef.current || players.length === 0 || cards.length === 0) return;
    dealPlayedRef.current = true;
    const totalBursts = Math.max(12, players.length * 3);
    let count = 0;
    const iv = window.setInterval(() => {
      if (count >= totalBursts) {
        clearInterval(iv);
        setDealingAnimDone(true);
        return;
      }
      sound.dealTick();
      const el = document.createElement('div');
      el.className = 'deal-flying-card';
      const seat = count % players.length;
      const angle = (seat / players.length) * Math.PI * 2 - Math.PI / 2;
      const tx = Math.cos(angle) * (window.innerWidth / 2 + 60);
      const ty = Math.sin(angle) * (window.innerHeight / 2 + 60);
      el.style.setProperty('--tx', `${tx}px`);
      el.style.setProperty('--ty', `${ty}px`);
      el.style.setProperty('--rot', `${(Math.random() - 0.5) * 36}deg`);
      document.body.appendChild(el);
      window.setTimeout(() => el.remove(), 480);
      count++;
    }, 65);
    return () => clearInterval(iv);
  }, [players.length, cards.length]);

  const mySeat = players.find((p) => p.player_id === userId && !p.is_ai);
  const myHand = cards.filter((c) => c.owner_seat_id === mySeat?.id && !c.is_on_table && !c.claimed_by_team);
  const tableCards = cards.filter((c) => c.is_on_table && !c.claimed_by_team);
  const isMyTurn = Boolean(mySeat && currentTurnSeatId === mySeat.id && !pendingCall && dealingAnimDone);
  const isLockedToTable = tableCards.length > 0;
  const activeTableSetKey = isLockedToTable ? tableCards[0].set_key : null;
  const claimedCount = Object.keys(claimedSets).length;
  const isGameOver = claimedCount >= 8;

  useEffect(() => {
    if (!dealingAnimDone || isGameOver || aiPaused || hostPlayerId !== userId || pendingCall || !currentTurnSeatId || players.length === 0) return;
    const activeSeat = players.find((p) => p.id === currentTurnSeatId);
    if (!activeSeat?.is_ai) return;

    const timer = window.setTimeout(async () => {
      if (isLockedToTable && activeTableSetKey) {
        const setObj = ALL_SETS.find((s) => s.key === activeTableSetKey)!;
        const tableRanks = tableCards.map((c) => c.rank);
        const missing = setObj.ranks.filter((r) => !tableRanks.includes(r));
        const mates = players.filter((p) => p.team === activeSeat.team && p.id !== activeSeat.id && cards.some((c) => c.owner_seat_id === p.id && !c.is_on_table && !c.claimed_by_team));
        if (missing.length > 0 && mates.length > 0) {
          const rank = missing[Math.floor(Math.random() * missing.length)];
          const target = mates[Math.floor(Math.random() * mates.length)];
          await initiateCall(activeSeat, target, activeTableSetKey, rank);
          return;
        }
      }

      const aiHand = cards.filter((c) => c.owner_seat_id === activeSeat.id && !c.is_on_table && !c.claimed_by_team);
      if (aiHand.length === 0) {
        const next = players[(players.findIndex((p) => p.id === activeSeat.id) + 1) % players.length];
        if (next) await supabase.from('games').update({ current_turn_player_id: next.id }).eq('id', gameId);
        return;
      }
      const chosenCard = aiHand[Math.floor(Math.random() * aiHand.length)];
      const setObj = ALL_SETS.find((s) => s.key === chosenCard.set_key);
      if (!setObj) return;
      const missing = setObj.ranks.filter((r) => !aiHand.some((c) => c.set_key === setObj.key && c.rank === r));
      if (missing.length === 0) return;
      const rank = missing[Math.floor(Math.random() * missing.length)];
      const opps = players.filter((p) => p.team !== activeSeat.team && cards.some((c) => c.owner_seat_id === p.id && !c.is_on_table && !c.claimed_by_team));
      if (opps.length === 0) return;
      const target = opps[Math.floor(Math.random() * opps.length)];
      await initiateCall(activeSeat, target, setObj.key, rank);
    }, aiSpeedMs);

    return () => clearTimeout(timer);
  }, [dealingAnimDone, isGameOver, currentTurnSeatId, pendingCall, aiPaused, aiSpeedMs, players, cards, isLockedToTable, activeTableSetKey]);

  const initiateCall = async (caller: SeatPlayer, target: SeatPlayer, setKey: string, rank: string) => {
    const setObj = ALL_SETS.find((s) => s.key === setKey);
    if (!setObj) return;

    const isIntraTeam = target.team === caller.team;
    if (isIntraTeam) {
      await supabase
        .from('game_cards')
        .update({ is_on_table: true })
        .eq('game_id', gameId)
        .eq('owner_seat_id', caller.id)
        .eq('set_key', setKey);
    }

    const actualHolder = cards.find((c) => c.set_key === setKey && c.rank === rank && !c.is_on_table && !c.claimed_by_team);
    const targetHasCard = actualHolder?.owner_seat_id === target.id;

    const pc: PendingCall = {
      callerSeatId: caller.id,
      targetSeatId: target.id,
      setKey,
      suit: setObj.suit,
      rank,
      isIntraTeam,
      targetHasCard,
      status: 'awaiting_target',
    };

    await supabase.from('game_moves').insert({
      game_id: gameId,
      message: `${caller.display_name} asked ${target.display_name} for ${cardLabel(setObj.suit, rank)} (${setObj.label})`,
      tone: 'call',
    });
    await supabase.from('games').update({ pending_call: pc }).eq('id', gameId);

    if (target.is_ai && hostPlayerId === userId) {
      window.setTimeout(() => resolveTargetAction(pc), aiSpeedMs);
    }
  };

  const executeCall = async () => {
    if (!mySeat || !activeSetKey || !selectedRank || !selectedTargetSeatId) return;
    const target = players.find((p) => p.id === selectedTargetSeatId);
    if (!target) return;
    await initiateCall(mySeat, target, activeSetKey, selectedRank);
    setSelectedRank(null);
    setSelectedTargetSeatId(null);
  };

  const resolveTargetAction = async (pcOverride?: PendingCall) => {
    const pc = pcOverride || pendingCall;
    if (!pc) return;
    const caller = players.find((p) => p.id === pc.callerSeatId);
    const target = players.find((p) => p.id === pc.targetSeatId);
    const setObj = ALL_SETS.find((s) => s.key === pc.setKey);
    if (!caller || !target || !setObj) return;

    if (pc.targetHasCard) {
      await supabase
        .from('game_cards')
        .update({ owner_seat_id: caller.id, player_id: caller.player_id, is_on_table: pc.isIntraTeam })
        .eq('game_id', gameId)
        .eq('set_key', pc.setKey)
        .eq('rank', pc.rank);

      const resolvedPc: PendingCall = { ...pc, status: pc.isIntraTeam ? 'tick' : 'collected' };
      await supabase.from('games').update({ pending_call: resolvedPc }).eq('id', gameId);
      await supabase.from('game_moves').insert({
        game_id: gameId,
        message: `${caller.display_name} collected ${cardLabel(pc.suit, pc.rank)} from ${target.display_name}.`,
        tone: 'success',
      });

      const setCardsAfter = cards.filter((c) => c.set_key === pc.setKey);
      const onTableCount = setCardsAfter.filter((c) => c.is_on_table || (c.rank === pc.rank && pc.isIntraTeam)).length;
      const callerTotalInSet = setCardsAfter.filter((c) => c.owner_seat_id === caller.id || c.rank === pc.rank).length;

      window.setTimeout(async () => {
        if (pc.isIntraTeam && onTableCount >= 6) {
          sound.stopTensionLoop();
          sound.victoryCelebrate();
          confetti({ particleCount: 95, spread: 75, origin: { y: 0.6 }, zIndex: 9999 });
          const nextClaimed = { ...claimedSets, [pc.setKey]: caller.team };
          await supabase.from('game_cards').update({ claimed_by_team: caller.team, is_on_table: false }).eq('game_id', gameId).eq('set_key', pc.setKey);
          await supabase.from('games').update({ claimed_sets: nextClaimed, pending_call: null, status: Object.keys(nextClaimed).length >= 8 ? 'completed' : 'in_progress' }).eq('id', gameId);
        } else if (!pc.isIntraTeam && callerTotalInSet >= 6) {
          sound.trumpetVictory();
          const nextClaimed = { ...claimedSets, [pc.setKey]: caller.team };
          await supabase.from('game_cards').update({ claimed_by_team: caller.team, is_on_table: false }).eq('game_id', gameId).eq('set_key', pc.setKey);
          await supabase.from('games').update({ claimed_sets: nextClaimed, pending_call: null, status: Object.keys(nextClaimed).length >= 8 ? 'completed' : 'in_progress' }).eq('id', gameId);
        } else {
          await supabase.from('games').update({ pending_call: null }).eq('id', gameId);
        }
      }, 3000);
    } else if (!pc.isIntraTeam) {
      const resolvedPc: PendingCall = { ...pc, status: 'missed' };
      await supabase.from('games').update({ pending_call: resolvedPc }).eq('id', gameId);
      await supabase.from('game_moves').insert({
        game_id: gameId,
        message: `${caller.display_name}'s call for ${cardLabel(pc.suit, pc.rank)} from ${target.display_name} failed.`,
        tone: 'fail',
      });
      window.setTimeout(async () => {
        await supabase.from('games').update({ pending_call: null, current_turn_player_id: target.id }).eq('id', gameId);
      }, 3000);
    } else {
      const revealOwners = cards
        .filter((c) => c.set_key === pc.setKey && !c.is_on_table && !c.claimed_by_team)
        .map((c) => ({
          rank: c.rank,
          suit: c.suit,
          ownerName: players.find((p) => p.id === c.owner_seat_id)?.display_name || 'Unknown',
        }));
      const resolvedPc: PendingCall = { ...pc, status: 'wrong_reveal', revealOwners };
      await supabase.from('games').update({ pending_call: resolvedPc }).eq('id', gameId);
      await supabase.from('game_moves').insert({
        game_id: gameId,
        message: `Wrong call by ${caller.display_name}! ${setObj.label} forfeited.`,
        tone: 'fail',
      });
    }
  };

  const closeWrongReveal = async () => {
    if (!pendingCall) return;
    const caller = players.find((p) => p.id === pendingCall.callerSeatId);
    if (!caller) return;
    const oppTeam = caller.team === 'A' ? 'B' : 'A';
    sound.stopTensionLoop();
    sound.trumpetVictory();
    const nextClaimed = { ...claimedSets, [pendingCall.setKey]: oppTeam };
    await supabase.from('game_cards').update({ claimed_by_team: oppTeam, is_on_table: false }).eq('game_id', gameId).eq('set_key', pendingCall.setKey);
    const callerIdx = players.findIndex((p) => p.id === caller.id);
    const nextSeat = players[(callerIdx + 1) % players.length];
    await supabase.from('games').update({
      claimed_sets: nextClaimed,
      pending_call: null,
      current_turn_player_id: nextSeat?.id || caller.id,
      status: Object.keys(nextClaimed).length >= 8 ? 'completed' : 'in_progress',
    }).eq('id', gameId);
  };

  const scoreA = Object.values(claimedSets).filter((t) => t === 'A').length;
  const scoreB = Object.values(claimedSets).filter((t) => t === 'B').length;
  const isTargetMe = Boolean(pendingCall && mySeat && pendingCall.targetSeatId === mySeat.id && pendingCall.status === 'awaiting_target');
  const activeSetKey = activeTableSetKey || selectedSetKey;
  const callerName = pendingCall ? players.find((p) => p.id === pendingCall.callerSeatId)?.display_name : players.find((p) => p.id === currentTurnSeatId)?.display_name;
  const isSetStillOpen = Boolean(
    activeSetKey &&
      !claimedSets[activeSetKey] &&
      (isLockedToTable || myHand.some((c) => c.set_key === activeSetKey))
  );
  const activeSetObj = isSetStillOpen ? ALL_SETS.find((s) => s.key === activeSetKey) : null;
  const heldInActiveSet = activeSetKey ? myHand.filter((c) => c.set_key === activeSetKey).map((c) => c.rank) : [];
  const tableRanksInSet = activeSetKey ? tableCards.filter((c) => c.set_key === activeSetKey).map((c) => c.rank) : [];
  const allHeldOrTable = [...new Set([...heldInActiveSet, ...tableRanksInSet])];
  const opponentsList = players.filter((p) => p.id !== mySeat?.id && p.team !== mySeat?.team);
  const teammatesList = players.filter((p) => p.id !== mySeat?.id && p.team === mySeat?.team);

  return (
    <div className={mobileView ? 'mobile-frame p-2.5 space-y-2.5' : 'max-w-7xl mx-auto p-3 sm:p-4 space-y-3'}>
      {/* Header Bar */}
      <div className="flex flex-wrap items-center justify-between gap-2 bg-slate-900 border border-slate-800 rounded-xl px-3 py-2">
        <span className="text-sm font-bold text-white">Literature Online</span>
        <div className="flex flex-wrap items-center gap-1.5">
          <VoiceChat gameId={gameId} userId={userId} />
          <button onClick={() => setAiPaused(!aiPaused)} className="px-2 py-1 rounded-lg text-[11px] font-semibold bg-amber-500/20 text-amber-300 border border-amber-500/30">
            {aiPaused ? 'Resume AI' : 'Pause AI'}
          </button>
          <select value={speedMs} onChange={(e) => setAiSpeedMs(Number(e.target.value))} className="bg-slate-800 border border-slate-700 text-slate-200 rounded-lg px-1.5 py-1 text-[11px]">
            <option value={2500}>Slow</option>
            <option value={1500}>Normal</option>
            <option value={650}>Fast</option>
          </select>
          <button onClick={() => { sound.muted = !muted; setMuted(!muted); if (!muted) sound.stopTensionLoop(); }} className="px-2 py-1 rounded-lg text-[11px] font-semibold bg-slate-800 text-teal-300 border border-slate-700">
            {muted ? '🔇' : '🔊'}
          </button>
          <div className="flex items-center bg-slate-800 rounded-lg p-0.5 border border-slate-700">
            <button onClick={() => setMobileView(false)} className={`px-2 py-0.5 rounded text-[11px] font-semibold ${!mobileView ? 'bg-teal-600 text-white' : 'text-slate-300'}`}>Desktop</button>
            <button onClick={() => setMobileView(true)} className={`px-2 py-0.5 rounded text-[11px] font-semibold ${mobileView ? 'bg-teal-600 text-white' : 'text-slate-300'}`}>Mobile</button>
          </div>
          <button onClick={onExit} className="px-2.5 py-1 rounded-lg text-[11px] font-semibold bg-slate-800 text-slate-300">Lobby</button>
        </div>
      </div>

      {/* Top Line: Your Hand */}
      <div className="bg-slate-900 border border-slate-800 rounded-2xl p-3">
        <div className="text-xs font-bold uppercase tracking-wider text-teal-300 mb-2">Your Hand ({myHand.length} cards)</div>
        <div className="mobile-hand flex flex-wrap gap-2">
          {myHand.map((c) => {
            const sm = getSuitMeta(c.suit);
            return (
              <div key={c.id} className={`playing-card flex-shrink-0 w-11 h-14 sm:w-12 sm:h-16 rounded-xl bg-white border border-slate-300 flex flex-col items-center justify-center shadow ${sm.color}`}>
                <span className="text-xs sm:text-sm font-extrabold leading-none">{c.rank}</span>
                <span className="text-sm sm:text-base leading-none">{sm.symbol}</span>
              </div>
            );
          })}
        </div>
      </div>

      {/* Scores & 8-Set Status Board */}
      <div className="mobile-stack grid grid-cols-1 lg:grid-cols-12 gap-3">
        <div className="mobile-col lg:col-span-4 grid grid-cols-2 gap-2">
          <div className="bg-slate-900 border border-amber-500/40 rounded-xl p-2.5 flex justify-between items-center">
            <span className="text-xs font-bold text-amber-400">Team Gold</span>
            <span className="text-xl font-extrabold text-amber-400">{scoreA}</span>
          </div>
          <div className="bg-slate-900 border border-sky-500/40 rounded-xl p-2.5 flex justify-between items-center">
            <span className="text-xs font-bold text-sky-400">Team Cobalt</span>
            <span className="text-xl font-extrabold text-sky-400">{scoreB}</span>
          </div>
        </div>
        <div className="mobile-col lg:col-span-8 bg-slate-900 border border-slate-800 rounded-xl p-2 grid grid-cols-4 sm:grid-cols-8 gap-1.5">
          {ALL_SETS.map((s) => {
            const w = claimedSets[s.key];
            return (
              <div key={s.key} className={`rounded-lg border p-1.5 text-center text-xs ${w === 'A' ? 'bg-amber-500/20 border-amber-400 text-amber-300' : w === 'B' ? 'bg-sky-500/20 border-sky-400 text-sky-300' : 'bg-slate-800/70 border-slate-700 text-slate-500 opacity-60'}`}>
                <div>{s.shortSymbol}</div>
                <div className="text-[10px] truncate">{s.label.split(' ')[0]}</div>
              </div>
            );
          })}
        </div>
      </div>

      {/* Main Arena + Move Feed */}
      <div className="mobile-stack grid grid-cols-1 lg:grid-cols-12 gap-3">
        <div className="mobile-col lg:col-span-8 space-y-3">
          <div className="felt-table rounded-2xl border border-teal-800/70 p-3 sm:p-4 space-y-3">
            <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
              {players.map((p) => (
                <div key={p.id} className={`rounded-xl border px-2.5 py-2 text-xs ${p.id === currentTurnSeatId ? 'border-teal-300 ring-2 ring-teal-400/50 bg-slate-900' : 'border-slate-700 bg-slate-900/75'}`}>
                  <div className="font-bold text-white truncate">{p.display_name}</div>
                  <div className="text-[10px] text-slate-400">{p.team === 'A' ? 'Gold' : 'Cobalt'} · {cards.filter((c) => c.owner_seat_id === p.id && !c.is_on_table && !c.claimed_by_team).length} cards</div>
                </div>
              ))}
            </div>

            {!dealingAnimDone && (
              <div className="bg-slate-950/80 border border-slate-700 rounded-2xl p-4 text-center text-sm font-bold text-teal-200">
                Dealing 48 cards...
              </div>
            )}

            {dealingAnimDone && (pendingCall || isMyTurn) && (
              <div className="bg-slate-950/85 border border-slate-700 rounded-2xl p-4 text-center space-y-1.5">
                <div className="text-sm font-extrabold text-amber-300 anim-step">{callerName}</div>
                <div className="text-[11px] uppercase tracking-widest text-slate-400">Asks</div>
                {(pendingCall || selectedRank) && activeSetObj && (
                  <div className={`mx-auto w-16 h-24 rounded-xl bg-white border-2 flex flex-col items-center justify-center relative overflow-hidden anim-step ${
                    getSuitMeta(pendingCall ? pendingCall.suit : activeSetObj.suit).color
                  } ${
                    pendingCall?.status === 'collected' || pendingCall?.status === 'tick' ? 'glow-green' : pendingCall?.status === 'missed' || pendingCall?.status === 'wrong_reveal' ? 'glow-red' : 'border-slate-300'
                  }`}>
                    <span className="text-xl font-extrabold">{pendingCall ? pendingCall.rank : selectedRank}</span>
                    <span className="text-2xl">{getSuitMeta(pendingCall ? pendingCall.suit : activeSetObj.suit).symbol}</span>
                    {pendingCall && pendingCall.status !== 'awaiting_target' && (
                      <div className={`absolute inset-0 flex items-center justify-center font-extrabold uppercase ${
                        pendingCall.status === 'collected' ? 'bg-emerald-900/75 text-emerald-200 text-xs'
                        : pendingCall.status === 'missed' ? 'bg-rose-900/75 text-rose-200 text-xs'
                        : pendingCall.status === 'tick' ? 'bg-emerald-900/70 text-emerald-300 text-3xl'
                        : 'bg-rose-900/70 text-rose-300 text-3xl'
                      }`}>
                        {pendingCall.status === 'collected' ? 'Collected' : pendingCall.status === 'missed' ? 'Not Found' : pendingCall.status === 'tick' ? '✓' : '✕'}
                      </div>
                    )}
                  </div>
                )}
                {(pendingCall || selectedTargetSeatId) && (
                  <>
                    <div className="text-[11px] uppercase tracking-widest text-slate-400 anim-step">from</div>
                    <div className="text-sm font-extrabold text-sky-300 anim-step">
                      {pendingCall ? players.find((p) => p.id === pendingCall.targetSeatId)?.display_name : players.find((p) => p.id === selectedTargetSeatId)?.display_name}
                    </div>
                  </>
                )}
                {isTargetMe && (
                  <button onClick={() => resolveTargetAction()} className="mt-2 px-4 py-2 rounded-xl font-bold text-xs bg-amber-500 hover:bg-amber-400 text-slate-950">
                    {pendingCall!.targetHasCard ? 'Surrender Card' : "I Don't Have It (Take Turn)"}
                  </button>
                )}
                {pendingCall?.status === 'wrong_reveal' && (
                  <div className="mt-3 pt-3 border-t border-rose-500/40 text-left max-w-md mx-auto space-y-2">
                    <div className="text-xs font-bold text-rose-300 uppercase">Remaining Cards &amp; Actual Owners</div>
                    {pendingCall.revealOwners?.map((ro, i) => (
                      <div key={i} className="flex justify-between bg-slate-900 border border-slate-700 rounded-lg px-2.5 py-1.5 text-xs">
                        <span className={`font-bold bg-white px-2 rounded ${getSuitMeta(ro.suit).color}`}>{ro.rank}{getSuitMeta(ro.suit).symbol}</span>
                        <span className="text-slate-200">Held by <strong>{ro.ownerName}</strong></span>
                      </div>
                    ))}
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
                    <div key={c.id} className={`anim-fly-table w-10 h-14 rounded-lg bg-white border border-amber-400 flex flex-col items-center justify-center ${getSuitMeta(c.suit).color}`}>
                      <span className="text-xs font-extrabold">{c.rank}</span>
                      <span className="text-sm">{getSuitMeta(c.suit).symbol}</span>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>

          {/* 3-Step Calling Panel */}
          <div className={`bg-slate-900 border border-slate-800 rounded-2xl p-4 space-y-3 ${!isMyTurn ? 'opacity-50 pointer-events-none' : ''}`}>
            <div className="text-sm font-bold text-white">{isMyTurn ? 'Your Turn to Call' : 'Waiting for current turn...'}</div>
            <div className="grid grid-cols-4 sm:grid-cols-8 gap-1.5">
              {ALL_SETS.map((s) => {
                const legal = isLockedToTable ? activeTableSetKey === s.key : !claimedSets[s.key] && myHand.some((c) => c.set_key === s.key);
                return (
                  <button
                    key={s.key}
                    disabled={!legal}
                    onClick={() => { setSelectedSetKey(s.key); setSelectedRank(null); }}
                    className={`p-2 rounded-xl border text-xs font-semibold ${
                      activeSetKey === s.key ? 'bg-teal-600 border-teal-400 text-white' : legal ? 'bg-slate-800 border-slate-700 text-slate-200' : 'bg-slate-900 border-slate-800 text-slate-600 opacity-50'
                    }`}
                  >
                    <div>{s.shortSymbol}</div>
                    <div className="text-[10px] truncate">{s.label}</div>
                  </button>
                );
              })}
            </div>

            {activeSetObj && (
              <div className="mobile-stack grid grid-cols-1 md:grid-cols-2 gap-4 pt-2 border-t border-slate-800">
                <div className="space-y-2">
                  <div className="text-[11px] text-slate-400">Callable Cards (Click one):</div>
                  <div className="flex flex-wrap gap-1.5">
                    {activeSetObj.ranks.filter((r) => !allHeldOrTable.includes(r)).map((r) => (
                      <button
                        key={r}
                        onClick={() => setSelectedRank(r)}
                        className={`px-3 py-2 rounded-lg font-bold text-sm border bg-white ${getSuitMeta(activeSetObj.suit).color} ${selectedRank === r ? 'ring-2 ring-teal-400 border-teal-500' : 'border-slate-300'}`}
                      >
                        {r}{getSuitMeta(activeSetObj.suit).symbol}
                      </button>
                    ))}
                  </div>
                  <div className="text-[11px] text-slate-500">Your Cards in This Set (Inactive):</div>
                  <div className="flex flex-wrap gap-1.5">
                    {heldInActiveSet.map((r) => (
                      <span key={r} className={`px-2.5 py-1 rounded-lg text-xs font-bold bg-slate-200/80 opacity-65 border border-slate-400 ${getSuitMeta(activeSetObj.suit).color}`}>
                        {r}{getSuitMeta(activeSetObj.suit).symbol}
                      </span>
                    ))}
                  </div>
                </div>

                <div className="space-y-2.5">
                  <div>
                    <div className="text-[11px] font-semibold text-sky-400 mb-1">Opponents</div>
                    <div className="flex flex-wrap gap-1.5">
                      {opponentsList.map((p) => {
                        const cnt = cards.filter((c) => c.owner_seat_id === p.id && !c.is_on_table && !c.claimed_by_team).length;
                        return (
                          <button
                            key={p.id}
                            disabled={isLockedToTable || cnt === 0}
                            onClick={() => setSelectedTargetSeatId(p.id)}
                            className={`px-3 py-1.5 rounded-lg text-xs font-semibold border ${
                              selectedTargetSeatId === p.id ? 'bg-teal-600 border-teal-300 text-white' : (isLockedToTable || cnt === 0) ? 'bg-slate-900 border-slate-800 text-slate-600 opacity-40' : 'bg-slate-800 border-slate-700 text-slate-200'
                            }`}
                          >
                            {p.display_name} ({cnt})
                          </button>
                        );
                      })}
                    </div>
                  </div>
                  <div>
                    <div className="text-[11px] font-semibold text-amber-400 mb-1">My Team (Intra-team collection)</div>
                    <div className="flex flex-wrap gap-1.5">
                      {teammatesList.map((p) => {
                        const cnt = cards.filter((c) => c.owner_seat_id === p.id && !c.is_on_table && !c.claimed_by_team).length;
                        return (
                          <button
                            key={p.id}
                            disabled={cnt === 0}
                            onClick={() => setSelectedTargetSeatId(p.id)}
                            className={`px-3 py-1.5 rounded-lg text-xs font-semibold border ${
                              selectedTargetSeatId === p.id ? 'bg-teal-600 border-teal-300 text-white' : cnt === 0 ? 'bg-slate-900 border-slate-800 text-slate-600 opacity-40' : 'bg-slate-800 border-slate-700 text-slate-200'
                            }`}
                          >
                            {p.display_name} ({cnt})
                          </button>
                        );
                      })}
                    </div>
                  </div>
                  <button disabled={!selectedRank || !selectedTargetSeatId} onClick={executeCall} className="w-full py-2.5 rounded-xl font-bold text-sm bg-teal-600 hover:bg-teal-500 text-white disabled:bg-slate-800 disabled:text-slate-500">
                    CALL
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>

        <aside className="mobile-col lg:col-span-4 bg-slate-900 border border-slate-800 rounded-2xl p-4 space-y-2 max-h-[540px] overflow-y-auto">
          <div className="text-sm font-bold text-white border-b border-slate-800 pb-2">Live Move Feed</div>
          {moves.map((m) => (
            <div key={m.id} className="text-xs rounded-lg bg-slate-800/70 border border-slate-700/60 px-2.5 py-2 text-slate-200">
              <ColoredCardText text={m.message} />
            </div>
          ))}
        </aside>
      </div>

      {/* Match Complete Modal */}
      {isGameOver && (
        <div className="fixed inset-0 z-50 bg-slate-950/80 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="max-w-md w-full bg-slate-900 border border-slate-700 rounded-2xl p-6 text-center space-y-4 shadow-2xl">
            <div className="text-3xl">🏆</div>
            <h2 className="text-2xl font-extrabold text-white">
              {scoreA > scoreB ? 'Team Gold Wins!' : scoreB > scoreA ? 'Team Cobalt Wins!' : "It's a 4–4 Draw!"}
            </h2>
            <div className="grid grid-cols-2 gap-3">
              <div className="bg-slate-800 rounded-xl p-3 border border-amber-500/30">
                <div className="text-xs text-amber-400 font-semibold">Team Gold</div>
                <div className="text-2xl font-extrabold text-white">{scoreA}</div>
              </div>
              <div className="bg-slate-800 rounded-xl p-3 border border-sky-500/30">
                <div className="text-xs text-sky-400 font-semibold">Team Cobalt</div>
                <div className="text-2xl font-extrabold text-white">{scoreB}</div>
              </div>
            </div>
            <button onClick={onExit} className="w-full py-3 rounded-xl font-bold text-sm bg-teal-600 hover:bg-teal-500 text-white">Return to Lobby</button>
          </div>
        </div>
      )}
    </div>
  );
}
