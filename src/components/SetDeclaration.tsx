import { useState } from 'react';
import { X } from 'lucide-react';
import { supabase } from '../lib/supabase';
import { useAuth } from '../contexts/AuthContext';
import { Card, isCompleteSet, getSetPoints } from '../lib/gameLogic';
import type { CardSuit, CardType } from '../lib/database.types';
import {
  SUIT_ORDER,
  getSuiteCardPath,
  getSuitCrestPath,
  getSuitEmblemPath,
} from '../lib/cardAssets';

interface SetDeclarationProps {
  gameId: string;
  myCards: Card[];
  myTeam: 'team_a' | 'team_b';
  onClose: () => void;
}

const SUIT_LABEL: Record<CardSuit, string> = {
  hearts: 'Hearts',
  spades: 'Spades',
  diamonds: 'Diamonds',
  clubs: 'Clubs',
};

export function SetDeclaration({ gameId, myCards, myTeam, onClose }: SetDeclarationProps) {
  const { user } = useAuth();
  const [selectedSuit, setSelectedSuit] = useState<CardSuit | null>(null);
  const [selectedType, setSelectedType] = useState<CardType | null>(null);
  const [loading, setLoading] = useState(false);

  const types: { value: CardType; label: string; points: number }[] = [
    { value: 'major', label: 'Majors (9–A)', points: getSetPoints('major') },
    { value: 'minor', label: 'Minors (2–7)', points: getSetPoints('minor') },
  ];

  const hasCompleteSelection =
    selectedSuit && selectedType
      ? isCompleteSet(myCards, selectedSuit, selectedType)
      : false;

  const declareSet = async () => {
    if (!user || !selectedSuit || !selectedType) return;

    setLoading(true);
    try {
      const hasCompleteSet = isCompleteSet(myCards, selectedSuit, selectedType);

      if (!hasCompleteSet) {
        alert('You do not have all cards in this set!');
        setLoading(false);
        return;
      }

      const { data: existingSet } = await supabase
        .from('claimed_sets')
        .select('*')
        .eq('game_id', gameId)
        .eq('set_suit', selectedSuit)
        .eq('set_type', selectedType)
        .maybeSingle();

      if (existingSet) {
        alert('This set has already been claimed!');
        setLoading(false);
        return;
      }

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
        move_type: 'set_claim',
        card_suit: selectedSuit,
        set_type: selectedType,
        was_successful: true,
      });

      await supabase.from('claimed_sets').insert({
        game_id: gameId,
        team: myTeam,
        set_suit: selectedSuit,
        set_type: selectedType,
        claimed_by_player_id: user.id,
      });

      await supabase
        .from('game_cards')
        .update({
          is_in_claimed_set: true,
          claimed_by_team: myTeam,
        })
        .eq('game_id', gameId)
        .eq('card_suit', selectedSuit)
        .eq('card_type', selectedType);

      const { data: gameData } = await supabase
        .from('games')
        .select('team_a_score, team_b_score, team_a_points, team_b_points')
        .eq('id', gameId)
        .single();

      if (gameData) {
        const pointsToAdd = getSetPoints(selectedType);
        const newScore =
          myTeam === 'team_a'
            ? {
                team_a_score: gameData.team_a_score + 1,
                team_a_points: gameData.team_a_points + pointsToAdd,
              }
            : {
                team_b_score: gameData.team_b_score + 1,
                team_b_points: gameData.team_b_points + pointsToAdd,
              };

        await supabase.from('games').update(newScore).eq('id', gameId);

        const totalSets =
          myTeam === 'team_a' ? newScore.team_a_score : newScore.team_b_score;
        if (totalSets >= 5) {
          const teamAFinalPoints =
            myTeam === 'team_a' ? newScore.team_a_points : gameData.team_a_points;
          const teamBFinalPoints =
            myTeam === 'team_b' ? newScore.team_b_points : gameData.team_b_points;
          const winningTeam =
            teamAFinalPoints > teamBFinalPoints
              ? 'team_a'
              : teamBFinalPoints > teamAFinalPoints
              ? 'team_b'
              : myTeam;

          await supabase
            .from('games')
            .update({
              status: 'completed',
              winning_team: winningTeam,
              completed_at: new Date().toISOString(),
            })
            .eq('id', gameId);
        }
      }

      const { data: currentProfile } = await supabase
        .from('player_profiles')
        .select('sets_claimed')
        .eq('id', user.id)
        .single();

      if (currentProfile) {
        await supabase
          .from('player_profiles')
          .update({ sets_claimed: currentProfile.sets_claimed + 1 })
          .eq('id', user.id);
      }

      onClose();
    } catch (error) {
      console.error('Error declaring set:', error);
      alert('Error declaring set. Please try again.');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="fixed inset-0 bg-black/80 backdrop-blur-sm flex items-center justify-center z-50 p-4">
      <div className="relative bg-gradient-to-b from-[#161b2e] to-[#0b0f1d] border border-amber-500/40 rounded-2xl p-5 sm:p-6 max-w-md w-full shadow-[0_0_40px_rgba(0,0,0,0.65)]">
        <div className="flex justify-between items-center mb-5">
          <h2 className="text-xl sm:text-2xl font-ornate text-amber-200 tracking-wide">
            Declare Complete Set
          </h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            className="text-slate-400 hover:text-amber-200 transition-colors p-1 rounded-lg"
          >
            <X size={22} />
          </button>
        </div>

        <div className="space-y-4">
          <div>
            <label className="block text-xs font-ornate uppercase tracking-widest text-amber-200/80 mb-2">
              Select Suit
            </label>
            <div className="grid grid-cols-4 gap-2">
              {SUIT_ORDER.map((suit) => {
                const isSelected = selectedSuit === suit;
                return (
                  <button
                    key={suit}
                    type="button"
                    onClick={() => setSelectedSuit(suit)}
                    aria-pressed={isSelected}
                    className={`relative flex flex-col items-center justify-center gap-1 p-2.5 rounded-xl border transition-all ${
                      isSelected
                        ? 'lit-suit-selected bg-amber-500/20 border-amber-400 ring-2 ring-amber-300/70 z-10'
                        : 'bg-slate-900/70 border-slate-700 hover:border-amber-400/50 hover:bg-slate-800/80'
                    }`}
                  >
                    <img
                      src={getSuitCrestPath(suit)}
                      alt={SUIT_LABEL[suit]}
                      className={`w-10 h-10 object-contain transition-transform ${
                        isSelected ? 'lit-glow-anim' : ''
                      }`}
                      draggable={false}
                    />
                    <span className="text-[10px] font-ornate uppercase tracking-wider text-amber-100/80">
                      {SUIT_LABEL[suit]}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>

          <div>
            <label className="block text-xs font-ornate uppercase tracking-widest text-amber-200/80 mb-2">
              Select Tier
            </label>
            <div className="grid grid-cols-2 gap-2.5">
              {types.map((type) => {
                const isMajor = type.value === 'major';
                const isSelected = selectedType === type.value;
                return (
                  <button
                    key={type.value}
                    type="button"
                    onClick={() => setSelectedType(type.value)}
                    aria-pressed={isSelected}
                    className={`p-3.5 rounded-xl border font-medium transition-all ${
                      isMajor
                        ? isSelected
                          ? 'bg-gradient-to-br from-[#6e142d] to-[#3b0a18] border-amber-300 ring-2 ring-amber-300/70 shadow-[0_0_20px_rgba(225,29,72,0.45)]'
                          : 'bg-gradient-to-br from-[#4a0e1f]/80 to-[#24060e]/90 border-rose-500/35 hover:border-rose-400/70'
                        : isSelected
                        ? 'bg-gradient-to-br from-[#173a7a] to-[#0a1d42] border-amber-300 ring-2 ring-amber-300/70 shadow-[0_0_20px_rgba(14,165,233,0.45)]'
                        : 'bg-gradient-to-br from-[#0e2046]/80 to-[#071024]/90 border-sky-400/35 hover:border-sky-300/70'
                    }`}
                  >
                    <div
                      className={`font-ornate text-sm ${
                        isMajor ? 'text-rose-100' : 'text-sky-100'
                      }`}
                    >
                      {type.label}
                    </div>
                    <div className="text-xs text-amber-200/80 mt-1">
                      {type.points} points
                    </div>
                  </button>
                );
              })}
            </div>
          </div>

          {selectedSuit && selectedType && (
            <div
              className={`rounded-xl border p-3.5 flex items-center gap-3.5 ${
                selectedType === 'major'
                  ? 'bg-[#350915]/80 border-rose-500/40'
                  : 'bg-[#0a1733]/80 border-sky-400/35'
              }`}
            >
              <img
                src={getSuiteCardPath(selectedSuit, selectedType)}
                alt={`${SUIT_LABEL[selectedSuit]} ${selectedType}`}
                className="w-16 aspect-[2/3] object-cover rounded-lg border border-amber-300/40 shadow-lg shrink-0 lit-stage-card"
                draggable={false}
              />
              <div className="min-w-0">
                <p className="text-[11px] uppercase tracking-wider text-amber-200/70">
                  Declaring
                </p>
                <p className="text-base sm:text-lg font-ornate text-amber-100 flex items-center gap-1.5">
                  <img
                    src={getSuitEmblemPath(selectedSuit)}
                    alt=""
                    className="w-4 h-4 object-contain"
                    draggable={false}
                  />
                  {SUIT_LABEL[selectedSuit]}{' '}
                  {selectedType === 'major' ? 'Majors (9–A)' : 'Minors (2–7)'}
                </p>
                <p className="text-xs text-amber-300 mt-1">
                  Worth {getSetPoints(selectedType)} points
                </p>
                <p
                  className={`text-xs mt-1 font-medium ${
                    hasCompleteSelection ? 'text-emerald-300' : 'text-rose-300'
                  }`}
                >
                  {hasCompleteSelection
                    ? 'All 6 cards confirmed in your hand.'
                    : 'Missing cards — make sure you hold all 6 cards.'}
                </p>
              </div>
            </div>
          )}

          <button
            type="button"
            onClick={declareSet}
            disabled={!selectedSuit || !selectedType || loading}
            className="w-full bg-gradient-to-r from-amber-500 to-amber-600 hover:from-amber-400 hover:to-amber-500 text-slate-950 font-ornate font-bold tracking-wide py-3 px-4 rounded-xl transition-all shadow-lg disabled:opacity-45 disabled:cursor-not-allowed"
          >
            {loading ? 'Declaring...' : 'Declare Set'}
          </button>
        </div>
      </div>
    </div>
  );
}