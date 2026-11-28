import { useEffect, useState } from 'react';
import confetti from 'canvas-confetti';
import { supabase } from '../lib/supabase';
import { ALL_SETS, cardLabel, getSuitMeta } from '../lib/gameLogic';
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
  status: 'awaiting_target' | 'resolved_collected' | 'resolved_missed' | 'resolved_tick' | 'resolved_wrong';
  revealOwners?: Array<{ rank: string; suit: string; ownerName: string }>;
}

interface GameTableProps {
  gameId: string;
  userId: string;
  onExit: () => void;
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

  const mySeat = players.find((p) => p.player_id === userId && !p.is_ai);
  const myHand = cards.filter((c) => c.owner_seat_id === mySeat?.id && !c.is_on_table && !c.claimed_by_team);
  const tableCards = cards.filter((c) => c.is_on_table && !c.claimed_by_team);
  const isMyTurn = Boolean(mySeat && currentTurnSeatId === mySeat.id && !pendingCall);

  const executeCall = async () => {
    if (!mySeat || !selectedSetKey || !selectedRank || !selectedTargetSeatId) return;
    const target = players.find((p) => p.id === selectedTargetSeatId);
    const setObj = ALL_SETS.find((s) => s.key === selectedSetKey);
    if (!target || !setObj) return;

    const isIntraTeam = target.team === mySeat.team;
    if (isIntraTeam) {
      sound.callTeammate();
      sound.startTensionLoop();
      // Lay caller's cards in this set open on table
      await supabase
        .from('game_cards')
        .update({ is_on_table: true })
        .eq('game_id', gameId)
        .eq('owner_seat_id', mySeat.id)
        .eq('set_key', selectedSetKey);
    } else {
      sound.callOpponent();
    }

    const actualHolder = cards.find((c) => c.set_key === selectedSetKey && c.rank === selectedRank && !c.is_on_table && !c.claimed_by_team);
    const targetHasCard = actualHolder?.owner_seat_id === target.id;

    const pc: PendingCall = {
      callerSeatId: mySeat.id,
      targetSeatId: target.id,
      setKey: selectedSetKey,
      suit: setObj.suit,
      rank: selectedRank,
      isIntraTeam,
      targetHasCard,
      status: 'awaiting_target',
    };

    await supabase.from('game_moves').insert({
      game_id: gameId,
      message: `${mySeat.display_name} asked ${target.display_name} for ${cardLabel(setObj.suit, selectedRank)} (${setObj.label})`,
      tone: 'call',
    });
    await supabase.from('games').update({ pending_call: pc }).eq('id', gameId);
    setSelectedRank(null);
    setSelectedTargetSeatId(null);

    if (target.is_ai && hostPlayerId === userId) {
      setTimeout(() => resolveTargetAction(pc), 1600);
    }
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

      sound.happyCard();
      await supabase.from('game_moves').insert({
        game_id: gameId,
        message: `${caller.display_name} collected ${cardLabel(pc.suit, pc.rank)} from ${target.display_name}.`,
        tone: 'success',
      });

      // Check if 6 cards are now on table or held by caller
      const setCardsAfter = cards.filter((c) => c.set_key === pc.setKey);
      const onTableCount = setCardsAfter.filter((c) => c.is_on_table || (c.rank === pc.rank && pc.isIntraTeam)).length;
      if (pc.isIntraTeam && onTableCount >= 6) {
        sound.victoryCelebrate();
        confetti({ particleCount: 90, spread: 70, origin: { y: 0.6 } });
        const nextClaimed = { ...claimedSets, [pc.setKey]: caller.team };
        await supabase.from('game_cards').update({ claimed_by_team: caller.team, is_on_table: false }).eq('game_id', gameId).eq('set_key', pc.setKey);
        await supabase.from('games').update({ claimed_sets: nextClaimed, pending_call: null }).eq('id', gameId);
      } else {
        await supabase.from('games').update({ pending_call: null }).eq('id', gameId);
      }
    } else if (!pc.isIntraTeam) {
      sound.fail();
      await supabase.from('game_moves').insert({
        game_id: gameId,
        message: `${caller.display_name}'s call for ${cardLabel(pc.suit, pc.rank)} from ${target.display_name} failed.`,
        tone: 'fail',
      });
      await supabase.from('games').update({ pending_call: null, current_turn_player_id: target.id }).eq('id', gameId);
    } else {
      sound.sadPathos();
      const oppTeam = caller.team === 'A' ? 'B' : 'A';
      const nextClaimed = { ...claimedSets, [pc.setKey]: oppTeam };
      await supabase.from('game_cards').update({ claimed_by_team: oppTeam, is_on_table: false }).eq('game_id', gameId).eq('set_key', pc.setKey);
      await supabase.from('game_moves').insert({
        game_id: gameId,
        message: `Wrong call by ${caller.display_name}! ${setObj.label} awarded to Team ${oppTeam === 'A' ? 'Gold' : 'Cobalt'}.`,
        tone: 'fail',
      });
      const callerIdx = players.findIndex((p) => p.id === caller.id);
      const nextSeat = players[(callerIdx + 1) % players.length];
      await supabase.from('games').update({ claimed_sets: nextClaimed, pending_call: null, current_turn_player_id: nextSeat?.id || caller.id }).eq('id', gameId);
    }
  };

  const scoreA = Object.values(claimedSets).filter((t) => t === 'A').length;
  const scoreB = Object.values(claimedSets).filter((t) => t === 'B').length;
  const isTargetMe = Boolean(pendingCall && mySeat && pendingCall.targetSeatId === mySeat.id);

  return (
    <div className="max-w-7xl mx-auto p-3 sm:p-4 space-y-3">
      <div className="flex items-center justify-between bg-slate-900 border border-slate-800 rounded-xl px-4 py-2">
        <span className="text-sm font-bold text-white">Literature Online Table</span>
        <div className="flex items-center gap-2">
          <button
            onClick={() => { sound.muted = !muted; setMuted(!muted); if (!muted) sound.stopTensionLoop(); }}
            className="px-2.5 py-1 rounded-lg text-xs font-semibold bg-slate-800 text-teal-300 border border-slate-700"
          >
            {muted ? '🔇 Muted' : '🔊 Sound'}
          </button>
          <button onClick={onExit} className="px-3 py-1 rounded-lg text-xs font-semibold bg-slate-800 text-slate-300">
            Lobby
          </button>
        </div>
      </div>

      {/* Top Line: Your Hand */}
      <div className="bg-slate-900 border border-slate-800 rounded-2xl p-3">
        <div className="text-xs font-bold uppercase tracking-wider text-teal-300 mb-2">Your Hand ({myHand.length} cards)</div>
        <div className="flex flex-wrap gap-2">
          {myHand.map((c) => {
            const sm = getSuitMeta(c.suit);
            return (
              <div key={c.id} className={`w-12 h-16 rounded-xl bg-white border border-slate-300 flex flex-col items-center justify-center shadow ${sm.color}`}>
                <span className="text-sm font-extrabold leading-none">{c.rank}</span>
                <span className="text-base leading-none">{sm.symbol}</span>
              </div>
            );
          })}
        </div>
      </div>

      {/* Scores & 8-Set Status Board */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-3">
        <div className="lg:col-span-4 grid grid-cols-2 gap-2">
          <div className="bg-slate-900 border border-amber-500/40 rounded-xl p-3 flex justify-between items-center">
            <span className="text-xs font-bold text-amber-400">Team Gold</span>
            <span className="text-2xl font-extrabold text-amber-400">{scoreA}</span>
          </div>
          <div className="bg-slate-900 border border-sky-500/40 rounded-xl p-3 flex justify-between items-center">
            <span className="text-xs font-bold text-sky-400">Team Cobalt</span>
            <span className="text-2xl font-extrabold text-sky-400">{scoreB}</span>
          </div>
        </div>
        <div className="lg:col-span-8 bg-slate-900 border border-slate-800 rounded-xl p-2 grid grid-cols-4 sm:grid-cols-8 gap-1.5">
          {ALL_SETS.map((s) => {
            const w = claimedSets[s.key];
            return (
              <div
                key={s.key}
                className={`rounded-lg border p-1.5 text-center text-xs ${
                  w === 'A'
                    ? 'bg-amber-500/20 border-amber-400 text-amber-300'
                    : w === 'B'
                      ? 'bg-sky-500/20 border-sky-400 text-sky-300'
                      : 'bg-slate-800/70 border-slate-700 text-slate-500 opacity-60'
                }`}
              >
                <div>{s.shortSymbol}</div>
                <div className="text-[10px] truncate">{s.label.split(' ')[0]}</div>
              </div>
            );
          })}
        </div>
      </div>

      {/* Main Arena + Move Feed */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-3">
        <div className="lg:col-span-8 space-y-3">
          <div className="felt-table rounded-2xl border border-teal-800/70 p-4 space-y-4">
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
              {players.map((p) => (
                <div
                  key={p.id}
                  className={`rounded-xl border px-3 py-2 text-xs ${
                    p.id === currentTurnSeatId ? 'border-teal-300 ring-2 ring-teal-400/50 bg-slate-900' : 'border-slate-700 bg-slate-900/75'
                  }`}
                >
                  <div className="font-bold text-white truncate">{p.display_name}</div>
                  <div className="text-[11px] text-slate-400">{p.team === 'A' ? 'Gold' : 'Cobalt'} · {cards.filter((c) => c.owner_seat_id === p.id && !c.is_on_table && !c.claimed_by_team).length} cards</div>
                </div>
              ))}
            </div>

            {pendingCall && (
              <div className="bg-slate-950/85 border border-slate-700 rounded-2xl p-4 text-center space-y-2">
                <div className="text-sm font-extrabold text-amber-300">{players.find((p) => p.id === pendingCall.callerSeatId)?.display_name}</div>
                <div className="text-[11px] uppercase tracking-widest text-slate-400">Asks</div>
                <div className={`mx-auto w-14 h-20 rounded-xl bg-white border-2 flex flex-col items-center justify-center ${getSuitMeta(pendingCall.suit).color}`}>
                  <span className="text-lg font-extrabold">{pendingCall.rank}</span>
                  <span className="text-xl">{getSuitMeta(pendingCall.suit).symbol}</span>
                </div>
                <div className="text-[11px] uppercase tracking-widest text-slate-400">from</div>
                <div className="text-sm font-extrabold text-sky-300">{players.find((p) => p.id === pendingCall.targetSeatId)?.display_name}</div>
                {isTargetMe && (
                  <button
                    onClick={() => resolveTargetAction()}
                    className="mt-2 px-4 py-2 rounded-xl font-bold text-xs bg-amber-500 hover:bg-amber-400 text-slate-950"
                  >
                    {pendingCall.targetHasCard ? 'Surrender Card' : "I Don't Have It (Take Turn)"}
                  </button>
                )}
              </div>
            )}

            {tableCards.length > 0 && (
              <div className="bg-amber-500/10 border border-amber-400/40 rounded-xl p-3">
                <div className="text-xs font-bold text-amber-300 mb-2">Open Table Collection ({tableCards.length}/6)</div>
                <div className="flex flex-wrap gap-2">
                  {tableCards.map((c) => (
                    <div key={c.id} className={`w-10 h-14 rounded-lg bg-white border border-amber-400 flex flex-col items-center justify-center ${getSuitMeta(c.suit).color}`}>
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
                const legal = !claimedSets[s.key] && myHand.some((c) => c.set_key === s.key);
                return (
                  <button
                    key={s.key}
                    disabled={!legal}
                    onClick={() => { setSelectedSetKey(s.key); setSelectedRank(null); }}
                    className={`p-2 rounded-xl border text-xs font-semibold ${
                      selectedSetKey === s.key ? 'bg-teal-600 border-teal-400 text-white' : legal ? 'bg-slate-800 border-slate-700 text-slate-200' : 'bg-slate-900 border-slate-800 text-slate-600 opacity-50'
                    }`}
                  >
                    <div>{s.shortSymbol}</div>
                    <div className="text-[10px] truncate">{s.label}</div>
                  </button>
                );
              })}
            </div>

            {selectedSetKey && (
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3 pt-2 border-t border-slate-800">
                <div className="flex flex-wrap gap-1.5">
                  {ALL_SETS.find((s) => s.key === selectedSetKey)!.ranks
                    .filter((r) => !myHand.some((c) => c.set_key === selectedSetKey && c.rank === r))
                    .map((r) => (
                      <button
                        key={r}
                        onClick={() => setSelectedRank(r)}
                        className={`px-3 py-2 rounded-lg font-bold text-sm border ${selectedRank === r ? 'bg-teal-500 text-white border-teal-300' : 'bg-white text-slate-900 border-slate-300'}`}
                      >
                        {r}{getSuitMeta(ALL_SETS.find((s) => s.key === selectedSetKey)!.suit).symbol}
                      </button>
                    ))}
                </div>
                <div className="space-y-2">
                  <div className="flex flex-wrap gap-1.5">
                    {players.filter((p) => p.id !== mySeat?.id).map((p) => (
                      <button
                        key={p.id}
                        onClick={() => setSelectedTargetSeatId(p.id)}
                        className={`px-3 py-1.5 rounded-lg text-xs font-semibold border ${
                          selectedTargetSeatId === p.id ? 'bg-teal-600 border-teal-300 text-white' : 'bg-slate-800 border-slate-700 text-slate-200'
                        }`}
                      >
                        {p.display_name} ({p.team === mySeat?.team ? 'Team' : 'Opp'})
                      </button>
                    ))}
                  </div>
                  <button
                    disabled={!selectedRank || !selectedTargetSeatId}
                    onClick={executeCall}
                    className="w-full py-2.5 rounded-xl font-bold text-sm bg-teal-600 hover:bg-teal-500 text-white disabled:bg-slate-800 disabled:text-slate-500"
                  >
                    CALL
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>

        <aside className="lg:col-span-4 bg-slate-900 border border-slate-800 rounded-2xl p-4 space-y-2 max-h-[540px] overflow-y-auto">
          <div className="text-sm font-bold text-white border-b border-slate-800 pb-2">Live Move Feed</div>
          {moves.map((m) => (
            <div key={m.id} className="text-xs rounded-lg bg-slate-800/70 border border-slate-700/60 px-2.5 py-2 text-slate-200">
              {m.message}
            </div>
          ))}
        </aside>
      </div>
    </div>
  );
}
