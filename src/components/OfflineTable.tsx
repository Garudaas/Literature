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

type ReactionKind = 'nice_steal' | 'great_call' | 'thinking' | 'unlucky' | 'sharp_memory' | 'gg' | 'default';

function getReactionKind(text: string): ReactionKind {
  const t = (text || '').toLowerCase();
  if (t.includes('nice steal')) return 'nice_steal';
  if (t.includes('great call')) return 'great_call';
  if (t.includes('thinking')) return 'thinking';
  if (t.includes('unlucky')) return 'unlucky';
  if (t.includes('sharp memory')) return 'sharp_memory';
  if (t.includes('gg')) return 'gg';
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

function getMoodWave(mood: SoundMoodKey): OscillatorType {
  if (mood === 'arcade') return 'square';
  if (mood === 'lounge') return 'sine';
  return 'triangle';
}

function playSuspenseDrumSound(isMuted: boolean, volumeScale = 0.8, mood: SoundMoodKey = 'royal') {
  if (isMuted || volumeScale <= 0 || typeof window === 'undefined') return;
  try {
    const AudioCtx = window.AudioContext || (window as any).webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    const now = ctx.currentTime;
    const wave = getMoodWave(mood);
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

function playTimerTickSound(isMuted: boolean, volumeScale = 0.8) {
  if (isMuted || volumeScale <= 0 || typeof window === 'undefined') return;
  try {
    const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    if (ctx.state === 'suspended') ctx.resume().catch(() => {});
    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(920, now);
    osc.frequency.exponentialRampToValueAtTime(620, now + 0.055);
    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.linearRampToValueAtTime(0.11 * volumeScale, now + 0.005);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.065);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(now);
    osc.stop(now + 0.075);
    window.setTimeout(() => ctx.close().catch(() => {}), 220);
  } catch {
    // ignore Web Audio errors
  }
}

function playSoftNudgeSound(isMuted: boolean, volumeScale = 0.85) {
  if (isMuted || volumeScale <= 0 || typeof window === 'undefined') return;
  try {
    const AudioCtx = window.AudioContext || (window as any).webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    const now = ctx.currentTime;
    const notes = [
      { f: 523.25, t: 0, d: 0.22 },
      { f: 659.25, t: 0.14, d: 0.28 },
    ];
    notes.forEach(({ f, t, d }) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(f, now + t);
      gain.gain.setValueAtTime(0.0001, now + t);
      gain.gain.linearRampToValueAtTime(0.065 * volumeScale, now + t + 0.025);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + t + d);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(now + t);
      osc.stop(now + t + d + 0.02);
    });
    window.setTimeout(() => ctx.close().catch(() => {}), 700);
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
    if (ctx.state === 'suspended') {
      ctx.resume().catch(() => {});
    }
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
      volume = 0.16 * volumeScale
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
      // Crisp applause bursts (clapping hands)
      const noiseBuf = makeNoiseBuffer(0.09);
      const clapTimes = [0, 0.21, 0.42, 0.63, 0.86, 1.08, 1.3];
      clapTimes.forEach((offset, idx) => {
        const start = now + offset + (idx === 0 ? 0 : (Math.random() - 0.5) * 0.012);
        [0, 0.008].forEach((layerOffset, layerIdx) => {
          const srcNode = ctx.createBufferSource();
          srcNode.buffer = noiseBuf;
          const filter = ctx.createBiquadFilter();
          filter.type = 'bandpass';
          filter.frequency.value = 1150 + Math.random() * 650;
          filter.Q.value = layerIdx === 0 ? 1.4 : 2.2;
          const gain = ctx.createGain();
          const peak = (layerIdx === 0 ? 0.34 : 0.16) * (idx === clapTimes.length - 1 ? 0.72 : 1);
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
      // Fire whoosh + warm crackling embers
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
      wGain.gain.linearRampToValueAtTime(0.32, now + 0.12);
      wGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.95);
      whoosh.connect(wFilter);
      wFilter.connect(wGain);
      wGain.connect(ctx.destination);
      whoosh.start(now);
      whoosh.stop(now + 0.96);

      const crackleBuf = makeNoiseBuffer(0.04);
      [0.25, 0.39, 0.52, 0.68, 0.85, 1.02, 1.22, 1.44].forEach((t) => {
        const c = ctx.createBufferSource();
        c.buffer = crackleBuf;
        const f = ctx.createBiquadFilter();
        f.type = 'highpass';
        f.frequency.value = 1800 + Math.random() * 1400;
        const g = ctx.createGain();
        g.gain.setValueAtTime(0.14 + Math.random() * 0.08, now + t);
        g.gain.exponentialRampToValueAtTime(0.0001, now + t + 0.035);
        c.connect(f);
        f.connect(g);
        g.connect(ctx.destination);
        c.start(now + t);
        c.stop(now + t + 0.04);
      });
    } else if (kind === 'thinking') {
      // Curious rising "hmm?" plucked marimba/bubble notes
      playTone(392, 415, 0.0, 0.18, 'sine', 0.14);
      playTone(440, 466, 0.22, 0.2, 'sine', 0.14);
      playTone(523.25, 587.33, 0.46, 0.34, 'triangle', 0.12);
      playTone(659.25, 659.25, 0.92, 0.22, 'sine', 0.08);
    } else if (kind === 'unlucky') {
      // Sad descending womp-womp, then playful laugh pops
      playTone(330, 293.66, 0.0, 0.34, 'triangle', 0.16);
      playTone(277.18, 220, 0.36, 0.46, 'triangle', 0.17);
      // Bouncy laugh/chuckle notes
      [0.98, 1.14, 1.30, 1.48, 1.66].forEach((t, i) => {
        playTone(480 + (i % 2 === 0 ? 60 : 0), 620 + (i % 2 === 0 ? 80 : 20), t, 0.11, 'sine', 0.14);
      });
    } else if (kind === 'sharp_memory') {
      // Dart whoosh + bullseye thud + crisp ding
      const dartBuf = makeNoiseBuffer(0.22);
      const dart = ctx.createBufferSource();
      dart.buffer = dartBuf;
      const df = ctx.createBiquadFilter();
      df.type = 'bandpass';
      df.frequency.setValueAtTime(1600, now);
      df.frequency.exponentialRampToValueAtTime(420, now + 0.2);
      const dg = ctx.createGain();
      dg.gain.setValueAtTime(0.0001, now);
      dg.gain.linearRampToValueAtTime(0.22, now + 0.06);
      dg.gain.exponentialRampToValueAtTime(0.0001, now + 0.22);
      dart.connect(df);
      df.connect(dg);
      dg.connect(ctx.destination);
      dart.start(now);
      dart.stop(now + 0.22);

      // Thud + bullseye chime
      playTone(150, 55, 0.22, 0.12, 'triangle', 0.28);
      playTone(1046.5, 1046.5, 0.25, 0.55, 'sine', 0.14);
      playTone(1567.98, 1567.98, 0.32, 0.55, 'sine', 0.11);
    } else if (kind === 'gg') {
      // Celebratory golden trophy fanfare + sparkle chimes
      const chord = [
        [523.25, 0.0, 0.22],
        [659.25, 0.14, 0.22],
        [783.99, 0.28, 0.24],
        [1046.5, 0.44, 0.72],
        [1318.5, 0.62, 0.62],
        [1567.98, 0.80, 0.65],
      ] as const;
      chord.forEach(([freq, t, dur]) => {
        playTone(freq, freq, t, dur, 'triangle', 0.14);
        playTone(freq * 2, freq * 2, t + 0.04, dur * 0.7, 'sine', 0.05);
      });
    } else {
      playTone(587.33, 659.25, 0, 0.16, 'sine', 0.12);
    }

    window.setTimeout(() => {
      ctx.close().catch(() => {});
    }, 2600);
  } catch {
    // Ignore autoplay/Web Audio errors gracefully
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
  const [mobileView, setMobileView] = useState(() => window.innerWidth < 1024);

  useEffect(() => {
    const handleResize = () => {
      setMobileView(window.innerWidth < 1024);
    };
    window.addEventListener('resize', handleResize);
    return () => window.removeEventListener('resize', handleResize);
  }, []);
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

  const [sfxVolume, setSfxVolume] = useState(() => {
    try {
      const saved = Number(localStorage.getItem('lit_sfx_volume'));
      return Number.isFinite(saved) && saved >= 0 && saved <= 100 ? saved : 85;
    } catch {
      return 85;
    }
  });
  const [rematchBusy, setRematchBusy] = useState(false);
  const [autoFocusTable, setAutoFocusTable] = useState(() => {
    try {
      const saved = localStorage.getItem('lit_autofocus_table');
      return saved === null ? true : saved === 'true';
    } catch {
      return true;
    }
  });
  const [tableFocusPulse, setTableFocusPulse] = useState(false);
  const [callerChoosingActive, setCallerChoosingActive] = useState(false);
  const [quickPickerSlot, setQuickPickerSlot] = useState<'suite' | 'rank' | 'player' | null>(null);
  const [lastNudgeOrTurnAt, setLastNudgeOrTurnAt] = useState(() => Date.now());
  const [nudgeNowMs, setNudgeNowMs] = useState(() => Date.now());
  const [nudgeAnim, setNudgeAnim] = useState<{ id: number; sender: string } | null>(null);
  const [receivedNudgeCount, setReceivedNudgeCount] = useState(0);
  const [pendingIntraConfirm, setPendingIntraConfirm] = useState<{ targetId: string; targetName: string; setKey: string; suit: string; rank: string } | null>(null);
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
  const [lightningMode, setLightningMode] = useState(false);
  const [customTeamNameA, setCustomTeamNameA] = useState('Team Gold');
  const [customTeamNameB, setCustomTeamNameB] = useState('Team Cobalt');
  const [editingTeamNames, setEditingTeamNames] = useState(false);
  const [lastStolenSetKey, setLastStolenSetKey] = useState<string | null>(null);
  const [stealStreakSeatId, setStealStreakSeatId] = useState<string | null>(null);
  const [stealStreakCount, setStealStreakCount] = useState(0);
  const [streakBanner, setStreakBanner] = useState<{ id: number; text: string } | null>(null);
  const [catchphraseBanner, setCatchphraseBanner] = useState<{ id: number; sender: string; text: string } | null>(null);
  const [suspenseActive, setSuspenseActive] = useState(false);
  const [specVotes, setSpecVotes] = useState<Record<string, 'yes' | 'no'>>({});
  const [specScores, setSpecScores] = useState<Record<string, { name: string; right: number; total: number }>>({});
  const [mySpecVote, setMySpecVote] = useState<'yes' | 'no' | null>(null);
  const [nudgeAlertsMuted, setNudgeAlertsMuted] = useState(() => {
    try {
      return localStorage.getItem('lit_mute_nudge_alerts') === 'true';
    } catch {
      return false;
    }
  });
  const mutedRef = useRef(prefs.soundMuted);
  const sfxVolumeRef = useRef(85);
  const autoFocusRef = useRef(true);
  const mobileViewRef = useRef(false);
  const tableSectionRef = useRef(null as HTMLElement | null);
  const feedScrollPauseUntilRef = useRef(0);
  const focusPulseTimerRef = useRef(null as number | null);
  const choosingTimerRef = useRef(null as number | null);
  const nudgeAnimTimerRef = useRef(null as number | null);
  const previewBroadcastTimerRef = useRef(null as number | null);
  const userIdRef = useRef(userId);
  const isMyTurnRef = useRef(false);
  const nudgeAlertsMutedRef = useRef(false);
  const soundMoodRef = useRef('royal' as SoundMoodKey);
  const specVotesRef = useRef({} as Record<string, 'yes' | 'no'>);
  const lastScoredPendingIdRef = useRef('');
  const suspenseTimerRef = useRef(null as number | null);
  const streakTimerRef = useRef(null as number | null);
  const catchphraseTimerRef = useRef(null as number | null);
  const wakeLockRef = useRef(null as any);
  const victoryConfettiFiredRef = useRef(false);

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
    userIdRef.current = userId;
  }, [userId]);

  useEffect(() => {
    nudgeAlertsMutedRef.current = nudgeAlertsMuted;
    try {
      localStorage.setItem('lit_mute_nudge_alerts', String(nudgeAlertsMuted));
    } catch {
      // ignore storage errors
    }
  }, [nudgeAlertsMuted]);

  const focusLiteratureTable = (kind?: 'preview' | 'call') => {
    if (kind === 'preview') {
      setCallerChoosingActive(true);
      if (choosingTimerRef.current) window.clearTimeout(choosingTimerRef.current);
      choosingTimerRef.current = window.setTimeout(() => setCallerChoosingActive(false), 5000);
    } else if (kind === 'call') {
      setCallerChoosingActive(false);
      try {
        if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
          navigator.vibrate(35);
        }
      } catch {
        // ignore vibrate errors
      }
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
    specVotesRef.current = specVotes;
  }, [specVotes]);

  useEffect(() => {
    const onVisible = () => {
      if (document.visibilityState === 'visible') {
        loadAll();
      }
    };
    document.addEventListener('visibilitychange', onVisible);
    return () => document.removeEventListener('visibilitychange', onVisible);
  }, []);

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
    const kind = getReactionKind(text);
    setCenterReaction({ id, sender, text });
    playReactionSound(kind, mutedRef.current, sfxVolumeRef.current / 100);
    window.setTimeout(() => {
      setCenterReaction((cur) => (cur?.id === id ? null : cur));
    }, kind === 'unlucky' || kind === 'gg' ? 2700 : 2400);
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
          const tickCallerTeam = loadedPlayers.find((lp) => lp.id === g.pending_call.callerSeatId)?.team;
          const teamColors = tickCallerTeam === 'B'
            ? ['#38bdf8', '#0284c7', '#e0f2fe', '#ffffff']
            : ['#fbbf24', '#d97706', '#fef3c7', '#ffffff'];
          confetti({ particleCount: 100, spread: 75, origin: { y: 0.6 }, colors: teamColors });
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
      .on('broadcast', { event: 'table_focus' }, ({ payload }) => {
        if (!payload) return;
        if (payload.kind === 'call') {
          focusLiteratureTable('call');
        } else if (payload.kind === 'preview' && payload.senderId !== userIdRef.current) {
          focusLiteratureTable('preview');
        }
      })
      .on('broadcast', { event: 'room_settings' }, ({ payload }) => {
        if (!payload) return;
        if (typeof payload.teamA === 'string' && payload.teamA.trim()) setCustomTeamNameA(payload.teamA.trim().slice(0, 20));
        if (typeof payload.teamB === 'string' && payload.teamB.trim()) setCustomTeamNameB(payload.teamB.trim().slice(0, 20));
        if (typeof payload.lightning === 'boolean') setLightningMode(payload.lightning);
        if (typeof payload.memoryHelper === 'boolean') setMemoryHelperEnabled(payload.memoryHelper);
        if (payload.feedMode === 'off' || payload.feedMode === 'moves' || payload.feedMode === 'trainer' || payload.feedMode === 'baby') setFeedMode(payload.feedMode);
      })
      .on('broadcast', { event: 'catchphrase' }, ({ payload }) => {
        if (!payload?.text) return;
        setCatchphraseBanner({ id: Date.now(), sender: payload.sender || 'Player', text: String(payload.text).slice(0, 28) });
        if (catchphraseTimerRef.current) window.clearTimeout(catchphraseTimerRef.current);
        catchphraseTimerRef.current = window.setTimeout(() => setCatchphraseBanner(null), 2400);
      })
      .on('broadcast', { event: 'spec_vote' }, ({ payload }) => {
        if (!payload?.voterId || (payload.vote !== 'yes' && payload.vote !== 'no')) return;
        setSpecVotes((prev) => ({ ...prev, [payload.voterId]: payload.vote }));
        setSpecScores((prev) => {
          if (prev[payload.voterId]) return prev;
          return { ...prev, [payload.voterId]: { name: payload.voterName || 'Spectator', right: 0, total: 0 } };
        });
      })
      .on('broadcast', { event: 'nudge' }, ({ payload }) => {
        if (!payload) return;
        setLastNudgeOrTurnAt(Date.now());
        setNudgeNowMs(Date.now());
        setNudgeAnim({ id: Date.now(), sender: payload.sender || 'A teammate' });
        if (nudgeAnimTimerRef.current) window.clearTimeout(nudgeAnimTimerRef.current);
        nudgeAnimTimerRef.current = window.setTimeout(() => setNudgeAnim(null), 2600);
        if (isMyTurnRef.current) {
          setReceivedNudgeCount((c) => c + 1);
          if (!nudgeAlertsMutedRef.current) {
            playSoftNudgeSound(mutedRef.current, sfxVolumeRef.current / 100);
          }
        }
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

  // Keep mobile screen awake while actively playing
  useEffect(() => {
    if (matchOver || typeof navigator === 'undefined' || !('wakeLock' in navigator)) return;
    let active = true;
    const requestWakeLock = async () => {
      try {
        if (!active || document.visibilityState !== 'visible') return;
        const wl = await (navigator as any).wakeLock.request('screen');
        if (active) wakeLockRef.current = wl;
        else wl?.release?.().catch(() => {});
      } catch {
        // Wake Lock may be unsupported or blocked by battery saver
      }
    };
    requestWakeLock();
    const onVis = () => {
      if (document.visibilityState === 'visible') requestWakeLock();
    };
    document.addEventListener('visibilitychange', onVis);
    return () => {
      active = false;
      document.removeEventListener('visibilitychange', onVis);
      wakeLockRef.current?.release?.().catch(() => {});
      wakeLockRef.current = null;
    };
  }, [matchOver]);

  // Team-colored victory confetti burst when match ends
  useEffect(() => {
    if (!matchOver) {
      victoryConfettiFiredRef.current = false;
      return;
    }
    if (victoryConfettiFiredRef.current) return;
    victoryConfettiFiredRef.current = true;
    const winColors =
      pointsB > pointsA
        ? ['#38bdf8', '#0284c7', '#7dd3fc', '#ffffff']
        : pointsA > pointsB
          ? ['#fbbf24', '#d97706', '#fde68a', '#ffffff']
          : ['#fbbf24', '#38bdf8', '#ffffff'];
    confetti({ particleCount: 120, spread: 85, origin: { y: 0.55 }, colors: winColors });
    window.setTimeout(() => {
      confetti({ particleCount: 70, spread: 100, origin: { x: 0.25, y: 0.6 }, colors: winColors });
      confetti({ particleCount: 70, spread: 100, origin: { x: 0.75, y: 0.6 }, colors: winColors });
    }, 320);
  }, [matchOver, pointsA, pointsB]);

  // Soft Web Audio warning tick during final 5 seconds of turn timer
  useEffect(() => {
    if (timeLeft !== null && timeLeft > 0 && timeLeft <= 5 && !pendingCall && !matchOver && dealingAnimDone) {
      playTimerTickSound(mutedRef.current, sfxVolumeRef.current / 100);
    }
  }, [timeLeft, pendingCall, matchOver, dealingAnimDone]);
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
    setTimeLeft(lightningMode ? Math.min(15, turnSeconds) : turnSeconds);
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

  const handleRematch = async (shuffleTeams: boolean) => {
    if (rematchBusy || seatedPlayers.length === 0) return;
    setRematchBusy(true);
    try {
      const seats = [...seatedPlayers];
      if (shuffleTeams) {
        for (let i = seats.length - 1; i > 0; i--) {
          const j = Math.floor(Math.random() * (i + 1));
          const tmp = seats[i];
          seats[i] = seats[j];
          seats[j] = tmp;
        }
        await Promise.all(
          seats.map((p, idx) =>
            supabase
              .from('game_players')
              .update({ team: idx % 2 === 0 ? 'A' : 'B' })
              .eq('id', p.id)
          )
        );
      }

      // Build and shuffle full 48-card Literature deck
      const deck: Array<{ suit: string; rank: string; set_key: string }> = [];
      ALL_SETS.forEach((s) => {
        s.ranks.forEach((r) => {
          deck.push({ suit: s.suit, rank: r, set_key: s.key });
        });
      });
      for (let i = deck.length - 1; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1));
        const tmp = deck[i];
        deck[i] = deck[j];
        deck[j] = tmp;
      }

      // Clear old cards and re-deal evenly
      await supabase.from('game_cards').delete().eq('game_id', gameId);
      const cardRows = deck.map((card, idx) => ({
        game_id: gameId,
        owner_seat_id: seats[idx % seats.length].id,
        suit: card.suit,
        rank: card.rank,
        set_key: card.set_key,
        is_on_table: false,
        claimed_by_team: null,
      }));
      await supabase.from('game_cards').insert(cardRows);

      const starter = seats[Math.floor(Math.random() * seats.length)];
      await supabase
        .from('games')
        .update({
          claimed_sets: {},
          pending_call: null,
          current_turn_player_id: starter.id,
        })
        .eq('id', gameId);

      await supabase.from('game_moves').insert({
        game_id: gameId,
        message: shuffleTeams
          ? `🔁 Rematch started with shuffled teams! ${starter.display_name} goes first.`
          : `🔁 Rematch started! ${starter.display_name} goes first.`,
        tone: 'info',
      });

      setSelectedSetKey('');
      setSelectedRank('');
      setSelectedTargetSeatId('');
      victoryConfettiFiredRef.current = false;
      statsRecordedRef.current = false;
      sound.dealBurst(Math.min(seats.length * 2, 12));
    } catch (err) {
      console.error('Rematch failed:', err);
      showNotice('Rematch', 'Could not start rematch. Please try again.');
    } finally {
      setRematchBusy(false);
    }
  };

  // Laptop keyboard shortcuts: Enter to submit call, Escape to clear selection
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement | null)?.tagName?.toLowerCase();
      if (tag === 'input' || tag === 'textarea' || tag === 'select') return;
      if (e.key === 'Escape') {
        if (selectedRank || selectedTargetSeatId || selectedSetKey) {
          setSelectedRank('');
          setSelectedTargetSeatId('');
          setSelectedSetKey('');
        }
      } else if (e.key === 'Enter' && isMyTurn && !pendingCall && !matchOver) {
        if (selectedSetKey && selectedRank && selectedTargetSeatId) {
          e.preventDefault();
          handleCallClick();
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isMyTurn, pendingCall, matchOver, selectedSetKey, selectedRank, selectedTargetSeatId]);

  useEffect(() => {
    if (!isMyTurn || pendingCall || matchOver || isSpectator || !mySeat) return;
    if (!selectedSetKey && !selectedRank && !selectedTargetSeatId) return;
    if (previewBroadcastTimerRef.current) window.clearTimeout(previewBroadcastTimerRef.current);
    previewBroadcastTimerRef.current = window.setTimeout(() => {
      channelRef.current?.send({
        type: 'broadcast',
        event: 'table_focus',
        payload: { kind: 'preview', senderId: userIdRef.current },
      });
    }, 150);
    return () => {
      if (previewBroadcastTimerRef.current) window.clearTimeout(previewBroadcastTimerRef.current);
    };
  }, [isMyTurn, pendingCall, matchOver, isSpectator, mySeat, selectedSetKey, selectedRank, selectedTargetSeatId]);

  useEffect(() => {
    isMyTurnRef.current = isMyTurn;
  }, [isMyTurn]);

  useEffect(() => {
    if (!selectedTargetSeatId) return;
    const tSeat = seatedPlayers.find((p) => p.id === selectedTargetSeatId);
    const localOppTeam: 'A' | 'B' | null = mySeat?.team === 'A' ? 'B' : mySeat?.team === 'B' ? 'A' : null;
    if (!tSeat || cardCountFor(tSeat.id) <= 0 || (localOppTeam && tSeat.team === localOppTeam && isLockedToTable)) {
      setSelectedTargetSeatId(null);
    }
  }, [selectedTargetSeatId, seatedPlayers, isLockedToTable, mySeat]);

  useEffect(() => {
    setLastNudgeOrTurnAt(Date.now());
    setNudgeNowMs(Date.now());
    setReceivedNudgeCount(0);
    setQuickPickerSlot(null);
    setCallerChoosingActive(false);
  }, [currentTurnSeatId]);

  useEffect(() => {
    if (pendingCall) {
      setLastNudgeOrTurnAt(Date.now());
      setQuickPickerSlot(null);
      setCallerChoosingActive(false);

      if (pendingCall.status === 'awaiting_target' && (pendingCall.isIntra || tableCards.length >= 4)) {
        setSuspenseActive(true);
        playSuspenseDrumSound(mutedRef.current, sfxVolumeRef.current / 100, soundMoodRef.current);
        if (suspenseTimerRef.current) window.clearTimeout(suspenseTimerRef.current);
        suspenseTimerRef.current = window.setTimeout(() => setSuspenseActive(false), 1000);
      }

      const callKey = `${pendingCall.callerSeatId}-${pendingCall.targetSeatId}-${pendingCall.setKey}-${pendingCall.rank}-${pendingCall.status}`;
      if (pendingCall.status === 'collected' || pendingCall.status === 'missed' || pendingCall.status === 'wrong_reveal') {
        if (lastScoredPendingIdRef.current !== callKey) {
          lastScoredPendingIdRef.current = callKey;
          const actualYes = pendingCall.status === 'collected';
          const votes = specVotesRef.current;
          if (Object.keys(votes).length > 0) {
            setSpecScores((prev) => {
              const next = { ...prev };
              Object.entries(votes).forEach(([vid, v]) => {
                const cur = next[vid] || { name: 'Spectator', right: 0, total: 0 };
                next[vid] = { ...cur, right: cur.right + ((v === 'yes') === actualYes ? 1 : 0), total: cur.total + 1 };
              });
              return next;
            });
          }
          setSpecVotes({});
          setMySpecVote(null);

          if (pendingCall.status === 'collected') {
            setLastStolenSetKey(pendingCall.setKey);
            setStealStreakSeatId((prevSeat) => {
              const nextCount = prevSeat === pendingCall.callerSeatId ? stealStreakCount + 1 : 1;
              setStealStreakCount(nextCount);
              if (nextCount >= 3) {
                const cname = seatedPlayers.find((p) => p.id === pendingCall.callerSeatId)?.display_name || 'Caller';
                setStreakBanner({ id: Date.now(), text: `🔥 ${cname} is on a ${nextCount}-steal streak!` });
                if (streakTimerRef.current) window.clearTimeout(streakTimerRef.current);
                streakTimerRef.current = window.setTimeout(() => setStreakBanner(null), 2600);
              }
              return pendingCall.callerSeatId;
            });
            if (isMyTurnRef.current && catchphrase) {
              const sender = myRow?.display_name || 'Player';
              setCatchphraseBanner({ id: Date.now(), sender, text: catchphrase });
              if (catchphraseTimerRef.current) window.clearTimeout(catchphraseTimerRef.current);
              catchphraseTimerRef.current = window.setTimeout(() => setCatchphraseBanner(null), 2400);
              channelRef.current?.send({ type: 'broadcast', event: 'catchphrase', payload: { sender, text: catchphrase } });
            }
          } else {
            setStealStreakSeatId(null);
            setStealStreakCount(0);
          }
        }
      }
    }
  }, [pendingCall]);

  useEffect(() => {
    if (matchOver || pendingCall) return;
    const id = window.setInterval(() => setNudgeNowMs(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, [matchOver, pendingCall]);

  const broadcastRoomSettings = (patch: { teamA?: string; teamB?: string; lightning?: boolean; memoryHelper?: boolean; feedMode?: FeedMode }) => {
    const payload = {
      teamA: patch.teamA ?? customTeamNameA,
      teamB: patch.teamB ?? customTeamNameB,
      lightning: patch.lightning ?? lightningMode,
      memoryHelper: patch.memoryHelper ?? memoryHelperEnabled,
      feedMode: patch.feedMode ?? feedMode,
    };
    channelRef.current?.send({ type: 'broadcast', event: 'room_settings', payload });
  };

  const castSpectatorVote = (vote: 'yes' | 'no') => {
    setMySpecVote(vote);
    const voterName = myRow?.display_name || 'Spectator';
    setSpecVotes((prev) => ({ ...prev, [userId]: vote }));
    setSpecScores((prev) => prev[userId] ? prev : { ...prev, [userId]: { name: voterName, right: 0, total: 0 } });
    channelRef.current?.send({ type: 'broadcast', event: 'spec_vote', payload: { voterId: userId, voterName, vote } });
  };

  const handleSendNudge = () => {
    const sender = myRow?.display_name || 'Player';
    const now = Date.now();
    setLastNudgeOrTurnAt(now);
    setNudgeNowMs(now);
    setNudgeAnim({ id: now, sender });
    if (nudgeAnimTimerRef.current) window.clearTimeout(nudgeAnimTimerRef.current);
    nudgeAnimTimerRef.current = window.setTimeout(() => setNudgeAnim(null), 2600);
    channelRef.current?.send({
      type: 'broadcast',
      event: 'nudge',
      payload: { sender, at: now },
    });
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
      setPendingIntraConfirm({
        targetId: target.id,
        targetName: target.display_name,
        setKey: activeSetObj.key,
        suit: activeSetObj.suit,
        rank: selectedRank,
      });
      focusLiteratureTable('preview');
      return;
    }
    setPendingIntraConfirm(null);
    focusLiteratureTable('call');
    channelRef.current?.send({
      type: 'broadcast',
      event: 'table_focus',
      payload: { kind: 'call', senderId: userIdRef.current },
    });
    initiateCall(mySeat, target, activeSetObj.key, selectedRank);
  };

  const renderSeatRow = (p: SeatPlayer, team: 'A' | 'B', mirrored: boolean) => {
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
    const isTurn = p.id === currentTurnSeatId;
    const isSelectedTarget = selectedTargetSeatId === p.id;
    const isClickable =
      isMyTurn &&
      !matchOver &&
      Boolean(activeSetObj) &&
      !isMe &&
      count > 0 &&
      !(team === oppTeam && isLockedToTable);

    const nameColor = team === 'A' ? 'text-amber-300' : 'text-sky-300';
    const rowStyle = isSelectedTarget
      ? team === 'A'
        ? 'bg-amber-500/30 border-amber-300 ring-2 ring-amber-400/60 shadow-[0_0_14px_rgba(251,191,36,0.35)]'
        : 'bg-sky-500/30 border-sky-300 ring-2 ring-sky-400/60 shadow-[0_0_14px_rgba(56,189,248,0.4)]'
      : isTurn
        ? team === 'A'
          ? 'bg-amber-500/15 border-amber-400/80 shadow-[0_0_10px_rgba(251,191,36,0.2)]'
          : 'bg-sky-500/15 border-sky-400/80 shadow-[0_0_10px_rgba(56,189,248,0.2)]'
        : isClickable
          ? 'bg-[#090f1d] border-slate-700/80 hover:border-sky-400/70 hover:bg-sky-950/35 cursor-pointer'
          : 'bg-[#070c17] border-slate-800/80';

    const iconNode = p.is_ai ? (
      <img
        src={getAiIconPath(seatLogic)}
        alt={seatLogic}
        className="w-4 h-4 object-contain flex-shrink-0"
        draggable={false}
      />
    ) : (
      <VoiceStatusBadge status={vStatus} hostMuted={isHostMuted} />
    );

    const isLowCard = count === 1;
    const isEmptyHand = count === 0;
    const isOnStreak = stealStreakSeatId === p.id && stealStreakCount >= 3;
    const hasMemoryDot = memoryHelperEnabled && Boolean(activeSetObj) && moves.slice(0, 12).some((m) =>
      m.message.includes(p.display_name) && (m.message.includes(activeSetObj!.label) || m.message.includes(getSuitMeta(activeSetObj!.suit).symbol))
    );

    const badgesNode = (
      <>
        {isOnStreak && (
          <span title={`${stealStreakCount}-steal streak!`} className="px-1 rounded bg-orange-500/25 border border-orange-400/60 text-[9px] font-extrabold text-orange-200 animate-pulse flex-shrink-0">
            🔥{stealStreakCount}x
          </span>
        )}
        {isLowCard && !matchOver && (
          <span title="Only 1 card left!" className="px-1 rounded bg-amber-500/20 border border-amber-400/50 text-[8px] font-bold text-amber-300 flex-shrink-0">
            1!
          </span>
        )}
        {hasMemoryDot && (
          <span title="Recently active in selected suite" className="w-2 h-2 rounded-full bg-teal-300 shadow-[0_0_6px_rgba(94,234,212,0.9)] flex-shrink-0" />
        )}
        {hasConnIssue && (
          <span title="Connection issue / disconnected">
            <WifiOff className="w-3 h-3 text-rose-400 animate-pulse flex-shrink-0" />
          </span>
        )}
        {isDistracted && (
          <img
            src="/icons/emblems/status_away.png"
            alt="Distracted"
            title="Player distracted"
            className="h-4 w-auto object-contain flex-shrink-0"
            draggable={false}
          />
        )}
      </>
    );

    const countNode = (
      <span className="text-[10px] font-medium text-slate-300/85 whitespace-nowrap flex-shrink-0">
        ({count} {count === 1 ? 'card' : 'cards'})
      </span>
    );

    const controlsNode = (
      <div
        className="flex items-center gap-1 flex-shrink-0"
        onClick={(e) => e.stopPropagation()}
      >
        {p.is_ai && isAiController && (
          <select
            value={seatLogic}
            onChange={(e) => handleChangeAiLogic(p, e.target.value as AIDifficulty)}
            title="Change AI difficulty"
            className="bg-slate-900/90 border border-slate-700 text-[9px] rounded px-1 py-0.5 text-slate-200"
          >
            <option value="casual">C</option>
            <option value="smart">S</option>
            <option value="ruthless">R</option>
          </select>
        )}
        {!p.is_ai && !isMe && (
          <>
            <button
              type="button"
              onClick={() => toggleLocalMutePeer(p.player_id)}
              title={isLocalMuted ? 'Unmute for me' : 'Mute for me'}
              className={`p-0.5 rounded border ${
                isLocalMuted ? 'bg-rose-500/25 border-rose-500/50 text-rose-200' : 'bg-slate-900/60 border-slate-700 text-slate-300'
              }`}
            >
              <span className="text-[9px] leading-none">{isLocalMuted ? '🔇' : '🎧'}</span>
            </button>
            {isEffectiveHost && p.player_id !== hostPlayerId && (
              <button
                type="button"
                onClick={() => toggleHostMutePlayer(p)}
                title={p.is_muted_by_host ? 'Host Unmute' : 'Host Mute'}
                className={`p-0.5 rounded border ${
                  p.is_muted_by_host ? 'bg-rose-600/35 border-rose-500/60 text-rose-200' : 'bg-slate-900/60 border-slate-700 text-slate-300'
                }`}
              >
                {p.is_muted_by_host ? <MicOff className="w-2.5 h-2.5" /> : <Mic className="w-2.5 h-2.5" />}
              </button>
            )}
            {canKickHuman && p.player_id !== hostPlayerId && (
              <button
                type="button"
                onClick={() => kickOutPlayer(p)}
                title="Kick player from match"
                className="p-0.5 rounded border bg-rose-600/25 hover:bg-rose-600/50 border-rose-500/40 text-rose-200"
              >
                <UserX className="w-2.5 h-2.5" />
              </button>
            )}
          </>
        )}
      </div>
    );

    const handleRowClick = () => {
      if (!isClickable) return;
      setSelectedTargetSeatId(p.id);
    };

    return (
      <div
        key={p.id}
        role={isClickable ? 'button' : undefined}
        tabIndex={isClickable ? 0 : undefined}
        onClick={handleRowClick}
        onKeyDown={(e) => {
          if (isClickable && (e.key === 'Enter' || e.key === ' ')) {
            e.preventDefault();
            handleRowClick();
          }
        }}
        className={`rounded-lg border px-2 py-1.5 transition space-y-1 ${rowStyle} ${isEmptyHand && !matchOver ? 'opacity-50' : ''}`}
      >
        <div className="flex items-center justify-between gap-1.5 min-w-0">
          {mirrored ? (
            <>
              <div className="flex items-center gap-1 flex-shrink-0">
                {countNode}
                {badgesNode}
              </div>
              <div className="flex items-center gap-1.5 min-w-0 justify-end">
                <span className={`font-bold text-xs sm:text-sm truncate ${isDistracted ? 'lit-siren font-extrabold' : nameColor}`}>
                  {p.display_name}
                </span>
                {iconNode}
              </div>
            </>
          ) : (
            <>
              <div className="flex items-center gap-1.5 min-w-0">
                {iconNode}
                <span className={`font-bold text-xs sm:text-sm truncate ${isDistracted ? 'lit-siren font-extrabold' : nameColor}`}>
                  {p.display_name}
                </span>
                {badgesNode}
              </div>
              {countNode}
            </>
          )}
        </div>
        {(!p.is_ai && !isMe) || (p.is_ai && isAiController) ? (
          <div className={`flex ${mirrored ? 'justify-start' : 'justify-end'}`}>
            {controlsNode}
          </div>
        ) : null}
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

  // Always show own team on the left (GOLD) and opponents on the right (COBALT)
  const ownTeamKey: 'A' | 'B' = myTeam;
  const oppTeamKey: 'A' | 'B' = oppTeam;
  const ownPlayersList = ownTeamKey === 'A' ? teamAPlayers : teamBPlayers;
  const oppPlayersList = oppTeamKey === 'A' ? teamAPlayers : teamBPlayers;
  const ownPoints = ownTeamKey === 'A' ? pointsA : pointsB;
  const oppPoints = oppTeamKey === 'A' ? pointsA : pointsB;
  const ownSets = ownTeamKey === 'A' ? setsA : setsB;
  const oppSets = oppTeamKey === 'A' ? setsA : setsB;

  const currentTurnPlayer = seatedPlayers.find((p) => p.id === currentTurnSeatId);
  const showChooseCard = !isSpectator && isMyTurn && !pendingCall && !matchOver && dealingAnimDone;

  // Build 2x2 suite grids in order: Hearts, Spades, Diamonds, Clubs
  const majorSetsOrdered = ['hearts', 'spades', 'diamonds', 'clubs']
    .map((suit) => ALL_SETS.find((s) => s.type === 'major' && normalizeCardSuit(s.suit) === suit))
    .filter(Boolean) as typeof ALL_SETS;
  const minorSetsOrdered = ['hearts', 'spades', 'diamonds', 'clubs']
    .map((suit) => ALL_SETS.find((s) => s.type === 'minor' && normalizeCardSuit(s.suit) === suit))
    .filter(Boolean) as typeof ALL_SETS;

  const renderScoreBoardCard = (
    title: string,
    teamKey: 'A' | 'B',
    pts: number,
    suitesCount: number,
    accent: 'gold' | 'cobalt'
  ) => {
    const otherKey: 'A' | 'B' = teamKey === 'A' ? 'B' : 'A';
    const cardBg =
      accent === 'gold'
        ? 'bg-[#21180e]/90 border-amber-500/45'
        : 'bg-[#0b1f33]/90 border-sky-400/45';
    const titleClr = accent === 'gold' ? 'text-amber-300' : 'text-sky-300';

    const renderTierRow = (label: string, setsList: typeof ALL_SETS) => (
      <div className="flex items-center gap-1.5">
        <span className="w-11 text-[10px] sm:text-xs font-medium text-amber-100/80">{label}</span>
        <div className="grid grid-cols-4 gap-1 flex-1">
          {setsList.map((s) => {
            const owner = claimedSets[s.key];
            const isOurs = owner === teamKey;
            const isOther = owner === otherKey;
            // Rule 1.5: Claimed = full color | Unclaimed = dimmed ghosted white | Other team = high transparency
            const slotClass = isOurs
              ? 'lit-score-claimed'
              : isOther
                ? 'lit-score-other'
                : 'lit-score-unclaimed';

            return (
              <div
                key={`${teamKey}-${s.key}`}
                title={`${s.label} (${s.points} pts)`}
                className={`relative aspect-[2/3] rounded-[4px] overflow-hidden border border-white/10 ${slotClass}`}
              >
                <img
                  src={getSuiteCardPath(s.suit, s.type as 'major' | 'minor', !isOurs)}
                  alt={s.label}
                  className="w-full h-full object-cover select-none"
                  draggable={false}
                />
              </div>
            );
          })}
        </div>
      </div>
    );

    return (
      <div className={`rounded-xl border p-2.5 sm:p-3 space-y-2 ${cardBg}`}>
        <div className="flex items-start justify-between">
          <div>
            <div className={`text-sm sm:text-base font-bold leading-tight ${titleClr}`}>{title}</div>
            <div className="text-[11px] text-slate-300/80">
              {suitesCount} {suitesCount === 1 ? 'suite' : 'suites'}
            </div>
          </div>
          <div className="text-right">
            <div className={`text-base sm:text-lg font-extrabold leading-none ${titleClr}`}>{pts}</div>
            <div className="text-[10px] text-slate-300/80">pts</div>
          </div>
        </div>
        <div className="space-y-1.5">
          {renderTierRow('Majors', majorSetsOrdered)}
          {renderTierRow('Minors', minorSetsOrdered)}
        </div>
      </div>
    );
  };

  return (
    <div className={`min-h-screen bg-[#080d1a] text-white px-2.5 sm:px-3 py-2 mx-auto space-y-2.5 ${mobileView ? 'max-w-xl' : 'w-full'}`}>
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
          0% { opacity: 0; transform: scale(0.55) translateY(20px); }
          18% { opacity: 1; transform: scale(1.08) translateY(-4px); }
          30% { opacity: 1; transform: scale(1) translateY(0); }
          78% { opacity: 1; transform: scale(1) translateY(-6px); }
          100% { opacity: 0; transform: scale(0.88) translateY(-28px); }
        }
        @keyframes litFloatStage {
          0% { opacity: 0; transform: scale(0.6) translateY(24px); }
          14% { opacity: 1; transform: scale(1.06) translateY(-6px); }
          82% { opacity: 1; transform: scale(1) translateY(0); }
          100% { opacity: 0; transform: scale(0.9) translateY(-30px); }
        }
        /* Nice Steal: Crisp Side-Profile Clapping Hands */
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
        /* Great Call: Burning Fire */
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
        /* Thinking: Tilt + Floating ? marks */
        @keyframes litThinkWobble {
          0%, 100% { transform: rotate(-10deg) translateY(0); }
          50% { transform: rotate(10deg) translateY(-10px); }
        }
        @keyframes litQFloat {
          0% { opacity: 0; transform: translateY(8px) scale(0.6); }
          30% { opacity: 1; }
          100% { opacity: 0; transform: translateY(-48px) scale(1.25); }
        }
        /* Unlucky: Sad then Laughing */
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
        /* Sharp Memory: Dart into Target */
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
        /* GG: Glittering Cup */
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
        .lit-siren { animation: litPoliceSiren 0.6s steps(1, end) infinite; }
        .lit-reaction-pop { animation: litReactionPop 2.2s cubic-bezier(0.22, 1, 0.36, 1) forwards; }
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
        /* Card Steal Fly & Miss Shake */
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
        @keyframes litTimerUrgent {
          0%, 100% { box-shadow: 0 0 0 1px rgba(244,63,94,0.4), 0 0 18px rgba(244,63,94,0.2); }
          50% { box-shadow: 0 0 0 2px rgba(251,113,133,0.95), 0 0 34px rgba(244,63,94,0.55); }
        }
        .lit-steal-fly { animation: litStealFly 0.85s cubic-bezier(0.22, 1, 0.36, 1) forwards; }
        .lit-miss-shake { animation: litMissShake 0.55s ease-in-out; }
        @keyframes litTableFocusPulse {
          0% { box-shadow: 0 0 0 0 rgba(251,191,36,0.0); border-color: rgba(51,65,85,1); }
          30% { box-shadow: 0 0 0 2px rgba(251,191,36,0.9), 0 0 36px rgba(251,191,36,0.5); border-color: rgba(251,191,36,0.95); }
          100% { box-shadow: 0 0 0 0 rgba(251,191,36,0.0); border-color: rgba(51,65,85,1); }
        }
        .lit-timer-urgent { animation: litTimerUrgent 0.8s ease-in-out infinite; border-color: rgba(244, 63, 94, 0.85) !important; }
        @keyframes litNudgeRipple {
          0% { transform: translateY(6px) scale(0.95); opacity: 0; }
          18% { transform: translateY(0) scale(1); opacity: 1; }
          80% { transform: translateY(0) scale(1); opacity: 0.95; }
          100% { transform: translateY(-4px) scale(0.97); opacity: 0; }
        }
        @keyframes litNudgeTableGlow {
          0% { box-shadow: 0 0 0 0 rgba(45,212,191,0.0); }
          35% { box-shadow: 0 0 0 1.5px rgba(45,212,191,0.55), 0 0 28px rgba(45,212,191,0.25); }
          100% { box-shadow: 0 0 0 0 rgba(45,212,191,0.0); }
        }
        .lit-table-focus-pulse { animation: litTableFocusPulse 1.05s ease-out; }
        .lit-nudge-pill { animation: litNudgeRipple 2.6s ease-in-out forwards; }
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
        .lit-nudge-glow { animation: litNudgeTableGlow 1.6s ease-out; }
        .lit-suspense-glow { animation: litSuspenseGlow 0.5s ease-in-out 2; }
        .lit-forfeit-crack { animation: litForfeitCrack 0.75s ease-in-out; }
      `}</style>

      {/* Center-Screen Frameless Animated Quick Reactions */}
      {centerReaction && (() => {
        const kind = getReactionKind(centerReaction.text);
        const stageClass = kind === 'unlucky' || kind === 'gg' ? 'lit-float-stage-long' : 'lit-float-stage';
        return (
          <div
            key={centerReaction.id}
            className="fixed inset-0 z-50 pointer-events-none flex items-center justify-center p-4"
          >
            <div className={`${stageClass} flex flex-col items-center justify-center text-center select-none`}>
              {/* Visual animation directly on screen (no heavy card box) */}
              <div className="relative h-36 w-52 flex items-center justify-center">
                {kind === 'nice_steal' && (
                  <div className="relative w-52 h-36 flex items-center justify-center">
                    {/* Impact shock rays bursting on each clap */}
                    <svg className="lit-clap-impact absolute inset-0 w-full h-full pointer-events-none" viewBox="0 0 180 120" fill="none" aria-hidden="true">
                      <line x1="90" y1="18" x2="90" y2="4" stroke="#fde047" strokeWidth="4" strokeLinecap="round" />
                      <line x1="72" y1="24" x2="58" y2="10" stroke="#fbbf24" strokeWidth="3.5" strokeLinecap="round" />
                      <line x1="108" y1="24" x2="122" y2="10" stroke="#fbbf24" strokeWidth="3.5" strokeLinecap="round" />
                      <line x1="66" y1="42" x2="48" y2="34" stroke="#f59e0b" strokeWidth="3" strokeLinecap="round" />
                      <line x1="114" y1="42" x2="132" y2="34" stroke="#f59e0b" strokeWidth="3" strokeLinecap="round" />
                    </svg>
                    {/* Left hand (side profile, palm facing RIGHT toward center) */}
                    <svg className="lit-clap-left absolute w-24 h-28 drop-shadow-[0_8px_22px_rgba(251,191,36,0.55)]" viewBox="0 0 80 100" fill="none" aria-hidden="true">
                      <path d="M54 92 L32 92 C24 92 18 85 18 76 L18 54 C18 48 22 44 26 44 C26 30 30 22 36 22 C39 22 41 24 42 27 L42 18 C42 12 46 8 50 8 C54 8 58 12 58 18 L58 76 C58 85 56 92 54 92 Z" fill="#facc15" stroke="#92400e" strokeWidth="3" strokeLinejoin="round" />
                      <path d="M40 42 C32 40 24 44 22 54 C20 62 24 68 30 66" fill="#fde047" stroke="#92400e" strokeWidth="2.5" strokeLinecap="round" />
                      <line x1="48" y1="24" x2="48" y2="54" stroke="#b45309" strokeWidth="2" strokeLinecap="round" />
                      <line x1="38" y1="30" x2="38" y2="56" stroke="#b45309" strokeWidth="2" strokeLinecap="round" />
                    </svg>
                    {/* Right hand (mirrored side profile, palm facing LEFT toward center) */}
                    <svg className="lit-clap-right absolute w-24 h-28 drop-shadow-[0_8px_22px_rgba(251,191,36,0.55)]" viewBox="0 0 80 100" fill="none" aria-hidden="true">
                      <path d="M54 92 L32 92 C24 92 18 85 18 76 L18 54 C18 48 22 44 26 44 C26 30 30 22 36 22 C39 22 41 24 42 27 L42 18 C42 12 46 8 50 8 C54 8 58 12 58 18 L58 76 C58 85 56 92 54 92 Z" fill="#facc15" stroke="#92400e" strokeWidth="3" strokeLinejoin="round" />
                      <path d="M40 42 C32 40 24 44 22 54 C20 62 24 68 30 66" fill="#fde047" stroke="#92400e" strokeWidth="2.5" strokeLinecap="round" />
                      <line x1="48" y1="24" x2="48" y2="54" stroke="#b45309" strokeWidth="2" strokeLinecap="round" />
                      <line x1="38" y1="30" x2="38" y2="56" stroke="#b45309" strokeWidth="2" strokeLinecap="round" />
                    </svg>
                  </div>
                )}

                {kind === 'great_call' && (
                  <>
                    <span className="lit-flame-ember absolute bottom-8 left-10 text-2xl" style={{ animationDelay: '0s' }} aria-hidden="true">✨</span>
                    <span className="lit-flame-ember absolute bottom-10 right-10 text-2xl" style={{ animationDelay: '0.28s' }} aria-hidden="true">🔥</span>
                    <span className="lit-flame-ember absolute bottom-12 left-16 text-xl" style={{ animationDelay: '0.52s' }} aria-hidden="true">✨</span>
                    <span className="lit-flame-ember absolute bottom-10 right-16 text-xl" style={{ animationDelay: '0.18s' }} aria-hidden="true">🧡</span>
                    <span className="lit-flame-main text-[110px] leading-none" aria-hidden="true">🔥</span>
                  </>
                )}

                {kind === 'thinking' && (
                  <>
                    <span className="lit-q-float absolute top-2 left-8 text-4xl font-black text-sky-300 drop-shadow-[0_0_14px_rgba(56,189,248,0.9)]" style={{ animationDelay: '0s' }} aria-hidden="true">?</span>
                    <span className="lit-q-float absolute top-0 right-8 text-3xl font-black text-amber-300 drop-shadow-[0_0_14px_rgba(251,191,36,0.9)]" style={{ animationDelay: '0.35s' }} aria-hidden="true">?</span>
                    <span className="lit-q-float absolute top-6 left-1/2 -translate-x-10 text-2xl font-black text-purple-300 drop-shadow-[0_0_12px_rgba(192,132,252,0.9)]" style={{ animationDelay: '0.68s' }} aria-hidden="true">?</span>
                    <span className="lit-think-face text-[98px] leading-none drop-shadow-[0_8px_30px_rgba(56,189,248,0.55)]" aria-hidden="true">🤔</span>
                  </>
                )}

                {kind === 'unlucky' && (
                  <>
                    <span className="lit-sad-phase absolute text-[104px] leading-none drop-shadow-[0_8px_30px_rgba(96,165,250,0.6)]" aria-hidden="true">😢</span>
                    <span className="lit-laugh-phase absolute text-[108px] leading-none drop-shadow-[0_8px_34px_rgba(251,191,36,0.75)]" aria-hidden="true">🤣</span>
                  </>
                )}

                {kind === 'sharp_memory' && (
                  <>
                    <span className="lit-bullseye-ring absolute w-24 h-24 rounded-full border-4 border-rose-400/80" aria-hidden="true" />
                    <span className="text-[100px] leading-none drop-shadow-[0_8px_28px_rgba(244,63,94,0.6)]" aria-hidden="true">🎯</span>
                    <span className="lit-dart-fly absolute text-[58px] leading-none drop-shadow-[0_6px_18px_rgba(255,255,255,0.65)]" aria-hidden="true">🗡️</span>
                  </>
                )}

                {kind === 'gg' && (
                  <>
                    <span className="lit-glitter absolute top-2 left-8 text-3xl text-yellow-300" style={{ animationDelay: '0s' }} aria-hidden="true">✨</span>
                    <span className="lit-glitter absolute top-4 right-8 text-3xl text-amber-200" style={{ animationDelay: '0.25s' }} aria-hidden="true">⭐</span>
                    <span className="lit-glitter absolute bottom-10 left-6 text-2xl text-yellow-200" style={{ animationDelay: '0.45s' }} aria-hidden="true">✦</span>
                    <span className="lit-glitter absolute bottom-10 right-6 text-2xl text-amber-300" style={{ animationDelay: '0.62s' }} aria-hidden="true">✨</span>
                    <span className="lit-glitter absolute -top-1 left-1/2 -translate-x-1/2 text-3xl text-white" style={{ animationDelay: '0.35s' }} aria-hidden="true">✨</span>
                    <span className="lit-cup-bounce text-[108px] leading-none drop-shadow-[0_0_38px_rgba(251,191,36,0.9)]" aria-hidden="true">🏆</span>
                  </>
                )}

                {kind === 'default' && (
                  <span className="text-[86px] leading-none drop-shadow-[0_8px_28px_rgba(251,191,36,0.55)]" aria-hidden="true">🎉</span>
                )}
              </div>

              {/* Tiny clean caption pill directly underneath (no big popup box) */}
              <div className="mt-1 px-4 py-1 rounded-full bg-slate-950/70 border border-amber-400/50 backdrop-blur-sm shadow-[0_4px_20px_rgba(0,0,0,0.55)]">
                <span className="text-[11px] font-extrabold uppercase tracking-wider text-amber-300 mr-2">
                  {centerReaction.sender}
                </span>
                <span className="text-sm font-bold text-white">
                  {centerReaction.text}
                </span>
              </div>
            </div>
          </div>
        );
      })()}

      {/* Targeted Player Overlay ("You Are Being Called!") */}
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

      {/* Host Alert: Pending Spectator Join Request */}
      {isEffectiveHost && pendingSpectators.length > 0 && (
        <div className="fixed inset-0 z-50 bg-slate-950/80 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="max-w-md w-full bg-slate-900 border border-teal-400/70 rounded-3xl p-6 space-y-4 shadow-2xl text-center">
            <h3 className="text-lg font-extrabold text-teal-300">Spectator Join Request</h3>
            <p className="text-sm text-slate-200">
              <strong>{pendingSpectators[0].display_name}</strong> is trying to become a spectator of the game.
            </p>
            <div className="grid grid-cols-2 gap-2 pt-2">
              <button onClick={() => handleHostSpectatorDecision(pendingSpectators[0], 'allow')} className="py-2.5 px-3 rounded-xl text-xs font-bold bg-emerald-600 hover:bg-emerald-500 text-white">Allow</button>
              <button onClick={() => handleHostSpectatorDecision(pendingSpectators[0], 'deny')} className="py-2.5 px-3 rounded-xl text-xs font-bold bg-rose-600/30 hover:bg-rose-600/50 text-rose-200 border border-rose-500/40">Deny</button>
              <button onClick={() => handleHostSpectatorDecision(pendingSpectators[0], 'allow_muted')} className="py-2.5 px-3 rounded-xl text-xs font-bold bg-amber-500/20 hover:bg-amber-500/35 text-amber-200 border border-amber-500/40">Allow Muted</button>
              <button onClick={() => handleHostSpectatorDecision(pendingSpectators[0], 'no_requests')} className="py-2.5 px-3 rounded-xl text-xs font-bold bg-slate-800 hover:bg-slate-700 text-slate-200 border border-slate-700">No Requests</button>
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
            <button onClick={() => denySpectatorReplaceRequest(incomingSpecReplaceReq)} className="w-full py-2 rounded-xl text-xs font-bold bg-rose-600/30 hover:bg-rose-600/50 text-rose-200 border border-rose-500/40">
              Deny Request
            </button>
          </div>
        </div>
      )}

      {/* Host Modal: Pick which AI to offer a Spectator */}
      {isEffectiveHost && inviteSpecTarget && (
        <div className="fixed inset-0 z-50 bg-slate-950/80 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="max-w-sm w-full bg-slate-900 border border-teal-500/60 rounded-2xl p-5 space-y-3 shadow-2xl">
            <div className="text-sm font-bold text-white">Ask {inviteSpecTarget.display_name} to replace which AI?</div>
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
            <button onClick={() => setInviteSpecTarget(null)} className="w-full py-2 rounded-xl text-xs font-semibold bg-slate-800 text-slate-300">Cancel</button>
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
              <button onClick={acceptHostInviteReplace} className="py-2.5 px-4 rounded-xl text-xs font-bold bg-emerald-600 hover:bg-emerald-500 text-white">Accept &amp; Play</button>
              <button onClick={() => setIncomingHostInvite(null)} className="py-2.5 px-4 rounded-xl text-xs font-bold bg-slate-800 hover:bg-slate-700 text-slate-200 border border-slate-700">Stay Spectator</button>
            </div>
          </div>
        </div>
      )}

      {/* Pause Overlay (Phone Call OR Player Left) */}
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
                  <button onClick={handleResumeFromPhone} className="w-full py-3 px-4 rounded-xl text-sm font-extrabold bg-emerald-600 hover:bg-emerald-500 text-white shadow-lg">
                    I&apos;m Back (Resume Game)
                  </button>
                )}
                {isAiController && userId !== pauseState.leftPlayerId && !waitPhoneExtended && (
                  phoneCountdown > 0 ? (
                    <div className="space-y-1 pt-1">
                      <div className="text-2xl font-black text-amber-300">{phoneCountdown}s</div>
                      <div className="text-[11px] text-slate-400">Controller view: AI replacement option unlocks after 2 minutes.</div>
                    </div>
                  ) : (
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 pt-2">
                      <button onClick={handleReplacePhoneBusyWithAI} className="py-2.5 px-3 rounded-xl text-xs font-bold bg-amber-500 hover:bg-amber-400 text-slate-950">Replace with AI &amp; Continue</button>
                      <button onClick={() => setWaitPhoneExtended(true)} className="py-2.5 px-3 rounded-xl text-xs font-bold bg-slate-800 hover:bg-slate-700 text-slate-200 border border-slate-700">Wait Till Returns</button>
                    </div>
                  )
                )}
                <div className="flex flex-wrap items-center justify-center gap-2 pt-2">
                  <button onClick={onExit} className="px-4 py-2 rounded-xl text-xs font-bold bg-slate-800 hover:bg-slate-700 text-slate-200 border border-slate-700">Go to Lobby</button>
                  {mySeat && <button onClick={handleLeaveGamePermanently} className="px-4 py-2 rounded-xl text-xs font-bold bg-rose-600/30 hover:bg-rose-600/50 text-rose-200 border border-rose-500/50">Leave Game</button>}
                </div>
              </>
            ) : (
              <>
                <div className="text-xs font-bold uppercase tracking-[0.2em] text-amber-300">Match Paused</div>
                <div className="text-xl sm:text-2xl font-extrabold text-white">{pauseState.leftPlayerName} left - Game paused.</div>
                {pauseState.soloHuman ? (
                  <div className="text-sm font-semibold text-teal-300">Waiting for {pauseState.leftPlayerName} to rejoin the room...</div>
                ) : (
                  <div className="space-y-1">
                    <div className="text-3xl sm:text-4xl font-black text-amber-300">{pauseCountdown}s</div>
                    <div className="text-xs text-slate-300">Waiting for {pauseState.leftPlayerName} to rejoin — otherwise AI takes over.</div>
                  </div>
                )}
                <div className="flex flex-wrap items-center justify-center gap-2 pt-2">
                  <button onClick={onExit} className="px-4 py-2 rounded-xl text-xs font-bold bg-slate-800 hover:bg-slate-700 text-slate-200 border border-slate-700">Go to Lobby</button>
                  {mySeat && <button onClick={handleLeaveGamePermanently} className="px-4 py-2 rounded-xl text-xs font-bold bg-rose-600/30 hover:bg-rose-600/50 text-rose-200 border border-rose-500/50">Leave Game</button>}
                </div>
              </>
            )}
          </div>
        </div>
      )}

      {/* Alerts (AI paused / notice / match complete) */}
      {noticeBanner && (
        <div className="rounded-xl bg-amber-500/20 border border-amber-400/60 px-4 py-2 text-center text-xs font-bold text-amber-100 shadow-lg">
          <span className="text-amber-300">{noticeBanner.sender}:</span> {noticeBanner.text}
        </div>
      )}

      {aiPaused && !matchOver && (
        <div className="rounded-xl bg-amber-500/15 border border-amber-400/60 px-4 py-2 flex flex-wrap items-center justify-between gap-2 text-xs font-bold text-amber-200">
          <span>⏸ AI is currently paused{aiPausedBy ? ` by ${aiPausedBy}` : ''}.</span>
          {!isSpectator && (
            <button onClick={handleToggleAiPaused} className="px-3 py-1 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-[11px] font-bold">
              Resume AI
            </button>
          )}
        </div>
      )}

      {matchOver && (() => {
        const displayWinner = maxPointsWinner === 'Tie' ? 'Tie' : maxPointsWinner === 'Team Gold' ? customTeamNameA : customTeamNameB;
        const stealCounts: Record<string, number> = {};
        const askCounts: Record<string, number> = {};
        const pairSteals: Record<string, number> = {};
        let wrongCalls = 0;
        const maxStreakSeen = stealStreakCount;
        moves.forEach((m) => {
          const msg = m.message || '';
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
        const aSweepMajors = majorKeys.every((k) => claimedSets[k] === 'A');
        const bSweepMajors = majorKeys.every((k) => claimedSets[k] === 'B');
        const badges: string[] = [];
        if (aSweepMajors || bSweepMajors) badges.push('👑 Perfect Sweep (All 4 Majors)');
        if (wrongCalls === 0) badges.push('🎯 Zero Mistakes');
        if (Math.abs(pointsA - pointsB) <= 5 && maxPointsWinner !== 'Tie') badges.push('⚡ Nail-Biter Finish');
        if (bestAcc && bestAcc[1] >= 75) badges.push('🧠 Sharp Memory');

        return (
        <div className="bg-slate-900 border-2 border-amber-400/70 rounded-2xl p-4 text-center space-y-3 shadow-2xl">
          <div className="text-xs font-bold uppercase tracking-widest text-teal-300">{t(lang, 'matchComplete')}</div>
          <div className="text-xl font-extrabold text-amber-300">
            {displayWinner === 'Tie' ? 'Match Drawn on Points (30 – 30)!' : `🏆 ${displayWinner} Wins the Match!`}
          </div>
          <div className="grid grid-cols-2 gap-2 text-left">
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
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 text-left">
              {topStealer && (
                <div className="rounded-xl border border-slate-700 bg-slate-800/70 p-2 text-[11px]">
                  <div className="text-[9px] font-bold uppercase text-amber-300">Most Steals</div>
                  <div className="font-bold text-white truncate">{topStealer[0]} ({topStealer[1]})</div>
                </div>
              )}
              {bestAcc && (
                <div className="rounded-xl border border-slate-700 bg-slate-800/70 p-2 text-[11px]">
                  <div className="text-[9px] font-bold uppercase text-teal-300">Best Accuracy</div>
                  <div className="font-bold text-white truncate">{bestAcc[0]} ({bestAcc[1]}%)</div>
                </div>
              )}
              {topRivalry && (
                <div className="rounded-xl border border-slate-700 bg-slate-800/70 p-2 text-[11px]">
                  <div className="text-[9px] font-bold uppercase text-rose-300">Biggest Rivalry</div>
                  <div className="font-bold text-white truncate">{topRivalry[0]} ({topRivalry[1]}x)</div>
                </div>
              )}
            </div>
          )}
          {badges.length > 0 && (
            <div className="flex flex-wrap items-center justify-center gap-1.5">
              {badges.map((b) => (
                <span key={b} className="px-2.5 py-0.5 rounded-full text-[10px] font-bold bg-amber-500/15 border border-amber-400/40 text-amber-200">{b}</span>
              ))}
            </div>
          )}
          <div className="rounded-xl bg-slate-800/50 border border-slate-700/60 p-2.5 text-left text-[11px] text-slate-300 space-y-1">
            <div className="text-[9px] font-bold uppercase tracking-wider text-slate-400">Match Story Recap</div>
            <div>• {displayWinner === 'Tie' ? 'Teams finished dead even at 30–30.' : `${displayWinner} led with ${Math.max(pointsA, pointsB)} points across ${Math.max(setsA, setsB)} suites.`}</div>
            {wrongCalls > 0 && <div>• {wrongCalls} wrong/forfeited {wrongCalls === 1 ? 'call' : 'calls'} swung the table momentum.</div>}
            {maxStreakSeen >= 2 && <div>• Hot hand: reached a {maxStreakSeen}-steal streak!</div>}
          </div>
          <div className="flex flex-wrap items-center justify-center gap-2 pt-1">
            {isEffectiveHost && (
              <>
                <button
                  disabled={rematchBusy}
                  onClick={() => handleRematch(false)}
                  className="px-4 py-2 rounded-xl text-xs font-extrabold bg-amber-500 hover:bg-amber-400 text-slate-950 disabled:opacity-60 transition"
                >
                  {rematchBusy ? 'Starting...' : '🔁 Rematch (Keep Teams)'}
                </button>
                <button
                  disabled={rematchBusy}
                  onClick={() => handleRematch(true)}
                  className="px-4 py-2 rounded-xl text-xs font-extrabold bg-sky-500 hover:bg-sky-400 text-slate-950 disabled:opacity-60 transition"
                >
                  {rematchBusy ? 'Shuffling...' : '🔀 Rematch (Shuffle Teams)'}
                </button>
              </>
            )}
            <button
              onClick={onExit}
              className="px-4 py-2 rounded-xl text-xs font-bold bg-slate-800 hover:bg-slate-700 text-slate-200 border border-slate-700 transition"
            >
              Back to Lobby
            </button>
          </div>
        </div>
        );
      })()}

      {/* Dynamic Full-Viewport Layout:
          - Mobile / narrow (< 1024px or Mobile mode): Exact 1-6 vertical stack (Your Hand -> Literature Table -> PLAYERS -> CHOOSE CARD -> SCORE BOARD -> CONTROLS -> Spectators -> Quick Reactions -> Live Move Feed)
          - Wide / laptop (>= 1024px): Full-width 3-column balanced layout filling screen space to minimize/avoid scrolling:
              Left   (4/12): Literature Table + SCORE BOARD + Quick Reactions
              Center (5/12): Your Hand + CHOOSE CARD + CONTROLS
              Right  (3/12): PLAYERS + Spectators + Live Move Feed
      */}
      <div className={mobileView ? 'flex flex-col gap-2.5' : 'flex flex-col gap-2.5 lg:grid lg:grid-cols-12 lg:gap-3 lg:items-start'}>
        {/* LEFT COLUMN (Desktop): Literature Table, Score Board, Quick Reactions */}
        <div className={mobileView ? 'contents' : 'contents lg:flex lg:flex-col lg:gap-3 lg:col-span-4'}>
      {/* =========================================================
          2. LITERATURE TABLE (Center black stage)
         ========================================================= */}
      <section ref={tableSectionRef} className={`order-2 rounded-2xl border px-3 py-3 text-center shadow-2xl min-h-[190px] lg:min-h-[260px] flex flex-col items-center justify-center transition-all relative ${TABLE_THEME_CLASS[tableTheme]} ${timeLeft !== null && timeLeft > 0 && timeLeft <= 5 && !pendingCall && !matchOver ? 'lit-timer-urgent' : ''} ${tableFocusPulse ? 'lit-table-focus-pulse' : ''} ${nudgeAnim ? 'lit-nudge-glow' : ''} ${suspenseActive ? 'lit-suspense-glow' : ''}`}>
        <div className="text-[11px] font-bold text-white/90 tracking-wide mb-1.5 flex flex-wrap items-center justify-center gap-1.5">
          <span>Literature Table</span>
          {timeLeft !== null && (
            <span className={`px-1.5 py-0.5 rounded-full text-[10px] font-extrabold border ${timeLeft <= 10 ? 'bg-rose-500/20 border-rose-400 text-rose-300 animate-pulse' : 'bg-teal-500/20 border-teal-400/50 text-teal-200'}`}>
              ⏱ {timeLeft}s
            </span>
          )}
          {!isMyTurn && !pendingCall && !matchOver && callerChoosingActive && (
            <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-amber-500/20 border border-amber-400/50 text-amber-200 animate-pulse">
              Choosing a card…
            </span>
          )}
          {!isMyTurn && !pendingCall && !matchOver && currentTurnPlayer && !currentTurnPlayer.is_ai && Math.floor(Math.max(0, nudgeNowMs - lastNudgeOrTurnAt) / 1000) >= 30 && (
            <button
              type="button"
              onClick={handleSendNudge}
              className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-teal-500/20 hover:bg-teal-500/35 border border-teal-400/60 text-teal-200 transition cursor-pointer"
            >
              👋 Nudge
            </button>
          )}
          {isMyTurn && !pendingCall && !matchOver && receivedNudgeCount > 0 && (
            <button
              type="button"
              onClick={() => setNudgeAlertsMuted((m) => !m)}
              className={`px-2 py-0.5 rounded-full text-[10px] font-semibold border transition cursor-pointer ${
                nudgeAlertsMuted
                  ? 'bg-slate-800 border-slate-600 text-slate-400'
                  : 'bg-teal-500/15 border-teal-400/40 text-teal-200'
              }`}
            >
              {nudgeAlertsMuted ? '🔕 Nudge Alerts: Off' : '🔔 Mute Nudges'}
            </button>
          )}
        </div>
        {nudgeAnim && (
          <div
            key={nudgeAnim.id}
            className="lit-nudge-pill mb-1.5 px-3 py-1 rounded-full bg-teal-500/15 border border-teal-400/40 text-[11px] font-semibold text-teal-200"
          >
            👋 {nudgeAnim.sender} sent a gentle nudge
          </div>
        )}
        {streakBanner && (
          <div key={streakBanner.id} className="mb-1.5 px-3 py-1 rounded-full bg-orange-500/20 border border-orange-400/60 text-[11px] font-extrabold text-orange-200 animate-pulse">
            {streakBanner.text}
          </div>
        )}
        {catchphraseBanner && (
          <div key={catchphraseBanner.id} className="mb-1.5 px-3 py-1 rounded-full bg-amber-500/20 border border-amber-400/50 text-[11px] font-bold text-amber-100">
            {catchphraseBanner.sender}: &ldquo;{catchphraseBanner.text}&rdquo;
          </div>
        )}
        {pendingIntraConfirm && (
          <div className="mb-2 w-full max-w-xs rounded-xl bg-amber-500/15 border border-amber-400/60 px-3 py-2 text-xs text-amber-100 space-y-2">
            <div className="font-bold">
              Ask teammate {pendingIntraConfirm.targetName} for {cardLabel(pendingIntraConfirm.suit, pendingIntraConfirm.rank)}?
            </div>
            <div className="text-[10px] text-amber-200/80">A wrong teammate call forfeits the whole suite.</div>
            <div className="flex items-center justify-center gap-2">
              <button
                type="button"
                onClick={() => {
                  const p = pendingIntraConfirm;
                  setPendingIntraConfirm(null);
                  const target = seatedPlayers.find((s) => s.id === p.targetId);
                  if (mySeat && target) {
                    focusLiteratureTable('call');
                    channelRef.current?.send({ type: 'broadcast', event: 'table_focus', payload: { kind: 'call', senderId: userIdRef.current } });
                    initiateCall(mySeat, target, p.setKey, p.rank);
                  }
                }}
                className="px-3 py-1 rounded-lg bg-amber-500 hover:bg-amber-400 text-slate-950 font-extrabold text-[11px]"
              >
                Confirm Call
              </button>
              <button
                type="button"
                onClick={() => setPendingIntraConfirm(null)}
                className="px-3 py-1 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200 font-semibold text-[11px] border border-slate-600"
              >
                Cancel
              </button>
            </div>
          </div>
        )}
        {isMyTurn && !pendingCall && !matchOver && lastStolenSetKey && !activeSetObj && !claimedSets[lastStolenSetKey] && myHand.some((c) => c.set_key === lastStolenSetKey) && (() => {
          const sObj = ALL_SETS.find((s) => s.key === lastStolenSetKey);
          if (!sObj) return null;
          return (
            <button
              type="button"
              onClick={() => { setSelectedSetKey(sObj.key); setSelectedRank(null); }}
              className="mb-1.5 px-3 py-1 rounded-full bg-teal-500/20 hover:bg-teal-500/35 border border-teal-400/50 text-[10px] font-bold text-teal-200 transition"
            >
              ↩ Continue {getSuitMeta(sObj.suit).symbol} {sObj.label}
            </button>
          );
        })()}

        {!dealingAnimDone ? (
          <div className="text-sm font-bold text-teal-200 py-8">Dealing 48 cards...</div>
        ) : pendingCall || isMyTurn ? (
          <div className="flex flex-col items-center gap-1.5 w-full">
            {callerPlayer && (
              <span className="inline-block px-5 py-1 rounded-full bg-gradient-to-b from-amber-500 to-amber-700 text-[#1a1202] text-xs font-extrabold shadow">
                {callerPlayer.display_name}
              </span>
            )}
            <span className="text-[10px] uppercase tracking-[0.2em] text-amber-200/80 font-semibold">
              {myHand.length === 0 && isMyTurn && !pendingCall ? 'PASS TURN' : 'ASKS'}
            </span>

            {(pendingCall || selectedRank) && (pendingCall || activeSetObj) ? (
              <div
                onClick={() => {
                  if (isMyTurn && !pendingCall && !matchOver) {
                    setQuickPickerSlot((s) => (s === 'rank' ? null : 'rank'));
                  }
                }}
                title={isMyTurn && !pendingCall ? 'Tap to change rank' : undefined}
                className={`relative w-28 sm:w-32 aspect-[2/3] rounded-lg overflow-hidden border-2 lit-stage-card ${isMyTurn && !pendingCall && !matchOver ? 'cursor-pointer hover:ring-2 hover:ring-amber-300/60' : ''} ${
                  pendingCall?.status === 'collected'
                    ? 'glow-green border-emerald-400 lit-steal-fly'
                    : pendingCall?.status === 'tick'
                      ? 'glow-green border-emerald-400'
                      : pendingCall?.status === 'wrong_reveal'
                        ? 'glow-red border-rose-400 lit-forfeit-crack'
                        : pendingCall?.status === 'missed'
                          ? 'glow-red border-rose-400 lit-miss-shake'
                        : 'border-amber-400/60 shadow-[0_0_24px_rgba(245,158,11,0.3)]'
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
            ) : activeSetObj ? (
              <div
                onClick={() => {
                  if (isMyTurn && !pendingCall && !matchOver) {
                    setQuickPickerSlot((s) => (s === 'suite' ? null : 'suite'));
                  }
                }}
                title={isMyTurn && !pendingCall ? 'Tap to change suite' : undefined}
                className={`w-24 sm:w-28 aspect-[2/3] rounded-lg overflow-hidden border border-amber-400/40 opacity-90 ${isMyTurn && !pendingCall && !matchOver ? 'cursor-pointer hover:ring-2 hover:ring-amber-300/60' : ''}`}
              >
                <img
                  src={getSuiteCardPath(activeSetObj.suit, activeSetObj.type as 'major' | 'minor')}
                  alt={activeSetObj.label}
                  className="w-full h-full object-cover select-none"
                  draggable={false}
                />
              </div>
            ) : (
              <div
                onClick={() => {
                  if (isMyTurn && !pendingCall && !matchOver) {
                    setQuickPickerSlot((s) => (s === 'suite' ? null : 'suite'));
                  }
                }}
                className={`w-24 sm:w-28 aspect-[2/3] rounded-lg border border-slate-700/80 bg-[#0b101b] flex items-center justify-center text-[11px] text-slate-400 px-2 ${isMyTurn && !pendingCall && !matchOver ? 'cursor-pointer hover:border-amber-400/60 hover:text-amber-200' : ''}`}
              >
                Select Suit &amp; Rank
              </div>
            )}

            <span className="text-[10px] uppercase tracking-[0.2em] text-slate-400 font-semibold">FROM</span>
            <button
              type="button"
              onClick={() => {
                if (isMyTurn && !pendingCall && !matchOver && activeSetObj) {
                  setQuickPickerSlot((s) => (s === 'player' ? null : 'player'));
                }
              }}
              className={`inline-block px-5 py-1 rounded-full text-xs font-bold border ${targetPlayer ? 'bg-sky-800/90 border-sky-400/80 text-sky-100' : 'bg-slate-900 border-slate-700 text-slate-400'} ${isMyTurn && !pendingCall && !matchOver && activeSetObj ? 'cursor-pointer hover:ring-2 hover:ring-sky-300/60' : ''}`}
            >
              {targetPlayer?.display_name || 'Select Player'}
            </button>

            {isMyTurn && !pendingCall && !matchOver && !isSpectator && (myHand.length > 0 || Boolean(activeTableSetKey)) && (() => {
              const legalSets = ALL_SETS.filter((s) =>
                isLockedToTable
                  ? activeTableSetKey === s.key
                  : !claimedSets[s.key] && myHand.some((c) => c.set_key === s.key)
              );
              const missingRanks = activeSetObj
                ? activeSetObj.ranks.filter((r) => !allHeldOrTable.includes(r))
                : [];
              const eligibleTargets = activeSetObj
                ? seatedPlayers.filter((p) => {
                    const isSelf = !p.is_ai && p.player_id === userId;
                    const count = cardCountFor(p.id);
                    return !isSelf && count > 0 && !(p.team === oppTeam && isLockedToTable);
                  })
                : [];
              const nextSlot: 'suite' | 'rank' | 'player' | null =
                quickPickerSlot ||
                (!activeSetObj ? 'suite' : !selectedRank ? 'rank' : !selectedTargetSeatId ? 'player' : null);

              return (
                <div className="mt-1.5 flex flex-wrap items-center justify-center gap-1.5 w-full max-w-xs">
                  {nextSlot === 'suite' && (
                    <select
                      aria-label="Quick choose suite"
                      value={activeSetObj?.key || ''}
                      onChange={(e) => {
                        const val = e.target.value;
                        if (!val) return;
                        setSelectedSetKey(val);
                        setSelectedRank(null);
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
                      value={selectedRank || ''}
                      onChange={(e) => {
                        const val = e.target.value;
                        if (!val) return;
                        setSelectedRank(val);
                        setQuickPickerSlot(selectedTargetSeatId ? null : 'player');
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
                      value={selectedTargetSeatId || ''}
                      onChange={(e) => {
                        const val = e.target.value;
                        if (!val) return;
                        setSelectedTargetSeatId(val);
                        setQuickPickerSlot(null);
                      }}
                      className="flex-1 min-w-[150px] bg-slate-900 border border-sky-400/60 text-sky-100 text-xs font-semibold rounded-lg px-2.5 py-1.5 focus:outline-none focus:ring-2 focus:ring-sky-400/50"
                    >
                      <option value="">Choose Player…</option>
                      {eligibleTargets.map((p) => (
                        <option key={p.id} value={p.id}>
                          {p.display_name} ({p.team === myTeam ? 'Teammate' : 'Opponent'})
                        </option>
                      ))}
                    </select>
                  )}
                  {activeSetObj && selectedRank && selectedTargetSeatId && !quickPickerSlot && (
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

            {isSpectator && pendingCall && pendingCall.status === 'awaiting_target' && (
              <div className="mt-1.5 flex items-center justify-center gap-2">
                <button
                  type="button"
                  onClick={() => castSpectatorVote('yes')}
                  className={`px-2.5 py-1 rounded-lg text-[10px] font-bold border ${mySpecVote === 'yes' ? 'bg-emerald-600 border-emerald-300 text-white' : 'bg-slate-900 border-slate-700 text-emerald-300 hover:bg-emerald-950/40'}`}
                >
                  Has it ✅ ({Object.values(specVotes).filter((v) => v === 'yes').length})
                </button>
                <button
                  type="button"
                  onClick={() => castSpectatorVote('no')}
                  className={`px-2.5 py-1 rounded-lg text-[10px] font-bold border ${mySpecVote === 'no' ? 'bg-rose-600 border-rose-300 text-white' : 'bg-slate-900 border-slate-700 text-rose-300 hover:bg-rose-950/40'}`}
                >
                  Doesn&apos;t ❌ ({Object.values(specVotes).filter((v) => v === 'no').length})
                </button>
              </div>
            )}
            {isSpectator && Object.keys(specScores).length > 0 && (
              <div className="mt-1 flex flex-wrap justify-center gap-1.5 text-[10px] text-slate-300">
                {Object.entries(specScores)
                  .sort((a, b) => b[1].right - a[1].right)
                  .slice(0, 3)
                  .map(([id, sc]) => (
                    <span key={id} className="px-2 py-0.5 rounded-full bg-slate-900 border border-slate-700">
                      {sc.name}: {sc.right}/{sc.total}
                    </span>
                  ))}
              </div>
            )}

            {isTargetMe && (
              <button onClick={() => resolveTargetAction()} className="mt-2 px-4 py-2 rounded-xl font-bold text-xs bg-amber-500 hover:bg-amber-400 text-slate-950">
                {pendingCall!.targetHasCard ? 'Surrender Card' : "I Don't Have It (Take Turn)"}
              </button>
            )}

            {pendingCall?.status === 'wrong_reveal' && (
              <div className="mt-3 pt-3 border-t border-rose-500/40 text-left w-full max-w-sm space-y-2">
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
        ) : (
          <div className="flex flex-col items-center justify-center flex-1 gap-4 py-3">
            <span className="inline-block px-6 py-1 rounded-full bg-gradient-to-b from-amber-500 to-amber-700 text-[#1a1202] text-sm font-extrabold shadow">
              {currentTurnPlayer?.display_name || 'Player'}&apos;s Turn
            </span>
            <div className="text-base sm:text-lg text-slate-400/75 font-medium py-2">
              {currentTurnPlayer?.display_name || 'Player'} is Thinking
            </div>
            {moves.length > 0 && (
              <div className="max-w-xs w-full px-3 py-1.5 rounded-xl bg-slate-900/90 border border-slate-700/70 text-[11px] text-slate-300 leading-snug">
                <span className="text-[9px] uppercase tracking-wider font-bold text-slate-400 mr-1.5">Last:</span>
                <ColoredCardText text={moves[0].message} />
              </div>
            )}
          </div>
        )}

        {tableCards.length > 0 && (
          <div className="mt-3 w-full bg-amber-500/10 border border-amber-400/40 rounded-xl p-2.5">
            <div className="text-[11px] font-bold text-amber-300 mb-1.5">Open Table Collection ({tableCards.length}/6)</div>
            <div className="flex flex-wrap justify-center gap-1.5">
              {tableCards.map((c) => (
                <div key={c.id} className="anim-fly-table w-11 aspect-[2/3] rounded overflow-hidden border border-amber-400 shadow">
                  <img src={getCardImagePath(c.suit, c.rank)} alt={cardLabel(c.suit, c.rank)} className="w-full h-full object-cover select-none" draggable={false} />
                </div>
              ))}
            </div>
          </div>
        )}
      </section>



      {/* =========================================================
          5. SCORE BOARD (Team Gold left | Team Cobalt right)
         ========================================================= */}
      <section className="order-5 space-y-1.5 pt-1">
        <div className="text-center text-xs font-bold tracking-[0.16em] text-slate-200 uppercase">
          SCORE BOARD
        </div>
        <div className="grid grid-cols-2 gap-2">
          {renderScoreBoardCard(customTeamNameA, 'A', pointsA, setsA, 'gold')}
          {renderScoreBoardCard(customTeamNameB, 'B', pointsB, setsB, 'cobalt')}
        </div>
      </section>


      {/* Quick Reactions */}
      <section className="order-8 bg-slate-900/90 border border-slate-800 rounded-2xl px-3 py-2 flex flex-wrap items-center gap-1.5">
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
      </section>


        </div>

        {/* CENTER COLUMN (Desktop): Your Hand, Choose Card, Controls */}
        <div className={mobileView ? 'contents' : 'contents lg:flex lg:flex-col lg:gap-3 lg:col-span-5'}>
      {/* =========================================================
          1. YOUR HAND (Majors top row, Minors bottom row)
         ========================================================= */}
      {isSpectator ? (
        <section className="order-1 bg-slate-900 border border-teal-500/35 rounded-2xl p-3 flex flex-wrap items-center justify-between gap-2">
          <div className="space-y-0.5">
            <div className="text-sm font-bold text-teal-300 flex items-center gap-1.5">
              <Eye className="w-4 h-4" />
              Spectating Live Match
            </div>
            <div className="text-[11px] text-slate-400">
              {myRow?.no_requests
                ? 'Admitted with No Requests.'
                : myDeniedReplaceCount > 3
                  ? 'Replace-AI deactivated after 3 denials.'
                  : 'Watching live table.'}
            </div>
          </div>
          {aiSeats.length > 0 && (
            <button
              disabled={!canRequestReplaceAI || replaceRequested}
              onClick={sendSpectatorReplaceRequest}
              className="px-3 py-1.5 rounded-xl text-xs font-bold bg-teal-600 hover:bg-teal-500 text-white disabled:bg-slate-800 disabled:text-slate-500"
            >
              {replaceRequested ? 'Request Sent...' : 'Replace AI'}
            </button>
          )}
        </section>
      ) : (
        <section className="order-1 pt-1 pb-1">
          <h2 className="text-center text-sm sm:text-base font-bold text-amber-300 mb-2">
            Your Hand
          </h2>
          {myHand.length === 0 ? (
            <div className="text-center text-xs text-slate-400 py-3">No cards left in hand.</div>
          ) : (
            <div className="space-y-2">
              {myHandRows.map((row) => (
                <div key={row.type} className="mobile-hand flex flex-wrap items-center justify-center gap-y-2">
                  {row.groups.map((grp, idx) => (
                    <div key={grp.set.key} className="flex items-center">
                      {idx > 0 && <div className="w-3 sm:w-4 flex-shrink-0" aria-hidden="true" />}
                      <div className="flex gap-1">
                        {grp.cards.map((c, cIdx) => (
                          <div
                            key={c.id}
                            className={`lit-card-enter flex-shrink-0 rounded-md overflow-hidden border border-amber-400/25 shadow-lg hover:-translate-y-1 transition-transform aspect-[2/3] ${
                              largeCards ? 'w-14 sm:w-16' : 'w-12 sm:w-14'
                            }`}
                            style={{ animationDelay: `${Math.min(cIdx * 20, 160)}ms` }}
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
              ))}
            </div>
          )}
        </section>
      )}



      {/* =========================================================
          4. CHOOSE CARD (Shown ONLY while asking — hidden when thinking/waiting)
         ========================================================= */}
      {showChooseCard && (myHand.length > 0 || Boolean(activeTableSetKey)) && (
        <section className="order-4 space-y-2.5">
          <div className="rounded-2xl bg-black border border-slate-800 px-3 py-3 space-y-2">
            <div className="text-center text-base font-extrabold tracking-[0.12em] text-white">
              CHOOSE CARD
            </div>

            {/* Two 2x2 suite grids side-by-side: MAJORS (left) | MINORS (right) */}
            <div className="grid grid-cols-2 gap-4 pt-1">
              {([
                { label: 'MAJORS', sets: majorSetsOrdered, color: 'text-rose-400/90' },
                { label: 'MINORS', sets: minorSetsOrdered, color: 'text-sky-400/90' },
              ]).map((group) => (
                <div key={group.label} className="space-y-1.5">
                  <div className="grid grid-cols-2 gap-2 place-items-center">
                    {group.sets.map((s) => {
                      const legal = isLockedToTable
                        ? activeTableSetKey === s.key
                        : !claimedSets[s.key] && myHand.some((c) => c.set_key === s.key);
                      const isSelected = activeSetKey === s.key;
                      return (
                        <button
                          key={s.key}
                          type="button"
                          disabled={!legal}
                          onClick={() => {
                            setSelectedSetKey(s.key);
                            setSelectedRank(null);
                          }}
                          className={`relative w-14 sm:w-16 aspect-[2/3] rounded-md flex items-center justify-center transition-all duration-300 ${
                            isSelected
                              ? 'z-20 lit-suit-selected'
                              : legal
                                ? 'hover:scale-105 cursor-pointer'
                                : 'opacity-55 cursor-not-allowed'
                          }`}
                        >
                          {isSelected ? (
                            <img
                              src={getSuitEmblemPath(s.suit)}
                              alt={`Selected ${s.label}`}
                              className="w-[122%] h-[122%] max-w-none object-contain lit-glow-anim select-none"
                              draggable={false}
                            />
                          ) : (
                            <img
                              src={getSuiteCardPath(s.suit, s.type as 'major' | 'minor', !legal)}
                              alt={s.label}
                              className="w-full h-full object-cover rounded-md select-none"
                              draggable={false}
                            />
                          )}
                        </button>
                      );
                    })}
                  </div>
                  <div className={`text-center text-[11px] font-bold tracking-[0.18em] ${group.color}`}>
                    {group.label}
                  </div>
                </div>
              ))}
            </div>
          </div>

          {/* Rank glyph row below the CHOOSE CARD box */}
          {activeSetObj && (
            <div className="space-y-2.5 px-1">
              <div className="flex items-center justify-between gap-1">
                {activeSetObj.ranks.map((r) => {
                  const isHeldOrTable = allHeldOrTable.includes(r);
                  const isSelected = selectedRank === r;
                  return (
                    <button
                      key={r}
                      type="button"
                      disabled={isHeldOrTable}
                      onClick={() => setSelectedRank(r)}
                      className={`relative flex-1 h-16 flex items-center justify-center transition-all duration-300 ${
                        isSelected
                          ? 'z-20 lit-rank-selected'
                          : isHeldOrTable
                            ? 'opacity-30 grayscale cursor-not-allowed'
                            : 'hover:scale-110 cursor-pointer'
                      }`}
                    >
                      <img
                        src={getRankGlyphPath(activeSetObj.type as 'major' | 'minor', r)}
                        alt={r}
                        className={`max-h-12 w-auto object-contain select-none ${
                          isSelected ? 'lit-rank-glow-anim' : ''
                        }`}
                        draggable={false}
                      />
                    </button>
                  );
                })}
              </div>

            </div>
          )}

          {/* Players panel immediately below suit/rank selection and above Call button on caller's turn */}
          <div className="rounded-xl bg-[#050912] border border-slate-800 px-2.5 py-2.5 space-y-2">
            <div className="text-center text-xs font-extrabold tracking-[0.14em] text-amber-200">
              {activeSetObj ? 'SELECT PLAYER' : 'PLAYERS'}
            </div>
            <div className="grid grid-cols-2 gap-2">
              <div className="space-y-1.5">
                <div className="flex items-baseline gap-1 px-0.5">
                  <span className="text-[11px] font-extrabold text-amber-300">GOLD</span>
                  <span className="text-[9px] text-amber-200/80">(OWN TEAM)</span>
                </div>
                <div className="space-y-1.5">
                  {ownPlayersList.map((p) => renderSeatRow(p, ownTeamKey, false))}
                </div>
              </div>
              <div className="space-y-1.5">
                <div className="flex items-baseline justify-end gap-1 px-0.5">
                  <span className="text-[9px] text-sky-200/80">(OPPONENTS)</span>
                  <span className="text-[11px] font-extrabold text-sky-300">COBALT</span>
                </div>
                <div className="space-y-1.5">
                  {oppPlayersList.map((p) => renderSeatRow(p, oppTeamKey, true))}
                </div>
              </div>
            </div>
          </div>

          {activeSetObj && (
            <button
              disabled={!selectedRank || !selectedTargetSeatId}
              onClick={handleCallClick}
              className="w-full py-2.5 rounded-xl font-bold text-sm bg-teal-600 hover:bg-teal-500 text-white shadow-lg disabled:bg-slate-800 disabled:text-slate-500 disabled:cursor-not-allowed"
            >
              {selectedRank && targetPlayer
                ? `Call ${targetPlayer.display_name} for ${selectedRank} ${getSuitMeta(activeSetObj.suit).symbol}`
                : selectedRank
                  ? 'Tap a player above'
                  : t(lang, 'callBtn')}
            </button>
          )}
        </section>
      )}


      {/* =========================================================
          6. CONTROLS (Host: My Controls + Host Controls | Non-Host: single box)
         ========================================================= */}
      <section className="order-6 rounded-2xl border border-slate-700/80 bg-[#0b1220] px-3 py-3 space-y-2.5">
        <div className="text-center text-base font-extrabold tracking-[0.2em] text-white">
          CONTROLS
        </div>

        {isEffectiveHost ? (
          <>
            <div className="rounded-xl border border-slate-700/70 bg-[#0e1726] p-2.5 space-y-2">
              <div className="text-[10px] font-semibold text-slate-400">My Controls:</div>
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="w-11 text-[10px] text-slate-400 font-medium">Voice :</span>
                <VoiceChat
                  roomChannel={`voice_game_${gameId}`}
                  userId={userId}
                  displayName={myRow?.display_name || 'Player'}
                  forceMuted={myForceMuted}
                  localMutedPeerIds={localMutedPeerIds}
                  onStatusMapChange={setVoiceStatusMap}
                />
              </div>
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="w-11 text-[10px] text-slate-400 font-medium">Game :</span>
                {!isSpectator && mySeat && !matchOver && (
                  <button
                    onClick={handleSetOnPhone}
                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-[11px] font-bold bg-teal-600/25 hover:bg-teal-600/40 text-teal-200 border border-teal-500/40"
                  >
                    <Phone className="w-3 h-3" />
                    On Phone
                  </button>
                )}
                <button
                  onClick={handleGoToLobby}
                  className="px-2.5 py-1 rounded-lg text-[11px] font-semibold bg-slate-800 hover:bg-slate-700 text-slate-200 border border-slate-700"
                >
                  Lobby
                </button>
                {(mySeat || isSpectator) && (
                  <button
                    onClick={handleLeaveGamePermanently}
                    className="px-2.5 py-1 rounded-lg text-[11px] font-bold bg-rose-700/40 hover:bg-rose-700/60 text-rose-100 border border-rose-500/50"
                  >
                    {isSpectator ? 'Leave' : 'Leave Game'}
                  </button>
                )}
              </div>
            </div>

            <div className="rounded-xl border border-slate-700/70 bg-[#0e1726] p-2.5 space-y-2">
              <div className="text-[10px] font-semibold text-slate-400">Host Controls:</div>
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="w-11 text-[10px] text-slate-400 font-medium">Voice :</span>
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
              </div>
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="w-11 text-[10px] text-slate-400 font-medium">Game :</span>
                <button
                  onClick={() => {
                    const next = !muted;
                    setMuted(next);
                    sound.setMuted(next);
                  }}
                  className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-[11px] font-bold border ${
                    muted
                      ? 'bg-rose-500/20 border-rose-500/40 text-rose-300'
                      : 'bg-slate-800 border-slate-700 text-slate-200'
                  }`}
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
                <select
                  aria-label="Table felt theme"
                  value={tableTheme}
                  onChange={(e) => setTableTheme(e.target.value as TableThemeKey)}
                  className="bg-slate-800 border border-slate-700 text-[11px] rounded-lg px-2 py-1 text-slate-200"
                >
                  <option value="midnight">Felt: Midnight</option>
                  <option value="emerald">Felt: Emerald</option>
                  <option value="burgundy">Felt: Burgundy</option>
                  <option value="navy">Felt: Navy</option>
                </select>
                <select
                  aria-label="Sound mood"
                  value={soundMood}
                  onChange={(e) => {
                  const m = e.target.value as SoundMoodKey;
                  setSoundMood(m);
                  playSuspenseDrumSound(mutedRef.current, sfxVolumeRef.current / 100, m);
                }}
                  className="bg-slate-800 border border-slate-700 text-[11px] rounded-lg px-2 py-1 text-slate-200"
                >
                  <option value="royal">Mood: Royal</option>
                  <option value="arcade">Mood: Arcade</option>
                  <option value="lounge">Mood: Lounge</option>
                </select>
                <select
                  aria-label="Catchphrase"
                  value={catchphrase}
                  onChange={(e) => {
                  const p = e.target.value;
                  setCatchphrase(p);
                  if (p) {
                    setCatchphraseBanner({ id: Date.now(), sender: myRow?.display_name || 'You', text: p });
                    if (catchphraseTimerRef.current) window.clearTimeout(catchphraseTimerRef.current);
                    catchphraseTimerRef.current = window.setTimeout(() => setCatchphraseBanner(null), 2400);
                  }
                }}
                  className="bg-slate-800 border border-slate-700 text-[11px] rounded-lg px-2 py-1 text-amber-200"
                >
                  {CATCHPHRASE_OPTIONS.map((cp) => (
                    <option key={cp || 'none'} value={cp}>{cp ? `Phrase: ${cp}` : 'Phrase: Off'}</option>
                  ))}
                </select>
                <button
                  onClick={() => { const n = !lightningMode; setLightningMode(n); broadcastRoomSettings({ lightning: n }); }}
                  className={`px-2.5 py-1 rounded-lg text-[11px] font-bold border ${lightningMode ? 'bg-amber-500/25 border-amber-400 text-amber-200' : 'bg-slate-800 border-slate-700 text-slate-400'}`}
                >
                  ⚡ Lightning: {lightningMode ? 'On' : 'Off'}
                </button>
                <button
                  onClick={() => { const n = !memoryHelperEnabled; setMemoryHelperEnabled(n); broadcastRoomSettings({ memoryHelper: n }); }}
                  className={`px-2.5 py-1 rounded-lg text-[11px] font-bold border ${memoryHelperEnabled ? 'bg-teal-500/25 border-teal-400 text-teal-200' : 'bg-slate-800 border-slate-700 text-slate-400'}`}
                >
                  Memory Dots: {memoryHelperEnabled ? 'On' : 'Off'}
                </button>
                <select
                  value={feedMode}
                  onChange={(e) => {
                    const next = e.target.value as FeedMode;
                    setFeedMode(next);
                    broadcastRoomSettings({ feedMode: next });
                  }}
                  aria-label="Live Move Feed mode"
                  className="bg-slate-800 border border-slate-700 rounded-lg px-2 py-1 text-[11px] font-bold text-slate-200"
                >
                  <option value="off">Feed: OFF</option>
                  <option value="moves">Feed: Moves Only</option>
                  <option value="trainer">Feed: Trainer Mode</option>
                  <option value="baby">Feed: Baby Mode</option>
                </select>
                <button
                  onClick={() => setEditingTeamNames((v) => !v)}
                  className="px-2.5 py-1 rounded-lg text-[11px] font-semibold bg-slate-800 border border-slate-700 text-slate-200"
                >
                  Team Names
                </button>
                {editingTeamNames && (
                  <div className="w-full flex flex-wrap items-center gap-1.5 pt-1">
                    <input
                      value={customTeamNameA}
                      onChange={(e) => setCustomTeamNameA(e.target.value.slice(0, 20))}
                      placeholder="Gold team name"
                      className="flex-1 min-w-[110px] bg-slate-900 border border-amber-500/40 rounded-lg px-2 py-1 text-[11px] text-amber-200"
                    />
                    <input
                      value={customTeamNameB}
                      onChange={(e) => setCustomTeamNameB(e.target.value.slice(0, 20))}
                      placeholder="Cobalt team name"
                      className="flex-1 min-w-[110px] bg-slate-900 border border-sky-500/40 rounded-lg px-2 py-1 text-[11px] text-sky-200"
                    />
                    <button
                      onClick={() => { broadcastRoomSettings({ teamA: customTeamNameA, teamB: customTeamNameB }); setEditingTeamNames(false); }}
                      className="px-2.5 py-1 rounded-lg text-[11px] font-bold bg-teal-600 text-white"
                    >
                      Save
                    </button>
                  </div>
                )}
                {!isSpectator && seatedPlayers.some((p) => p.is_ai) && (
                  <>
                    <span className="text-[10px] text-slate-400 font-medium ml-1">AI :</span>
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
              </div>
            </div>
          </>
        ) : (
          <div className="space-y-2">
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="w-11 text-[10px] text-slate-400 font-medium">Voice :</span>
              <VoiceChat
                roomChannel={`voice_game_${gameId}`}
                userId={userId}
                displayName={myRow?.display_name || 'Player'}
                forceMuted={myForceMuted}
                localMutedPeerIds={localMutedPeerIds}
                onStatusMapChange={setVoiceStatusMap}
              />
            </div>
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="w-11 text-[10px] text-slate-400 font-medium">Game :</span>
              {!isSpectator && mySeat && !matchOver && (
                <button
                  onClick={handleSetOnPhone}
                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-[11px] font-bold bg-teal-600/25 hover:bg-teal-600/40 text-teal-200 border border-teal-500/40"
                >
                  <Phone className="w-3 h-3" />
                  On Phone
                </button>
              )}
              <button
                onClick={handleGoToLobby}
                className="px-2.5 py-1 rounded-lg text-[11px] font-semibold bg-slate-800 hover:bg-slate-700 text-slate-200 border border-slate-700"
              >
                Lobby
              </button>
              {(mySeat || isSpectator) && (
                <button
                  onClick={handleLeaveGamePermanently}
                  className="px-2.5 py-1 rounded-lg text-[11px] font-bold bg-rose-700/40 hover:bg-rose-700/60 text-rose-100 border border-rose-500/50"
                >
                  {isSpectator ? 'Leave' : 'Leave Game'}
                </button>
              )}
              <button
                onClick={() => {
                  const next = !muted;
                  setMuted(next);
                  sound.setMuted(next);
                }}
                className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-[11px] font-bold border ${
                  muted
                    ? 'bg-rose-500/20 border-rose-500/40 text-rose-300'
                    : 'bg-slate-800 border-slate-700 text-slate-200'
                }`}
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
              <select
                aria-label="Table felt theme"
                value={tableTheme}
                onChange={(e) => setTableTheme(e.target.value as TableThemeKey)}
                className="bg-slate-800 border border-slate-700 text-[11px] rounded-lg px-2 py-1 text-slate-200"
              >
                <option value="midnight">Felt: Midnight</option>
                <option value="emerald">Felt: Emerald</option>
                <option value="burgundy">Felt: Burgundy</option>
                <option value="navy">Felt: Navy</option>
              </select>
              <select
                aria-label="Sound mood"
                value={soundMood}
                onChange={(e) => {
                  const m = e.target.value as SoundMoodKey;
                  setSoundMood(m);
                  playSuspenseDrumSound(mutedRef.current, sfxVolumeRef.current / 100, m);
                }}
                className="bg-slate-800 border border-slate-700 text-[11px] rounded-lg px-2 py-1 text-slate-200"
              >
                <option value="royal">Mood: Royal</option>
                <option value="arcade">Mood: Arcade</option>
                <option value="lounge">Mood: Lounge</option>
              </select>
              <select
                aria-label="Catchphrase"
                value={catchphrase}
                onChange={(e) => {
                  const p = e.target.value;
                  setCatchphrase(p);
                  if (p) {
                    setCatchphraseBanner({ id: Date.now(), sender: myRow?.display_name || 'You', text: p });
                    if (catchphraseTimerRef.current) window.clearTimeout(catchphraseTimerRef.current);
                    catchphraseTimerRef.current = window.setTimeout(() => setCatchphraseBanner(null), 2400);
                  }
                }}
                className="bg-slate-800 border border-slate-700 text-[11px] rounded-lg px-2 py-1 text-amber-200"
              >
                {CATCHPHRASE_OPTIONS.map((cp) => (
                  <option key={cp || 'none'} value={cp}>{cp ? `Phrase: ${cp}` : 'Phrase: Off'}</option>
                ))}
              </select>
            </div>
          </div>
        )}
      </section>


        </div>

        {/* RIGHT COLUMN (Desktop): Players, Spectators, Live Move Feed */}
        <div className={mobileView ? 'contents' : 'contents lg:flex lg:flex-col lg:gap-3 lg:col-span-3'}>
      {/* =========================================================
          3. PLAYERS (GOLD (OWN TEAM) left | (OPPONENTS) COBALT right mirrored)
         ========================================================= */}
      {!(showChooseCard && (myHand.length > 0 || Boolean(activeTableSetKey))) && (
      <section className="order-3 rounded-2xl bg-[#050912] border border-slate-800 px-2.5 sm:px-3 py-3 space-y-2">
        <div className="text-center text-base font-extrabold tracking-[0.12em] text-white">
          PLAYERS
        </div>
        <div className="grid grid-cols-2 gap-2">
          {/* Left: GOLD (OWN TEAM) */}
          <div className="space-y-1.5">
            <div className="flex items-baseline gap-1 px-0.5">
              <span className="text-xs sm:text-sm font-extrabold text-amber-300">GOLD</span>
              <span className="text-[9px] sm:text-[10px] text-amber-200/80">(OWN TEAM)</span>
            </div>
            <div className="space-y-1.5">
              {ownPlayersList.map((p) => renderSeatRow(p, ownTeamKey, false))}
            </div>
          </div>

          {/* Right: (OPPONENTS) COBALT (mirrored) */}
          <div className="space-y-1.5">
            <div className="flex items-baseline justify-end gap-1 px-0.5">
              <span className="text-[9px] sm:text-[10px] text-sky-200/80">(OPPONENTS)</span>
              <span className="text-xs sm:text-sm font-extrabold text-sky-300">COBALT</span>
            </div>
            <div className="space-y-1.5">
              {oppPlayersList.map((p) => renderSeatRow(p, oppTeamKey, true))}
            </div>
          </div>
        </div>
      </section>
      )}

      {/* Pass-turn panel when my hand is empty on my turn */}
      {!isSpectator && isMyTurn && !matchOver && myHand.length === 0 && !activeTableSetKey && mySeat && (
        <section className="bg-slate-900 border-2 border-amber-400/70 rounded-2xl p-4 space-y-3">
          <div className="text-sm font-extrabold text-amber-300">No Cards Left — Pass Your Turn</div>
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
        </section>
      )}


      {/* Spectators Bar (below main board so exact 1-6 layout order stays intact) */}
      {approvedSpectators.length > 0 && (
        <section className="order-7 bg-slate-900 border border-teal-500/35 rounded-2xl px-3 py-2.5 space-y-2">
          <div className="text-[11px] font-bold uppercase tracking-wider text-teal-300 flex items-center gap-1.5">
            <Eye className="w-3.5 h-3.5" />
            Spectators ({approvedSpectators.length})
          </div>
          <div className="flex flex-wrap gap-2">
            {approvedSpectators.map((spec) => (
              <div key={spec.id} className="flex items-center gap-1.5 bg-slate-800/80 border border-slate-700 rounded-xl px-2.5 py-1.5 text-xs">
                <VoiceStatusBadge status={voiceStatusMap[spec.player_id] || 'off'} hostMuted={Boolean(spec.is_muted_by_host || mutedAll)} />
                <span className="font-bold text-white">{spec.display_name}</span>
                {spec.no_requests && <span className="px-1.5 py-0.5 rounded text-[9px] font-bold bg-slate-700 text-slate-300">No Requests</span>}
                {spec.player_id !== userId && (
                  <button
                    onClick={() => toggleLocalMutePeer(spec.player_id)}
                    className={`p-1 rounded border ${localMutedPeerIds.includes(spec.player_id) ? 'bg-rose-500/25 border-rose-500/40 text-rose-200' : 'bg-slate-700 border-slate-600 text-slate-200'}`}
                  >
                    <span className="text-[10px] leading-none">{localMutedPeerIds.includes(spec.player_id) ? '🔇' : '🎧'}</span>
                  </button>
                )}
                {isEffectiveHost && (
                  <>
                    <button onClick={() => toggleHostMuteSpectator(spec)} className={`px-2 py-0.5 rounded text-[10px] font-bold ${spec.is_muted_by_host ? 'bg-rose-600/30 text-rose-200' : 'bg-slate-700 text-slate-200'}`}>
                      {spec.is_muted_by_host ? 'Unmute' : 'Mute'}
                    </button>
                    {aiSeats.length > 0 && !spec.no_requests && (
                      <button
                        onClick={() => (aiSeats.length === 1 ? sendHostInviteReplace(spec, aiSeats[0]) : setInviteSpecTarget(spec))}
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
        </section>
      )}


      {/* Live Move Feed */}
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
                moves.map((m) => m.message),
                seatedPlayers.map((p) => ({ name: p.display_name, team: (p.team === 'B' ? 'B' : 'A') as 'A' | 'B', count: cardCountFor(p.id), isMe: !p.is_ai && p.id === mySeat?.id })),
                new Set((myHand || []).map((c) => `${c.rank}${getSuitMeta(c.suit).symbol}`)),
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
                  const notes = computeTrainerHintsFromFeed(moves.map((m) => m.message), seatedPlayers.map((p) => p.display_name));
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
              <button
                type="button"
                onClick={() => setMoveSuiteFilter('all')}
                className={`px-2 py-0.5 rounded-full text-[9px] font-bold border ${moveSuiteFilter === 'all' ? 'bg-teal-600 border-teal-400 text-white' : 'bg-slate-800 border-slate-700 text-slate-300'}`}
              >
                All
              </button>
              {ALL_SETS.map((s) => (
                <button
                  key={s.key}
                  type="button"
                  onClick={() => setMoveSuiteFilter(s.key)}
                  className={`px-1.5 py-0.5 rounded-full text-[9px] font-bold border ${moveSuiteFilter === s.key ? 'bg-amber-500/30 border-amber-400 text-amber-200' : 'bg-slate-800 border-slate-700 text-slate-300'}`}
                >
                  {getSuitMeta(s.suit).symbol}{s.type === 'major' ? 'M' : 'm'}
                </button>
              ))}
            </div>
            {moves
              .filter((m) => matchesMoveSuiteFilter(m.message, moveSuiteFilter))
              .map((m) => (
                <div key={m.id} className="text-xs rounded-lg bg-slate-800/70 border border-slate-700/60 px-2.5 py-1.5 text-slate-200">
                  <ColoredCardText text={m.message} />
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
