import { useEffect, useRef, useState } from 'react';
import confetti from 'canvas-confetti';
import { AIDifficulty, ALL_SETS, buildShuffledDeck, cardLabel, chooseIntelligentAIMove, computeTeamScores, getSuitMeta, groupCardsByHierarchy, parseCardTokens, sortCards } from '../lib/gameLogic';
import { sound } from '../lib/soundEngine';
import { spawnDealAnimation } from '../lib/dealAnimation';
import { getUserPreferences } from './SettingsPage';
import { t } from '../lib/i18n';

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

export function OfflineTable({ initialMode, onBack }: OfflineTableProps) {
  const prefs = getUserPreferences();
  const lang = prefs.guideLang;
  const largeCards = prefs.cardSize === 'large';

  const [started, setStarted] = useState(false);
  const [playerName, setPlayerName] = useState('Vijay');
  const [size, setSize] = useState<6 | 8>(() => prefs.defaultTableSize);
  const [mode, setMode] = useState<'ai' | 'pass'>(initialMode);
  const [aiDifficulty, setAiDifficulty] = useState<AIDifficulty>(() => prefs.defaultAiDifficulty);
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
  const [speedMs, setSpeedMs] = useState(() => prefs.defaultAiSpeedMs);
  const [muted, setMuted] = useState(() => prefs.soundMuted);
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
    revealOwners?: Array<{ rank: string; suit: string; ownerName: string; ownerTeam: 'A' | 'B' }>;
  } | null>(null);
  const timerRef = useRef<number | null>(null);
  const stopDealRef = useRef<(() => void) | null>(null);

  useEffect(() => {
    sound.setMuted(prefs.soundMuted);
    return () => stopDealRef.current?.();
  }, []);

  useEffect(() => {
    if (selSet && claimedSets[selSet]) {
      setSelSet(null);
      setSelRank(null);
      setSelTarget(null);
    }
  }, [claimedSets, selSet]);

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
        isAI: mode === 'ai' && i !== 0,
        hand: [],
      });
    }
    const deck = buildShuffledDeck();
    deck.forEach((c, idx) => pList[idx % size].hand.push(c));
    setPlayers(pList);
    setClaimedSets({});
    setTurnIdx(0);
    setViewIdx(0);
    setMoves([]);
    setTableCards([]);
    setTableSetKey(null);
    setPending(null);
    setStarted(true);
    sound.dealBurst(size * 2);
    stopDealRef.current = spawnDealAnimation(size);
    addLog(`Cards dealt to ${size} players. Waiting for ${pList[0].name} to call.`, 'info');
  };

  useEffect(() => {
    if (!started || paused || pending) return;
    const active = players[turnIdx];
    if (!active?.isAI) return;

    timerRef.current = window.setTimeout(() => {
      const move = chooseIntelligentAIMove({
        aiPlayer: { id: active.id, name: active.name, team: active.team, cardCount: active.hand.length },
        allPlayers: players.map((p) => ({ id: p.id, name: p.name, team: p.team, cardCount: p.hand.length })),
        aiHand: active.hand.map((c) => ({ setKey: c.setKey, rank: c.rank })),
        tableCards: tableCards.map((c) => ({ setKey: c.setKey, rank: c.rank })),
        claimedSets,
        lockedSetKey: tableSetKey,
        moveMessagesNewestFirst: moves.map((m) => m.text),
        difficulty: aiDifficulty,
      });
      if (!move) return;
      triggerCall(active.id, Number(move.targetId), move.setKey, move.rank);
    }, speedMs);

    return () => { if (timerRef.current) clearTimeout(timerRef.current); };
  }, [started, paused, pending, turnIdx, players, speedMs, tableSetKey, aiDifficulty]);

  const triggerCall = (callerIdx: number, targetIdx: number, setKey: string, rank: string) => {
    if (claimedSets[setKey]) return;
    const caller = players[callerIdx];
    const target = players[targetIdx];
    const setObj = ALL_SETS.find((s) => s.key === setKey)!;
    const isIntra = caller.team === target.team;

    let nextTableCards = tableCards;
    if (isIntra) {
      sound.intraAsk();
      if (tableCards.length === 0) {
        const pulled = caller.hand.filter((c) => c.setKey === setKey);
        setPlayers((prev) => prev.map((p) => (p.id === callerIdx ? { ...p, hand: p.hand.filter((c) => c.setKey !== setKey) } : p)));
        nextTableCards = pulled;
        setTableCards(pulled);
        setTableSetKey(setKey);
      }
    } else {
      sound.ask();
    }

    const hasCard = target.hand.some((c) => c.setKey === setKey && c.rank === rank);
    const pc = { callerIdx, targetIdx, setKey, suit: setObj.suit, rank, isIntra, hasCard, status: 'awaiting_target' as const };
    setPending(pc);
    setSelSet(null);
    setSelRank(null);
    setSelTarget(null);
    addLog(`${caller.name} asks ${target.name} for ${cardLabel(setObj.suit, rank)}.`);

    if (target.isAI) {
      setTimeout(() => resolvePending(pc, nextTableCards), Math.max(700, speedMs - 400));
    }
  };

  const resolvePending = (pcOverride?: NonNullable<typeof pending>, tableOverride?: typeof tableCards) => {
    const pc = pcOverride || pending;
    if (!pc) return;
    const caller = players[pc.callerIdx];
    const target = players[pc.targetIdx];
    const setObj = ALL_SETS.find((s) => s.key === pc.setKey)!;
    const currentTable = tableOverride || tableCards;

    if (pc.hasCard) {
      const moved = target.hand.find((c) => c.setKey === pc.setKey && c.rank === pc.rank);
      setPlayers((prev) =>
        prev.map((p) => {
          if (p.id === target.id) return { ...p, hand: p.hand.filter((c) => !(c.setKey === pc.setKey && c.rank === pc.rank)) };
          if (!pc.isIntra && p.id === caller.id && moved) return { ...p, hand: [...p.hand, moved] };
          return p;
        })
      );

      if (pc.isIntra && moved) {
        const nextTable = [...currentTable, moved];
        setTableCards(nextTable);
        if (nextTable.length === 6) {
          sound.tick();
          sound.victory();
          confetti({ particleCount: 90, spread: 70, origin: { y: 0.6 } });
          setClaimedSets((prev) => ({ ...prev, [pc.setKey]: caller.team }));
          setPending({ ...pc, status: 'tick' });
          addLog(`🎉 ${caller.name}'s team completed ${setObj.label} (+${setObj.points} pts)!`, 'success');
          setTimeout(() => { setTableCards([]); setTableSetKey(null); setPending(null); }, 2500);
          return;
        }
      }
      sound.collected();
      setPending({ ...pc, status: 'collected' });
      addLog(`✅ ${target.name} gave ${cardLabel(pc.suit, pc.rank)} to ${caller.name}.`, 'success');
      setTimeout(() => setPending(null), 2600);
    } else if (pc.isIntra) {
      sound.sadWrong();
      const revealOwners: Array<{ rank: string; suit: string; ownerName: string; ownerTeam: 'A' | 'B' }> = [];
      players.forEach((p) => {
        p.hand.filter((c) => c.setKey === pc.setKey).forEach((c) => revealOwners.push({ rank: c.rank, suit: c.suit, ownerName: p.name, ownerTeam: p.team }));
      });
      setPending({ ...pc, status: 'wrong_reveal', revealOwners });
      addLog(`❌ Wrong teammate call! ${target.name} didn't have ${cardLabel(pc.suit, pc.rank)} (+${setObj.points} pts to opponents).`, 'danger');
    } else {
      sound.missed();
      setPending({ ...pc, status: 'missed' });
      addLog(`❌ ${target.name} does not have ${cardLabel(pc.suit, pc.rank)}. Turn passes.`, 'danger');
      setTimeout(() => { setPending(null); setTurnIdx(target.id); if (mode === 'pass') setViewIdx(target.id); }, 2600);
    }
  };

  const closeWrongReveal = () => {
    if (!pending) return;
    const caller = players[pending.callerIdx];
    const oppTeam: 'A' | 'B' = caller.team === 'A' ? 'B' : 'A';
    setPlayers((prev) => prev.map((p) => ({ ...p, hand: p.hand.filter((c) => c.setKey !== pending.setKey) })));
    setClaimedSets((prev) => ({ ...prev, [pending.setKey]: oppTeam }));
    setTableCards([]);
    setTableSetKey(null);
    setPending(null);
    sound.joyfulTrumpet();
    const nextOpp = players.find((p) => p.team === oppTeam);
    if (nextOpp) { setTurnIdx(nextOpp.id); if (mode === 'pass') setViewIdx(nextOpp.id); }
  };

  if (!started) {
    return (
      <div className="min-h-screen flex items-center justify-center p-4">
        <div className="w-full max-w-md bg-slate-900 border border-slate-800 rounded-2xl p-6 space-y-4">
          <div className="flex justify-between items-center">
            <h2 className="text-xl font-bold text-amber-300">Offline Literature</h2>
            <button onClick={onBack} className="text-xs text-slate-400 hover:text-white">Back</button>
          </div>
          <div>
            <label className="block text-xs text-slate-400 mb-1">Your Display Name</label>
            <input value={playerName} onChange={(e) => setPlayerName(e.target.value)} className="w-full px-3 py-2 rounded-xl bg-slate-800 border border-slate-700 text-white text-sm" />
          </div>
          <div className="grid grid-cols-2 gap-2">
            <button onClick={() => setMode('ai')} className={`py-2 rounded-xl text-sm font-semibold border ${mode === 'ai' ? 'bg-teal-600 border-teal-400 text-white' : 'bg-slate-800 border-slate-700 text-slate-300'}`}>vs AI Bots</button>
            <button onClick={() => setMode('pass')} className={`py-2 rounded-xl text-sm font-semibold border ${mode === 'pass' ? 'bg-teal-600 border-teal-400 text-white' : 'bg-slate-800 border-slate-700 text-slate-300'}`}>Pass &amp; Play</button>
          </div>
          <div className="grid grid-cols-2 gap-2">
            <button onClick={() => setSize(6)} className={`py-2 rounded-xl text-sm font-semibold border ${size === 6 ? 'bg-amber-600 border-amber-400 text-white' : 'bg-slate-800 border-slate-700 text-slate-300'}`}>6 Players (3v3)</button>
            <button onClick={() => setSize(8)} className={`py-2 rounded-xl text-sm font-semibold border ${size === 8 ? 'bg-amber-600 border-amber-400 text-white' : 'bg-slate-800 border-slate-700 text-slate-300'}`}>8 Players (4v4)</button>
          </div>
          {mode === 'ai' && (
            <div>
              <label className="block text-xs text-slate-400 mb-1">AI Difficulty</label>
              <div className="grid grid-cols-3 gap-2">
                {(['casual', 'smart', 'ruthless'] as const).map((lvl) => (
                  <button
                    key={lvl}
                    type="button"
                    onClick={() => setAiDifficulty(lvl)}
                    className={`py-2 rounded-xl text-xs font-bold capitalize border ${
                      aiDifficulty === lvl ? 'bg-purple-600 border-purple-400 text-white' : 'bg-slate-800 border-slate-700 text-slate-300'
                    }`}
                  >
                    {lvl}
                  </button>
                ))}
              </div>
            </div>
          )}
          <button onClick={startMatch} className="w-full py-3 rounded-xl font-bold bg-teal-600 hover:bg-teal-500 text-white">Deal Cards &amp; Start</button>
        </div>
      </div>
    );
  }

  const active = players[turnIdx];
  const viewer = mode === 'pass' ? players[viewIdx] : players[0];
  const { pointsA, pointsB, setsA, setsB, totalClaimed } = computeTeamScores(claimedSets);
  const matchOver = totalClaimed === 8 && !pending;
  const maxPointsWinner = pointsA > pointsB ? t(lang, 'teamGold') : pointsB > pointsA ? t(lang, 'teamCobalt') : 'Tie';
  const maxSuitesWinner = setsA > setsB ? t(lang, 'teamGold') : setsB > setsA ? t(lang, 'teamCobalt') : 'Tie';

  const canCall = Boolean(!pending && !matchOver && active && active.id === viewer?.id && !active.isAI);
  const rawSetKey = tableSetKey || selSet;
  const activeSetKey = rawSetKey && !claimedSets[rawSetKey] ? rawSetKey : null;
  const activeSetObj = activeSetKey ? ALL_SETS.find((s) => s.key === activeSetKey)! : null;
  const heldInActiveSet = activeSetKey ? (viewer?.hand.filter((c) => c.setKey === activeSetKey).map((c) => c.rank) ?? []) : [];
  const sortedTableCards = sortCards(tableCards);
  const viewerHandRows = groupCardsByHierarchy(viewer?.hand ?? []);
  const teamAPlayers = players.filter((p) => p.team === 'A');
  const teamBPlayers = players.filter((p) => p.team === 'B');
  const myTeam: 'A' | 'B' = viewer?.team || 'A';
  const oppTeam: 'A' | 'B' = myTeam === 'A' ? 'B' : 'A';
  const oppTargets = players.filter((p) => p.team === oppTeam);
  const mateTargets = players.filter((p) => p.team === myTeam && p.id !== viewer?.id);
  const callerPlayer = pending ? players[pending.callerIdx] : active;
  const targetPlayer = pending ? players[pending.targetIdx] : selTarget !== null ? players[selTarget] : undefined;

  const handleCallClick = () => {
    if (!selRank || selTarget === null || !activeSetObj) return;
    const target = players[selTarget];
    if (target.team === viewer?.team && getUserPreferences().confirmIntraCall) {
      const ok = window.confirm(
        `Call teammate ${target.name} for ${cardLabel(activeSetObj.suit, selRank)}? A wrong teammate call forfeits the entire set.`
      );
      if (!ok) return;
    }
    triggerCall(turnIdx, selTarget, activeSetObj.key, selRank);
  };

  return (
    <div className={`min-h-screen p-3 sm:p-5 mx-auto space-y-3 ${mobileView ? 'max-w-md' : 'max-w-7xl'}`}>
      <div className="flex flex-wrap items-center justify-between gap-2 bg-slate-900 border border-slate-800 rounded-2xl px-4 py-2.5">
        <div className="font-bold text-white text-sm sm:text-base">Literature ({mode === 'ai' ? 'vs AI' : 'Pass & Play'})</div>
        <div className="flex flex-wrap items-center gap-2">
          {mode === 'ai' && (
            <>
              <button onClick={() => setPaused((p) => !p)} className={`px-2.5 py-1 rounded-lg text-[11px] font-semibold ${paused ? 'bg-emerald-600 text-white' : 'bg-amber-500/20 text-amber-300 border border-amber-500/40'}`}>
                {paused ? 'Resume' : 'Pause'}
              </button>
              <select value={aiDifficulty} onChange={(e) => setAiDifficulty(e.target.value as AIDifficulty)} className="bg-slate-800 border border-slate-700 text-[11px] rounded-lg px-2 py-1 text-amber-200 capitalize">
                <option value="casual">Casual AI</option>
                <option value="smart">Smart AI</option>
                <option value="ruthless">Ruthless AI</option>
              </select>
              <select value={speedMs} onChange={(e) => setSpeedMs(Number(e.target.value))} className="bg-slate-800 border border-slate-700 text-[11px] rounded-lg px-2 py-1 text-slate-200">
                <option value={2200}>Slow</option>
                <option value={1500}>Normal</option>
                <option value={800}>Fast</option>
              </select>
            </>
          )}
          <button onClick={() => { const n = !muted; setMuted(n); sound.setMuted(n); }} className="px-2.5 py-1 rounded-lg text-[11px] font-semibold bg-slate-800 text-slate-200">{muted ? '🔇' : '🔊'}</button>
          <div className="flex bg-slate-800 rounded-lg p-0.5 border border-slate-700">
            <button onClick={() => setMobileView(false)} className={`px-2 py-0.5 rounded text-[11px] font-semibold ${!mobileView ? 'bg-teal-600 text-white' : 'text-slate-300'}`}>Desktop</button>
            <button onClick={() => setMobileView(true)} className={`px-2 py-0.5 rounded text-[11px] font-semibold ${mobileView ? 'bg-teal-600 text-white' : 'text-slate-300'}`}>Mobile</button>
          </div>
          <button onClick={onBack} className="px-2.5 py-1 rounded-lg text-[11px] font-semibold bg-slate-800 text-slate-300">Home</button>
        </div>
      </div>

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
          <button onClick={startMatch} className="px-5 py-2 rounded-xl font-bold text-xs bg-teal-600 hover:bg-teal-500 text-white">
            Play Again
          </button>
        </div>
      )}

      {/* Top Line Hand */}
      <div className="bg-slate-900 border border-slate-800 rounded-2xl p-3">
        <div className="flex justify-between items-center mb-2">
          <span className={`px-2 py-0.5 rounded-md border text-xs font-bold uppercase tracking-wider ${teamBadgeStyle(viewer?.team)}`}>
            {viewer?.name}&apos;s Hand ({viewer?.hand.length || 0} cards)
          </span>
          {mode === 'pass' && (
            <select value={viewIdx} onChange={(e) => setViewIdx(Number(e.target.value))} className="bg-slate-800 border border-slate-700 text-xs rounded-lg px-2 py-1 text-white">
              <optgroup label={t(lang, 'teamGold')}>
                {teamAPlayers.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
              </optgroup>
              <optgroup label={t(lang, 'teamCobalt')}>
                {teamBPlayers.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
              </optgroup>
            </select>
          )}
        </div>
        <div className="space-y-3">
          {viewerHandRows.map((row) => (
            <div key={row.type} className="mobile-hand flex flex-wrap items-center gap-y-2">
              {row.groups.map((grp, idx) => (
                <div key={grp.set.key} className="flex items-center">
                  {idx > 0 && <div className="w-3 sm:w-5 flex-shrink-0" aria-hidden="true" />}
                  <div className="flex gap-1.5">
                    {grp.cards.map((c, i) => {
                      const sm = getSuitMeta(c.suit);
                      return (
                        <div
                          key={`${c.suit}_${c.rank}_${i}`}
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
          <div className="felt-table rounded-2xl border border-teal-800/70 p-4 space-y-3">
            {/* Players Grouped by Team */}
            <div className={`grid gap-3 ${mobileView ? 'grid-cols-1' : 'grid-cols-1 sm:grid-cols-2'}`}>
              <div className="space-y-1.5">
                <div className="text-[11px] font-bold uppercase tracking-wider text-amber-400">{t(lang, 'teamGold')}</div>
                <div className="grid grid-cols-2 gap-1.5">
                  {teamAPlayers.map((p) => (
                    <div key={p.id} className={`rounded-xl border px-2.5 py-2 text-xs transition ${teamCardStyle('A', p.id === turnIdx)}`}>
                      <div className="font-bold truncate">{p.name}</div>
                      <div className="text-[10px] text-amber-200/70">{p.hand.length} cards</div>
                    </div>
                  ))}
                </div>
              </div>
              <div className="space-y-1.5">
                <div className="text-[11px] font-bold uppercase tracking-wider text-sky-400">{t(lang, 'teamCobalt')}</div>
                <div className="grid grid-cols-2 gap-1.5">
                  {teamBPlayers.map((p) => (
                    <div key={p.id} className={`rounded-xl border px-2.5 py-2 text-xs transition ${teamCardStyle('B', p.id === turnIdx)}`}>
                      <div className="font-bold truncate">{p.name}</div>
                      <div className="text-[10px] text-sky-200/70">{p.hand.length} cards</div>
                    </div>
                  ))}
                </div>
              </div>
            </div>

            {(pending || canCall) && !matchOver && (
              <div className="bg-slate-950/85 border border-slate-700 rounded-2xl p-4 text-center space-y-1.5">
                {callerPlayer && (
                  <div className={`inline-block px-3 py-1 rounded-lg border text-sm font-extrabold ${teamBadgeStyle(callerPlayer.team)}`}>
                    {callerPlayer.name}
                  </div>
                )}
                <div className="text-[11px] uppercase tracking-widest text-slate-400">Asks</div>
                {(pending || (selRank && activeSetObj)) && (
                  <div className={`mx-auto w-20 h-28 sm:w-24 sm:h-32 rounded-xl bg-white border-2 flex flex-col items-center justify-center relative overflow-hidden ${getSuitMeta(pending ? pending.suit : activeSetObj!.suit).color} ${pending?.status === 'collected' || pending?.status === 'tick' ? 'glow-green' : pending?.status === 'missed' || pending?.status === 'wrong_reveal' ? 'glow-red' : 'border-slate-300'}`}>
                    <span className="text-2xl sm:text-3xl font-extrabold leading-none">{pending ? pending.rank : selRank}</span>
                    <span className="text-3xl sm:text-4xl leading-none mt-1">{getSuitMeta(pending ? pending.suit : activeSetObj!.suit).symbol}</span>
                    {pending && pending.status !== 'awaiting_target' && (
                      <div className={`absolute inset-0 flex items-center justify-center font-extrabold uppercase ${pending.status === 'collected' ? 'bg-emerald-900/75 text-emerald-200 text-xs' : pending.status === 'missed' ? 'bg-rose-900/75 text-rose-200 text-xs' : pending.status === 'tick' ? 'bg-emerald-900/70 text-emerald-300 text-4xl' : 'bg-rose-900/70 text-rose-300 text-4xl'}`}>
                        {pending.status === 'collected' ? 'Collected' : pending.status === 'missed' ? 'Not Found' : pending.status === 'tick' ? '✓' : '✕'}
                      </div>
                    )}
                  </div>
                )}
                {targetPlayer && (
                  <>
                    <div className="text-[11px] uppercase tracking-widest text-slate-400">from</div>
                    <div className={`inline-block px-3 py-1 rounded-lg border text-sm font-extrabold ${teamBadgeStyle(targetPlayer.team)}`}>
                      {targetPlayer.name}
                    </div>
                  </>
                )}
                {pending?.status === 'awaiting_target' && !players[pending.targetIdx].isAI && (
                  <div>
                    <button onClick={() => resolvePending()} className="mt-2 px-4 py-2 rounded-xl font-bold text-xs bg-amber-500 hover:bg-amber-400 text-slate-950">
                      {pending.hasCard ? 'Surrender Card' : "I Don't Have It (Take Turn)"}
                    </button>
                  </div>
                )}
                {pending?.status === 'wrong_reveal' && (
                  <div className="mt-3 pt-3 border-t border-rose-500/40 text-left max-w-md mx-auto space-y-2">
                    <div className="text-xs font-bold text-rose-300 uppercase">Remaining Cards &amp; Actual Owners</div>
                    {pending.revealOwners?.map((ro, i) => (
                      <div key={i} className={`flex justify-between items-center border rounded-lg px-2.5 py-1.5 text-xs ${teamBadgeStyle(ro.ownerTeam)}`}>
                        <span className={`font-extrabold bg-white px-2.5 py-0.5 rounded text-sm sm:text-base ${getSuitMeta(ro.suit).color}`}>{ro.rank}{getSuitMeta(ro.suit).symbol}</span>
                        <span>Held by <strong className="font-extrabold">{ro.ownerName}</strong></span>
                      </div>
                    ))}
                    <button onClick={closeWrongReveal} className="w-full py-2 rounded-xl font-bold text-xs bg-rose-600 hover:bg-rose-500 text-white">Close &amp; Pass Turn</button>
                  </div>
                )}
              </div>
            )}

            {sortedTableCards.length > 0 && (
              <div className="bg-amber-500/10 border border-amber-400/40 rounded-xl p-3">
                <div className="text-xs font-bold text-amber-300 mb-2">Open Table Collection ({sortedTableCards.length}/6)</div>
                <div className="flex flex-wrap gap-2">
                  {sortedTableCards.map((c, i) => (
                    <div key={`${c.suit}_${c.rank}_${i}`} className={`anim-fly-table w-12 h-16 sm:w-14 sm:h-20 rounded-lg bg-white border border-amber-400 flex flex-col items-center justify-center ${getSuitMeta(c.suit).color}`}>
                      <span className="text-base sm:text-lg font-extrabold leading-none">{c.rank}</span>
                      <span className="text-xl sm:text-2xl leading-none mt-0.5">{getSuitMeta(c.suit).symbol}</span>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>

          <div className={`bg-slate-900 border border-slate-800 rounded-2xl p-4 space-y-3 ${!canCall ? 'opacity-50 pointer-events-none' : ''}`}>
            <div className="text-sm font-bold text-white">{matchOver ? 'Match Completed' : canCall ? <><span className={teamBadgeStyle(active.team).split(' ').pop()}>{active.name}</span>&apos;s Turn to Call</> : `Waiting on ${active?.name}...`}</div>
            <div className="grid grid-cols-4 gap-1.5 sm:gap-2">
              {ALL_SETS.map((s) => {
                const legal = tableSetKey ? tableSetKey === s.key : !claimedSets[s.key] && viewer?.hand.some((c) => c.setKey === s.key);
                return (
                  <button key={s.key} disabled={!legal} onClick={() => { setSelSet(s.key); setSelRank(null); }} className={`px-1.5 py-2.5 rounded-xl border font-semibold ${activeSetKey === s.key ? 'bg-teal-600 border-teal-400 text-white' : legal ? 'bg-slate-800 border-slate-700 text-slate-200' : 'bg-slate-900 border-slate-800 text-slate-600 opacity-50'}`}>
                    <div className="text-base sm:text-lg leading-none whitespace-nowrap">{s.shortSymbol.replace(' ', '')}</div>
                    <div className="text-[11px] sm:text-xs font-semibold mt-1 leading-tight">
                      {mobileView ? (s.type === 'major' ? 'Major' : 'Minor') : <><span className="sm:hidden">{s.type === 'major' ? 'Major' : 'Minor'}</span><span className="hidden sm:inline">{s.label}</span></>}
                    </div>
                  </button>
                );
              })}
            </div>
            {activeSetObj && (
              <div className={`grid gap-3 pt-2 border-t border-slate-800 ${mobileView ? 'grid-cols-1' : 'grid-cols-1 md:grid-cols-2'}`}>
                <div className="space-y-2">
                  <div className="text-[11px] text-slate-400">Callable Cards (Click one):</div>
                  <div className="flex flex-wrap gap-1.5">
                    {activeSetObj.ranks.filter((r) => !viewer?.hand.some((c) => c.setKey === activeSetObj.key && c.rank === r) && !tableCards.some((c) => c.setKey === activeSetObj.key && c.rank === r)).map((r) => (
                      <button
                        key={r}
                        onClick={() => setSelRank(r)}
                        className={`${largeCards ? 'px-4 py-3 text-lg sm:text-xl' : 'px-3.5 py-2.5 text-base sm:text-lg'} rounded-lg font-extrabold border ${selRank === r ? 'bg-teal-500 text-white border-teal-300' : `bg-white border-slate-300 ${getSuitMeta(activeSetObj.suit).color}`}`}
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
                        const lockedOut = Boolean(tableSetKey) || p.hand.length === 0;
                        return (
                          <button
                            key={p.id}
                            disabled={lockedOut}
                            onClick={() => setSelTarget(p.id)}
                            className={`px-3 py-1.5 rounded-lg text-xs font-bold border transition ${
                              lockedOut ? 'bg-slate-900 border-slate-800 text-slate-600 opacity-40' : teamCardStyle(oppTeam, selTarget === p.id)
                            }`}
                          >
                            {p.name} ({p.hand.length})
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
                        const lockedOut = p.hand.length === 0;
                        return (
                          <button
                            key={p.id}
                            disabled={lockedOut}
                            onClick={() => setSelTarget(p.id)}
                            className={`px-3 py-1.5 rounded-lg text-xs font-bold border transition ${
                              lockedOut ? 'bg-slate-900 border-slate-800 text-slate-600 opacity-40' : teamCardStyle(myTeam, selTarget === p.id)
                            }`}
                          >
                            {p.name} ({p.hand.length})
                          </button>
                        );
                      })}
                    </div>
                  </div>
                  <button disabled={!selRank || selTarget === null} onClick={handleCallClick} className="w-full py-2.5 rounded-xl font-bold text-sm bg-teal-600 hover:bg-teal-500 text-white disabled:bg-slate-800 disabled:text-slate-500">{t(lang, 'callBtn')}</button>
                </div>
              </div>
            )}
          </div>
        </div>

        <aside className={`${mobileView ? '' : 'lg:col-span-4'} bg-slate-900 border border-slate-800 rounded-2xl p-4 space-y-2 max-h-[540px] overflow-y-auto`}>
          <div className="text-sm font-bold text-white border-b border-slate-800 pb-2">{t(lang, 'liveMoveFeed')}</div>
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
