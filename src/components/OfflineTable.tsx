import { useEffect, useRef, useState } from 'react';
import confetti from 'canvas-confetti';
import { ALL_SETS, buildShuffledDeck, cardLabel, getSuitMeta, parseCardTokens } from '../lib/gameLogic';
import { sound } from '../lib/soundEngine';
import { spawnDealAnimation } from '../lib/dealAnimation';

interface OfflinePlayer {
  id: number;
  name: string;
  team: 'A' | 'B';
  isAI: boolean;
  hand: Array<{ suit: string; rank: string; setKey: string }>;
}

interface OfflineTableProps {
  initialMode: 'ai' | 'pass';
  onBack: () => void;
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

export function OfflineTable({ initialMode, onBack }: OfflineTableProps) {
  const [started, setStarted] = useState(false);
  const [playerName, setPlayerName] = useState('Vijay');
  const [size, setSize] = useState<6 | 8>(6);
  const [mode, setMode] = useState<'ai' | 'pass'>(initialMode);
  const [players, setPlayers] = useState<OfflinePlayer[]>([]);
  const [claimedSets, setClaimedSets] = useState<Record<string, 'A' | 'B'>>({});
  const [turnIdx, setTurnIdx] = useState(0);
  const [viewIdx, setViewIdx] = useState(0);
  const [moves, setMoves] = useState<Array<{ id: number; text: string; tone: string }>>([]);
  const [selSet, setSelSet] = useState<string | null>(null);
  const [selRank, setSelRank] = useState<string | null>(null);
  const [selTarget, setSelTarget] = useState<number | null>(null);
  const [tableCards, setTableCards] = useState<Array<{ suit: string; rank: string; setKey: string }>>([]);
  const [tableSetKey, setTableSetKey] = useState<string | null>(null);
  const [paused, setPaused] = useState(false);
  const [speedMs, setSpeedMs] = useState(1500);
  const [muted, setMuted] = useState(false);
  const [mobileView, setMobileView] = useState(() => window.innerWidth < 640);
  const [pending, setPending] = useState<{
    callerIdx: number;
    targetIdx: number;
    setKey: string;
    suit: string;
    rank: string;
    isIntra: boolean;
    hasCard: boolean;
    status: 'awaiting_target' | 'collected' | 'missed' | 'tick' | 'wrong_reveal';
    revealOwners?: Array<{ rank: string; suit: string; ownerName: string }>;
  } | null>(null);
  const timerRef = useRef<number | null>(null);
  const stopDealRef = useRef<(() => void) | null>(null);

  useEffect(() => () => stopDealRef.current?.(), []);

  useEffect(() => {
    setSelSet(null);
    setSelRank(null);
    setSelTarget(null);
  }, [turnIdx, claimedSets]);

  const addLog = (text: string, tone = 'neutral') => {
    setMoves((prev) => [{ id: Date.now() + Math.random(), text, tone }, ...prev]);
  };

  const startMatch = () => {
    const botNames = ['Aria', 'Liam', 'Neha', 'Rohan', 'Maya', 'Dev', 'Zara'];
    let b = 0;
    const pList: OfflinePlayer[] = [];
    for (let i = 0; i < size; i++) {
      pList.push({
        id: i,
        name: i === 0 ? (playerName.trim() || 'Player 1') : mode === 'pass' ? `Player ${i + 1}` : `${botNames[b++]} (AI)`,
        team: i % 2 === 0 ? 'A' : 'B',
        isAI: mode === 'ai' && i > 0,
        hand: [],
      });
    }
    const deck = buildShuffledDeck();
    deck.forEach((c, idx) => {
      pList[idx % size].hand.push(c);
      if (idx % 4 === 0) sound.dealTick();
    });
    stopDealRef.current?.();
    stopDealRef.current = spawnDealAnimation(size);
    setPlayers(pList);
    setClaimedSets({});
    setMoves([{ id: 1, text: `Cards dealt to ${size} players. Waiting for ${pList[0].name} to call.`, tone: 'info' }]);
    setTurnIdx(0);
    setViewIdx(0);
    setTableCards([]);
    setTableSetKey(null);
    setPending(null);
    setSelSet(null);
    setSelRank(null);
    setSelTarget(null);
    setStarted(true);
  };

  useEffect(() => {
    if (!started || paused || pending || players.length === 0) return;
    const active = players[turnIdx];
    if (!active?.isAI) return;
    timerRef.current = window.setTimeout(() => {
      const legalSets = ALL_SETS.filter((s) => !claimedSets[s.key] && active.hand.some((c) => c.setKey === s.key));
      if (legalSets.length === 0) {
        setTurnIdx((turnIdx + 1) % players.length);
        return;
      }
      const chosenSet = legalSets[Math.floor(Math.random() * legalSets.length)];
      const missing = chosenSet.ranks.filter((r) => !active.hand.some((c) => c.setKey === chosenSet.key && c.rank === r));
      if (missing.length === 0) return;
      const rank = missing[Math.floor(Math.random() * missing.length)];
      const opps = players.filter((p) => p.team !== active.team && p.hand.length > 0);
      if (opps.length === 0) return;
      const target = opps[Math.floor(Math.random() * opps.length)];
      triggerCall(active.id, target.id, chosenSet.key, rank);
    }, speedMs);
    return () => { if (timerRef.current) clearTimeout(timerRef.current); };
  }, [started, paused, pending, turnIdx, players, speedMs, claimedSets]);

  const triggerCall = (callerIdx: number, targetIdx: number, setKey: string, rank: string) => {
    const caller = players[callerIdx];
    const target = players[targetIdx];
    const setObj = ALL_SETS.find((s) => s.key === setKey)!;
    const isIntra = caller.team === target.team;

    if (isIntra) {
      sound.callTeammate();
      sound.startTensionLoop();
      if (!tableSetKey) {
        const pulled = caller.hand.filter((c) => c.setKey === setKey);
        setPlayers((prev) => prev.map((p) => (p.id === callerIdx ? { ...p, hand: p.hand.filter((c) => c.setKey !== setKey) } : p)));
        setTableCards(pulled);
        setTableSetKey(setKey);
      }
    } else {
      sound.callOpponent();
    }

    const hasCard = target.hand.some((c) => c.setKey === setKey && c.rank === rank);
    addLog(`${caller.name} asked ${target.name} for ${cardLabel(setObj.suit, rank)} (${setObj.label})`, 'call');
    const pc = { callerIdx, targetIdx, setKey, suit: setObj.suit, rank, isIntra, hasCard, status: 'awaiting_target' as const };
    setPending(pc);
    setSelRank(null);
    setSelTarget(null);
    if (mode === 'pass') setViewIdx(targetIdx);

    if (target.isAI) {
      window.setTimeout(() => resolvePending(pc), speedMs);
    }
  };

  const resolvePending = (pcArg?: NonNullable<typeof pending>) => {
    const pc = pcArg || pending;
    if (!pc) return;
    const caller = players[pc.callerIdx];
    const target = players[pc.targetIdx];
    const setObj = ALL_SETS.find((s) => s.key === pc.setKey)!;

    if (pc.hasCard) {
      const moved = target.hand.find((c) => c.setKey === pc.setKey && c.rank === pc.rank);
      setPlayers((prev) =>
        prev.map((p) => {
          if (p.id === target.id) return { ...p, hand: p.hand.filter((c) => !(c.setKey === pc.setKey && c.rank === pc.rank)) };
          if (p.id === caller.id && !pc.isIntra && moved) return { ...p, hand: [...p.hand, moved] };
          return p;
        })
      );
      if (pc.isIntra && moved) {
        const nextTable = [...tableCards, moved];
        setTableCards(nextTable);
        if (nextTable.length >= 6) {
          sound.victoryCelebrate();
          confetti({ particleCount: 95, spread: 75, origin: { y: 0.6 }, zIndex: 9999 });
          setClaimedSets((prev) => ({ ...prev, [pc.setKey]: caller.team }));
          addLog(`${caller.name}'s team collected ${setObj.label}!`, 'success');
          setPending({ ...pc, status: 'tick' });
          window.setTimeout(() => { setPending(null); setTableCards([]); setTableSetKey(null); if (mode === 'pass') setViewIdx(caller.id); }, 2500);
          return;
        }
      }
      sound.happyCard();
      addLog(`${caller.name} collected ${cardLabel(pc.suit, pc.rank)} from ${target.name}.`, 'success');
      setPending({ ...pc, status: pc.isIntra ? 'tick' : 'collected' });
      window.setTimeout(() => { setPending(null); if (mode === 'pass') setViewIdx(caller.id); }, 3000);
    } else if (!pc.isIntra) {
      sound.fail();
      addLog(`${caller.name}'s call for ${cardLabel(pc.suit, pc.rank)} from ${target.name} failed.`, 'fail');
      setPending({ ...pc, status: 'missed' });
      window.setTimeout(() => { setPending(null); setTurnIdx(target.id); if (mode === 'pass') setViewIdx(target.id); }, 3000);
    } else {
      sound.sadPathos();
      const revealOwners: Array<{ rank: string; suit: string; ownerName: string }> = [];
      players.forEach((p) => {
        p.hand.filter((c) => c.setKey === pc.setKey).forEach((c) => revealOwners.push({ rank: c.rank, suit: c.suit, ownerName: p.name }));
      });
      addLog(`Wrong call by ${caller.name}!`, 'fail');
      setPending({ ...pc, status: 'wrong_reveal', revealOwners });
    }
  };

  const closeWrongReveal = () => {
    if (!pending) return;
    const caller = players[pending.callerIdx];
    const oppTeam = caller.team === 'A' ? 'B' : 'A';
    sound.trumpetVictory();
    setPlayers((prev) => prev.map((p) => ({ ...p, hand: p.hand.filter((c) => c.setKey !== pending.setKey) })));
    setClaimedSets((prev) => ({ ...prev, [pending.setKey]: oppTeam }));
    setTableCards([]);
    setTableSetKey(null);
    setPending(null);
    const nextIdx = (caller.id + 1) % players.length;
    setTurnIdx(nextIdx);
    if (mode === 'pass') setViewIdx(nextIdx);
  };

  if (!started) {
    return (
      <div className="min-h-screen bg-slate-950 flex items-center justify-center p-4">
        <div className="max-w-md w-full bg-slate-900 border border-slate-800 rounded-2xl p-6 space-y-5 shadow-2xl">
          <div className="flex items-center justify-between">
            <h2 className="text-xl font-extrabold text-white">{mode === 'ai' ? 'Play vs AI Setup' : 'Pass & Play Setup'}</h2>
            <button onClick={onBack} className="text-xs text-slate-400 hover:text-white">Back</button>
          </div>
          <div>
            <label className="block text-xs text-slate-400 mb-1">Your Display Name</label>
            <input value={playerName} onChange={(e) => setPlayerName(e.target.value)} className="w-full bg-slate-800 border border-slate-700 rounded-xl px-3 py-2 text-sm text-white" />
          </div>
          <div className="grid grid-cols-2 gap-2">
            <button onClick={() => setSize(6)} className={`py-2 rounded-xl text-xs font-semibold border ${size === 6 ? 'border-teal-500 bg-teal-500/20 text-teal-200' : 'border-slate-700 bg-slate-800 text-slate-300'}`}>6 Players (3v3)</button>
            <button onClick={() => setSize(8)} className={`py-2 rounded-xl text-xs font-semibold border ${size === 8 ? 'border-teal-500 bg-teal-500/20 text-teal-200' : 'border-slate-700 bg-slate-800 text-slate-300'}`}>8 Players (4v4)</button>
          </div>
          <div className="grid grid-cols-2 gap-2">
            <button onClick={() => setMode('ai')} className={`py-2 rounded-xl text-xs font-semibold border ${mode === 'ai' ? 'border-teal-500 bg-teal-500/20 text-teal-200' : 'border-slate-700 bg-slate-800 text-slate-300'}`}>Play vs AI</button>
            <button onClick={() => setMode('pass')} className={`py-2 rounded-xl text-xs font-semibold border ${mode === 'pass' ? 'border-teal-500 bg-teal-500/20 text-teal-200' : 'border-slate-700 bg-slate-800 text-slate-300'}`}>Pass &amp; Play</button>
          </div>
          <button onClick={startMatch} className="w-full py-3 rounded-xl font-bold text-sm bg-teal-600 hover:bg-teal-500 text-white">Deal Cards &amp; Start Match</button>
        </div>
      </div>
    );
  }

  const viewer = players[viewIdx];
  const active = players[turnIdx];
  const canCall = !pending && active && !active.isAI && viewIdx === turnIdx;
  const activeSetKey = tableSetKey || selSet;
  const scoreA = Object.values(claimedSets).filter((t) => t === 'A').length;
  const scoreB = Object.values(claimedSets).filter((t) => t === 'B').length;
  const isSetStillOpen = Boolean(
    activeSetKey &&
      !claimedSets[activeSetKey] &&
      (tableSetKey === activeSetKey || viewer?.hand.some((c) => c.setKey === activeSetKey))
  );
  const activeSetObj = isSetStillOpen ? ALL_SETS.find((s) => s.key === activeSetKey) : null;
  const heldInActiveSet = activeSetObj ? (viewer?.hand.filter((c) => c.setKey === activeSetKey).map((c) => c.rank) || []) : [];

  return (
    <div className={mobileView ? 'mobile-frame p-2.5 space-y-2.5' : 'max-w-7xl mx-auto p-3 sm:p-4 space-y-3'}>
      <div className="flex flex-wrap items-center justify-between gap-2 bg-slate-900 border border-slate-800 rounded-xl px-3 py-2">
        <span className="text-sm font-bold text-white">Literature ({mode === 'ai' ? 'vs AI' : 'Pass & Play'})</span>
        <div className="flex flex-wrap items-center gap-1.5">
          {mode === 'ai' && (
            <>
              <button onClick={() => setPaused(!paused)} className="px-2 py-1 rounded-lg text-[11px] font-semibold bg-amber-500/20 text-amber-300 border border-amber-500/30">{paused ? 'Resume' : 'Pause'}</button>
              <select value={speedMs} onChange={(e) => setSpeedMs(Number(e.target.value))} className="bg-slate-800 border border-slate-700 text-slate-200 rounded-lg px-1.5 py-1 text-[11px]">
                <option value={2500}>Slow</option>
                <option value={1500}>Normal</option>
                <option value={650}>Fast</option>
              </select>
            </>
          )}
          <button onClick={() => { sound.muted = !muted; setMuted(!muted); if (!muted) sound.stopTensionLoop(); }} className="px-2 py-1 rounded-lg text-[11px] font-semibold bg-slate-800 text-teal-300 border border-slate-700">{muted ? '🔇' : '🔊'}</button>
          <div className="flex items-center bg-slate-800 rounded-lg p-0.5 border border-slate-700">
            <button onClick={() => setMobileView(false)} className={`px-2 py-0.5 rounded text-[11px] font-semibold ${!mobileView ? 'bg-teal-600 text-white' : 'text-slate-300'}`}>Desktop</button>
            <button onClick={() => setMobileView(true)} className={`px-2 py-0.5 rounded text-[11px] font-semibold ${mobileView ? 'bg-teal-600 text-white' : 'text-slate-300'}`}>Mobile</button>
          </div>
          <button onClick={onBack} className="px-2.5 py-1 rounded-lg text-[11px] font-semibold bg-slate-800 text-slate-300">Home</button>
        </div>
      </div>

      {/* Top Line Hand */}
      <div className="bg-slate-900 border border-slate-800 rounded-2xl p-3">
        <div className="flex justify-between items-center mb-2">
          <span className="text-xs font-bold uppercase tracking-wider text-teal-300">{viewer?.name}&apos;s Hand ({viewer?.hand.length || 0} cards)</span>
          {mode === 'pass' && (
            <select value={viewIdx} onChange={(e) => setViewIdx(Number(e.target.value))} className="bg-slate-800 border border-slate-700 text-xs rounded-lg px-2 py-1 text-white">
              {players.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
            </select>
          )}
        </div>
        <div className="mobile-hand flex flex-wrap gap-2">
          {viewer?.hand.map((c, i) => {
            const sm = getSuitMeta(c.suit);
            return (
              <div key={i} className={`playing-card flex-shrink-0 w-11 h-14 sm:w-12 sm:h-16 rounded-xl bg-white border border-slate-300 flex flex-col items-center justify-center shadow ${sm.color}`}>
                <span className="text-xs sm:text-sm font-extrabold leading-none">{c.rank}</span>
                <span className="text-sm sm:text-base leading-none">{sm.symbol}</span>
              </div>
            );
          })}
        </div>
      </div>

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

      <div className="mobile-stack grid grid-cols-1 lg:grid-cols-12 gap-3">
        <div className="mobile-col lg:col-span-8 space-y-3">
          <div className="felt-table rounded-2xl border border-teal-800/70 p-4 space-y-3">
            <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
              {players.map((p) => (
                <div key={p.id} className={`rounded-xl border px-2.5 py-2 text-xs ${p.id === turnIdx ? 'border-teal-300 ring-2 ring-teal-400/50 bg-slate-900' : 'border-slate-700 bg-slate-900/75'}`}>
                  <div className="font-bold text-white truncate">{p.name}</div>
                  <div className="text-[10px] text-slate-400">{p.team === 'A' ? 'Gold' : 'Cobalt'} · {p.hand.length} cards</div>
                </div>
              ))}
            </div>

            {(pending || canCall) && (
              <div className="bg-slate-950/85 border border-slate-700 rounded-2xl p-4 text-center space-y-1.5">
                <div className="text-sm font-extrabold text-amber-300">{pending ? players[pending.callerIdx].name : active.name}</div>
                <div className="text-[11px] uppercase tracking-widest text-slate-400">Asks</div>
                {(pending || selRank) && (
                  <div className={`mx-auto w-16 h-24 rounded-xl bg-white border-2 flex flex-col items-center justify-center relative overflow-hidden ${getSuitMeta(pending ? pending.suit : ALL_SETS.find((s) => s.key === activeSetKey)!.suit).color} ${pending?.status === 'collected' || pending?.status === 'tick' ? 'glow-green' : pending?.status === 'missed' || pending?.status === 'wrong_reveal' ? 'glow-red' : 'border-slate-300'}`}>
                    <span className="text-xl font-extrabold">{pending ? pending.rank : selRank}</span>
                    <span className="text-2xl">{getSuitMeta(pending ? pending.suit : ALL_SETS.find((s) => s.key === activeSetKey)!.suit).symbol}</span>
                    {pending && pending.status !== 'awaiting_target' && (
                      <div className={`absolute inset-0 flex items-center justify-center font-extrabold uppercase ${pending.status === 'collected' ? 'bg-emerald-900/75 text-emerald-200 text-xs' : pending.status === 'missed' ? 'bg-rose-900/75 text-rose-200 text-xs' : pending.status === 'tick' ? 'bg-emerald-900/70 text-emerald-300 text-3xl' : 'bg-rose-900/70 text-rose-300 text-3xl'}`}>
                        {pending.status === 'collected' ? 'Collected' : pending.status === 'missed' ? 'Not Found' : pending.status === 'tick' ? '✓' : '✕'}
                      </div>
                    )}
                  </div>
                )}
                {(pending || selTarget !== null) && (
                  <>
                    <div className="text-[11px] uppercase tracking-widest text-slate-400">from</div>
                    <div className="text-sm font-extrabold text-sky-300">{pending ? players[pending.targetIdx].name : players[selTarget!]?.name}</div>
                  </>
                )}
                {pending?.status === 'awaiting_target' && !players[pending.targetIdx].isAI && (
                  <button onClick={() => resolvePending()} className="mt-2 px-4 py-2 rounded-xl font-bold text-xs bg-amber-500 hover:bg-amber-400 text-slate-950">
                    {pending.hasCard ? 'Surrender Card' : "I Don't Have It (Take Turn)"}
                  </button>
                )}
                {pending?.status === 'wrong_reveal' && (
                  <div className="mt-3 pt-3 border-t border-rose-500/40 text-left max-w-md mx-auto space-y-2">
                    <div className="text-xs font-bold text-rose-300 uppercase">Remaining Cards &amp; Actual Owners</div>
                    {pending.revealOwners?.map((ro, i) => (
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
                  {tableCards.map((c, i) => (
                    <div key={i} className={`anim-fly-table w-10 h-14 rounded-lg bg-white border border-amber-400 flex flex-col items-center justify-center ${getSuitMeta(c.suit).color}`}>
                      <span className="text-xs font-extrabold">{c.rank}</span>
                      <span className="text-sm">{getSuitMeta(c.suit).symbol}</span>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>

          <div className={`bg-slate-900 border border-slate-800 rounded-2xl p-4 space-y-3 ${!canCall ? 'opacity-50 pointer-events-none' : ''}`}>
            <div className="text-sm font-bold text-white">{canCall ? `${active.name}'s Turn to Call` : `Waiting on ${active?.name}...`}</div>
            <div className="grid grid-cols-4 sm:grid-cols-8 gap-1.5">
              {ALL_SETS.map((s) => {
                const legal = tableSetKey ? tableSetKey === s.key : !claimedSets[s.key] && viewer?.hand.some((c) => c.setKey === s.key);
                return (
                  <button key={s.key} disabled={!legal} onClick={() => { setSelSet(s.key); setSelRank(null); }} className={`p-2 rounded-xl border text-xs font-semibold ${activeSetKey === s.key ? 'bg-teal-600 border-teal-400 text-white' : legal ? 'bg-slate-800 border-slate-700 text-slate-200' : 'bg-slate-900 border-slate-800 text-slate-600 opacity-50'}`}>
                    <div>{s.shortSymbol}</div>
                    <div className="text-[10px] truncate">{s.label}</div>
                  </button>
                );
              })}
            </div>
            {activeSetObj && (
              <div className="mobile-stack grid grid-cols-1 md:grid-cols-2 gap-3 pt-2 border-t border-slate-800">
                <div className="space-y-2">
                  <div className="flex flex-wrap gap-1.5">
                    {activeSetObj.ranks.filter((r) => !viewer?.hand.some((c) => c.setKey === activeSetKey && c.rank === r) && !tableCards.some((c) => c.setKey === activeSetKey && c.rank === r)).map((r) => (
                      <button key={r} onClick={() => setSelRank(r)} className={`px-3 py-2 rounded-lg font-bold text-sm border bg-white ${getSuitMeta(activeSetObj.suit).color} ${selRank === r ? 'ring-2 ring-teal-400 border-teal-500' : 'border-slate-300'}`}>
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
                <div className="space-y-2">
                  <div className="flex flex-wrap gap-1.5">
                    {players.filter((p) => p.id !== viewer?.id).map((p) => {
                      const lockedOut = Boolean(tableSetKey && p.team !== viewer?.team);
                      return (
                        <button key={p.id} disabled={lockedOut} onClick={() => setSelTarget(p.id)} className={`px-3 py-1.5 rounded-lg text-xs font-semibold border ${selTarget === p.id ? 'bg-teal-600 border-teal-300 text-white' : lockedOut ? 'bg-slate-900 border-slate-800 text-slate-600 opacity-40' : 'bg-slate-800 border-slate-700 text-slate-200'}`}>
                          {p.name} ({p.team === viewer?.team ? 'Team' : 'Opp'})
                        </button>
                      );
                    })}
                  </div>
                  <button disabled={!selRank || selTarget === null} onClick={() => triggerCall(turnIdx, selTarget!, activeSetKey!, selRank!)} className="w-full py-2.5 rounded-xl font-bold text-sm bg-teal-600 hover:bg-teal-500 text-white disabled:bg-slate-800 disabled:text-slate-500">CALL</button>
                </div>
              </div>
            )}
          </div>
        </div>

        <aside className="mobile-col lg:col-span-4 bg-slate-900 border border-slate-800 rounded-2xl p-4 space-y-2 max-h-[540px] overflow-y-auto">
          <div className="text-sm font-bold text-white border-b border-slate-800 pb-2">Live Move Feed</div>
          {moves.map((m) => (
            <div key={m.id} className="text-xs rounded-lg bg-slate-800/70 border border-slate-700/60 px-2.5 py-2 text-slate-200">
              <ColoredCardText text={m.text} />
            </div>
          ))}
        </aside>
      </div>
    </div>
  );
}
