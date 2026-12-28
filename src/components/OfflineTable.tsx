import { useEffect, useRef, useState } from 'react';
import confetti from 'canvas-confetti';
import { Music } from 'lucide-react';
import {
  AIDifficulty,
  ALL_SETS,
  buildShuffledDeck,
  cardLabel,
  chooseIntelligentAIMove,
  computeTeamScores,
  getSuitMeta,
  groupCardsByHierarchy,
  parseCardTokens,
  sortCards,
} from '../lib/gameLogic';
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

type ReactionKind = 'nice_steal' | 'great_call' | 'thinking' | 'unlucky' | 'sharp_memory' | 'gg' | 'default';

function getReactionKind(text: string): ReactionKind {
  const l = (text || '').toLowerCase();
  if (l.includes('nice steal')) return 'nice_steal';
  if (l.includes('great call')) return 'great_call';
  if (l.includes('thinking')) return 'thinking';
  if (l.includes('unlucky')) return 'unlucky';
  if (l.includes('sharp memory')) return 'sharp_memory';
  if (l.includes('gg')) return 'gg';
  return 'default';
}

type TableThemeKey = 'midnight' | 'emerald' | 'burgundy' | 'navy';
type SoundMoodKey = 'royal' | 'arcade' | 'lounge';

const TABLE_THEME_CLASS: Record<TableThemeKey, string> = {
  midnight: 'bg-black border-slate-800',
  emerald: 'bg-gradient-to-b from-[#072a1e] via-[#062118] to-[#04150f] border-emerald-700/70',
  burgundy: 'bg-gradient-to-b from-[#2c0a14] via-[#1f070e] to-[#130408] border-rose-800/70',
  navy: 'bg-gradient-to-b from-[#08172f] via-[#061124] to-[#040a16] border-sky-800/70',
};

const CATCHPHRASE_OPTIONS = ['', 'Yoink!', 'I knew it!', 'Plot twist!', 'Too easy!', 'Mind reader!', 'Oops!'];

function playSuspenseDrumSound(isMuted: boolean, volumeScale = 0.8, mood: SoundMoodKey = 'royal') {
  if (isMuted || volumeScale <= 0 || typeof window === 'undefined') return;
  try {
    const AudioCtx = window.AudioContext || (window as any).webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    const now = ctx.currentTime;
    const wave: OscillatorType = mood === 'arcade' ? 'square' : mood === 'lounge' ? 'sine' : 'triangle';
    [0, 0.22, 0.44, 0.66].forEach((offset, i) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = wave;
      osc.frequency.setValueAtTime(110 + i * 28, now + offset);
      gain.gain.setValueAtTime(0.0001, now + offset);
      gain.gain.linearRampToValueAtTime(0.07 * volumeScale, now + offset + 0.015);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + offset + 0.16);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(now + offset);
      osc.stop(now + offset + 0.18);
    });
    window.setTimeout(() => ctx.close().catch(() => {}), 1000);
  } catch {
    // ignore Web Audio errors
  }
}

function playReactionSound(kind: ReactionKind, isMuted: boolean, volumeScale = 0.85) {
  if (isMuted || volumeScale <= 0 || typeof window === 'undefined') return;
  try {
    const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    if (ctx.state === 'suspended') ctx.resume().catch(() => {});
    const now = ctx.currentTime;

    const makeNoiseBuffer = (seconds: number) => {
      const len = Math.max(1, Math.floor(ctx.sampleRate * seconds));
      const buf = ctx.createBuffer(1, len, ctx.sampleRate);
      const data = buf.getChannelData(0);
      for (let i = 0; i < len; i++) data[i] = Math.random() * 2 - 1;
      return buf;
    };

    const playTone = (
      freqStart: number,
      freqEnd: number,
      startOffset: number,
      duration: number,
      type: OscillatorType = 'sine',
      volume = 0.16
    ) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = type;
      osc.frequency.setValueAtTime(freqStart, now + startOffset);
      if (freqEnd !== freqStart) {
        osc.frequency.exponentialRampToValueAtTime(Math.max(40, freqEnd), now + startOffset + duration);
      }
      gain.gain.setValueAtTime(0.0001, now + startOffset);
      gain.gain.linearRampToValueAtTime(volume * volumeScale, now + startOffset + 0.015);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + startOffset + duration);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(now + startOffset);
      osc.stop(now + startOffset + duration + 0.02);
    };

    if (kind === 'nice_steal') {
      const noiseBuf = makeNoiseBuffer(0.09);
      [0, 0.21, 0.42, 0.63, 0.86, 1.08, 1.3].forEach((offset, idx) => {
        const start = now + offset + (idx === 0 ? 0 : (Math.random() - 0.5) * 0.012);
        [0, 0.008].forEach((layerOffset, layerIdx) => {
          const srcNode = ctx.createBufferSource();
          srcNode.buffer = noiseBuf;
          const filter = ctx.createBiquadFilter();
          filter.type = 'bandpass';
          filter.frequency.value = 1150 + Math.random() * 650;
          filter.Q.value = layerIdx === 0 ? 1.4 : 2.2;
          const gain = ctx.createGain();
          const peak = (layerIdx === 0 ? 0.34 : 0.16) * volumeScale * (idx === 6 ? 0.72 : 1);
          gain.gain.setValueAtTime(0.0001, start + layerOffset);
          gain.gain.linearRampToValueAtTime(peak, start + layerOffset + 0.004);
          gain.gain.exponentialRampToValueAtTime(0.0001, start + layerOffset + 0.085);
          srcNode.connect(filter);
          filter.connect(gain);
          gain.connect(ctx.destination);
          srcNode.start(start + layerOffset);
          srcNode.stop(start + layerOffset + 0.09);
        });
      });
    } else if (kind === 'great_call') {
      const whooshBuf = makeNoiseBuffer(0.95);
      const whoosh = ctx.createBufferSource();
      whoosh.buffer = whooshBuf;
      const wFilter = ctx.createBiquadFilter();
      wFilter.type = 'bandpass';
      wFilter.frequency.setValueAtTime(220, now);
      wFilter.frequency.exponentialRampToValueAtTime(1250, now + 0.32);
      wFilter.frequency.exponentialRampToValueAtTime(360, now + 0.92);
      wFilter.Q.value = 1.2;
      const wGain = ctx.createGain();
      wGain.gain.setValueAtTime(0.0001, now);
      wGain.gain.linearRampToValueAtTime(0.32 * volumeScale, now + 0.12);
      wGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.95);
      whoosh.connect(wFilter);
      wFilter.connect(wGain);
      wGain.connect(ctx.destination);
      whoosh.start(now);
      whoosh.stop(now + 0.96);

      const crackleBuf = makeNoiseBuffer(0.04);
      [0.25, 0.39, 0.52, 0.68, 0.85, 1.02, 1.22, 1.44].forEach((offset) => {
        const c = ctx.createBufferSource();
        c.buffer = crackleBuf;
        const f = ctx.createBiquadFilter();
        f.type = 'highpass';
        f.frequency.value = 1800 + Math.random() * 1400;
        const g = ctx.createGain();
        g.gain.setValueAtTime((0.14 + Math.random() * 0.08) * volumeScale, now + offset);
        g.gain.exponentialRampToValueAtTime(0.0001, now + offset + 0.035);
        c.connect(f);
        f.connect(g);
        g.connect(ctx.destination);
        c.start(now + offset);
        c.stop(now + offset + 0.04);
      });
    } else if (kind === 'thinking') {
      playTone(392, 415, 0.0, 0.18, 'sine', 0.14);
      playTone(440, 466, 0.22, 0.2, 'sine', 0.14);
      playTone(523.25, 587.33, 0.46, 0.34, 'triangle', 0.12);
      playTone(659.25, 659.25, 0.92, 0.22, 'sine', 0.08);
    } else if (kind === 'unlucky') {
      playTone(330, 293.66, 0.0, 0.34, 'triangle', 0.16);
      playTone(277.18, 220, 0.36, 0.46, 'triangle', 0.17);
      [0.98, 1.14, 1.3, 1.48, 1.66].forEach((offset, i) => {
        playTone(480 + (i % 2 === 0 ? 60 : 0), 620 + (i % 2 === 0 ? 80 : 20), offset, 0.11, 'sine', 0.14);
      });
    } else if (kind === 'sharp_memory') {
      const dartBuf = makeNoiseBuffer(0.22);
      const dart = ctx.createBufferSource();
      dart.buffer = dartBuf;
      const df = ctx.createBiquadFilter();
      df.type = 'bandpass';
      df.frequency.setValueAtTime(1600, now);
      df.frequency.exponentialRampToValueAtTime(420, now + 0.2);
      const dg = ctx.createGain();
      dg.gain.setValueAtTime(0.0001, now);
      dg.gain.linearRampToValueAtTime(0.22 * volumeScale, now + 0.06);
      dg.gain.exponentialRampToValueAtTime(0.0001, now + 0.22);
      dart.connect(df);
      df.connect(dg);
      dg.connect(ctx.destination);
      dart.start(now);
      dart.stop(now + 0.22);
      playTone(150, 55, 0.22, 0.12, 'triangle', 0.28);
      playTone(1046.5, 1046.5, 0.25, 0.55, 'sine', 0.14);
      playTone(1567.98, 1567.98, 0.32, 0.55, 'sine', 0.11);
    } else if (kind === 'gg') {
      const chord: Array<[number, number, number]> = [
        [523.25, 0.0, 0.22],
        [659.25, 0.14, 0.22],
        [783.99, 0.28, 0.24],
        [1046.5, 0.44, 0.72],
        [1318.5, 0.62, 0.62],
        [1567.98, 0.8, 0.65],
      ];
      chord.forEach(([freq, offset, dur]) => {
        playTone(freq, freq, offset, dur, 'triangle', 0.14);
        playTone(freq * 2, freq * 2, offset + 0.04, dur * 0.7, 'sine', 0.05);
      });
    } else {
      playTone(587.33, 659.25, 0, 0.16, 'sine', 0.12);
    }

    window.setTimeout(() => ctx.close().catch(() => {}), 2600);
  } catch {
    // ignore Web Audio errors
  }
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

const teamBadgeStyle = (team?: 'A' | 'B') =>
  team === 'A'
    ? 'bg-amber-500/20 border-amber-500/40 text-amber-300'
    : 'bg-sky-500/20 border-sky-500/40 text-sky-300';

const SUIT_ORDER = ['hearts', 'spades', 'diamonds', 'clubs'] as const;



type FeedMode = 'off' | 'moves' | 'trainer' | 'baby';

const BABY_SUIT_ORDER: Array<{ suit: string; type: 'minor' | 'major'; heading: string; ranks: string[] }> = [
  { suit: 'hearts',   type: 'minor', heading: 'HEARTS - MINOR',  ranks: ['2', '3', '4', '5', '6', '7'] },
  { suit: 'hearts',   type: 'major', heading: 'HEARTS - MAJOR',  ranks: ['9', '10', 'J', 'Q', 'K', 'A'] },
  { suit: 'spades',   type: 'minor', heading: 'SPADE - MINOR',   ranks: ['2', '3', '4', '5', '6', '7'] },
  { suit: 'spades',   type: 'major', heading: 'SPADE - MAJOR',   ranks: ['9', '10', 'J', 'Q', 'K', 'A'] },
  { suit: 'diamonds', type: 'minor', heading: 'DIAMOND - MINOR', ranks: ['2', '3', '4', '5', '6', '7'] },
  { suit: 'diamonds', type: 'major', heading: 'DIAMOND - MAJOR', ranks: ['9', '10', 'J', 'Q', 'K', 'A'] },
  { suit: 'clubs',    type: 'minor', heading: 'CLOVER - MINOR',  ranks: ['2', '3', '4', '5', '6', '7'] },
  { suit: 'clubs',    type: 'major', heading: 'CLOVER - MAJOR',  ranks: ['9', '10', 'J', 'Q', 'K', 'A'] },
];

const SYMBOL_TO_SUIT: Record<string, string> = {
  '♥': 'hearts',
  '♠': 'spades',
  '♦': 'diamonds',
  '♣': 'clubs',
};

function matchesMoveSuiteFilter(text: string, setKey: string): boolean {
  if (setKey === 'all') return true;
  const s = ALL_SETS.find((x) => x.key === setKey);
  if (!s) return true;
  if (text.includes(s.label)) return true;
  const targetSym = getSuitMeta(s.suit).symbol;
  const re = /(10|[2-79JQKA])([♥♠♦♣])/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(text)) !== null) {
    const rank = m[1].toUpperCase();
    const sym = m[2];
    if (sym !== targetSym) continue;
    const tier = MAJOR_RANK_SET.has(rank) ? 'major' : 'minor';
    if (tier === s.type) return true;
  }
  return false;
}

interface TrainerPlayerNote {
  name: string;
  holds: Set<string>;
  hasSuites: Set<string>;
  notHas: Set<string>;
}

function computeTrainerHintsFromFeed(feedTexts: string[], playerNames: string[]): TrainerPlayerNote[] {
  const byName = new Map<string, TrainerPlayerNote>();
  const ensure = (n: string): TrainerPlayerNote | null => {
    const clean = n.trim();
    if (!clean) return null;
    if (!byName.has(clean)) {
      byName.set(clean, { name: clean, holds: new Set(), hasSuites: new Set(), notHas: new Set() });
    }
    return byName.get(clean)!;
  };
  playerNames.forEach((n) => ensure(n));

  const ordered = [...feedTexts].reverse();
  for (const raw of ordered) {
    const text = raw.trim();

    for (const s of ALL_SETS) {
      if (text.includes(s.label) && /(completed|claimed|forfeited)/i.test(text)) {
        const sym = getSuitMeta(s.suit).symbol;
        const shortTag = `${sym}${s.type === 'major' ? 'M' : 'm'}`;
        byName.forEach((note) => {
          note.hasSuites.delete(shortTag);
          Array.from(note.holds).forEach((card) => {
            const m = /^(10|[2-79JQKA])([♥♠♦♣])$/.exec(card);
            if (!m) return;
            const tier = MAJOR_RANK_SET.has(m[1]) ? 'major' : 'minor';
            if (m[2] === sym && tier === s.type) note.holds.delete(card);
          });
        });
      }
    }

    const askMatch = text.match(/^(.+?)\s+asks\s+(.+?)\s+for\s+(10|[2-79JQKA])([♥♠♦♣])/);
    if (askMatch) {
      const caller = ensure(askMatch[1]);
      const card = `${askMatch[3]}${askMatch[4]}`;
      const tier = MAJOR_RANK_SET.has(askMatch[3]) ? 'M' : 'm';
      if (caller) {
        caller.hasSuites.add(`${askMatch[4]}${tier}`);
        caller.notHas.add(card);
        caller.holds.delete(card);
      }
      continue;
    }

    const gaveMatch = text.match(/^(?:✅\s*)?(.+?)\s+(?:gave|handed over)\s+(10|[2-79JQKA])([♥♠♦♣])\s+to\s+(.+?)\.?$/i);
    if (gaveMatch) {
      const giver = ensure(gaveMatch[1]);
      const card = `${gaveMatch[2]}${gaveMatch[3]}`;
      const taker = ensure(gaveMatch[4]);
      if (taker) {
        taker.holds.add(card);
        taker.notHas.delete(card);
      }
      if (giver) {
        giver.holds.delete(card);
        giver.notHas.add(card);
      }
      continue;
    }

    const missMatch = text.match(/(?:❌\s*|Wrong teammate call!\s*)?(.+?)\s+(?:does not have|didn't have)\s+(10|[2-79JQKA])([♥♠♦♣])/);
    if (missMatch) {
      const target = ensure(missMatch[1]);
      const card = `${missMatch[2]}${missMatch[3]}`;
      if (target) {
        target.holds.delete(card);
        target.notHas.add(card);
      }
    }
  }

  return Array.from(byName.values()).filter(
    (n) => n.holds.size > 0 || n.hasSuites.size > 0 || n.notHas.size > 0
  );
}

interface BabyPlayerCol {
  name: string;
  team: 'A' | 'B';
  count: number;
  isMe: boolean;
}

function renderBabyFeedMatrix(
  feedTexts: string[],
  cols: BabyPlayerCol[],
  myCards: Set<string>,
  claimedSetMap: Record<string, string>,
  collapsed: Record<string, boolean>,
  onToggle: (key: string) => void,
  onSetAll: (nextCollapsed: boolean) => void,
  teamAName: string,
  teamBName: string
) {
  const hints = computeTrainerHintsFromFeed(feedTexts, cols.map((c) => c.name));
  const hintMap = new Map(hints.map((h) => [h.name, h]));
  const goldCols = cols.filter((c) => c.team === 'A');
  const cobaltCols = cols.filter((c) => c.team === 'B');
  const orderedCols = [...goldCols, ...cobaltCols];

  return (
    <div className="space-y-1.5">
      <div className="flex flex-wrap items-center justify-between gap-1 bg-amber-500/10 border border-amber-400/35 rounded-lg px-2 py-1">
        <span className="text-[10px] font-bold text-amber-200">Baby Mode · ✓ Confirmed · ? Likely · ✕ No</span>
        <div className="flex gap-1">
          <button
            type="button"
            onClick={() => onSetAll(false)}
            className="px-1.5 py-0.5 rounded text-[9px] font-bold bg-slate-800 hover:bg-slate-700 text-teal-200 border border-slate-700"
          >
            Expand All
          </button>
          <button
            type="button"
            onClick={() => onSetAll(true)}
            className="px-1.5 py-0.5 rounded text-[9px] font-bold bg-slate-800 hover:bg-slate-700 text-slate-300 border border-slate-700"
          >
            Collapse All
          </button>
        </div>
      </div>

      <div className="overflow-x-auto rounded-xl border border-slate-700/80 bg-[#050912]">
        <table className="w-full text-[9px] border-collapse">
          <thead>
            <tr>
              <th className="sticky left-0 z-10 bg-slate-900 border-b border-r border-slate-700 px-1.5 py-1 text-left text-slate-400 font-bold" rowSpan={2}>
                CARD
              </th>
              <th
                colSpan={Math.max(1, goldCols.length)}
                className="bg-amber-500/15 border-b border-r border-slate-700 px-1 py-0.5 text-center text-amber-300 font-extrabold uppercase tracking-wide"
              >
                {teamAName}
              </th>
              <th
                colSpan={Math.max(1, cobaltCols.length)}
                className="bg-sky-500/15 border-b border-slate-700 px-1 py-0.5 text-center text-sky-300 font-extrabold uppercase tracking-wide"
              >
                {teamBName}
              </th>
            </tr>
            <tr>
              {orderedCols.map((p, idx) => (
                <th
                  key={p.name + idx}
                  className={`border-b border-r border-slate-800 px-1 py-1 text-center font-bold whitespace-nowrap ${
                    p.team === 'A' ? 'text-amber-200 bg-amber-500/5' : 'text-sky-200 bg-sky-500/5'
                  } ${p.count === 0 ? 'opacity-40 line-through' : ''}`}
                  title={`${p.name} (${p.count} cards)`}
                >
                  <div>{p.isMe ? 'YOU' : p.name.replace(/\s*\(AI\)\s*$/i, '').slice(0, 7)}</div>
                  <div className="text-[8px] font-semibold opacity-80">{p.count}</div>
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {BABY_SUIT_ORDER.map((group) => {
              const setObj = ALL_SETS.find((s) => s.suit === group.suit && s.type === group.type);
              const setKey = setObj?.key || `${group.suit}_${group.type}`;
              const claimedBy = claimedSetMap[setKey];
              const isCollapsed = Boolean(collapsed[setKey] ?? Boolean(claimedBy));
              const sym = getSuitMeta(group.suit).symbol;
              const shortTag = `${sym}${group.type === 'major' ? 'M' : 'm'}`;
              const isRed = group.suit === 'hearts' || group.suit === 'diamonds';
              const confirmedInSet = group.ranks.filter((rk) => {
                const card = `${rk}${sym}`;
                if (myCards.has(card)) return true;
                return orderedCols.some((p) => hintMap.get(p.name)?.holds.has(card));
              }).length;

              return (
                <>
                  <tr
                    key={`hdr_${setKey}`}
                    onClick={() => onToggle(setKey)}
                    className={`cursor-pointer select-none border-t border-slate-700/80 ${
                      claimedBy
                        ? 'bg-emerald-950/50 text-emerald-300'
                        : group.type === 'major'
                          ? 'bg-rose-950/35 text-rose-200'
                          : 'bg-sky-950/35 text-sky-200'
                    }`}
                  >
                    <td colSpan={1 + orderedCols.length} className="px-2 py-1 font-extrabold tracking-wide">
                      <span className="inline-flex items-center justify-between w-full gap-1">
                        <span>{isCollapsed ? '▸' : '▾'} {group.heading}</span>
                        <span className="text-[8px] font-bold opacity-85">
                          {claimedBy ? 'CLAIMED' : `${confirmedInSet}/6 ✓`}
                        </span>
                      </span>
                    </td>
                  </tr>
                  {!isCollapsed &&
                    group.ranks.map((rk) => {
                      const card = `${rk}${sym}`;
                      return (
                        <tr key={`row_${setKey}_${rk}`} className="border-t border-slate-800/70 hover:bg-slate-800/40">
                          <td className={`sticky left-0 z-10 bg-[#081020] border-r border-slate-800 px-1.5 py-0.5 font-extrabold whitespace-nowrap ${isRed ? 'text-rose-400' : 'text-slate-100'}`}>
                            {rk}{sym}
                          </td>
                          {orderedCols.map((p, idx) => {
                            const note = hintMap.get(p.name);
                            const hasIt = (p.isMe && myCards.has(card)) || Boolean(note?.holds.has(card));
                            const provenNot =
                              p.count === 0 ||
                              (p.isMe && !myCards.has(card)) ||
                              Boolean(note?.notHas.has(card)) ||
                              (!hasIt && orderedCols.some((op) => (op.isMe && myCards.has(card)) || Boolean(hintMap.get(op.name)?.holds.has(card))));
                            const likely = !hasIt && !provenNot && Boolean(note?.hasSuites.has(shortTag));
                            return (
                              <td
                                key={`${card}_${idx}`}
                                className="border-r border-slate-800/60 px-1 py-0.5 text-center font-extrabold"
                              >
                                {hasIt ? (
                                  <span className="text-emerald-400">✓</span>
                                ) : provenNot ? (
                                  <span className="text-rose-500/80">✕</span>
                                ) : likely ? (
                                  <span className="text-amber-400">?</span>
                                ) : (
                                  <span className="text-slate-700">·</span>
                                )}
                              </td>
                            );
                          })}
                        </tr>
                      );
                    })}
                </>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
}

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
  const [sfxVolume, setSfxVolume] = useState(() => {
    try {
      const saved = Number(localStorage.getItem('lit_sfx_volume'));
      return Number.isFinite(saved) && saved >= 0 && saved <= 100 ? saved : 85;
    } catch {
      return 85;
    }
  });
  const [mobileView, setMobileView] = useState(() => window.innerWidth < 1024);
  const [centerReaction, setCenterReaction] = useState<{ id: number; sender: string; text: string } | null>(null);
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

  const [autoFocusTable, setAutoFocusTable] = useState(() => {
    try {
      const saved = localStorage.getItem('lit_autofocus_table');
      return saved === null ? true : saved === 'true';
    } catch {
      return true;
    }
  });
  const [tableFocusPulse, setTableFocusPulse] = useState(false);
  const [quickPickerSlot, setQuickPickerSlot] = useState<'suite' | 'rank' | 'player' | null>(null);
  const [pendingIntraConfirm, setPendingIntraConfirm] = useState<{ targetIdx: number; targetName: string; setKey: string; suit: string; rank: string } | null>(null);
  const [tableTheme, setTableTheme] = useState<TableThemeKey>(() => {
    try {
      const v = localStorage.getItem('lit_table_theme') as TableThemeKey;
      return v === 'emerald' || v === 'burgundy' || v === 'navy' ? v : 'midnight';
    } catch { return 'midnight'; }
  });
  const [soundMood, setSoundMood] = useState<SoundMoodKey>(() => {
    try {
      const v = localStorage.getItem('lit_sound_mood') as SoundMoodKey;
      return v === 'arcade' || v === 'lounge' ? v : 'royal';
    } catch { return 'royal'; }
  });
  const [catchphrase, setCatchphrase] = useState<string>(() => {
    try { return localStorage.getItem('lit_catchphrase') || ''; } catch { return ''; }
  });
  const [moveSuiteFilter, setMoveSuiteFilter] = useState<string>('all');
  const [memoryHelperEnabled, setMemoryHelperEnabled] = useState(false);
  const [feedMode, setFeedMode] = useState<FeedMode>('moves');
  const [collapsedBabySets, setCollapsedBabySets] = useState<Record<string, boolean>>({});
  const [customTeamNameA, setCustomTeamNameA] = useState('Team Gold');
  const [customTeamNameB, setCustomTeamNameB] = useState('Team Cobalt');
  const [editingTeamNames, setEditingTeamNames] = useState(false);
  const [lastStolenSetKey, setLastStolenSetKey] = useState<string | null>(null);
  const [stealStreakIdx, setStealStreakIdx] = useState<number | null>(null);
  const [stealStreakCount, setStealStreakCount] = useState(0);
  const [streakBanner, setStreakBanner] = useState<{ id: number; text: string } | null>(null);
  const [catchphraseBanner, setCatchphraseBanner] = useState<{ id: number; sender: string; text: string } | null>(null);
  const [suspenseActive, setSuspenseActive] = useState(false);

  const timerRef = useRef(null as number | null);
  const stopDealRef = useRef(null as (() => void) | null);
  const mutedRef = useRef(prefs.soundMuted);
  const sfxVolumeRef = useRef(85);
  const autoFocusRef = useRef(true);
  const mobileViewRef = useRef(false);
  const tableSectionRef = useRef(null as HTMLElement | null);
  const feedScrollPauseUntilRef = useRef(0);
  const focusPulseTimerRef = useRef(null as number | null);
  const soundMoodRef = useRef('royal' as SoundMoodKey);
  const lastScoredPendingRef = useRef('');
  const suspenseTimerRef = useRef(null as number | null);
  const streakTimerRef = useRef(null as number | null);
  const catchphraseTimerRef = useRef(null as number | null);
  const wakeLockRef = useRef(null as any);
  const victoryConfettiRef = useRef(false);

  useEffect(() => {
    mutedRef.current = muted;
  }, [muted]);

  useEffect(() => {
    sfxVolumeRef.current = sfxVolume;
    try {
      localStorage.setItem('lit_sfx_volume', String(sfxVolume));
    } catch {
      // ignore storage errors
    }
    sound.setMuted(muted || sfxVolume === 0);
  }, [sfxVolume, muted]);

  useEffect(() => {
    autoFocusRef.current = autoFocusTable;
    try {
      localStorage.setItem('lit_autofocus_table', String(autoFocusTable));
    } catch {
      // ignore storage errors
    }
  }, [autoFocusTable]);

  useEffect(() => {
    mobileViewRef.current = mobileView;
  }, [mobileView]);

  useEffect(() => {
    try { localStorage.setItem('lit_table_theme', tableTheme); } catch {}
  }, [tableTheme]);

  useEffect(() => {
    soundMoodRef.current = soundMood;
    try { localStorage.setItem('lit_sound_mood', soundMood); } catch {}
  }, [soundMood]);

  useEffect(() => {
    try { localStorage.setItem('lit_catchphrase', catchphrase); } catch {}
  }, [catchphrase]);

  useEffect(() => {
    if (selTarget === null) return;
    const tp = players[selTarget];
    const currentViewer = mode === 'ai' ? players[0] : players[viewIdx];
    const localOppTeam: 'A' | 'B' | null = currentViewer?.team === 'A' ? 'B' : currentViewer?.team === 'B' ? 'A' : null;
    if (!tp || tp.hand.length <= 0 || (localOppTeam && tp.team === localOppTeam && Boolean(tableSetKey))) {
      setSelTarget(null);
    }
  }, [selTarget, players, tableSetKey, mode, viewIdx]);

  useEffect(() => {
    if (!pending) return;
    if (pending.status === 'awaiting_target' && (pending.isIntra || tableCards.length >= 4)) {
      setSuspenseActive(true);
      playSuspenseDrumSound(mutedRef.current, sfxVolumeRef.current / 100, soundMoodRef.current);
      if (suspenseTimerRef.current) window.clearTimeout(suspenseTimerRef.current);
      suspenseTimerRef.current = window.setTimeout(() => setSuspenseActive(false), 1000);
    }
    const key = `${pending.callerIdx}-${pending.targetIdx}-${pending.setKey}-${pending.rank}-${pending.status}`;
    if ((pending.status === 'collected' || pending.status === 'missed' || pending.status === 'wrong_reveal') && lastScoredPendingRef.current !== key) {
      lastScoredPendingRef.current = key;
      if (pending.status === 'collected') {
        setLastStolenSetKey(pending.setKey);
        const nextC = stealStreakIdx === pending.callerIdx ? stealStreakCount + 1 : 1;
        setStealStreakIdx(pending.callerIdx);
        setStealStreakCount(nextC);
        if (nextC >= 3) {
          const cn = players[pending.callerIdx]?.name || 'Player';
          setStreakBanner({ id: Date.now(), text: `🔥 ${cn} is on a ${nextC}-steal streak!` });
          if (streakTimerRef.current) window.clearTimeout(streakTimerRef.current);
          streakTimerRef.current = window.setTimeout(() => setStreakBanner(null), 2600);
        }
        if (catchphrase && !players[pending.callerIdx]?.isAI) {
          const sn = players[pending.callerIdx]?.name || 'Player';
          setCatchphraseBanner({ id: Date.now(), sender: sn, text: catchphrase });
          if (catchphraseTimerRef.current) window.clearTimeout(catchphraseTimerRef.current);
          catchphraseTimerRef.current = window.setTimeout(() => setCatchphraseBanner(null), 2400);
        }
      } else {
        setStealStreakIdx(null);
        setStealStreakCount(0);
      }
    }
  }, [pending]);

  const focusLiteratureTable = () => {
    try {
      if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
        navigator.vibrate(35);
      }
    } catch {
      // ignore vibrate errors
    }
    if (!autoFocusRef.current) return;
    const isNarrow = mobileViewRef.current || (typeof window !== 'undefined' && window.innerWidth < 1024);
    if (isNarrow) {
      if (Date.now() < feedScrollPauseUntilRef.current) return;
      tableSectionRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' });
    } else {
      setTableFocusPulse(false);
      if (focusPulseTimerRef.current) window.clearTimeout(focusPulseTimerRef.current);
      window.requestAnimationFrame(() => {
        setTableFocusPulse(true);
        focusPulseTimerRef.current = window.setTimeout(() => setTableFocusPulse(false), 1100);
      });
    }
  };

  useEffect(() => {
    const handleResize = () => setMobileView(window.innerWidth < 1024);
    window.addEventListener('resize', handleResize);
    return () => window.removeEventListener('resize', handleResize);
  }, []);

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

  const showReaction = (sender: string, text: string) => {
    const id = Date.now() + Math.random();
    const kind = getReactionKind(text);
    setCenterReaction({ id, sender, text });
    playReactionSound(kind, mutedRef.current, sfxVolumeRef.current / 100);
    window.setTimeout(() => {
      setCenterReaction((cur) => (cur?.id === id ? null : cur));
    }, kind === 'unlucky' || kind === 'gg' ? 2700 : 2400);
  };

  const addLog = (text: string, tone = 'neutral') => {
    setMoves((prev) => [{ id: Date.now() + Math.random(), text, tone }, ...prev]);
  };

  const startMatch = (shuffleTeams = false) => {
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
    if (shuffleTeams) {
      const teams: Array<'A' | 'B'> = pList.map((_, idx) => (idx % 2 === 0 ? 'A' : 'B'));
      for (let i = teams.length - 1; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1));
        const tmp = teams[i];
        teams[i] = teams[j];
        teams[j] = tmp;
      }
      pList.forEach((p, idx) => { p.team = teams[idx]; });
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
    setSelSet(null);
    setSelRank(null);
    setSelTarget(null);
    victoryConfettiRef.current = false;
    setStarted(true);
    sound.dealBurst(size * 2);
    stopDealRef.current = spawnDealAnimation(size);
    addLog(
      shuffleTeams
        ? `Shuffled teams! Cards dealt to ${size} players. Waiting for ${pList[0].name} to call.`
        : `Cards dealt to ${size} players. Waiting for ${pList[0].name} to call.`,
      'info'
    );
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

    return () => {
      if (timerRef.current) clearTimeout(timerRef.current);
    };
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
          const teamColors =
            caller.team === 'B'
              ? ['#38bdf8', '#0284c7', '#e0f2fe', '#ffffff']
              : ['#fbbf24', '#d97706', '#fef3c7', '#ffffff'];
          confetti({ particleCount: 100, spread: 75, origin: { y: 0.6 }, colors: teamColors });
          setClaimedSets((prev) => ({ ...prev, [pc.setKey]: caller.team }));
          setPending({ ...pc, status: 'tick' });
          addLog(`🎉 ${caller.name}'s team completed ${setObj.label} (+${setObj.points} pts)!`, 'success');
          setTimeout(() => {
            setTableCards([]);
            setTableSetKey(null);
            setPending(null);
            const callerAfter = players.find((p) => p.id === caller.id);
            const callerCardsLeft = callerAfter
              ? callerAfter.hand.filter((c) => c.setKey !== pc.setKey).length
              : 0;
            if (callerCardsLeft === 0 && caller.isAI) {
              const nextMate =
                players.find((p) => p.team === caller.team && p.id !== caller.id && p.hand.length > 0) ||
                players.find((p) => p.id !== caller.id && p.hand.length > 0);
              if (nextMate) {
                setTurnIdx(nextMate.id);
                if (mode === 'pass') setViewIdx(nextMate.id);
                addLog(`${caller.name} has no cards left — turn passed to ${nextMate.name}.`, 'info');
              }
            }
          }, 2500);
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
      setTimeout(() => {
        setPending(null);
        setTurnIdx(target.id);
        if (mode === 'pass') setViewIdx(target.id);
      }, 2600);
    }
  };

  const closeWrongReveal = (chosenPlayerId?: number) => {
    if (!pending) return;
    const caller = players[pending.callerIdx];
    const oppTeam: 'A' | 'B' = caller.team === 'A' ? 'B' : 'A';
    const remainingPlayers = players.map((p) => ({
      ...p,
      hand: p.hand.filter((c) => c.setKey !== pending.setKey),
    }));
    setPlayers(remainingPlayers);
    setClaimedSets((prev) => ({ ...prev, [pending.setKey]: oppTeam }));
    setTableCards([]);
    setTableSetKey(null);
    setPending(null);
    sound.joyfulTrumpet();
    const chosen = typeof chosenPlayerId === 'number'
      ? remainingPlayers.find((p) => p.id === chosenPlayerId && p.hand.length > 0)
      : undefined;
    const nextOpp =
      chosen ||
      remainingPlayers.find((p) => p.team === oppTeam && p.hand.length > 0) ||
      remainingPlayers.find((p) => p.hand.length > 0) ||
      remainingPlayers.find((p) => p.team === oppTeam);
    if (nextOpp) {
      setTurnIdx(nextOpp.id);
      if (mode === 'pass') setViewIdx(nextOpp.id);
      if (chosen) addLog(`Turn passed to ${nextOpp.name}.`, 'info');
    }
  };

  // Auto-claim any unclaimed suite when a single player holds all 6 cards in hand
  useEffect(() => {
    if (!started || pending || tableSetKey) return;
    for (const p of players) {
      for (const s of ALL_SETS) {
        if (claimedSets[s.key]) continue;
        const held = p.hand.filter((c) => c.setKey === s.key);
        if (held.length === 6) {
          sound.victory();
          const teamColors =
            p.team === 'B'
              ? ['#38bdf8', '#0284c7', '#e0f2fe', '#ffffff']
              : ['#fbbf24', '#d97706', '#fef3c7', '#ffffff'];
          confetti({ particleCount: 100, spread: 75, origin: { y: 0.6 }, colors: teamColors });
          setPlayers((prev) => prev.map((pl) => ({ ...pl, hand: pl.hand.filter((c) => c.setKey !== s.key) })));
          setClaimedSets((prev) => ({ ...prev, [s.key]: p.team }));
          addLog(`🎉 ${p.name} holds all 6 cards of ${s.label} — automatically claimed (+${s.points} pts)!`, 'success');
          return;
        }
      }
    }
  }, [started, pending, tableSetKey, players, claimedSets]);

  const { pointsA, pointsB, setsA, setsB, totalClaimed } = computeTeamScores(claimedSets);
  const matchOver = started && totalClaimed === 8 && !pending;

  // Screen wake lock during active match
  useEffect(() => {
    if (!started || matchOver || typeof navigator === 'undefined' || !('wakeLock' in navigator)) return;
    let active = true;
    const requestWL = async () => {
      try {
        if (!active || document.visibilityState !== 'visible') return;
        const wl = await (navigator as any).wakeLock.request('screen');
        if (active) wakeLockRef.current = wl;
        else wl?.release?.().catch(() => {});
      } catch {
        // unsupported or blocked
      }
    };
    requestWL();
    const onVis = () => {
      if (document.visibilityState === 'visible') requestWL();
    };
    document.addEventListener('visibilitychange', onVis);
    return () => {
      active = false;
      document.removeEventListener('visibilitychange', onVis);
      wakeLockRef.current?.release?.().catch(() => {});
      wakeLockRef.current = null;
    };
  }, [started, matchOver]);

  // Victory confetti tinted to winning team
  useEffect(() => {
    if (!matchOver) {
      victoryConfettiRef.current = false;
      return;
    }
    if (victoryConfettiRef.current) return;
    victoryConfettiRef.current = true;
    const winColors =
      pointsB > pointsA
        ? ['#38bdf8', '#0284c7', '#7dd3fc', '#ffffff']
        : pointsA > pointsB
          ? ['#fbbf24', '#d97706', '#fde68a', '#ffffff']
          : ['#fbbf24', '#38bdf8', '#ffffff'];
    confetti({ particleCount: 120, spread: 85, origin: { y: 0.55 }, colors: winColors });
  }, [matchOver, pointsA, pointsB]);

  const active = players[turnIdx];
  const viewer = mode === 'pass' ? players[viewIdx] : players[0];
  const maxPointsWinner = pointsA > pointsB ? t(lang, 'teamGold') : pointsB > pointsA ? t(lang, 'teamCobalt') : 'Tie';
  const maxSuitesWinner = setsA > setsB ? t(lang, 'teamGold') : setsB > setsA ? t(lang, 'teamCobalt') : 'Tie';
  const canCall = Boolean(started && !pending && !matchOver && active && active.id === viewer?.id && !active.isAI);
  const rawSetKey = tableSetKey || selSet;
  const activeSetKey = rawSetKey && !claimedSets[rawSetKey] ? rawSetKey : null;
  const activeSetObj = activeSetKey ? ALL_SETS.find((s) => s.key === activeSetKey)! : null;
  const heldInActiveSet = activeSetKey ? (viewer?.hand.filter((c) => c.setKey === activeSetKey).map((c) => c.rank) ?? []) : [];
  const tableRanksInSet = activeSetObj ? tableCards.filter((c) => c.setKey === activeSetObj.key).map((c) => c.rank) : [];
  const allHeldOrTable = [...heldInActiveSet, ...tableRanksInSet];

  const handleCallClick = () => {
    if (!selRank || selTarget === null || !activeSetObj) return;
    const target = players[selTarget];
    if (target.team === viewer?.team && getUserPreferences().confirmIntraCall) {
      setPendingIntraConfirm({
        targetIdx: selTarget,
        targetName: target.name,
        setKey: activeSetObj.key,
        suit: activeSetObj.suit,
        rank: selRank,
      });
      focusLiteratureTable();
      return;
    }
    setPendingIntraConfirm(null);
    setQuickPickerSlot(null);
    focusLiteratureTable();
    triggerCall(turnIdx, selTarget, activeSetObj.key, selRank);
  };

  // Laptop keyboard shortcuts (Enter to call, Esc to clear)
  useEffect(() => {
    if (!started) return;
    const onKeyDown = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement | null)?.tagName?.toLowerCase();
      if (tag === 'input' || tag === 'textarea' || tag === 'select') return;
      if (e.key === 'Escape') {
        setSelRank(null);
        setSelTarget(null);
        setSelSet(null);
      } else if (e.key === 'Enter' && canCall && activeSetObj && selRank && selTarget !== null) {
        e.preventDefault();
        handleCallClick();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [started, canCall, activeSetObj, selRank, selTarget]);

  if (!started) {
    return (
      <div className="min-h-screen bg-[#080d1a] flex items-center justify-center p-4">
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
          <button onClick={() => startMatch(false)} className="w-full py-3 rounded-xl font-bold bg-teal-600 hover:bg-teal-500 text-white">Deal Cards &amp; Start</button>
        </div>
      </div>
    );
  }

  const sortedTableCards = sortCards(tableCards);
  const viewerHandRows = groupCardsByHierarchy(viewer?.hand ?? []);
  const teamAPlayers = players.filter((p) => p.team === 'A');
  const teamBPlayers = players.filter((p) => p.team === 'B');
  const myTeam: 'A' | 'B' = viewer?.team || 'A';
  const oppTeam: 'A' | 'B' = myTeam === 'A' ? 'B' : 'A';
  const ownTeamPlayers = myTeam === 'A' ? teamAPlayers : teamBPlayers;
  const oppTeamPlayers = myTeam === 'A' ? teamBPlayers : teamAPlayers;
  const ownPoints = myTeam === 'A' ? pointsA : pointsB;
  const ownSets = myTeam === 'A' ? setsA : setsB;
  const oppPoints = myTeam === 'A' ? pointsB : pointsA;
  const oppSets = myTeam === 'A' ? setsB : setsA;
  const callerPlayer = pending ? players[pending.callerIdx] : active;
  const targetPlayer = pending ? players[pending.targetIdx] : selTarget !== null ? players[selTarget] : undefined;

  const majorSets = SUIT_ORDER
    .map((suit) => ALL_SETS.find((s) => s.type === 'major' && normalizeCardSuit(s.suit) === suit))
    .filter(Boolean) as typeof ALL_SETS;
  const minorSets = SUIT_ORDER
    .map((suit) => ALL_SETS.find((s) => s.type === 'minor' && normalizeCardSuit(s.suit) === suit))
    .filter(Boolean) as typeof ALL_SETS;

  const renderScoreBoardCard = (title: string, teamKey: 'A' | 'B', pts: number, setsCount: number, variant: 'gold' | 'cobalt') => {
    const borderCls = variant === 'gold' ? 'border-amber-500/45 bg-gradient-to-b from-amber-950/35 to-[#0b0f19]' : 'border-sky-500/45 bg-gradient-to-b from-sky-950/35 to-[#0b0f19]';
    const titleCls = variant === 'gold' ? 'text-amber-300' : 'text-sky-300';
    const renderTierRow = (label: string, setsList: typeof ALL_SETS) => (
      <div className="flex items-center gap-1.5">
        <span className={`w-11 text-[10px] font-bold ${titleCls}`}>{label}</span>
        <div className="grid grid-cols-4 gap-1 flex-1">
          {setsList.map((s) => {
            const owner = claimedSets[s.key];
            const isMine = owner === teamKey;
            const isOther = Boolean(owner && owner !== teamKey);
            return (
              <div
                key={s.key}
                className={`aspect-[2/3] rounded overflow-hidden border transition ${
                  isMine
                    ? 'border-amber-400/70 lit-score-claimed'
                    : isOther
                      ? 'border-slate-800/60 lit-score-other'
                      : 'border-slate-700/50 lit-score-unclaimed'
                }`}
              >
                <img src={getSuiteCardPath(s.suit, s.type as 'major' | 'minor', !isMine)} alt={s.label} className="w-full h-full object-cover select-none" draggable={false} />
              </div>
            );
          })}
        </div>
      </div>
    );
    return (
      <div className={`rounded-2xl border p-2.5 space-y-2 ${borderCls}`}>
        <div className="flex items-start justify-between">
          <div>
            <div className={`text-xs sm:text-sm font-extrabold ${titleCls}`}>{title}</div>
            <div className="text-[10px] text-slate-300/80">{setsCount} {setsCount === 1 ? 'suite' : 'suites'}</div>
          </div>
          <div className="text-right leading-none">
            <div className={`text-lg sm:text-xl font-extrabold ${titleCls}`}>{pts}</div>
            <div className="text-[9px] text-slate-300/70 mt-0.5">pts</div>
          </div>
        </div>
        <div className="space-y-1.5">
          {renderTierRow('Majors', majorSets)}
          {renderTierRow('Minors', minorSets)}
        </div>
      </div>
    );
  };

  const renderSeatRow = (p: OfflinePlayer, team: 'A' | 'B', mirrored: boolean) => {
    const isMe = p.id === viewer?.id;
    const isTurn = p.id === turnIdx;
    const isSelected = selTarget === p.id;
    const isClickable = canCall && Boolean(activeSetObj) && !isMe && p.hand.length > 0 && !(team === oppTeam && Boolean(tableSetKey));
    const nameColor = team === 'A' ? 'text-amber-300' : 'text-sky-300';
    const rowStyle = isSelected
      ? team === 'A'
        ? 'bg-amber-500/30 border-amber-300 ring-2 ring-amber-400/60'
        : 'bg-sky-500/30 border-sky-300 ring-2 ring-sky-400/60'
      : isTurn
        ? team === 'A'
          ? 'bg-amber-500/15 border-amber-400/80'
          : 'bg-sky-500/15 border-sky-400/80'
        : isClickable
          ? 'bg-[#090f1d] border-slate-700/80 hover:border-sky-400/70 hover:bg-sky-950/35 cursor-pointer'
          : 'bg-[#070c17] border-slate-800/80';

    const iconNode = p.isAI ? (
      <img src={getAiIconPath(aiDifficulty)} alt={aiDifficulty} className="w-5 h-5 object-contain flex-shrink-0" draggable={false} />
    ) : (
      <span className={`w-2.5 h-2.5 rounded-full flex-shrink-0 ${team === 'A' ? 'bg-amber-400' : 'bg-sky-400'}`} />
    );

    const isLowCard = p.hand.length === 1;
    const isEmptyHand = p.hand.length === 0;
    const isOnStreak = stealStreakIdx === p.id && stealStreakCount >= 3;
    const hasMemoryDot = memoryHelperEnabled && Boolean(activeSetObj) && moves.slice(0, 12).some((m) =>
      m.text.includes(p.name) && (m.text.includes(activeSetObj!.label) || m.text.includes(getSuitMeta(activeSetObj!.suit).symbol))
    );
    return (
      <div
        key={p.id}
        onClick={() => isClickable && setSelTarget(p.id)}
        className={`rounded-lg border px-2 py-1.5 flex items-center justify-between gap-1.5 transition ${rowStyle} ${isEmptyHand && !matchOver ? 'opacity-50' : ''} ${mirrored ? 'flex-row-reverse' : ''}`}
      >
        <div className={`flex items-center gap-1 min-w-0 ${mirrored ? 'flex-row-reverse' : ''}`}>
          {iconNode}
          <span className={`text-xs font-bold truncate ${nameColor}`}>{p.name}</span>
          {isOnStreak && (
            <span className="px-1 rounded bg-orange-500/25 border border-orange-400/60 text-[9px] font-extrabold text-orange-200 animate-pulse flex-shrink-0">
              🔥{stealStreakCount}x
            </span>
          )}
          {isLowCard && !matchOver && (
            <span className="px-1 rounded bg-amber-500/20 border border-amber-400/50 text-[8px] font-bold text-amber-300 flex-shrink-0">
              1!
            </span>
          )}
          {hasMemoryDot && (
            <span className="w-2 h-2 rounded-full bg-teal-300 flex-shrink-0" />
          )}
        </div>
        <span className="text-[10px] font-semibold text-slate-300 whitespace-nowrap">({p.hand.length})</span>
      </div>
    );
  };

  return (
    <div className={`min-h-screen bg-[#080d1a] text-white px-2.5 sm:px-3 py-2 mx-auto space-y-2.5 ${mobileView ? 'max-w-xl' : 'w-full'}`}>
      <style>{`
        @keyframes litFloatStage {
          0% { opacity: 0; transform: scale(0.6) translateY(24px); }
          14% { opacity: 1; transform: scale(1.06) translateY(-6px); }
          82% { opacity: 1; transform: scale(1) translateY(0); }
          100% { opacity: 0; transform: scale(0.9) translateY(-30px); }
        }
        @keyframes litClapLeft {
          0%, 100% { transform: translateX(-34px) rotate(-14deg); }
          36% { transform: translateX(-38px) rotate(-18deg); }
          52% { transform: translateX(-2px) rotate(0deg) scaleX(0.92); }
          64% { transform: translateX(-4px) rotate(-2deg) scaleX(0.98); }
        }
        @keyframes litClapRight {
          0%, 100% { transform: translateX(34px) rotate(14deg) scaleX(-1); }
          36% { transform: translateX(38px) rotate(18deg) scaleX(-1); }
          52% { transform: translateX(2px) rotate(0deg) scaleX(-0.92); }
          64% { transform: translateX(4px) rotate(2deg) scaleX(-0.98); }
        }
        @keyframes litClapImpact {
          0%, 44% { opacity: 0; transform: scale(0.25); }
          53% { opacity: 1; transform: scale(1.08); }
          78% { opacity: 0.7; transform: scale(1.55); }
          100% { opacity: 0; transform: scale(1.9); }
        }
        @keyframes litFlameMain {
          0%, 100% { transform: scaleY(1) scaleX(1) rotate(-2deg); filter: drop-shadow(0 0 26px rgba(249,115,22,0.95)); }
          33% { transform: scaleY(1.18) scaleX(0.94) rotate(3deg); filter: drop-shadow(0 0 38px rgba(251,191,36,0.98)); }
          66% { transform: scaleY(0.95) scaleX(1.06) rotate(-3deg); filter: drop-shadow(0 0 30px rgba(239,68,68,0.92)); }
        }
        @keyframes litFlameRise {
          0% { opacity: 0; transform: translateY(18px) scale(0.5); }
          25% { opacity: 1; }
          100% { opacity: 0; transform: translateY(-78px) scale(1.15); }
        }
        @keyframes litThinkWobble {
          0%, 100% { transform: rotate(-10deg) translateY(0); }
          50% { transform: rotate(10deg) translateY(-10px); }
        }
        @keyframes litQFloat {
          0% { opacity: 0; transform: translateY(8px) scale(0.6); }
          30% { opacity: 1; }
          100% { opacity: 0; transform: translateY(-48px) scale(1.25); }
        }
        @keyframes litSadPhase {
          0% { opacity: 0; transform: scale(0.7) translateY(10px); }
          12% { opacity: 1; transform: scale(1.05) translateY(0); }
          26% { opacity: 1; transform: rotate(-8deg) translateY(4px); }
          36% { opacity: 1; transform: rotate(8deg) translateY(6px); }
          42% { opacity: 0; transform: scale(0.5) rotate(-18deg); }
          100% { opacity: 0; }
        }
        @keyframes litLaughPhase {
          0%, 40% { opacity: 0; transform: scale(0.3) rotate(16deg); }
          48% { opacity: 1; transform: scale(1.28) rotate(-10deg); }
          58% { opacity: 1; transform: scale(1.18) rotate(12deg) translateY(-8px); }
          68% { opacity: 1; transform: scale(1.24) rotate(-12deg) translateY(0); }
          78% { opacity: 1; transform: scale(1.18) rotate(10deg) translateY(-6px); }
          90% { opacity: 1; transform: scale(1.1) rotate(-6deg); }
          100% { opacity: 0; transform: scale(0.88); }
        }
        @keyframes litDartFly {
          0% { opacity: 0; transform: translate(110px, -110px) rotate(12deg) scale(1.25); }
          22% { opacity: 1; transform: translate(10px, -10px) rotate(0deg) scale(1); }
          32% { opacity: 1; transform: translate(6px, -6px) rotate(-5deg) scale(1); }
          40% { opacity: 1; transform: translate(8px, -8px) rotate(2deg) scale(1); }
          100% { opacity: 1; transform: translate(8px, -8px) rotate(0deg) scale(1); }
        }
        @keyframes litBullseyeRing {
          0%, 20% { opacity: 0; transform: scale(0.4); }
          30% { opacity: 0.95; transform: scale(0.9); }
          100% { opacity: 0; transform: scale(2.1); }
        }
        @keyframes litCupBounce {
          0% { transform: scale(0.5) translateY(30px); }
          25% { transform: scale(1.18) translateY(-12px); }
          45% { transform: scale(1.06) translateY(0); }
          70% { transform: scale(1.12) translateY(-6px); }
          100% { transform: scale(1.05) translateY(0); }
        }
        @keyframes litGlitterTwinkle {
          0%, 100% { opacity: 0; transform: scale(0.3) rotate(0deg); }
          50% { opacity: 1; transform: scale(1.3) rotate(90deg); }
        }
        @keyframes litStealFly {
          0% { transform: scale(1) translateY(0); }
          35% { transform: scale(1.12) translateY(-18px); }
          100% { transform: scale(0.96) translateY(-48px); opacity: 0.92; }
        }
        @keyframes litMissShake {
          0%, 100% { transform: translateX(0); }
          18% { transform: translateX(-10px) rotate(-3deg); }
          36% { transform: translateX(10px) rotate(3deg); }
          54% { transform: translateX(-7px) rotate(-2deg); }
          72% { transform: translateX(7px) rotate(2deg); }
          88% { transform: translateX(-3px); }
        }
        .lit-float-stage { animation: litFloatStage 2.4s cubic-bezier(0.22, 1, 0.36, 1) forwards; }
        .lit-float-stage-long { animation: litFloatStage 2.7s cubic-bezier(0.22, 1, 0.36, 1) forwards; }
        .lit-clap-left { animation: litClapLeft 0.22s cubic-bezier(0.3, 0, 0.7, 1) 7; transform-origin: 50% 90%; }
        .lit-clap-right { animation: litClapRight 0.22s cubic-bezier(0.3, 0, 0.7, 1) 7; transform-origin: 50% 90%; }
        .lit-clap-impact { animation: litClapImpact 0.22s ease-out 7; }
        .lit-flame-main { animation: litFlameMain 0.42s ease-in-out infinite; display: inline-block; transform-origin: bottom center; }
        .lit-flame-ember { animation: litFlameRise 0.95s ease-out infinite; }
        .lit-think-face { animation: litThinkWobble 0.85s ease-in-out infinite; display: inline-block; }
        .lit-q-float { animation: litQFloat 1.2s ease-out infinite; }
        .lit-sad-phase { animation: litSadPhase 2.7s ease-in-out forwards; }
        .lit-laugh-phase { animation: litLaughPhase 2.7s ease-in-out forwards; }
        .lit-dart-fly { animation: litDartFly 2.4s cubic-bezier(0.16, 1, 0.3, 1) forwards; display: inline-block; }
        .lit-bullseye-ring { animation: litBullseyeRing 1.2s ease-out infinite; }
        .lit-cup-bounce { animation: litCupBounce 1.2s cubic-bezier(0.22, 1, 0.36, 1) forwards; display: inline-block; }
        .lit-glitter { animation: litGlitterTwinkle 0.85s ease-in-out infinite; }
        .lit-steal-fly { animation: litStealFly 0.85s cubic-bezier(0.22, 1, 0.36, 1) forwards; }
        .lit-miss-shake { animation: litMissShake 0.55s ease-in-out; }
        @keyframes litTableFocusPulse {
          0% { box-shadow: 0 0 0 0 rgba(251,191,36,0.0); border-color: rgba(51,65,85,1); }
          30% { box-shadow: 0 0 0 2px rgba(251,191,36,0.9), 0 0 36px rgba(251,191,36,0.5); border-color: rgba(251,191,36,0.95); }
          100% { box-shadow: 0 0 0 0 rgba(251,191,36,0.0); border-color: rgba(51,65,85,1); }
        }
        @keyframes litSuspenseGlow {
          0%, 100% { transform: scale(1); box-shadow: 0 0 0 1px rgba(251,191,36,0.45), 0 0 16px rgba(251,191,36,0.25); }
          50% { transform: scale(1.03); box-shadow: 0 0 0 3px rgba(251,191,36,0.95), 0 0 40px rgba(245,158,11,0.65); }
        }
        @keyframes litForfeitCrack {
          0% { transform: scale(1) rotate(0deg); }
          20% { transform: scale(1.05) rotate(-5deg); filter: brightness(1.25); }
          45% { transform: scale(0.96) rotate(4deg); filter: saturate(1.4) hue-rotate(-15deg); }
          70% { transform: scale(0.98) rotate(-2deg); }
          100% { transform: scale(1) rotate(0deg); }
        }
        .lit-table-focus-pulse { animation: litTableFocusPulse 1.05s ease-out; }
        .lit-suspense-glow { animation: litSuspenseGlow 0.5s ease-in-out 2; }
        .lit-forfeit-crack { animation: litForfeitCrack 0.75s ease-in-out; }
      `}</style>

      {/* Frameless Animated Quick Reactions */}
      {centerReaction && (() => {
        const kind = getReactionKind(centerReaction.text);
        const stageClass = kind === 'unlucky' || kind === 'gg' ? 'lit-float-stage-long' : 'lit-float-stage';
        return (
          <div key={centerReaction.id} className="fixed inset-0 z-50 pointer-events-none flex items-center justify-center p-4">
            <div className={`${stageClass} flex flex-col items-center justify-center text-center select-none`}>
              <div className="relative h-36 w-52 flex items-center justify-center">
                {kind === 'nice_steal' && (
                  <div className="relative w-52 h-36 flex items-center justify-center">
                    <svg className="lit-clap-impact absolute inset-0 w-full h-full pointer-events-none" viewBox="0 0 180 120" fill="none" aria-hidden="true">
                      <line x1="90" y1="18" x2="90" y2="4" stroke="#fde047" strokeWidth="4" strokeLinecap="round" />
                      <line x1="72" y1="24" x2="58" y2="10" stroke="#fbbf24" strokeWidth="3.5" strokeLinecap="round" />
                      <line x1="108" y1="24" x2="122" y2="10" stroke="#fbbf24" strokeWidth="3.5" strokeLinecap="round" />
                    </svg>
                    <svg className="lit-clap-left absolute w-24 h-28 drop-shadow-[0_8px_22px_rgba(251,191,36,0.55)]" viewBox="0 0 80 100" fill="none" aria-hidden="true">
                      <path d="M54 92 L32 92 C24 92 18 85 18 76 L18 54 C18 48 22 44 26 44 C26 30 30 22 36 22 C39 22 41 24 42 27 L42 18 C42 12 46 8 50 8 C54 8 58 12 58 18 L58 76 C58 85 56 92 54 92 Z" fill="#facc15" stroke="#92400e" strokeWidth="3" strokeLinejoin="round" />
                      <path d="M40 42 C32 40 24 44 22 54 C20 62 24 68 30 66" fill="#fde047" stroke="#92400e" strokeWidth="2.5" strokeLinecap="round" />
                    </svg>
                    <svg className="lit-clap-right absolute w-24 h-28 drop-shadow-[0_8px_22px_rgba(251,191,36,0.55)]" viewBox="0 0 80 100" fill="none" aria-hidden="true">
                      <path d="M54 92 L32 92 C24 92 18 85 18 76 L18 54 C18 48 22 44 26 44 C26 30 30 22 36 22 C39 22 41 24 42 27 L42 18 C42 12 46 8 50 8 C54 8 58 12 58 18 L58 76 C58 85 56 92 54 92 Z" fill="#facc15" stroke="#92400e" strokeWidth="3" strokeLinejoin="round" />
                      <path d="M40 42 C32 40 24 44 22 54 C20 62 24 68 30 66" fill="#fde047" stroke="#92400e" strokeWidth="2.5" strokeLinecap="round" />
                    </svg>
                  </div>
                )}
                {kind === 'great_call' && (
                  <>
                    <span className="lit-flame-ember absolute bottom-8 left-10 text-2xl" aria-hidden="true">✨</span>
                    <span className="lit-flame-ember absolute bottom-10 right-10 text-2xl" style={{ animationDelay: '0.28s' }} aria-hidden="true">🔥</span>
                    <span className="lit-flame-main text-[110px] leading-none" aria-hidden="true">🔥</span>
                  </>
                )}
                {kind === 'thinking' && (
                  <>
                    <span className="lit-q-float absolute top-2 left-8 text-4xl font-black text-sky-300" aria-hidden="true">?</span>
                    <span className="lit-q-float absolute top-0 right-8 text-3xl font-black text-amber-300" style={{ animationDelay: '0.35s' }} aria-hidden="true">?</span>
                    <span className="lit-think-face text-[98px] leading-none" aria-hidden="true">🤔</span>
                  </>
                )}
                {kind === 'unlucky' && (
                  <>
                    <span className="lit-sad-phase absolute text-[104px] leading-none" aria-hidden="true">😢</span>
                    <span className="lit-laugh-phase absolute text-[108px] leading-none" aria-hidden="true">🤣</span>
                  </>
                )}
                {kind === 'sharp_memory' && (
                  <>
                    <span className="lit-bullseye-ring absolute w-24 h-24 rounded-full border-4 border-rose-400/80" aria-hidden="true" />
                    <span className="text-[100px] leading-none" aria-hidden="true">🎯</span>
                    <span className="lit-dart-fly absolute text-[58px] leading-none" aria-hidden="true">🗡️</span>
                  </>
                )}
                {kind === 'gg' && (
                  <>
                    <span className="lit-glitter absolute top-2 left-8 text-3xl text-yellow-300" aria-hidden="true">✨</span>
                    <span className="lit-glitter absolute top-4 right-8 text-3xl text-amber-200" style={{ animationDelay: '0.25s' }} aria-hidden="true">⭐</span>
                    <span className="lit-cup-bounce text-[108px] leading-none drop-shadow-[0_0_38px_rgba(251,191,36,0.9)]" aria-hidden="true">🏆</span>
                  </>
                )}
              </div>
              <div className="mt-1 px-4 py-1 rounded-full bg-slate-950/70 border border-amber-400/50 backdrop-blur-sm">
                <span className="text-[11px] font-extrabold uppercase tracking-wider text-amber-300 mr-2">{centerReaction.sender}</span>
                <span className="text-sm font-bold text-white">{centerReaction.text}</span>
              </div>
            </div>
          </div>
        );
      })()}

      {/* Match Over Panel with Rematch & Shuffle */}
      {matchOver && (() => {
        const displayWinner = maxPointsWinner === 'Tie' ? 'Tie' : maxPointsWinner === 'Team Gold' ? customTeamNameA : customTeamNameB;
        const stealCounts: Record<string, number> = {};
        const askCounts: Record<string, number> = {};
        const pairSteals: Record<string, number> = {};
        let wrongCalls = 0;
        moves.forEach((m) => {
          const msg = m.text || '';
          const sm = msg.match(/^(.+?)\s+(?:got|stole|collected|took)\s+.+?\s+from\s+(.+?)(?:[.,!]|$)/i);
          if (sm) {
            const c = sm[1].trim(); const tName = sm[2].trim();
            stealCounts[c] = (stealCounts[c] || 0) + 1;
            askCounts[c] = (askCounts[c] || 0) + 1;
            const pk = `${c} stole from ${tName}`;
            pairSteals[pk] = (pairSteals[pk] || 0) + 1;
          } else if (/did not have|doesn't have|missed/i.test(msg)) {
            const am = msg.match(/^(.+?)\s+(?:asked|called)/i);
            if (am) askCounts[am[1].trim()] = (askCounts[am[1].trim()] || 0) + 1;
          }
          if (/wrong|forfeit/i.test(msg)) wrongCalls += 1;
        });
        const topStealer = Object.entries(stealCounts).sort((a, b) => b[1] - a[1])[0];
        const bestAcc = Object.entries(askCounts)
          .filter(([, tot]) => tot >= 2)
          .map(([n, tot]) => [n, Math.round(((stealCounts[n] || 0) / tot) * 100)] as [string, number])
          .sort((a, b) => b[1] - a[1])[0];
        const topRivalry = Object.entries(pairSteals).sort((a, b) => b[1] - a[1])[0];
        const majorKeys = ALL_SETS.filter((s) => s.type === 'major').map((s) => s.key);
        const badges: string[] = [];
        if (majorKeys.every((k) => claimedSets[k] === 'A') || majorKeys.every((k) => claimedSets[k] === 'B')) badges.push('👑 Perfect Sweep');
        if (wrongCalls === 0) badges.push('🎯 Zero Mistakes');
        if (Math.abs(pointsA - pointsB) <= 5 && maxPointsWinner !== 'Tie') badges.push('⚡ Nail-Biter Finish');
        if (bestAcc && bestAcc[1] >= 75) badges.push('🧠 Sharp Memory');
        return (
        <div className="bg-slate-900 border-2 border-amber-400/70 rounded-2xl p-4 text-center space-y-3 shadow-2xl">
          <div className="text-xs font-bold uppercase tracking-widest text-teal-300">{t(lang, 'matchComplete')}</div>
          <div className="text-xl sm:text-2xl font-extrabold text-amber-300">
            {displayWinner === 'Tie' ? 'Match Drawn on Points (30 – 30)!' : `🏆 ${displayWinner} Wins the Match!`}
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 max-w-2xl mx-auto text-left">
            <div className="rounded-xl border border-amber-500/40 bg-amber-500/10 p-2.5 space-y-0.5">
              <div className="text-[10px] font-bold uppercase text-amber-300">Maximum points</div>
              <div className="text-xs font-extrabold text-white">{customTeamNameA}: {pointsA} · {customTeamNameB}: {pointsB}</div>
            </div>
            <div className="rounded-xl border border-sky-500/40 bg-sky-500/10 p-2.5 space-y-0.5">
              <div className="text-[10px] font-bold uppercase text-sky-300">Maximum suites</div>
              <div className="text-xs font-extrabold text-white">{customTeamNameA}: {setsA} · {customTeamNameB}: {setsB}</div>
            </div>
          </div>
          {(topStealer || bestAcc || topRivalry) && (
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 max-w-2xl mx-auto text-left">
              {topStealer && <div className="rounded-xl border border-slate-700 bg-slate-800/70 p-2 text-[11px]"><div className="text-[9px] font-bold uppercase text-amber-300">Most Steals</div><div className="font-bold text-white truncate">{topStealer[0]} ({topStealer[1]})</div></div>}
              {bestAcc && <div className="rounded-xl border border-slate-700 bg-slate-800/70 p-2 text-[11px]"><div className="text-[9px] font-bold uppercase text-teal-300">Best Accuracy</div><div className="font-bold text-white truncate">{bestAcc[0]} ({bestAcc[1]}%)</div></div>}
              {topRivalry && <div className="rounded-xl border border-slate-700 bg-slate-800/70 p-2 text-[11px]"><div className="text-[9px] font-bold uppercase text-rose-300">Biggest Rivalry</div><div className="font-bold text-white truncate">{topRivalry[0]} ({topRivalry[1]}x)</div></div>}
            </div>
          )}
          {badges.length > 0 && (
            <div className="flex flex-wrap items-center justify-center gap-1.5">
              {badges.map((b) => <span key={b} className="px-2.5 py-0.5 rounded-full text-[10px] font-bold bg-amber-500/15 border border-amber-400/40 text-amber-200">{b}</span>)}
            </div>
          )}
          <div className="flex flex-wrap items-center justify-center gap-2">
            <button onClick={() => startMatch(false)} className="px-4 py-2 rounded-xl text-xs font-extrabold bg-amber-500 hover:bg-amber-400 text-slate-950">🔁 Rematch (Keep Teams)</button>
            <button onClick={() => startMatch(true)} className="px-4 py-2 rounded-xl text-xs font-extrabold bg-sky-500 hover:bg-sky-400 text-slate-950">🔀 Rematch (Shuffle Teams)</button>
            <button onClick={onBack} className="px-4 py-2 rounded-xl text-xs font-bold bg-slate-800 hover:bg-slate-700 text-slate-200 border border-slate-700">Home</button>
          </div>
        </div>
        );
      })()}

      {/* Dynamic Full-Viewport 3-Column Layout (Desktop >= 1024px) | Exact 1-6 Stack (Mobile < 1024px) */}
      <div className={mobileView ? 'flex flex-col gap-2.5' : 'flex flex-col gap-2.5 lg:grid lg:grid-cols-12 lg:gap-3 lg:items-start'}>
        {/* LEFT COLUMN (Desktop): Literature Table, Score Board, Quick Reactions */}
        <div className={mobileView ? 'contents' : 'contents lg:flex lg:flex-col lg:gap-3 lg:col-span-4'}>
          <section ref={tableSectionRef} className={`order-2 rounded-2xl border px-3 py-3 text-center shadow-2xl min-h-[190px] lg:min-h-[260px] flex flex-col items-center justify-center transition-all ${TABLE_THEME_CLASS[tableTheme]} ${tableFocusPulse ? 'lit-table-focus-pulse' : ''} ${suspenseActive ? 'lit-suspense-glow' : ''}`}>
            <div className="text-[11px] font-bold text-white/90 tracking-wide mb-1.5">Literature Table</div>
            {streakBanner && <div key={streakBanner.id} className="mb-1.5 px-3 py-1 rounded-full bg-orange-500/20 border border-orange-400/60 text-[11px] font-extrabold text-orange-200 animate-pulse">{streakBanner.text}</div>}
            {catchphraseBanner && <div key={catchphraseBanner.id} className="mb-1.5 px-3 py-1 rounded-full bg-amber-500/20 border border-amber-400/50 text-[11px] font-bold text-amber-100">{catchphraseBanner.sender}: &ldquo;{catchphraseBanner.text}&rdquo;</div>}
            {pendingIntraConfirm && (
              <div className="mb-2 w-full max-w-xs rounded-xl bg-amber-500/15 border border-amber-400/60 px-3 py-2 text-xs text-amber-100 space-y-2">
                <div className="font-bold">Ask teammate {pendingIntraConfirm.targetName} for {cardLabel(pendingIntraConfirm.suit, pendingIntraConfirm.rank)}?</div>
                <div className="text-[10px] text-amber-200/80">A wrong teammate call forfeits the whole suite.</div>
                <div className="flex items-center justify-center gap-2">
                  <button type="button" onClick={() => { const x = pendingIntraConfirm; setPendingIntraConfirm(null); setQuickPickerSlot(null); focusLiteratureTable(); triggerCall(turnIdx, x.targetIdx, x.setKey, x.rank); }} className="px-3 py-1 rounded-lg bg-amber-500 text-slate-950 font-extrabold text-[11px]">Confirm Call</button>
                  <button type="button" onClick={() => setPendingIntraConfirm(null)} className="px-3 py-1 rounded-lg bg-slate-800 text-slate-200 font-semibold text-[11px] border border-slate-600">Cancel</button>
                </div>
              </div>
            )}
            {canCall && !pending && lastStolenSetKey && !activeSetObj && !claimedSets[lastStolenSetKey] && viewer?.hand.some((c) => c.setKey === lastStolenSetKey) && (() => {
              const sObj = ALL_SETS.find((s) => s.key === lastStolenSetKey);
              if (!sObj) return null;
              return <button type="button" onClick={() => { setSelSet(sObj.key); setSelRank(null); }} className="mb-1.5 px-3 py-1 rounded-full bg-teal-500/20 hover:bg-teal-500/35 border border-teal-400/50 text-[10px] font-bold text-teal-200">↩ Continue {getSuitMeta(sObj.suit).symbol} {sObj.label}</button>;
            })()}
            {pending || canCall ? (
              <div className="flex flex-col items-center gap-1.5 w-full">
                {callerPlayer && (
                  <span className="inline-block px-5 py-1 rounded-full bg-gradient-to-b from-amber-500 to-amber-700 text-[#1a1202] text-xs font-extrabold shadow">
                    {callerPlayer.name}
                  </span>
                )}
                <span className="text-[10px] uppercase tracking-[0.2em] text-amber-200/80 font-semibold">ASKS</span>
                {(pending || (selRank && activeSetObj)) ? (
                  <div
                    onClick={() => {
                      if (canCall && !pending) setQuickPickerSlot((s) => (s === 'rank' ? null : 'rank'));
                    }}
                    title={canCall && !pending ? 'Tap to change rank' : undefined}
                    className={`relative w-28 sm:w-32 aspect-[2/3] rounded-lg overflow-hidden border-2 lit-stage-card ${canCall && !pending ? 'cursor-pointer hover:ring-2 hover:ring-amber-300/60' : ''} ${
                      pending?.status === 'collected'
                        ? 'glow-green border-emerald-400 lit-steal-fly'
                        : pending?.status === 'tick'
                          ? 'glow-green border-emerald-400'
                          : pending?.status === 'wrong_reveal'
                            ? 'glow-red border-rose-400 lit-forfeit-crack'
                            : pending?.status === 'missed'
                              ? 'glow-red border-rose-400 lit-miss-shake'
                            : 'border-amber-400/60 shadow-[0_0_24px_rgba(245,158,11,0.3)]'
                    }`}
                  >
                    <img
                      src={getCardImagePath(pending ? pending.suit : activeSetObj!.suit, pending ? pending.rank : selRank!)}
                      alt={cardLabel(pending ? pending.suit : activeSetObj!.suit, pending ? pending.rank : selRank!)}
                      className="w-full h-full object-cover select-none"
                      draggable={false}
                    />
                    {pending && pending.status !== 'awaiting_target' && (
                      <div className={`absolute inset-0 flex items-center justify-center font-extrabold uppercase ${
                        pending.status === 'collected' ? 'bg-emerald-900/75 text-emerald-200 text-xs'
                        : pending.status === 'missed' ? 'bg-rose-900/75 text-rose-200 text-xs'
                        : pending.status === 'tick' ? 'bg-emerald-900/70 text-emerald-300 text-4xl'
                        : 'bg-rose-900/70 text-rose-300 text-4xl'
                      }`}>
                        {pending.status === 'collected' ? 'Collected' : pending.status === 'missed' ? 'Not Found' : pending.status === 'tick' ? '✓' : '✕'}
                      </div>
                    )}
                  </div>
                ) : activeSetObj ? (
                  <div
                    onClick={() => {
                      if (canCall && !pending) setQuickPickerSlot((s) => (s === 'suite' ? null : 'suite'));
                    }}
                    title={canCall && !pending ? 'Tap to change suite' : undefined}
                    className={`w-24 sm:w-28 aspect-[2/3] rounded-lg overflow-hidden border border-amber-400/40 ${canCall && !pending ? 'cursor-pointer hover:ring-2 hover:ring-amber-300/60' : ''}`}
                  >
                    <img src={getSuiteCardPath(activeSetObj.suit, activeSetObj.type as 'major' | 'minor')} alt={activeSetObj.label} className="w-full h-full object-cover" draggable={false} />
                  </div>
                ) : (
                  <div
                    onClick={() => {
                      if (canCall && !pending) setQuickPickerSlot((s) => (s === 'suite' ? null : 'suite'));
                    }}
                    className={`w-24 sm:w-28 aspect-[2/3] rounded-lg border border-slate-700/80 bg-[#0b101b] flex items-center justify-center text-[11px] text-slate-400 px-2 ${canCall && !pending ? 'cursor-pointer hover:border-amber-400/60 hover:text-amber-200' : ''}`}
                  >
                    Select Suit &amp; Rank
                  </div>
                )}
                <span className="text-[10px] uppercase tracking-[0.2em] text-slate-400 font-semibold">FROM</span>
                <button
                  type="button"
                  onClick={() => {
                    if (canCall && !pending && activeSetObj) setQuickPickerSlot((s) => (s === 'player' ? null : 'player'));
                  }}
                  className={`inline-block px-5 py-1 rounded-full text-xs font-bold border ${targetPlayer ? 'bg-sky-800/90 border-sky-400/80 text-sky-100' : 'bg-slate-900 border-slate-700 text-slate-400'} ${canCall && !pending && activeSetObj ? 'cursor-pointer hover:ring-2 hover:ring-sky-300/60' : ''}`}
                >
                  {targetPlayer?.name || 'Select Player'}
                </button>
                {canCall && !pending && ((viewer?.hand.length ?? 0) > 0 || Boolean(tableSetKey)) && (() => {
                  const legalSets = ALL_SETS.filter((s) =>
                    tableSetKey ? tableSetKey === s.key : !claimedSets[s.key] && viewer?.hand.some((c) => c.setKey === s.key)
                  );
                  const missingRanks = activeSetObj
                    ? activeSetObj.ranks.filter((r) => !allHeldOrTable.includes(r))
                    : [];
                  const eligibleTargets = activeSetObj
                    ? players.filter((p) => p.id !== viewer?.id && p.hand.length > 0 && !(p.team === oppTeam && Boolean(tableSetKey)))
                    : [];
                  const nextSlot: 'suite' | 'rank' | 'player' | null =
                    quickPickerSlot ||
                    (!activeSetObj ? 'suite' : !selRank ? 'rank' : selTarget === null ? 'player' : null);

                  return (
                    <div className="mt-1.5 flex flex-wrap items-center justify-center gap-1.5 w-full max-w-xs">
                      {nextSlot === 'suite' && (
                        <select
                          aria-label="Quick choose suite"
                          value={activeSetObj?.key || ''}
                          onChange={(e) => {
                            const val = e.target.value;
                            if (!val) return;
                            setSelSet(val);
                            setSelRank(null);
                            setQuickPickerSlot('rank');
                          }}
                          className="flex-1 min-w-[150px] bg-slate-900 border border-amber-400/60 text-amber-100 text-xs font-semibold rounded-lg px-2.5 py-1.5 focus:outline-none focus:ring-2 focus:ring-amber-400/50"
                        >
                          <option value="">Choose Suite…</option>
                          {legalSets.map((s) => (
                            <option key={s.key} value={s.key}>
                              {getSuitMeta(s.suit).symbol} {s.label}
                            </option>
                          ))}
                        </select>
                      )}
                      {nextSlot === 'rank' && activeSetObj && (
                        <select
                          aria-label="Quick choose rank"
                          value={selRank || ''}
                          onChange={(e) => {
                            const val = e.target.value;
                            if (!val) return;
                            setSelRank(val);
                            setQuickPickerSlot(selTarget !== null ? null : 'player');
                          }}
                          className="flex-1 min-w-[150px] bg-slate-900 border border-amber-400/60 text-amber-100 text-xs font-semibold rounded-lg px-2.5 py-1.5 focus:outline-none focus:ring-2 focus:ring-amber-400/50"
                        >
                          <option value="">Choose Rank…</option>
                          {missingRanks.map((r) => (
                            <option key={r} value={r}>
                              {r} {getSuitMeta(activeSetObj.suit).symbol}
                            </option>
                          ))}
                        </select>
                      )}
                      {nextSlot === 'player' && activeSetObj && (
                        <select
                          aria-label="Quick choose player"
                          value={selTarget === null ? '' : String(selTarget)}
                          onChange={(e) => {
                            const val = e.target.value;
                            if (!val) return;
                            setSelTarget(Number(val));
                            setQuickPickerSlot(null);
                          }}
                          className="flex-1 min-w-[150px] bg-slate-900 border border-sky-400/60 text-sky-100 text-xs font-semibold rounded-lg px-2.5 py-1.5 focus:outline-none focus:ring-2 focus:ring-sky-400/50"
                        >
                          <option value="">Choose Player…</option>
                          {eligibleTargets.map((p) => (
                            <option key={p.id} value={p.id}>
                              {p.name} ({p.team === myTeam ? 'Teammate' : 'Opponent'})
                            </option>
                          ))}
                        </select>
                      )}
                      {activeSetObj && selRank && selTarget !== null && !quickPickerSlot && (
                        <button
                          type="button"
                          onClick={handleCallClick}
                          className="px-4 py-1.5 rounded-lg text-xs font-extrabold bg-teal-600 hover:bg-teal-500 text-white shadow"
                        >
                          {t(lang, 'callBtn')}
                        </button>
                      )}
                      {quickPickerSlot && (
                        <button
                          type="button"
                          onClick={() => setQuickPickerSlot(null)}
                          className="px-2 py-1.5 rounded-lg text-[10px] font-semibold bg-slate-800 border border-slate-700 text-slate-300"
                        >
                          Done
                        </button>
                      )}
                    </div>
                  );
                })()}
                {pending?.status === 'awaiting_target' && !players[pending.targetIdx].isAI && (
                  <button onClick={() => resolvePending()} className="mt-2 px-4 py-2 rounded-xl font-bold text-xs bg-amber-500 hover:bg-amber-400 text-slate-950">
                    {pending.hasCard ? 'Surrender Card' : "I Don't Have It (Take Turn)"}
                  </button>
                )}
                {pending?.status === 'wrong_reveal' && (
                  <div className="mt-3 pt-3 border-t border-rose-500/40 text-left w-full max-w-sm space-y-2">
                    <div className="text-xs font-bold text-rose-300 uppercase">Remaining Cards &amp; Actual Owners</div>
                    {pending.revealOwners?.map((ro, i) => (
                      <div key={i} className={`flex justify-between items-center border rounded-lg px-2.5 py-1.5 text-xs ${teamBadgeStyle(ro.ownerTeam)}`}>
                        <span className={`font-extrabold bg-white px-2.5 py-0.5 rounded ${getSuitMeta(ro.suit).color}`}>{ro.rank}{getSuitMeta(ro.suit).symbol}</span>
                        <span>Held by <strong>{ro.ownerName}</strong></span>
                      </div>
                    ))}
                    {(() => {
                      const callerTeam = players[pending.callerIdx]?.team;
                      const oppTeamKey: 'A' | 'B' = callerTeam === 'A' ? 'B' : 'A';
                      const afterPlayers = players.map((p) => ({
                        ...p,
                        leftCount: p.hand.filter((c) => c.setKey !== pending.setKey).length,
                      }));
                      const oppList = afterPlayers.filter((p) => p.team === oppTeamKey);
                      const anyOppHasCards = oppList.some((p) => p.leftCount > 0);
                      const anyOtherHasCards = afterPlayers.some((p) => p.leftCount > 0);
                      if (!anyOtherHasCards) {
                        return (
                          <button
                            onClick={() => closeWrongReveal()}
                            className="w-full py-2 rounded-xl font-bold text-xs bg-rose-600 hover:bg-rose-500 text-white"
                          >
                            Close &amp; View Results
                          </button>
                        );
                      }
                      const choiceList = anyOppHasCards ? oppList : afterPlayers;
                      return (
                        <div className="pt-2 space-y-1.5">
                          <div className="text-[11px] font-bold text-amber-300">
                            {anyOppHasCards
                              ? 'Pass Turn to an Opponent:'
                              : 'All opponents have 0 cards — Pass Turn to:'}
                          </div>
                          <div className="flex flex-wrap gap-1.5">
                            {choiceList.map((op) => {
                              const disabled = op.leftCount === 0;
                              return (
                                <button
                                  key={op.id}
                                  type="button"
                                  disabled={disabled}
                                  onClick={() => closeWrongReveal(op.id)}
                                  className={
                                    disabled
                                      ? 'px-3 py-1.5 rounded-lg text-[11px] font-bold bg-slate-800/60 text-slate-500 border border-slate-700/60 cursor-not-allowed'
                                      : 'px-3 py-1.5 rounded-lg text-[11px] font-bold bg-rose-600 hover:bg-rose-500 text-white transition'
                                  }
                                >
                                  {op.name} ({op.leftCount})
                                </button>
                              );
                            })}
                          </div>
                        </div>
                      );
                    })()}
                  </div>
                )}
              </div>
            ) : (
              <div className="flex flex-col items-center justify-center flex-1 gap-3 py-3">
                <span className="inline-block px-6 py-1 rounded-full bg-gradient-to-b from-amber-500 to-amber-700 text-[#1a1202] text-sm font-extrabold shadow">
                  {active?.name}&apos;s Turn
                </span>
                <div className="text-base sm:text-lg text-slate-400/75 font-medium">
                  {active?.name} is Thinking
                </div>
                {moves.length > 0 && (
                  <div className="max-w-xs w-full px-3 py-1.5 rounded-xl bg-slate-900/90 border border-slate-700/70 text-[11px] text-slate-300">
                    <span className="text-[9px] uppercase tracking-wider font-bold text-slate-400 mr-1.5">Last:</span>
                    <ColoredCardText text={moves[0].text} />
                  </div>
                )}
              </div>
            )}

            {sortedTableCards.length > 0 && (
              <div className="mt-3 w-full bg-amber-500/10 border border-amber-400/40 rounded-xl p-2.5">
                <div className="text-[11px] font-bold text-amber-300 mb-1.5">Open Table Collection ({sortedTableCards.length}/6)</div>
                <div className="flex flex-wrap justify-center gap-1.5">
                  {sortedTableCards.map((c, i) => (
                    <div key={`${c.suit}_${c.rank}_${i}`} className="w-11 aspect-[2/3] rounded overflow-hidden border border-amber-400 shadow">
                      <img src={getCardImagePath(c.suit, c.rank)} alt={cardLabel(c.suit, c.rank)} className="w-full h-full object-cover" draggable={false} />
                    </div>
                  ))}
                </div>
              </div>
            )}
          </section>

          <section className="order-5 space-y-1.5 pt-1">
            <div className="text-center text-xs font-bold tracking-[0.16em] text-slate-200 uppercase">SCORE BOARD</div>
            <div className="grid grid-cols-2 gap-2">
              {renderScoreBoardCard(customTeamNameA, 'A', pointsA, setsA, 'gold')}
              {renderScoreBoardCard(customTeamNameB, 'B', pointsB, setsB, 'cobalt')}
            </div>
          </section>

          <section className="order-8 bg-slate-900/90 border border-slate-800 rounded-2xl px-3 py-2 flex flex-wrap items-center gap-1.5">
            <span className="text-[11px] font-semibold text-slate-400 mr-1">{t(lang, 'quickReactions')}:</span>
            {QUICK_REACTIONS.map((rx) => (
              <button
                key={rx}
                type="button"
                onClick={() => showReaction(viewer?.name || 'Player', rx)}
                className="px-2.5 py-1 rounded-full text-[11px] font-semibold bg-slate-800 hover:bg-slate-700 text-slate-200 border border-slate-700 transition"
              >
                {rx}
              </button>
            ))}
          </section>
        </div>

        {/* CENTER COLUMN (Desktop): Your Hand, Choose Card, Controls */}
        <div className={mobileView ? 'contents' : 'contents lg:flex lg:flex-col lg:gap-3 lg:col-span-5'}>
          <section className="order-1 pt-1 pb-1">
            <div className="flex items-center justify-center gap-2 mb-2">
              <h2 className="text-center text-sm sm:text-base font-bold text-amber-300">Your Hand</h2>
              {mode === 'pass' && (
                <select value={viewIdx} onChange={(e) => setViewIdx(Number(e.target.value))} className="bg-slate-800 border border-slate-700 text-[11px] rounded-lg px-2 py-0.5 text-white">
                  {players.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
                </select>
              )}
            </div>
            {(viewer?.hand.length ?? 0) === 0 ? (
              <div className="text-center py-3 space-y-2.5">
                <div className="text-xs text-slate-400">No cards left in hand.</div>
                {viewer && viewer.id === turnIdx && !pending && !tableSetKey && !matchOver && (() => {
                  const mates = players.filter((p) => p.team === viewer.team && p.id !== viewer.id);
                  const anyMateHasCards = mates.some((p) => p.hand.length > 0);
                  const list = anyMateHasCards ? mates : players.filter((p) => p.id !== viewer.id);
                  return (
                    <div className="bg-amber-500/10 border border-amber-400/40 rounded-xl p-2.5 space-y-2 max-w-sm mx-auto">
                      <div className="text-[11px] font-bold text-amber-300">
                        {anyMateHasCards
                          ? 'No cards left — Pass Turn to a Teammate:'
                          : 'No teammate has cards — Pass Turn to:'}
                      </div>
                      <div className="flex flex-wrap justify-center gap-1.5">
                        {list.map((p) => {
                          const disabled = p.hand.length === 0;
                          return (
                            <button
                              key={p.id}
                              type="button"
                              disabled={disabled}
                              onClick={() => {
                                setTurnIdx(p.id);
                                if (mode === 'pass') setViewIdx(p.id);
                                addLog(`Turn passed from ${viewer.name} (0 cards) to ${p.name}.`, 'info');
                              }}
                              className={
                                disabled
                                  ? 'px-3 py-1 rounded-lg text-[11px] font-bold bg-slate-800/60 text-slate-500 border border-slate-700/60 cursor-not-allowed'
                                  : 'px-3 py-1 rounded-lg text-[11px] font-bold bg-amber-500 hover:bg-amber-400 text-slate-950 transition'
                              }
                            >
                              {p.name} ({p.hand.length})
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  );
                })()}
              </div>
            ) : (
              <div className="space-y-2">
                {viewerHandRows.map((row) => (
                  <div key={row.type} className="mobile-hand flex flex-wrap items-center justify-center gap-y-2">
                    {row.groups.map((grp, idx) => (
                      <div key={grp.set.key} className="flex items-center">
                        {idx > 0 && <div className="w-3 sm:w-4 flex-shrink-0" aria-hidden="true" />}
                        <div className="flex gap-1">
                          {grp.cards.map((c, cIdx) => (
                            <div
                              key={`${c.suit}_${c.rank}_${cIdx}`}
                              className={`lit-card-enter flex-shrink-0 rounded-md overflow-hidden border border-amber-400/25 shadow-lg hover:-translate-y-1 transition-transform aspect-[2/3] ${
                                largeCards ? 'w-14 sm:w-16' : 'w-12 sm:w-14'
                              }`}
                            >
                              <img src={getCardImagePath(c.suit, c.rank)} alt={cardLabel(c.suit, c.rank)} className="w-full h-full object-cover select-none" draggable={false} />
                            </div>
                          ))}
                        </div>
                      </div>
                    ))}
                  </div>
                ))}
              </div>
            )}
          </section>

          {canCall && ((viewer?.hand.length ?? 0) > 0 || Boolean(tableSetKey)) && (
            <section className="order-4 space-y-2.5">
              <div className="rounded-2xl bg-black border border-slate-800 px-3 py-3 space-y-2">
                <div className="text-center text-base font-extrabold tracking-[0.12em] text-white">CHOOSE CARD</div>
                <div className="grid grid-cols-2 gap-4 pt-1">
                  <div className="space-y-1.5">
                    <div className="grid grid-cols-2 gap-2 place-items-center">
                      {majorSets.map((s) => {
                        const legal = tableSetKey ? tableSetKey === s.key : !claimedSets[s.key] && viewer?.hand.some((c) => c.setKey === s.key);
                        const isSelected = activeSetKey === s.key;
                        return (
                          <button
                            key={s.key}
                            type="button"
                            disabled={!legal}
                            onClick={() => { setSelSet(s.key); setSelRank(null); }}
                            className={`relative w-14 sm:w-16 aspect-[2/3] rounded-md flex items-center justify-center transition ${isSelected ? 'lit-suit-selected z-10' : legal ? 'hover:scale-105 cursor-pointer' : 'opacity-40 cursor-not-allowed'}`}
                          >
                            {isSelected ? (
                              <img src={getSuitEmblemPath(s.suit)} alt={s.label} className="w-[125%] h-[125%] max-w-none object-contain lit-glow-anim select-none" draggable={false} />
                            ) : (
                              <img src={getSuiteCardPath(s.suit, 'major', !legal)} alt={s.label} className="w-full h-full object-cover rounded-md select-none" draggable={false} />
                            )}
                          </button>
                        );
                      })}
                    </div>
                    <div className="text-center text-xs font-extrabold tracking-[0.16em] text-rose-500 uppercase pt-0.5">MAJORS</div>
                  </div>
                  <div className="space-y-1.5">
                    <div className="grid grid-cols-2 gap-2 place-items-center">
                      {minorSets.map((s) => {
                        const legal = tableSetKey ? tableSetKey === s.key : !claimedSets[s.key] && viewer?.hand.some((c) => c.setKey === s.key);
                        const isSelected = activeSetKey === s.key;
                        return (
                          <button
                            key={s.key}
                            type="button"
                            disabled={!legal}
                            onClick={() => { setSelSet(s.key); setSelRank(null); }}
                            className={`relative w-14 sm:w-16 aspect-[2/3] rounded-md flex items-center justify-center transition ${isSelected ? 'lit-suit-selected z-10' : legal ? 'hover:scale-105 cursor-pointer' : 'opacity-40 cursor-not-allowed'}`}
                          >
                            {isSelected ? (
                              <img src={getSuitEmblemPath(s.suit)} alt={s.label} className="w-[125%] h-[125%] max-w-none object-contain lit-glow-anim select-none" draggable={false} />
                            ) : (
                              <img src={getSuiteCardPath(s.suit, 'minor', !legal)} alt={s.label} className="w-full h-full object-cover rounded-md select-none" draggable={false} />
                            )}
                          </button>
                        );
                      })}
                    </div>
                    <div className="text-center text-xs font-extrabold tracking-[0.16em] text-sky-400 uppercase pt-0.5">MINORS</div>
                  </div>
                </div>
              </div>

              {activeSetObj && (
                <div className="flex items-center justify-center gap-1.5 sm:gap-3 py-2 px-1">
                  {activeSetObj.ranks.map((r) => {
                    const isBlocked = allHeldOrTable.includes(r);
                    const isSelected = selRank === r;
                    return (
                      <button
                        key={r}
                        type="button"
                        disabled={isBlocked}
                        onClick={() => setSelRank(r)}
                        className={`relative flex items-center justify-center transition ${isSelected ? 'lit-rank-selected z-10' : isBlocked ? 'opacity-25 grayscale cursor-not-allowed' : 'hover:scale-110 cursor-pointer'}`}
                      >
                        <img
                          src={getRankGlyphPath(activeSetObj.type as 'major' | 'minor', r)}
                          alt={r}
                          className={`h-11 sm:h-14 w-auto object-contain select-none ${isSelected ? 'lit-rank-glow-anim' : ''}`}
                          draggable={false}
                        />
                      </button>
                    );
                  })}
                </div>
              )}

              {/* Players panel immediately below suit/rank selection and above Call button on caller's turn */}
              <div className="rounded-xl bg-[#050912] border border-slate-800 px-2.5 py-2.5 space-y-2">
                <div className="text-center text-xs font-extrabold tracking-[0.14em] text-amber-200">
                  {activeSetObj ? 'SELECT PLAYER' : 'PLAYERS'}
                </div>
                <div className="grid grid-cols-2 gap-2">
                  <div className="space-y-1.5">
                    <div className="text-[11px] font-extrabold text-amber-400 px-0.5">GOLD</div>
                    {ownTeamPlayers.map((p) => renderSeatRow(p, myTeam, false))}
                  </div>
                  <div className="space-y-1.5">
                    <div className="text-[11px] font-extrabold text-sky-400 px-0.5 text-right">COBALT</div>
                    {oppTeamPlayers.map((p) => renderSeatRow(p, oppTeam, true))}
                  </div>
                </div>
              </div>

              {activeSetObj && (
                <button
                  disabled={!selRank || selTarget === null}
                  onClick={handleCallClick}
                  className="w-full py-2.5 rounded-xl font-extrabold text-sm bg-teal-600 hover:bg-teal-500 text-white disabled:bg-slate-800/80 disabled:text-slate-500 transition shadow"
                >
                  {selTarget === null
                    ? 'Tap a player above'
                    : !selRank
                      ? 'Pick a rank glyph above'
                      : `${t(lang, 'callBtn')} (${players[selTarget]?.name})`}
                </button>
              )}
            </section>
          )}

          <section className="order-6 rounded-2xl border border-slate-700/80 bg-[#0b1220] px-3 py-3 space-y-2.5">
            <div className="text-center text-base font-extrabold tracking-[0.2em] text-white">CONTROLS</div>
            <div className="flex flex-wrap items-center justify-center gap-2">
              {mode === 'ai' && (
                <>
                  <button
                    onClick={() => setPaused((p) => !p)}
                    className={`px-3 py-1 rounded-lg text-[11px] font-bold border ${paused ? 'bg-emerald-600 border-emerald-400 text-white' : 'bg-amber-500/20 border-amber-500/40 text-amber-300'}`}
                  >
                    {paused ? 'Resume AI' : 'Pause AI'}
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
              <button
                onClick={() => {
                  const next = !muted;
                  setMuted(next);
                  sound.setMuted(next);
                }}
                className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-[11px] font-bold border ${muted ? 'bg-rose-500/20 border-rose-500/40 text-rose-300' : 'bg-slate-800 border-slate-700 text-slate-200'}`}
              >
                <Music className="w-3 h-3" />
                <span>{muted ? 'SFX On' : 'SFX Off'}</span>
              </button>
              <input
                type="range"
                min={0}
                max={100}
                value={muted ? 0 : sfxVolume}
                onChange={(e) => {
                  const v = Number(e.target.value);
                  setSfxVolume(v);
                  if (v > 0 && muted) setMuted(false);
                  if (v === 0 && !muted) setMuted(true);
                }}
                aria-label="SFX volume"
                className="w-16 accent-amber-400 cursor-pointer"
              />
              <button
                onClick={() => setAutoFocusTable((v) => !v)}
                className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-[11px] font-bold border ${
                  autoFocusTable
                    ? 'bg-amber-500/20 border-amber-400/60 text-amber-200'
                    : 'bg-slate-800 border-slate-700 text-slate-400'
                }`}
              >
                AutoFocus: {autoFocusTable ? 'On' : 'Off'}
              </button>
              <select aria-label="Table felt theme" value={tableTheme} onChange={(e) => setTableTheme(e.target.value as TableThemeKey)} className="bg-slate-800 border border-slate-700 text-[11px] rounded-lg px-2 py-1 text-slate-200">
                <option value="midnight">Felt: Midnight</option>
                <option value="emerald">Felt: Emerald</option>
                <option value="burgundy">Felt: Burgundy</option>
                <option value="navy">Felt: Navy</option>
              </select>
              <select aria-label="Sound mood" value={soundMood} onChange={(e) => {
                const m = e.target.value as SoundMoodKey;
                setSoundMood(m);
                playSuspenseDrumSound(mutedRef.current, sfxVolumeRef.current / 100, m);
              }} className="bg-slate-800 border border-slate-700 text-[11px] rounded-lg px-2 py-1 text-slate-200">
                <option value="royal">Mood: Royal</option>
                <option value="arcade">Mood: Arcade</option>
                <option value="lounge">Mood: Lounge</option>
              </select>
              <select aria-label="Catchphrase" value={catchphrase} onChange={(e) => {
                const p = e.target.value;
                setCatchphrase(p);
                if (p) {
                  setCatchphraseBanner({ id: Date.now(), sender: viewer?.name || 'You', text: p });
                  if (catchphraseTimerRef.current) window.clearTimeout(catchphraseTimerRef.current);
                  catchphraseTimerRef.current = window.setTimeout(() => setCatchphraseBanner(null), 2400);
                }
              }} className="bg-slate-800 border border-slate-700 text-[11px] rounded-lg px-2 py-1 text-amber-200">
                {CATCHPHRASE_OPTIONS.map((cp) => <option key={cp || 'none'} value={cp}>{cp ? `Phrase: ${cp}` : 'Phrase: Off'}</option>)}
              </select>
              <button onClick={() => setMemoryHelperEnabled((v) => !v)} className={`px-2.5 py-1 rounded-lg text-[11px] font-bold border ${memoryHelperEnabled ? 'bg-teal-500/25 border-teal-400 text-teal-200' : 'bg-slate-800 border-slate-700 text-slate-400'}`}>
                Memory Dots: {memoryHelperEnabled ? 'On' : 'Off'}
              </button>
              <select
                value={feedMode}
                onChange={(e) => setFeedMode(e.target.value as FeedMode)}
                aria-label="Live Move Feed mode"
                className="bg-slate-800 border border-slate-700 rounded-lg px-2 py-1 text-[11px] font-bold text-slate-200"
              >
                <option value="off">Feed: OFF</option>
                <option value="moves">Feed: Moves Only</option>
                <option value="trainer">Feed: Trainer Mode</option>
                  <option value="baby">Feed: Baby Mode</option>
              </select>
              <button onClick={() => setEditingTeamNames((v) => !v)} className="px-2.5 py-1 rounded-lg text-[11px] font-semibold bg-slate-800 border border-slate-700 text-slate-200">
                Team Names
              </button>
              {editingTeamNames && (
                <div className="w-full flex flex-wrap items-center justify-center gap-1.5 pt-1">
                  <input value={customTeamNameA} onChange={(e) => setCustomTeamNameA(e.target.value.slice(0, 20))} className="w-28 bg-slate-900 border border-amber-500/40 rounded-lg px-2 py-1 text-[11px] text-amber-200" />
                  <input value={customTeamNameB} onChange={(e) => setCustomTeamNameB(e.target.value.slice(0, 20))} className="w-28 bg-slate-900 border border-sky-500/40 rounded-lg px-2 py-1 text-[11px] text-sky-200" />
                </div>
              )}
              <button onClick={onBack} className="px-3 py-1 rounded-lg text-[11px] font-bold bg-slate-800 border border-slate-700 text-slate-200">Home</button>
            </div>
          </section>
        </div>

        {/* RIGHT COLUMN (Desktop): Players, Live Move Feed */}
        <div className={mobileView ? 'contents' : 'contents lg:flex lg:flex-col lg:gap-3 lg:col-span-3'}>
          {!(canCall && ((viewer?.hand.length ?? 0) > 0 || Boolean(tableSetKey))) && (
          <section className="order-3 rounded-2xl bg-[#050912] border border-slate-800 px-2.5 sm:px-3 py-3 space-y-2">
            <div className="text-center text-base font-extrabold tracking-[0.12em] text-white">PLAYERS</div>
            <div className="grid grid-cols-2 gap-2">
              <div className="space-y-1.5">
                <div className="text-[11px] font-extrabold text-amber-400 px-0.5">GOLD</div>
                {ownTeamPlayers.map((p) => renderSeatRow(p, myTeam, false))}
              </div>
              <div className="space-y-1.5">
                <div className="text-[11px] font-extrabold text-sky-400 px-0.5 text-right">COBALT</div>
                {oppTeamPlayers.map((p) => renderSeatRow(p, oppTeam, true))}
              </div>
            </div>
          </section>
          )}

          <aside onScroll={() => { feedScrollPauseUntilRef.current = Date.now() + 2000; }} className="order-9 bg-slate-900/90 border border-slate-800 rounded-2xl p-3 space-y-2 max-h-[340px] lg:max-h-[calc(100vh-110px)] lg:min-h-[540px] lg:flex-1 overflow-y-auto">
            <div className="flex items-center justify-between border-b border-slate-800 pb-1.5">
              <span className="text-xs font-bold text-white uppercase tracking-wider">{t(lang, 'liveMoveFeed')}</span>
              <div className="flex bg-slate-800 rounded-lg p-0.5 border border-slate-700">
                <button onClick={() => setMobileView(false)} className={`px-2 py-0.5 rounded text-[10px] font-semibold ${!mobileView ? 'bg-teal-600 text-white' : 'text-slate-300'}`}>Wide</button>
                <button onClick={() => setMobileView(true)} className={`px-2 py-0.5 rounded text-[10px] font-semibold ${mobileView ? 'bg-teal-600 text-white' : 'text-slate-300'}`}>Mobile</button>
              </div>
            </div>
            {feedMode === 'off' ? (
              <div className="text-center text-xs text-slate-400 bg-slate-800/40 border border-dashed border-slate-700 rounded-xl py-4 px-3">
                Live Move Feed is turned <strong className="text-rose-300">OFF</strong> by the host. Moves are still recorded in the background and will appear once switched back on.
              </div>
) : feedMode === 'baby' ? (
              renderBabyFeedMatrix(
                moves.map((m) => m.text),
                players.map((p) => ({ name: p.name, team: p.team, count: p.hand.length, isMe: p.id === viewer?.id })),
                new Set((viewer?.hand || []).map((c) => `${c.rank}${getSuitMeta(c.suit).symbol}`)),
                claimedSets,
                collapsedBabySets,
                (key) => setCollapsedBabySets((prev) => ({ ...prev, [key]: !prev[key] })),
                (nextVal) => {
                  const next: Record<string, boolean> = {};
                  ALL_SETS.forEach((st) => { next[st.key] = nextVal; });
                  setCollapsedBabySets(next);
                },
                customTeamNameA,
                customTeamNameB
              )
            ) : feedMode === 'trainer' ? (
              <div className="space-y-2">
                <div className="text-[10px] font-semibold text-teal-300 bg-teal-500/10 border border-teal-500/30 rounded-lg px-2 py-1">
                  Trainer Mode — ordered Hearts → Spades → Diamonds → Clovers (Minor/Major)
                </div>
                {(() => {
                  const notes = computeTrainerHintsFromFeed(moves.map((m) => m.text), players.map((p) => p.name));
                  if (notes.length === 0) {
                    return (
                      <div className="text-center text-[11px] text-slate-400 py-3">
                        No clues recorded yet. Make a few calls to see deduced hands!
                      </div>
                    );
                  }
                  return notes.map((n) => (
                    <div key={n.name} className="rounded-xl bg-slate-800/70 border border-slate-700/60 p-2 space-y-1">
                      <div className="text-[11px] font-extrabold text-amber-300">{n.name}</div>
                      {n.holds.size > 0 && (
                        <div className="flex flex-wrap items-center gap-1 text-[10px]">
                          <span className="text-emerald-300 font-bold">Holds:</span>
                          {Array.from(n.holds).map((c) => (
                            <span key={c} className="px-1.5 py-0.5 rounded bg-emerald-500/20 border border-emerald-500/40 font-bold text-white">
                              <ColoredCardText text={c} />
                            </span>
                          ))}
                        </div>
                      )}
                      {n.hasSuites.size > 0 && (
                        <div className="flex flex-wrap items-center gap-1 text-[10px]">
                          <span className="text-sky-300 font-bold">≥1 in:</span>
                          {Array.from(n.hasSuites).map((s) => (
                            <span key={s} className="px-1.5 py-0.5 rounded bg-sky-500/20 border border-sky-500/40 font-bold text-sky-100">
                              {s}
                            </span>
                          ))}
                        </div>
                      )}
                      {n.notHas.size > 0 && (
                        <div className="flex flex-wrap items-center gap-1 text-[10px]">
                          <span className="text-rose-300 font-bold">Not:</span>
                          {Array.from(n.notHas).slice(-8).map((c) => (
                            <span key={c} className="px-1.5 py-0.5 rounded bg-rose-500/15 border border-rose-500/30 font-semibold text-rose-100">
                              <ColoredCardText text={c} />
                            </span>
                          ))}
                        </div>
                      )}
                    </div>
                  ));
                })()}
              </div>
            ) : (
              <>
                <div className="flex flex-wrap gap-1 pb-1">
                  <button type="button" onClick={() => setMoveSuiteFilter('all')} className={`px-2 py-0.5 rounded-full text-[9px] font-bold border ${moveSuiteFilter === 'all' ? 'bg-teal-600 border-teal-400 text-white' : 'bg-slate-800 border-slate-700 text-slate-300'}`}>All</button>
                  {ALL_SETS.map((s) => (
                    <button key={s.key} type="button" onClick={() => setMoveSuiteFilter(s.key)} className={`px-1.5 py-0.5 rounded-full text-[9px] font-bold border ${moveSuiteFilter === s.key ? 'bg-amber-500/30 border-amber-400 text-amber-200' : 'bg-slate-800 border-slate-700 text-slate-300'}`}>
                      {getSuitMeta(s.suit).symbol}{s.type === 'major' ? 'M' : 'm'}
                    </button>
                  ))}
                </div>
                {moves
                  .filter((m) => matchesMoveSuiteFilter(m.text, moveSuiteFilter))
                  .map((m) => (
                    <div key={m.id} className="text-xs rounded-lg bg-slate-800/70 border border-slate-700/60 px-2.5 py-1.5 text-slate-200">
                      <ColoredCardText text={m.text} />
                    </div>
                  ))}
              </>
            )}
          </aside>
        </div>
      </div>
    </div>
  );
}
