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

export interface AIPlayerInfo {
  id: string | number;
  name: string;
  team: 'A' | 'B';
  cardCount: number;
}

export function chooseIntelligentAIMove(params: {
  aiPlayer: AIPlayerInfo;
  allPlayers: AIPlayerInfo[];
  aiHand: Array<{ setKey: string; rank: string }>;
  tableCards: Array<{ setKey: string; rank: string }>;
  claimedSets: Record<string, 'A' | 'B'>;
  lockedSetKey: string | null;
  moveMessagesNewestFirst: string[];
}): { setKey: string; rank: string; targetId: string | number } | null {
  const { aiPlayer, allPlayers, aiHand, tableCards, claimedSets, lockedSetKey, moveMessagesNewestFirst } = params;

  const legalSets = lockedSetKey
    ? ALL_SETS.filter((s) => s.key === lockedSetKey && !claimedSets[s.key])
    : ALL_SETS.filter((s) => !claimedSets[s.key] && aiHand.some((c) => c.setKey === s.key));

  if (legalSets.length === 0) return null;

  const opponents = allPlayers.filter((p) => p.id !== aiPlayer.id && p.team !== aiPlayer.team && p.cardCount > 0);
  const teammates = allPlayers.filter((p) => p.id !== aiPlayer.id && p.team === aiPlayer.team && p.cardCount > 0);
  const teammateNames = new Set(teammates.map((m) => m.name));
  const oppNames = new Set(opponents.map((o) => o.name));

  // Fair deduction memory from chronological public move feed (oldest -> newest)
  const knownHolder = new Map<string, string>(); // "setKey|rank" -> playerName
  const knownNotHolding = new Map<string, Set<string>>(); // playerName -> Set<"setKey|rank">
  const missOrder = new Map<string, number>(); // "playerName|setKey|rank" -> step index
  const askedInSet = new Map<string, Set<string>>(); // setKey -> Set<playerName>
  const openSets = new Set<string>(); // any un-claimed set with prior activity
  const teamOpenSets = new Set<string>(); // sets where our team has asked or collected
  const oppSetSteals = new Map<string, number>(); // "oppName|setKey" -> successful steals
  const oppTotalSteals = new Map<string, number>(); // oppName -> total steals
  let lastStealingOpp: string | null = null;
  let lastStealStep = -999;

  const markNotHolding = (playerName: string, key: string, step: number) => {
    if (!knownNotHolding.has(playerName)) knownNotHolding.set(playerName, new Set());
    knownNotHolding.get(playerName)!.add(key);
    missOrder.set(`${playerName}|${key}`, step);
    if (knownHolder.get(key) === playerName) knownHolder.delete(key);
  };

  const symToSuit: Record<string, string> = { '♥': 'hearts', '♠': 'spades', '♦': 'diamonds', '♣': 'clubs' };
  const parseCardStr = (cs: string): { setKey: string; rank: string } | null => {
    const sym = cs.slice(-1);
    const rank = cs.slice(0, -1);
    const suit = symToSuit[sym];
    if (!suit) return null;
    const type = ['9', '10', 'J', 'Q', 'K', 'A'].includes(rank) ? 'major' : 'minor';
    return { setKey: `${suit}_${type}`, rank };
  };

  const chrono = [...moveMessagesNewestFirst].reverse();
  chrono.forEach((msg, step) => {
    const askM = msg.match(/^(.+?) asks (.+?) for ((?:10|[2-79]|[JQKA])[♥♦♠♣])\.$/);
    if (askM) {
      const [, callerName, , cardStr] = askM;
      const parsed = parseCardStr(cardStr);
      if (parsed) {
        if (!claimedSets[parsed.setKey]) openSets.add(parsed.setKey);
        if (!askedInSet.has(parsed.setKey)) askedInSet.set(parsed.setKey, new Set());
        askedInSet.get(parsed.setKey)!.add(callerName);
        if (teammateNames.has(callerName) || callerName === aiPlayer.name) {
          teamOpenSets.add(parsed.setKey);
        }
        markNotHolding(callerName, `${parsed.setKey}|${parsed.rank}`, step);
      }
      return;
    }

    const gaveM = msg.match(/^✅ (.+?) (?:handed over|gave) ((?:10|[2-79]|[JQKA])[♥♦♠♣]) to (.+?)\.$/);
    if (gaveM) {
      const [, fromName, cardStr, toName] = gaveM;
      const parsed = parseCardStr(cardStr);
      if (parsed) {
        const key = `${parsed.setKey}|${parsed.rank}`;
        if (!claimedSets[parsed.setKey]) openSets.add(parsed.setKey);
        knownHolder.set(key, toName);
        markNotHolding(fromName, key, step);
        knownNotHolding.get(toName)?.delete(key);
        missOrder.delete(`${toName}|${key}`);
        if (!askedInSet.has(parsed.setKey)) askedInSet.set(parsed.setKey, new Set());
        askedInSet.get(parsed.setKey)!.add(toName);

        if (teammateNames.has(toName) || toName === aiPlayer.name) {
          teamOpenSets.add(parsed.setKey);
        }
        if (oppNames.has(toName)) {
          const sk = `${toName}|${parsed.setKey}`;
          oppSetSteals.set(sk, (oppSetSteals.get(sk) ?? 0) + 1);
          oppTotalSteals.set(toName, (oppTotalSteals.get(toName) ?? 0) + 1);
          lastStealingOpp = toName;
          lastStealStep = step;
        }
      }
      return;
    }

    const missM = msg.match(/^❌ (.+?) does not have ((?:10|[2-79]|[JQKA])[♥♦♠♣])\./);
    if (missM) {
      const [, targetName, cardStr] = missM;
      const parsed = parseCardStr(cardStr);
      if (parsed) {
        markNotHolding(targetName, `${parsed.setKey}|${parsed.rank}`, step);
      }
    }
  });

  // Case 1: Table is locked to a teammate collection call -> MUST ask a teammate
  if (lockedSetKey) {
    const s = legalSets[0];
    const missing = s.ranks.filter(
      (r) => !aiHand.some((c) => c.setKey === s.key && c.rank === r) && !tableCards.some((c) => c.setKey === s.key && c.rank === r)
    );
    if (missing.length === 0 || teammates.length === 0) return null;

    for (const r of missing) {
      const holderName = knownHolder.get(`${s.key}|${r}`);
      const mate = teammates.find((m) => m.name === holderName);
      if (mate) return { setKey: s.key, rank: r, targetId: mate.id };
    }

    const setAskers = askedInSet.get(s.key) || new Set<string>();
    const likelyMates = teammates.filter((m) => setAskers.has(m.name));
    const otherMates = teammates.filter((m) => !setAskers.has(m.name));

    for (const pool of [likelyMates, otherMates]) {
      for (const r of missing) {
        const validMates = pool.filter((m) => !knownNotHolding.get(m.name)?.has(`${s.key}|${r}`));
        if (validMates.length > 0) {
          const chosen = [...validMates].sort((a, b) => b.cardCount - a.cardCount)[0];
          return { setKey: s.key, rank: r, targetId: chosen.id };
        }
      }
    }

    let bestMate = teammates[0];
    let bestRank = missing[0];
    let oldestStep = Infinity;
    for (const m of teammates) {
      for (const r of missing) {
        const step = missOrder.get(`${m.name}|${s.key}|${r}`) ?? -1;
        if (step < oldestStep) {
          oldestStep = step;
          bestMate = m;
          bestRank = r;
        }
      }
    }
    return { setKey: s.key, rank: bestRank, targetId: bestMate.id };
  }

  // Case 2: Normal turn -> follow the 3 Pro Tips!
  if (opponents.length === 0) return null;

  // Identify "critical / hot" opponents who are actively flushing out a set (Tip 2: Caution)
  const totalSteps = chrono.length;
  const isCriticalOpp = (oppName: string): boolean => {
    for (const s of ALL_SETS) {
      if (!claimedSets[s.key] && (oppSetSteals.get(`${oppName}|${s.key}`) ?? 0) >= 2) return true;
    }
    if (lastStealingOpp === oppName && totalSteps - lastStealStep <= 4) return true;
    return false;
  };

  const safeOpps = opponents.filter((o) => !isCriticalOpp(o.name));
  const hotOpps = opponents.filter((o) => isCriticalOpp(o.name));

  // Count how many cards teammates are publicly known to hold in each set (for Tip 1 & Team Focus)
  const teamKnownCount = (setKey: string): number => {
    let count = 0;
    knownHolder.forEach((holder, k) => {
      if (k.startsWith(`${setKey}|`) && teammateNames.has(holder)) count += 1;
    });
    return count;
  };

  // Tip 3: Rank legal sets to avoid opening too many suits & keep team focus
  const openCount = openSets.size;
  const scoreSet = (s: SetMeta): number => {
    const myCount = aiHand.filter((c) => c.setKey === s.key).length;
    const isTeamOpen = teamOpenSets.has(s.key);
    const isOpen = openSets.has(s.key);
    const mateKnown = teamKnownCount(s.key);
    const alreadySignaled = askedInSet.get(s.key)?.has(aiPlayer.name) ?? false;

    let score = myCount * 12 + (s.type === 'major' ? 5 : 0);

    // Strongly favor sets our team has already opened or collected in
    if (isTeamOpen) score += 35;
    else if (isOpen) score += 20;

    // Tip 1: Legal Teammate Signal — teammate is collecting this set and we haven't signaled yet
    if (mateKnown >= 2 && myCount <= 2 && !alreadySignaled) {
      score += 45;
    }

    // Tip 3: Penalize opening a brand-new suit when >= 2 suits are already open
    if (!isOpen && openCount >= 2) {
      score -= 40;
    }

    return score;
  };

  const rankedSets = [...legalSets].sort((a, b) => scoreSet(b) - scoreSet(a));

  // 2a. Guaranteed steal: if we KNOW an opponent holds a missing card, take it!
  // (Safe even against a hot opponent because we keep the turn and protect the set.)
  for (const s of rankedSets) {
    const missing = s.ranks.filter(
      (r) => !aiHand.some((c) => c.setKey === s.key && c.rank === r) && !tableCards.some((c) => c.setKey === s.key && c.rank === r)
    );
    for (const r of missing) {
      const holderName = knownHolder.get(`${s.key}|${r}`);
      const opp = opponents.find((o) => o.name === holderName);
      if (opp) return { setKey: s.key, rank: r, targetId: opp.id };
    }
  }

  // 2b. Tip 1 (Legal Teammate Signal): if a teammate is collecting a set and we hold 1-2 cards
  // and haven't spoken in that set yet, make a safe probe call in that set to signal them.
  const signalPool = safeOpps.length > 0 ? safeOpps : opponents;
  for (const s of rankedSets) {
    const myCount = aiHand.filter((c) => c.setKey === s.key).length;
    const alreadySignaled = askedInSet.get(s.key)?.has(aiPlayer.name) ?? false;
    const mateActive = teamKnownCount(s.key) >= 2 || (teamOpenSets.has(s.key) && myCount === 1);
    if (!alreadySignaled && mateActive && myCount <= 2) {
      const missing = s.ranks.filter(
        (r) => !aiHand.some((c) => c.setKey === s.key && c.rank === r) && !tableCards.some((c) => c.setKey === s.key && c.rank === r)
      );
      for (const r of missing) {
        const candidates = signalPool.filter((o) => !knownNotHolding.get(o.name)?.has(`${s.key}|${r}`));
        if (candidates.length > 0) {
          const chosen = [...candidates].sort((a, b) => (oppTotalSteals.get(a.name) ?? 0) - (oppTotalSteals.get(b.name) ?? 0))[0];
          return { setKey: s.key, rank: r, targetId: chosen.id };
        }
      }
    }
  }

  // 2c. Speculative / deduction calls:
  // Tip 2: Prefer safeOpps over hotOpps so we don't hand the turn to a critical opponent!
  // Tip 3: Work through open/team-focused sets before unopened sets.
  const oppGroups = safeOpps.length > 0 ? [safeOpps, hotOpps] : [opponents];

  for (const s of rankedSets) {
    const missing = s.ranks.filter(
      (r) => !aiHand.some((c) => c.setKey === s.key && c.rank === r) && !tableCards.some((c) => c.setKey === s.key && c.rank === r)
    );
    if (missing.length === 0) continue;

    const setAskers = askedInSet.get(s.key) || new Set<string>();
    const shuffledRanks = [...missing].sort(() => Math.random() - 0.5);

    for (const group of oppGroups) {
      if (group.length === 0) continue;
      // Within safe/hot group, prefer opponents active in this set, then others by cardCount
      const activeInSet = group.filter((o) => setAskers.has(o.name)).sort((a, b) => b.cardCount - a.cardCount);
      const inactive = group.filter((o) => !setAskers.has(o.name)).sort((a, b) => b.cardCount - a.cardCount);

      for (const pool of [activeInSet, inactive]) {
        if (pool.length === 0) continue;
        for (const r of shuffledRanks) {
          const candidates = pool.filter((o) => !knownNotHolding.get(o.name)?.has(`${s.key}|${r}`));
          if (candidates.length > 0) {
            const pickOpp = candidates[Math.floor(Math.random() * Math.min(2, candidates.length))];
            return { setKey: s.key, rank: r, targetId: pickOpp.id };
          }
        }
      }
    }
  }

  // 2d. Last-resort fallback (only if every opponent denied every missing card across all sets):
  // Prefer safe opponents and the oldest denial so AI never loops on the most recent miss.
  let bestMove: { setKey: string; rank: string; targetId: string | number } | null = null;
  let oldestScore = Infinity;
  for (const s of rankedSets) {
    const missing = s.ranks.filter(
      (r) => !aiHand.some((c) => c.setKey === s.key && c.rank === r) && !tableCards.some((c) => c.setKey === s.key && c.rank === r)
    );
    for (const r of missing) {
      for (const opp of opponents) {
        const step = missOrder.get(`${opp.name}|${s.key}|${r}`) ?? -1;
        const dangerPenalty = isCriticalOpp(opp.name) ? 10000 : 0;
        const score = step + dangerPenalty;
        if (score < oldestScore) {
          oldestScore = score;
          bestMove = { setKey: s.key, rank: r, targetId: opp.id };
        }
      }
    }
  }

  return bestMove;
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
