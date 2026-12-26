import { useState, useEffect, useRef, useMemo } from 'react';
import { useAuth } from '../contexts/AuthContext';
import { supabase } from '../lib/supabase';
import { Bot, Volume2, VolumeX, MessageSquare, LogOut, Home, Award, Sparkles } from 'lucide-react';
import { Card as CardType, isValidCardAsk } from '../lib/gameLogic';
import type { Database, CardSuit, CardRank, CardType as CardTypeEnum } from '../lib/database.types';
import { GameLog } from './GameLog';
import { SetDeclaration } from './SetDeclaration';
import { TeamChat } from './TeamChat';
import { executeAiTurn } from '../lib/aiEngine';
import {
  MAJOR_RANKS,
  MINOR_RANKS,
  SUIT_ORDER,
  getCardImagePath,
  getSuiteCardPath,
  getSuitEmblemPath,
  getRankGlyphPath,
  getAiDifficultyIconPath as getAiIconPath,
} from '../lib/cardAssets';

type Game = Database['public']['Tables']['games']['Row'];
type GamePlayer = Database['public']['Tables']['game_players']['Row'] & {
  player_profiles: { username: string } | null;
  is_ai?: boolean;
  ai_difficulty?: string | null;
  is_away?: boolean;
};
type GameMove = Database['public']['Tables']['game_moves']['Row'];
type ClaimedSet = Database['public']['Tables']['claimed_sets']['Row'];

interface GameTableProps {
  gameId: string;
  onLeave: () => void;
}

function sortHandCards(cards: CardType[], tier: CardTypeEnum): CardType[] {
  const rankList = tier === 'major' ? MAJOR_RANKS : MINOR_RANKS;
  return cards
    .filter((c) => (tier === 'major' ? MAJOR_RANKS.includes(c.rank) : MINOR_RANKS.includes(c.rank)))
    .sort((a, b) => {
      const si = SUIT_ORDER.indexOf(a.suit) - SUIT_ORDER.indexOf(b.suit);
      if (si !== 0) return si;
      return rankList.indexOf(a.rank) - rankList.indexOf(b.rank);
    });
}

function groupBySuit(cards: CardType[]): { suit: CardSuit; cards: CardType[] }[] {
  const groups: { suit: CardSuit; cards: CardType[] }[] = [];
  for (const suit of SUIT_ORDER) {
    const suitCards = cards.filter((c) => c.suit === suit);
    if (suitCards.length > 0) groups.push({ suit, cards: suitCards });
  }
  return groups;
}

export function GameTable({ gameId, onLeave }: GameTableProps) {
  const { user } = useAuth();
  const [game, setGame] = useState<Game | null>(null);
  const [players, setPlayers] = useState<GamePlayer[]>([]);
  const [myCards, setMyCards] = useState<CardType[]>([]);
  const [allPlayerCards, setAllPlayerCards] = useState<Record<string, number>>({});
  const [moves, setMoves] = useState<GameMove[]>([]);
  const [claimedSets, setClaimedSets] = useState<ClaimedSet[]>([]);

  // Selection state for asking
  const [selectedSuite, setSelectedSuite] = useState<{ suit: CardSuit; tier: CardTypeEnum } | null>(null);
  const [selectedRank, setSelectedRank] = useState<CardRank | null>(null);
  const [selectedPlayer, setSelectedPlayer] = useState<string | null>(null);

  const [showSetDeclaration, setShowSetDeclaration] = useState(false);
  const [showChat, setShowChat] = useState(false);
  const [showLog, setShowLog] = useState(false);
  const [myTeam, setMyTeam] = useState<'team_a' | 'team_b'>('team_a');
  const [aiThinking, setAiThinking] = useState(false);
  const [sfxMuted, setSfxMuted] = useState(false);
  const [busyAsking, setBusyAsking] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  // Generic-free useRef to stay immune to JSX angle-bracket mis-parsing
  const aiTurnTimer = useRef(null as ReturnType<typeof setTimeout> | null);

  useEffect(() => {
    loadGameData();

    const gameChannel = supabase
      .channel(`game-table-${gameId}`)
      .on(
        'postgres_changes',
        { event: 'UPDATE', schema: 'public', table: 'games', filter: `id=eq.${gameId}` },
        (payload) => setGame(payload.new as Game)
      )
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'game_cards', filter: `game_id=eq.${gameId}` },
        () => loadCards()
      )
      .on(
        'postgres_changes',
        { event: 'INSERT', schema: 'public', table: 'game_moves', filter: `game_id=eq.${gameId}` },
        () => loadMoves()
      )
      .on(
        'postgres_changes',
        { event: 'INSERT', schema: 'public', table: 'claimed_sets', filter: `game_id=eq.${gameId}` },
        () => loadClaimedSets()
      )
      .subscribe();

    return () => {
      supabase.removeChannel(gameChannel);
    };
  }, [gameId]);

  // Trigger AI turn automatically when current turn is an AI player
  useEffect(() => {
    if (!game || !players.length) return;
    const currentPlayer = players.find((p) => p.player_id === game.current_turn_player_id);
    if (!currentPlayer?.is_ai) {
      setAiThinking(false);
      return;
    }

    if (aiTurnTimer.current) clearTimeout(aiTurnTimer.current);
    setAiThinking(true);

    aiTurnTimer.current = setTimeout(async () => {
      await executeAiTurn(gameId, currentPlayer.player_id);
      setAiThinking(false);
    }, 1400);

    return () => {
      if (aiTurnTimer.current) clearTimeout(aiTurnTimer.current);
    };
  }, [game?.current_turn_player_id, players, gameId]);

  const loadGameData = async () => {
    const { data: gameData } = await supabase
      .from('games')
      .select('*')
      .eq('id', gameId)
      .single();

    if (gameData) setGame(gameData);

    const { data: playersData } = await supabase
      .from('game_players')
      .select('*, player_profiles (username)')
      .eq('game_id', gameId)
      .order('seat_position');

    if (playersData) {
      setPlayers(playersData as GamePlayer[]);
      const me = playersData.find((p) => p.player_id === user?.id);
      if (me) setMyTeam(me.team);
    }

    await Promise.all([loadCards(), loadMoves(), loadClaimedSets()]);
  };

  const loadCards = async () => {
    if (!user) return;
    const { data: myCardsData } = await supabase
      .from('game_cards')
      .select('*')
      .eq('game_id', gameId)
      .eq('player_id', user.id)
      .eq('is_in_claimed_set', false);

    if (myCardsData) {
      setMyCards(
        myCardsData.map((c) => ({
          suit: c.card_suit,
          rank: c.card_rank,
          type: c.card_type,
        }))
      );
    }

    const { data: allCardsData } = await supabase
      .from('game_cards')
      .select('player_id')
      .eq('game_id', gameId)
      .eq('is_in_claimed_set', false);

    if (allCardsData) {
      const counts: Record<string, number> = {};
      allCardsData.forEach((c) => {
        if (c.player_id) counts[c.player_id] = (counts[c.player_id] || 0) + 1;
      });
      setAllPlayerCards(counts);
    }
  };

  const loadMoves = async () => {
    const { data } = await supabase
      .from('game_moves')
      .select('*')
      .eq('game_id', gameId)
      .order('created_at', { ascending: false })
      .limit(20);
    if (data) setMoves(data);
  };

  const loadClaimedSets = async () => {
    const { data } = await supabase
      .from('claimed_sets')
      .select('*')
      .eq('game_id', gameId);
    if (data) setClaimedSets(data);
  };

  const isMyTurn = game?.current_turn_player_id === user?.id;
  const isHost = Boolean(
    user?.id &&
      game &&
      ((game as any).host_player_id === user.id || game.created_by === user.id)
  );

  // Derived hand groups (Majors top row, Minors bottom row)
  const majorGroups = useMemo(() => groupBySuit(sortHandCards(myCards, 'major')), [myCards]);
  const minorGroups = useMemo(() => groupBySuit(sortHandCards(myCards, 'minor')), [myCards]);

  // Which half-suits the current player holds at least 1 card in (valid to ask from)
  const myAvailableSuites = useMemo(() => {
    const s = new Set<string>();
    myCards.forEach((c) => {
      const tier: CardTypeEnum = MAJOR_RANKS.includes(c.rank) ? 'major' : 'minor';
      s.add(`${c.suit}_${tier}`);
    });
    return s;
  }, [myCards]);

  // Which half-suits are already claimed
  const claimedMap = useMemo(() => {
    const m: Record<string, 'team_a' | 'team_b'> = {};
    claimedSets.forEach((cs) => {
      m[`${cs.set_suit}_${cs.set_type}`] = cs.team;
    });
    return m;
  }, [claimedSets]);

  // Ranks I already hold in the selected half-suit (cannot ask for those)
  const heldRanksInSelected = useMemo(() => {
    const s = new Set<CardRank>();
    if (!selectedSuite) return s;
    myCards.forEach((c) => {
      const tier: CardTypeEnum = MAJOR_RANKS.includes(c.rank) ? 'major' : 'minor';
      if (c.suit === selectedSuite.suit && tier === selectedSuite.tier) {
        s.add(c.rank);
      }
    });
    return s;
  }, [myCards, selectedSuite]);

  const askForCard = async () => {
    if (!user || !game || !selectedSuite || !selectedRank || !selectedPlayer || busyAsking) return;

    const card: CardType = {
      suit: selectedSuite.suit,
      rank: selectedRank,
      type: selectedSuite.tier,
    };

    if (!isMyTurn) {
      setErrorMsg("It's not your turn.");
      return;
    }

    if (!isValidCardAsk(myCards, card)) {
      setErrorMsg('Pick a card from a suite you already hold (and do not own).');
      return;
    }

    const targetPlayer = players.find((p) => p.player_id === selectedPlayer);
    if (!targetPlayer || targetPlayer.team === myTeam) {
      setErrorMsg('Select an opponent from Team Cobalt to ask.');
      return;
    }

    setErrorMsg(null);
    setBusyAsking(true);
    try {
      const { data: targetCard } = await supabase
        .from('game_cards')
        .select('*')
        .eq('game_id', gameId)
        .eq('player_id', selectedPlayer)
        .eq('card_suit', card.suit)
        .eq('card_rank', card.rank)
        .maybeSingle();

      const wasSuccessful = !!targetCard;

      const { data: movesData } = await supabase
        .from('game_moves')
        .select('move_number')
        .eq('game_id', gameId)
        .order('move_number', { ascending: false })
        .limit(1)
        .maybeSingle();

      const nextMoveNumber = (movesData?.move_number || 0) + 1;

      await supabase.from('game_moves').insert({
        game_id: gameId,
        move_number: nextMoveNumber,
        player_id: user.id,
        move_type: 'ask_card',
        target_player_id: selectedPlayer,
        card_suit: card.suit,
        card_rank: card.rank,
        was_successful: wasSuccessful,
      });

      if (wasSuccessful && targetCard) {
        await supabase
          .from('game_cards')
          .update({ player_id: user.id })
          .eq('id', targetCard.id);

        await supabase
          .from('games')
          .update({ current_turn_player_id: user.id })
          .eq('id', gameId);
      } else {
        await supabase
          .from('games')
          .update({ current_turn_player_id: selectedPlayer })
          .eq('id', gameId);
      }

      setSelectedRank(null);
      setSelectedPlayer(null);
    } finally {
      setBusyAsking(false);
    }
  };

  if (!game) return null;

  const goldTeamKey = myTeam;
  const cobaltTeamKey = myTeam === 'team_a' ? 'team_b' : 'team_a';
  const goldPlayers = players.filter((p) => p.team === goldTeamKey);
  const cobaltPlayers = players.filter((p) => p.team === cobaltTeamKey);

  const goldPoints =
    goldTeamKey === 'team_a' ? (game as any).team_a_points ?? game.team_a_score ?? 0 : (game as any).team_b_points ?? game.team_b_score ?? 0;
  const cobaltPoints =
    cobaltTeamKey === 'team_a' ? (game as any).team_a_points ?? game.team_a_score ?? 0 : (game as any).team_b_points ?? game.team_b_score ?? 0;

  const goldSuitesCount = claimedSets.filter((s) => s.team === goldTeamKey).length;
  const cobaltSuitesCount = claimedSets.filter((s) => s.team === cobaltTeamKey).length;

  const currentTurnPlayer = players.find((p) => p.player_id === game.current_turn_player_id);
  const targetPlayerObj = players.find((p) => p.player_id === selectedPlayer);
  const latestMove = moves[0];
  const canAskNow =
    isMyTurn && Boolean(selectedSuite && selectedRank && selectedPlayer && !heldRanksInSelected.has(selectedRank));

  const renderHandRow = (groups: { suit: CardSuit; cards: CardType[] }[], emptyLabel: string) => {
    if (groups.length === 0) {
      return <div className="text-[11px] text-slate-400/70 italic py-2 text-center">{emptyLabel}</div>;
    }
    return (
      <div className="flex flex-wrap items-center justify-center gap-3">
        {groups.map((grp) => (
          <div key={grp.suit} className="flex items-center gap-1">
            {grp.cards.map((card) => (
              <div
                key={`${card.suit}-${card.rank}`}
                className="relative w-12 sm:w-14 aspect-[2/3] rounded-md overflow-hidden lit-card-enter shadow-lg border border-amber-400/25 hover:-translate-y-1 transition-transform"
              >
                <img
                  src={getCardImagePath(card.suit, card.rank)}
                  alt={`${card.rank} of ${card.suit}`}
                  className="w-full h-full object-fill select-none"
                  draggable={false}
                />
              </div>
            ))}
          </div>
        ))}
      </div>
    );
  };

  const renderScoreBoardTeam = (label: string, teamKey: 'team_a' | 'team_b', pts: number, suitesCount: number, accent: 'gold' | 'cobalt') => {
    const borderClass = accent === 'gold' ? 'border-amber-400/45 bg-amber-950/20' : 'border-sky-400/45 bg-sky-950/25';
    const titleClass = accent === 'gold' ? 'text-amber-300' : 'text-sky-300';
    const otherTeamKey = teamKey === 'team_a' ? 'team_b' : 'team_a';

    const renderTierSlots = (tier: CardTypeEnum) => (
      <div className="flex items-center gap-1.5">
        <span className="w-11 text-[10px] font-semibold uppercase tracking-wide text-slate-300/80">
          {tier === 'major' ? 'Majors' : 'Minors'}
        </span>
        <div className="grid grid-cols-4 gap-1 flex-1">
          {SUIT_ORDER.map((suit) => {
            const owner = claimedMap[`${suit}_${tier}`];
            const isOurs = owner === teamKey;
            const isOther = owner === otherTeamKey;
            // Rule 1.5: Claimed = full color | Unclaimed = dimmed ghosted white | Other team = dimmed high transparency
            const slotClass = isOurs
              ? 'lit-score-claimed'
              : isOther
              ? 'lit-score-other'
              : 'lit-score-unclaimed';

            return (
              <div
                key={`${teamKey}-${tier}-${suit}`}
                className={`relative aspect-[2/3] rounded-[4px] overflow-hidden border border-white/10 ${slotClass}`}
              >
                <img
                  src={getSuiteCardPath(suit, tier, !isOurs)}
                  alt={`${tier} ${suit}`}
                  className="w-full h-full object-fill select-none"
                  draggable={false}
                />
              </div>
            );
          })}
        </div>
      </div>
    );

    return (
      <div className={`rounded-xl border p-2.5 sm:p-3 ${borderClass}`}>
        <div className="flex items-start justify-between mb-2">
          <div>
            <div className={`text-sm font-ornate font-bold leading-tight ${titleClass}`}>{label}</div>
            <div className="text-[11px] text-slate-300/80">{suitesCount} {suitesCount === 1 ? 'suite' : 'suites'}</div>
          </div>
          <div className="text-right">
            <div className={`text-base font-bold leading-none ${titleClass}`}>{pts}</div>
            <div className="text-[10px] text-slate-300/75">pts</div>
          </div>
        </div>
        <div className="space-y-1.5">
          {renderTierSlots('major')}
          {renderTierSlots('minor')}
        </div>
      </div>
    );
  };

  return (
    <div className="min-h-screen bg-[#080d1a] text-white pb-10">
      <div className="max-w-lg mx-auto px-2.5 sm:px-3 pt-3 space-y-3">
        {/* 1. YOUR HAND (Majors top crimson row, Minors bottom navy row) */}
        <section className="rounded-2xl bg-[#0e1629]/95 border border-amber-500/25 px-3 py-2.5 shadow-xl">
          <div className="flex items-center justify-center gap-2 mb-2">
            <h2 className="text-sm font-ornate font-bold text-amber-300 tracking-wide">Your Hand</h2>
            <span className="text-[10px] text-slate-400">({myCards.length})</span>
          </div>
          <div className="space-y-2">
            {renderHandRow(majorGroups, 'No Major cards')}
            <div className="h-px bg-white/5 mx-6" />
            {renderHandRow(minorGroups, 'No Minor cards')}
          </div>
        </section>

        {/* 2. LITERATURE TABLE (Center Stage) */}
        <section className="rounded-2xl bg-[#050911] border border-slate-700/60 px-3 py-3.5 text-center shadow-2xl">
          <div className="text-[10px] uppercase tracking-[0.18em] text-slate-400 font-semibold mb-2">
            Literature Table
          </div>

          {isMyTurn ? (
            <div className="flex flex-col items-center gap-1.5">
              <span className="inline-block px-4 py-1 rounded-full bg-gradient-to-r from-amber-600 via-amber-500 to-amber-700 text-[#1a1202] text-xs font-bold shadow">
                {players.find((p) => p.player_id === user?.id)?.player_profiles?.username || 'You'}
              </span>
              <span className="text-[10px] tracking-[0.2em] text-amber-300/80 font-semibold">ASKS</span>

              <div className="relative w-28 sm:w-32 aspect-[2/3] my-0.5 rounded-lg overflow-hidden shadow-[0_0_24px_rgba(245,158,11,0.35)] border border-amber-400/50 bg-[#0d1424]">
                {selectedSuite && selectedRank ? (
                  <img
                    src={getCardImagePath(selectedSuite.suit, selectedRank)}
                    alt={`${selectedRank} of ${selectedSuite.suit}`}
                    className="w-full h-full object-fill lit-stage-card"
                    draggable={false}
                  />
                ) : selectedSuite ? (
                  <img
                    src={getSuiteCardPath(selectedSuite.suit, selectedSuite.tier)}
                    alt={`${selectedSuite.tier} ${selectedSuite.suit}`}
                    className="w-full h-full object-fill opacity-90"
                    draggable={false}
                  />
                ) : (
                  <div className="w-full h-full flex flex-col items-center justify-center gap-1 text-slate-400 px-2">
                    <Sparkles size={20} className="text-amber-400/70" />
                    <span className="text-[10px] leading-tight">Pick Suite &amp; Rank</span>
                  </div>
                )}
              </div>

              <span className="text-[10px] tracking-[0.2em] text-slate-400 font-semibold">FROM</span>
              <span
                className={`inline-block px-4 py-1 rounded-full text-xs font-bold border ${
                  targetPlayerObj
                    ? 'bg-sky-900/80 border-sky-400/70 text-sky-200'
                    : 'bg-slate-900 border-slate-700 text-slate-400'
                }`}
              >
                {targetPlayerObj?.player_profiles?.username || 'Select Opponent'}
              </span>
            </div>
          ) : (
            <div className="py-2 space-y-1.5">
              <span className="inline-flex items-center gap-1.5 px-4 py-1 rounded-full bg-gradient-to-r from-amber-700 to-amber-500 text-[#1a1202] text-xs font-bold">
                {aiThinking && <Bot size={13} className="animate-pulse" />}
                {currentTurnPlayer?.player_profiles?.username || 'Player'}&apos;s Turn
              </span>
              <div className="text-xs text-slate-300/90">
                {currentTurnPlayer?.player_profiles?.username || 'Player'} is thinking...
              </div>
              {latestMove && latestMove.move_type === 'ask_card' && (
                <div className="mt-2 flex items-center justify-center gap-2 text-[11px] text-slate-400">
                  <span>Last ask:</span>
                  <span className="font-semibold text-slate-200">
                    {latestMove.card_rank} {latestMove.card_suit}
                  </span>
                  <span className={latestMove.was_successful ? 'text-emerald-400 font-semibold' : 'text-rose-400 font-semibold'}>
                    {latestMove.was_successful ? 'HIT' : 'MISS'}
                  </span>
                </div>
              )}
            </div>
          )}
        </section>

        {/* 3. PLAYERS (2 mirrored columns; opponent rows become clickable buttons on your turn — Rule 3.1) */}
        <section className="rounded-2xl bg-[#0e1629]/95 border border-slate-700/60 px-2.5 py-2.5">
          <div className="text-center text-sm font-ornate font-bold tracking-[0.14em] text-slate-100 mb-2">
            PLAYERS
          </div>

          <div className="grid grid-cols-2 gap-2">
            {/* GOLD (OWN TEAM) */}
            <div>
              <div className="flex items-baseline gap-1 mb-1.5 px-1">
                <span className="text-xs font-ornate font-bold text-amber-300">GOLD</span>
                <span className="text-[9px] text-amber-200/70">(OWN TEAM)</span>
              </div>
              <div className="space-y-1.5">
                {goldPlayers.map((p) => {
                  const isTurn = p.player_id === game.current_turn_player_id;
                  const count = allPlayerCards[p.player_id] || 0;
                  return (
                    <div
                      key={p.player_id}
                      className={`flex items-center justify-between gap-1 px-2 py-1.5 rounded-lg border text-xs ${
                        isTurn
                          ? 'bg-amber-900/35 border-amber-400/70 shadow-[0_0_12px_rgba(245,158,11,0.25)]'
                          : 'bg-[#0a1120] border-slate-700/60'
                      }`}
                    >
                      <div className="flex items-center gap-1.5 min-w-0">
                        {p.is_ai ? (
                          <img src={getAiIconPath(p.ai_difficulty)} alt="AI" className="w-4 h-4 object-contain shrink-0" />
                        ) : (
                          <span className="w-2.5 h-2.5 rounded-full bg-emerald-400/90 shrink-0" />
                        )}
                        <span className="truncate font-semibold text-amber-200">
                          {p.player_profiles?.username || 'Player'}
                          {p.is_ai && <span className="text-[9px] text-amber-300/70 ml-0.5">(AI)</span>}
                        </span>
                        {p.is_away && (
                          <img src="/icons/emblems/status_away.png" alt="Away" className="h-3.5 w-auto shrink-0" />
                        )}
                      </div>
                      <span className="text-[10px] text-amber-100/75 shrink-0">({count})</span>
                    </div>
                  );
                })}
              </div>
            </div>

            {/* COBALT (OPPONENTS) — mirrored layout */}
            <div>
              <div className="flex items-baseline justify-end gap-1 mb-1.5 px-1">
                <span className="text-[9px] text-sky-200/70">(OPPONENTS)</span>
                <span className="text-xs font-ornate font-bold text-sky-300">COBALT</span>
              </div>
              <div className="space-y-1.5">
                {cobaltPlayers.map((p) => {
                  const isTurn = p.player_id === game.current_turn_player_id;
                  const isSelected = selectedPlayer === p.player_id;
                  const count = allPlayerCards[p.player_id] || 0;
                  const rowClasses = `w-full flex items-center justify-between gap-1 px-2 py-1.5 rounded-lg border text-xs transition-all ${
                    isSelected
                      ? 'bg-sky-600/35 border-sky-300 shadow-[0_0_14px_rgba(56,189,248,0.45)] scale-[1.02]'
                      : isMyTurn
                      ? 'bg-[#0c1933] border-sky-500/50 hover:border-sky-300 hover:bg-sky-900/40 cursor-pointer'
                      : isTurn
                      ? 'bg-sky-900/35 border-sky-400/70'
                      : 'bg-[#0a1120] border-slate-700/60'
                  }`;

                  const inner = (
                    <>
                      <span className="text-[10px] text-sky-100/75 shrink-0">({count})</span>
                      <div className="flex items-center gap-1.5 min-w-0">
                        {p.is_away && (
                          <img src="/icons/emblems/status_away.png" alt="Away" className="h-3.5 w-auto shrink-0" />
                        )}
                        <span className="truncate font-semibold text-sky-200">
                          {p.player_profiles?.username || 'Player'}
                          {p.is_ai && <span className="text-[9px] text-sky-300/70 ml-0.5">(AI)</span>}
                        </span>
                        {p.is_ai ? (
                          <img src={getAiIconPath(p.ai_difficulty)} alt="AI" className="w-4 h-4 object-contain shrink-0" />
                        ) : (
                          <span className="w-2.5 h-2.5 rounded-full bg-emerald-400/90 shrink-0" />
                        )}
                      </div>
                    </>
                  );

                  return isMyTurn ? (
                    <button
                      key={p.player_id}
                      type="button"
                      onClick={() => setSelectedPlayer(p.player_id)}
                      className={rowClasses}
                    >
                      {inner}
                    </button>
                  ) : (
                    <div key={p.player_id} className={rowClasses}>
                      {inner}
                    </div>
                  );
                })}
              </div>
            </div>
          </div>
        </section>

        {/* 4. CHOOSE CARD (Shown ONLY on your turn to ask — Rule 1.4 animated glow & growth) */}
        {isMyTurn && (
          <section className="rounded-2xl bg-[#050911] border border-amber-500/30 px-3 py-3 space-y-3 shadow-2xl">
            <div className="text-center text-sm font-ornate font-bold tracking-[0.14em] text-slate-100">
              CHOOSE CARD
            </div>

            {/* Suite picker: 2x2 MAJORS (left) & 2x2 MINORS (right) */}
            <div className="grid grid-cols-2 gap-4 items-center">
              {(['major', 'minor'] as CardTypeEnum[]).map((tier) => (
                <div key={tier} className="space-y-1.5">
                  <div className="grid grid-cols-2 gap-2 place-items-center">
                    {SUIT_ORDER.map((suit) => {
                      const available = myAvailableSuites.has(`${suit}_${tier}`) && !claimedMap[`${suit}_${tier}`];
                      const isSelected = selectedSuite?.suit === suit && selectedSuite?.tier === tier;

                      return (
                        <button
                          key={`${tier}-${suit}`}
                          type="button"
                          disabled={!available}
                          onClick={() => {
                            setSelectedSuite({ suit, tier });
                            setSelectedRank(null);
                            setErrorMsg(null);
                          }}
                          className={`relative w-14 sm:w-16 aspect-[2/3] rounded-md flex items-center justify-center transition-all duration-300 ${
                            isSelected
                              ? 'z-20 lit-suit-selected'
                              : available
                              ? 'hover:scale-105 cursor-pointer'
                              : 'opacity-65 cursor-not-allowed'
                          }`}
                        >
                          {isSelected ? (
                            <img
                              src={getSuitEmblemPath(suit)}
                              alt={`Selected ${suit}`}
                              className="w-[118%] h-[118%] max-w-none object-contain lit-glow-anim select-none"
                              draggable={false}
                            />
                          ) : (
                            <img
                              src={getSuiteCardPath(suit, tier, !available)}
                              alt={`${tier} ${suit}`}
                              className="w-full h-full object-fill rounded-md select-none"
                              draggable={false}
                            />
                          )}
                        </button>
                      );
                    })}
                  </div>
                  <div
                    className={`text-center text-[11px] font-ornate font-bold tracking-[0.18em] ${
                      tier === 'major' ? 'text-rose-400' : 'text-sky-400'
                    }`}
                  >
                    {tier === 'major' ? 'MAJORS' : 'MINORS'}
                  </div>
                </div>
              ))}
            </div>

            {/* Rank picker row (Rule 1.4: chosen rank grows big with animated glow) */}
            {selectedSuite && (
              <div className="pt-2 border-t border-white/10">
                <div className="flex items-center justify-between gap-1 px-1">
                  {(selectedSuite.tier === 'major' ? MAJOR_RANKS : MINOR_RANKS).map((rank) => {
                    const alreadyHeld = heldRanksInSelected.has(rank);
                    const isSelected = selectedRank === rank;
                    return (
                      <button
                        key={rank}
                        type="button"
                        disabled={alreadyHeld}
                        onClick={() => {
                          setSelectedRank(rank);
                          setErrorMsg(null);
                        }}
                        className={`relative flex-1 h-14 flex items-center justify-center transition-all duration-300 ${
                          isSelected
                            ? 'z-20 lit-rank-selected'
                            : alreadyHeld
                            ? 'opacity-30 grayscale cursor-not-allowed'
                            : 'hover:scale-110 cursor-pointer'
                        }`}
                      >
                        <img
                          src={getRankGlyphPath(selectedSuite.tier, rank)}
                          alt={rank}
                          className={`max-h-11 w-auto object-contain select-none ${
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

            {errorMsg && (
              <div className="text-center text-xs text-rose-300 bg-rose-950/50 border border-rose-500/30 rounded-lg py-1.5 px-2">
                {errorMsg}
              </div>
            )}

            {/* Action buttons */}
            <div className="grid grid-cols-2 gap-2 pt-1">
              <button
                type="button"
                onClick={askForCard}
                disabled={!canAskNow || busyAsking}
                className="py-2 rounded-lg text-xs font-ornate font-bold bg-gradient-to-r from-amber-600 to-amber-500 hover:from-amber-500 hover:to-amber-400 text-[#1a1202] shadow-lg disabled:opacity-40 disabled:cursor-not-allowed transition-all"
              >
                {busyAsking ? 'Asking...' : 'Ask Card'}
              </button>
              <button
                type="button"
                onClick={() => setShowSetDeclaration(true)}
                className="py-2 rounded-lg text-xs font-ornate font-bold bg-gradient-to-r from-rose-800 to-rose-700 hover:from-rose-700 hover:to-rose-600 text-amber-100 border border-rose-500/50 shadow-lg inline-flex items-center justify-center gap-1.5 transition-all"
              >
                <Award size={14} />
                Declare Set
              </button>
            </div>
          </section>
        )}

        {/* 5. SCORE BOARD (Rule 1.5: claimed color, unclaimed white-ghosted, opponent dimmed) */}
        <section className="space-y-1.5">
          <div className="text-center text-xs font-ornate font-bold tracking-[0.18em] text-slate-200">
            SCORE BOARD
          </div>
          <div className="grid grid-cols-2 gap-2">
            {renderScoreBoardTeam('Team Gold', goldTeamKey, goldPoints, goldSuitesCount, 'gold')}
            {renderScoreBoardTeam('Team Cobalt', cobaltTeamKey, cobaltPoints, cobaltSuitesCount, 'cobalt')}
          </div>
        </section>

        {/* 6. CONTROLS (Command-only labels, Host vs Non-Host grouping) */}
        <section className="rounded-2xl bg-[#0b1220] border border-slate-700/60 px-3 py-2.5 space-y-2">
          <div className="text-center text-xs font-ornate font-bold tracking-[0.18em] text-slate-200">
            CONTROLS
          </div>

          <div className="rounded-xl border border-slate-700/70 bg-[#0f172a] p-2.5 space-y-2">
            <div className="text-[10px] font-semibold text-slate-400">
              {isHost ? 'My Controls:' : 'Controls:'}
            </div>
            <div className="flex flex-wrap items-center gap-1.5">
              {/* Drop your live <VoiceChat /> component right here if used in your repo */}
              <button
                type="button"
                onClick={() => setSfxMuted((m) => !m)}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-md text-[11px] font-semibold bg-slate-800 hover:bg-slate-700 border border-slate-600/60 text-slate-100"
              >
                {sfxMuted ? <VolumeX size={13} /> : <Volume2 size={13} />}
                {sfxMuted ? 'SFX On' : 'SFX Off'}
              </button>
              <button
                type="button"
                onClick={() => {
                  setShowChat((v) => !v);
                  setShowLog(false);
                }}
                className={`inline-flex items-center gap-1 px-2.5 py-1.5 rounded-md text-[11px] font-semibold border ${
                  showChat
                    ? 'bg-amber-600 border-amber-400 text-[#1a1202]'
                    : 'bg-slate-800 hover:bg-slate-700 border-slate-600/60 text-slate-100'
                }`}
              >
                <MessageSquare size={13} />
                Team Chat
              </button>
              <button
                type="button"
                onClick={() => {
                  setShowLog((v) => !v);
                  setShowChat(false);
                }}
                className={`inline-flex items-center gap-1 px-2.5 py-1.5 rounded-md text-[11px] font-semibold border ${
                  showLog
                    ? 'bg-sky-600 border-sky-400 text-white'
                    : 'bg-slate-800 hover:bg-slate-700 border-slate-600/60 text-slate-100'
                }`}
              >
                <Home size={13} />
                Game Log
              </button>
              <button
                type="button"
                onClick={onLeave}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-md text-[11px] font-semibold bg-rose-900/80 hover:bg-rose-800 border border-rose-500/50 text-rose-100"
              >
                <LogOut size={13} />
                Leave Game
              </button>
            </div>
          </div>

          {isHost && (
            <div className="rounded-xl border border-amber-500/30 bg-[#141a29] p-2.5 space-y-2">
              <div className="text-[10px] font-semibold text-amber-300/90">Host Controls:</div>
              <div className="flex flex-wrap items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => setShowSetDeclaration(true)}
                  className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-md text-[11px] font-semibold bg-amber-600/90 hover:bg-amber-500 text-[#1a1202]"
                >
                  <Award size={13} />
                  Declare Set
                </button>
                {/* Plug your existing Host VoiceChat / Mute All / Pause AI / AI Speed controls here */}
              </div>
            </div>
          )}
        </section>

        {/* Optional collapsible Team Chat / Game Log drawer */}
        {showChat && (
          <div className="rounded-2xl overflow-hidden border border-amber-500/30">
            <TeamChat gameId={gameId} team={myTeam} />
          </div>
        )}
        {showLog && (
          <div className="rounded-2xl overflow-hidden border border-slate-700/60">
            <GameLog moves={moves} players={players} claimedSets={claimedSets} />
          </div>
        )}
      </div>

      {showSetDeclaration && (
        <SetDeclaration
          gameId={gameId}
          myCards={myCards}
          myTeam={myTeam}
          onClose={() => setShowSetDeclaration(false)}
        />
      )}
    </div>
  );
}
