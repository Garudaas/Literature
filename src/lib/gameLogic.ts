export interface CardDef {
  suit: 'hearts' | 'spades' | 'diamonds' | 'clubs';
  rank: string;
  setKey: string;
}

export const SUITS = [
  { id: 'hearts', name: 'Hearts', symbol: '♥', color: 'text-red-600' },
  { id: 'spades', name: 'Spades', symbol: '♠', color: 'text-black' },
  { id: 'diamonds', name: 'Diamonds', symbol: '♦', color: 'text-red-600' },
  { id: 'clubs', name: 'Clubs', symbol: '♣', color: 'text-black' },
] as const;

export const SET_TYPES = [
  { id: 'major', name: 'Major', symbol: '🔺', points: 10, ranks: ['9', '10', 'J', 'Q', 'K', 'A'] },
  { id: 'minor', name: 'Minor', symbol: '🔻', points: 5, ranks: ['2', '3', '4', '5', '6', '7'] },
] as const;

export interface SetMeta {
  key: string;
  suit: 'hearts' | 'spades' | 'diamonds' | 'clubs';
  type: 'minor' | 'major';
  points: number;
  label: string;
  shortSymbol: string;
  ranks: readonly string[];
}

export const ALL_SETS: SetMeta[] = [];
SET_TYPES.forEach((t) => {
  SUITS.forEach((s) => {
    ALL_SETS.push({
      key: `${s.id}_${t.id}`,
      suit: s.id,
      type: t.id,
      points: t.points,
      label: `${t.name} ${s.name}`,
      shortSymbol: `${t.symbol} ${s.symbol}`,
      ranks: t.ranks,
    });
  });
});

export function getSetPoints(setKey: string): number {
  const found = ALL_SETS.find((s) => s.key === setKey);
  if (found) return found.points;
  return setKey.endsWith('_major') ? 10 : 5;
}

export function computeTeamScores(claimedSets: Record<string, 'A' | 'B'>) {
  let pointsA = 0;
  let pointsB = 0;
  let setsA = 0;
  let setsB = 0;
  Object.entries(claimedSets).forEach(([setKey, team]) => {
    const pts = getSetPoints(setKey);
    if (team === 'A') {
      pointsA += pts;
      setsA += 1;
    } else if (team === 'B') {
      pointsB += pts;
      setsB += 1;
    }
  });
  return { pointsA, pointsB, setsA, setsB, totalClaimed: setsA + setsB };
}

const RANK_INDEX: Record<string, number> = {
  '9': 0,
  '10': 1,
  J: 2,
  Q: 3,
  K: 4,
  A: 5,
  '2': 6,
  '3': 7,
  '4': 8,
  '5': 9,
  '6': 10,
  '7': 11,
};

export function getSuitMeta(suit: string) {
  return SUITS.find((s) => s.id === suit) || SUITS[0];
}

export function cardLabel(suit: string, rank: string) {
  return `${rank}${getSuitMeta(suit).symbol}`;
}

export function sortCards<T extends { suit: string; rank: string; setKey?: string; set_key?: string }>(list: T[]): T[] {
  return [...list].sort((a, b) => {
    const ka = a.setKey ?? a.set_key ?? `${a.suit}_${['9', '10', 'J', 'Q', 'K', 'A'].includes(a.rank) ? 'major' : 'minor'}`;
    const kb = b.setKey ?? b.set_key ?? `${b.suit}_${['9', '10', 'J', 'Q', 'K', 'A'].includes(b.rank) ? 'major' : 'minor'}`;
    const sa = ALL_SETS.findIndex((s) => s.key === ka);
    const sb = ALL_SETS.findIndex((s) => s.key === kb);
    if (sa !== sb) return sa - sb;
    return (RANK_INDEX[a.rank] ?? 99) - (RANK_INDEX[b.rank] ?? 99);
  });
}

export function groupCardsByHierarchy<T extends { suit: string; rank: string; setKey?: string; set_key?: string }>(list: T[]) {
  const sorted = sortCards(list);
  const rows: Array<{ type: 'major' | 'minor'; groups: Array<{ set: SetMeta; cards: T[] }> }> = [];
  (['major', 'minor'] as const).forEach((type) => {
    const groups: Array<{ set: SetMeta; cards: T[] }> = [];
    SUITS.forEach((s) => {
      const setMeta = ALL_SETS.find((x) => x.suit === s.id && x.type === type)!;
      const matched = sorted.filter((c) => {
        const k = c.setKey ?? c.set_key ?? `${c.suit}_${['9', '10', 'J', 'Q', 'K', 'A'].includes(c.rank) ? 'major' : 'minor'}`;
        return k === setMeta.key;
      });
      if (matched.length > 0) groups.push({ set: setMeta, cards: matched });
    });
    if (groups.length > 0) rows.push({ type, groups });
  });
  return rows;
}

export function parseCardTokens(text: string): Array<{ text: string; colorClass: string | null }> {
  const regex = /\b(?:10|[2-79]|[JQKA])[♥♦♠♣]/g;
  const out: Array<{ text: string; colorClass: string | null }> = [];
  let last = 0;
  let m: RegExpExecArray | null;
  while ((m = regex.exec(text)) !== null) {
    if (m.index > last) out.push({ text: text.slice(last, m.index), colorClass: null });
    const tok = m[0];
    const isRed = tok.endsWith('♥') || tok.endsWith('♦');
    out.push({ text: tok, colorClass: isRed ? 'text-red-600' : 'text-black' });
    last = regex.lastIndex;
  }
  if (last < text.length) out.push({ text: text.slice(last), colorClass: null });
  return out;
}

export function buildShuffledDeck(): CardDef[] {
  const deck: CardDef[] = [];
  ALL_SETS.forEach((s) => {
    s.ranks.forEach((rank) => {
      deck.push({ suit: s.suit, rank, setKey: s.key });
    });
  });
  for (let i = deck.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [deck[i], deck[j]] = [deck[j], deck[i]];
  }
  return deck;
}

export function generateRoomCode(): string {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let out = '';
  for (let i = 0; i < 6; i++) {
    out += chars[Math.floor(Math.random() * chars.length)];
  }
  return out;
}
