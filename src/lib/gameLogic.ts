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
  { id: 'minor', name: 'Minor', symbol: '🔻', ranks: ['2', '3', '4', '5', '6', '7'] },
  { id: 'major', name: 'Major', symbol: '🔺', ranks: ['9', '10', 'J', 'Q', 'K', 'A'] },
] as const;

export interface SetMeta {
  key: string;
  suit: 'hearts' | 'spades' | 'diamonds' | 'clubs';
  type: 'minor' | 'major';
  label: string;
  shortSymbol: string;
  ranks: readonly string[];
}

export const ALL_SETS: SetMeta[] = [];
SUITS.forEach((s) => {
  SET_TYPES.forEach((t) => {
    ALL_SETS.push({
      key: `${s.id}_${t.id}`,
      suit: s.id,
      type: t.id,
      label: `${s.name} ${t.name}`,
      shortSymbol: `${s.symbol}${t.symbol}`,
      ranks: t.ranks,
    });
  });
});

export function getSuitMeta(suit: string) {
  return SUITS.find((s) => s.id === suit) || SUITS[0];
}

export function cardLabel(suit: string, rank: string) {
  return `${rank}${getSuitMeta(suit).symbol}`;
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

export function parseCardTokens(text: string): Array<{ text: string; colorClass: string | null }> {
  const regex = /(\b(?:10|[2-9]|[JQKA])[♥♦♠♣])/g;
  const parts = text.split(regex);
  return parts.filter(Boolean).map((part) => {
    if (/^(10|[2-9]|[JQKA])[♥♦]$/.test(part)) {
      return { text: part, colorClass: 'text-red-600' };
    }
    if (/^(10|[2-9]|[JQKA])[♠♣]$/.test(part)) {
      return { text: part, colorClass: 'text-black' };
    }
    return { text: part, colorClass: null };
  });
}
