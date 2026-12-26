import type { CardSuit, CardRank, CardType as CardTypeEnum } from './database.types';

export const MAJOR_RANKS: CardRank[] = ['9', '10', 'J', 'Q', 'K', 'A'];
export const MINOR_RANKS: CardRank[] = ['2', '3', '4', '5', '6', '7'];
export const SUIT_ORDER: CardSuit[] = ['hearts', 'spades', 'diamonds', 'clubs'];

// Maps database suit names to the filename prefix inside /public/icons/
export const SUITE_FILE_KEY: Record<CardSuit, string> = {
  hearts: 'heart',
  spades: 'spade',
  diamonds: 'diamond',
  clubs: 'clover',
};

export function getCardTier(rank: CardRank): CardTypeEnum {
  return MAJOR_RANKS.includes(rank) ? 'major' : 'minor';
}

export function getCardImagePath(suit: CardSuit, rank: CardRank): string {
  const tier = getCardTier(rank);
  return `/icons/cards/${suit}_${tier}_${rank}.png`;
}

export function getSuiteCardPath(
  suit: CardSuit,
  tier: CardTypeEnum,
  dimmed = false
): string {
  const key = SUITE_FILE_KEY[suit];
  return `/icons/suites/${key}_${tier}${dimmed ? '_dim' : ''}.png`;
}

export function getSuitEmblemPath(suit: CardSuit): string {
  return `/icons/emblems/suit_${SUITE_FILE_KEY[suit]}.png`;
}

export function getSuitCrestPath(suit: CardSuit): string {
  return `/icons/emblems/crest_${SUITE_FILE_KEY[suit]}.png`;
}

export function getRankGlyphPath(tier: CardTypeEnum, rank: CardRank): string {
  return `/icons/ranks/${tier}_${rank}.png`;
}

export function getTierFramePath(tier: CardTypeEnum): string {
  return `/icons/emblems/frame_${tier}.png`;
}

export function getTierBannerPath(tier: CardTypeEnum): string {
  return `/icons/emblems/banner_${tier}.png`;
}

export function getAiDifficultyIconPath(difficulty?: string | null): string {
  const d = (difficulty || '').toLowerCase();
  if (d.includes('ruthless') || d.includes('hard') || d.includes('expert')) {
    return '/icons/emblems/ai_ruthless.png';
  }
  if (d.includes('smart') || d.includes('medium') || d.includes('inter')) {
    return '/icons/emblems/ai_smart.png';
  }
  return '/icons/emblems/ai_casual.png';
}

export const AWAY_BADGE_PATH = '/icons/emblems/status_away.png';
