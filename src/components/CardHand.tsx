import type { Card } from '../lib/gameLogic';
import type { CardSuit, CardType } from '../lib/database.types';
import {
  SUIT_ORDER,
  getCardImagePath,
  getSuitEmblemPath,
} from '../lib/cardAssets';

interface CardHandProps {
  cards: Card[];
  selectedCard: Card | null;
  onSelectCard: (card: Card) => void;
}

const RANK_ORDER: Record<string, number> = {
  '2': 2,
  '3': 3,
  '4': 4,
  '5': 5,
  '6': 6,
  '7': 7,
  '9': 9,
  '10': 10,
  J: 11,
  Q: 12,
  K: 13,
  A: 14,
};

const SUIT_LABEL: Record<CardSuit, string> = {
  hearts: 'Hearts',
  spades: 'Spades',
  diamonds: 'Diamonds',
  clubs: 'Clubs',
};

export function CardHand({ cards, selectedCard, onSelectCard }: CardHandProps) {
  const tiers: CardType[] = ['major', 'minor'];

  const renderTierSection = (tier: CardType) => {
    const tierCards = cards.filter((c) => c.type === tier);
    if (tierCards.length === 0) return null;

    const isMajor = tier === 'major';

    // Group cards in this tier by suit in consistent royal order
    const suitGroups = SUIT_ORDER.map((suit) => ({
      suit,
      items: tierCards
        .filter((c) => c.suit === suit)
        .sort((a, b) => (RANK_ORDER[a.rank] ?? 0) - (RANK_ORDER[b.rank] ?? 0)),
    })).filter((group) => group.items.length > 0);

    return (
      <section
        key={tier}
        className={`rounded-xl border p-3.5 sm:p-4 backdrop-blur-sm ${
          isMajor
            ? 'bg-gradient-to-br from-[#4a0e1f]/90 via-[#350915]/90 to-[#24060e]/95 border-rose-500/40 shadow-[0_0_24px_rgba(190,18,60,0.2)]'
            : 'bg-gradient-to-br from-[#0e2046]/90 via-[#0a1733]/90 to-[#071024]/95 border-sky-400/35 shadow-[0_0_24px_rgba(2,132,199,0.18)]'
        }`}
      >
        <div className="flex items-center justify-between gap-2 mb-3">
          <div className="flex items-center gap-2">
            <img
              src={isMajor ? '/icons/emblems/banner_major.png' : '/icons/emblems/banner_minor.png'}
              alt={isMajor ? 'Majors' : 'Minors'}
              className="h-6 w-auto object-contain drop-shadow"
              draggable={false}
            />
            <h3
              className={`text-xs sm:text-sm font-ornate uppercase tracking-widest ${
                isMajor ? 'text-rose-200' : 'text-sky-200'
              }`}
            >
              {isMajor ? 'Majors (9–A)' : 'Minors (2–7)'}
            </h3>
          </div>
          <span
            className={`text-xs font-semibold px-2 py-0.5 rounded-full border ${
              isMajor
                ? 'bg-rose-950/70 text-rose-200 border-rose-400/30'
                : 'bg-sky-950/70 text-sky-200 border-sky-400/30'
            }`}
          >
            {tierCards.length}
          </span>
        </div>

        <div className="space-y-3">
          {suitGroups.map(({ suit, items }) => (
            <div key={`${tier}-${suit}`} className="flex flex-col gap-1.5">
              <div className="flex items-center gap-1.5 px-0.5">
                <img
                  src={getSuitEmblemPath(suit)}
                  alt={SUIT_LABEL[suit]}
                  className="w-4 h-4 object-contain"
                  draggable={false}
                />
                <span className="text-[11px] font-ornate uppercase tracking-wider text-amber-100/80">
                  {SUIT_LABEL[suit]}
                </span>
                <span className="text-[10px] text-amber-200/50">({items.length})</span>
              </div>

              <div className="flex flex-wrap gap-2">
                {items.map((card, index) => {
                  const isSelected =
                    selectedCard?.suit === card.suit &&
                    selectedCard?.rank === card.rank;

                  return (
                    <button
                      key={`${card.suit}-${card.rank}-${index}`}
                      type="button"
                      onClick={() => onSelectCard(card)}
                      aria-pressed={isSelected}
                      aria-label={`${card.rank} of ${SUIT_LABEL[card.suit]}`}
                      className={`lit-card-enter relative w-[58px] sm:w-[70px] aspect-[2/3] rounded-lg overflow-hidden transition-transform duration-150 focus:outline-none focus-visible:ring-2 focus-visible:ring-amber-300 ${
                        isSelected
                          ? 'scale-105 -translate-y-1 ring-2 ring-amber-300 shadow-[0_0_20px_rgba(251,191,36,0.75)] z-10'
                          : 'hover:scale-105 hover:-translate-y-0.5 ring-1 ring-amber-200/20 shadow-md'
                      }`}
                      style={{ animationDelay: `${Math.min(index * 25, 200)}ms` }}
                    >
                      <img
                        src={getCardImagePath(card.suit, card.rank)}
                        alt={`${card.rank} of ${SUIT_LABEL[card.suit]}`}
                        className="w-full h-full object-cover select-none"
                        loading="eager"
                        draggable={false}
                      />
                    </button>
                  );
                })}
              </div>
            </div>
          ))}
        </div>
      </section>
    );
  };

  if (cards.length === 0) {
    return (
      <div className="text-center text-amber-200/60 py-10 font-ornate tracking-wide rounded-xl border border-amber-500/20 bg-slate-950/50">
        No cards remaining
      </div>
    );
  }

  return (
    <div className="space-y-3">
      {tiers.map((tier) => renderTierSection(tier))}
    </div>
  );
}