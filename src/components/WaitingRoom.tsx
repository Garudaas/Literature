import { VoiceChat } from './VoiceChat';
import { useEffect, useState } from 'react';
import { supabase } from '../lib/supabase';
import { AIDifficulty, buildShuffledDeck } from '../lib/gameLogic';

interface PlayerRow {
  id: string;
  player_id: string;
  display_name: string;
  team: 'A' | 'B' | null;
  is_ready: boolean;
  is_ai: boolean;
}

interface GameRow {
  id: string;
  room_code: string;
  is_public: boolean;
  team_size: number;
  host_player_id: string;
  status: string;
  turn_seconds?: number;
  ai_difficulty?: AIDifficulty;
}

interface WaitingRoomProps {
  gameId: string;
  userId: string;
  onLeave: () => void;
  onGameStarted: () => void;
}

export function WaitingRoom({ gameId, userId, onLeave, onGameStarted }: WaitingRoomProps) {
  const [game, setGame] = useState<GameRow | null>(null);
  const [players, setPlayers] = useState<PlayerRow[]>([]);
  const [copied, setCopied] = useState(false);
  const [starting, setStarting] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');

  const loadState = async () => {
    const { data: g } = await supabase.from('games').select('*').eq('id', gameId).single();
    const { data: p } = await supabase.from('game_players').select('*').eq('game_id', gameId).order('joined_at');
    if (g) {
      setGame(g);
      if (g.status === 'in_progress') onGameStarted();
    }
    if (p) setPlayers(p);
  };

  useEffect(() => {
    loadState();
    const ch = supabase
      .channel(`waiting-${gameId}`)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'games', filter: `id=eq.${gameId}` }, loadState)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'game_players', filter: `game_id=eq.${gameId}` }, loadState)
      .subscribe();
    const poll = setInterval(loadState, 2500);
    return () => {
      clearInterval(poll);
      supabase.removeChannel(ch);
    };
  }, [gameId]);

  if (!game) return <div className="p-8 text-center text-slate-400">Loading room...</div>;

  const isHost = game.host_player_id === userId;
  const me = players.find((p) => p.player_id === userId && !p.is_ai);
  const teamA = players.filter((p) => p.team === 'A');
  const teamB = players.filter((p) => p.team === 'B');
  const unassigned = players.filter((p) => !p.team);

  const hostHasTeam = Boolean(me?.team);
  const requiredTotal = game.team_size * 2;
  const isBalanced = teamA.length === game.team_size && teamB.length === game.team_size;
  const allReady = players.length === requiredTotal && players.every((p) => p.is_ready);
  const canStart = isHost && hostHasTeam && isBalanced && allReady && !starting;
  const turnSeconds = game.turn_seconds ?? 0;
  const aiDifficulty: AIDifficulty = (game.ai_difficulty as AIDifficulty) || 'smart';

  const updateRoomOption = async (patch: { turn_seconds?: number; ai_difficulty?: AIDifficulty }) => {
    if (!isHost) return;
    const { error } = await supabase.from('games').update(patch).eq('id', game.id);
    if (error) setErrorMsg(error.message);
    else await loadState();
  };

  const chooseTeam = async (team: 'A' | 'B') => {
    if (!me) return;
    setErrorMsg('');
    const { error } = await supabase.from('game_players').update({ team, is_ready: false }).eq('id', me.id);
    if (error) setErrorMsg(error.message);
    else await loadState();
  };

  const toggleReady = async () => {
    if (!me || !me.team) return;
    setErrorMsg('');
    const { error } = await supabase.from('game_players').update({ is_ready: !me.is_ready }).eq('id', me.id);
    if (error) setErrorMsg(error.message);
    else await loadState();
  };

  const fillEmptyWithAI = async () => {
    if (!isHost) return;
    setErrorMsg('');
    const botsNeededA = Math.max(0, game.team_size - teamA.length);
    const botsNeededB = Math.max(0, game.team_size - teamB.length);
    const botNames = ['Aria (AI)', 'Liam (AI)', 'Neha (AI)', 'Rohan (AI)', 'Maya (AI)', 'Dev (AI)', 'Zara (AI)'];
    let idx = 0;
    const inserts: Array<Record<string, unknown>> = [];
    for (let i = 0; i < botsNeededA; i++) {
      inserts.push({ game_id: game.id, player_id: userId, display_name: botNames[idx++], team: 'A', is_ready: true, is_ai: true });
    }
    for (let i = 0; i < botsNeededB; i++) {
      inserts.push({ game_id: game.id, player_id: userId, display_name: botNames[idx++], team: 'B', is_ready: true, is_ai: true });
    }
    if (inserts.length > 0) {
      const { error } = await supabase.from('game_players').insert(inserts);
      if (error) setErrorMsg(error.message);
      else await loadState();
    }
  };

  const startGame = async () => {
    if (!canStart) return;
    setStarting(true);
    setErrorMsg('');
    try {
      const ordered: PlayerRow[] = [];
      for (let i = 0; i < game.team_size; i++) {
        ordered.push(teamA[i], teamB[i]);
      }

      for (let i = 0; i < ordered.length; i++) {
        const { error: seatErr } = await supabase
          .from('game_players')
          .update({ seat_position: i })
          .eq('id', ordered[i].id);
        if (seatErr) throw new Error(`Seat update failed: ${seatErr.message}`);
      }

      const deck = buildShuffledDeck();
      const cardRows = deck.map((c, idx) => ({
        game_id: game.id,
        player_id: ordered[idx % ordered.length].player_id,
        owner_seat_id: ordered[idx % ordered.length].id,
        suit: c.suit,
        rank: c.rank,
        set_key: c.setKey,
      }));
      const { error: cardErr } = await supabase.from('game_cards').insert(cardRows);
      if (cardErr) throw new Error(`Dealing cards failed: ${cardErr.message}`);

      const { error: moveErr } = await supabase.from('game_moves').insert({
        game_id: game.id,
        message: `Cards dealt to ${ordered.length} players. Waiting for ${ordered[0].display_name} to call.`,
        tone: 'info',
      });
      if (moveErr) throw new Error(`Move log failed: ${moveErr.message}`);

      const { error: gameErr } = await supabase
        .from('games')
        .update({
          status: 'in_progress',
          current_turn_player_id: ordered[0].id,
        })
        .eq('id', game.id);
      if (gameErr) throw new Error(`Starting game failed: ${gameErr.message}`);

      onGameStarted();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to start game.');
      setStarting(false);
    }
  };

  const leaveRoom = async () => {
    if (me) await supabase.from('game_players').delete().eq('id', me.id);
    onLeave();
  };

  return (
    <div className="max-w-3xl mx-auto p-4 sm:p-6 space-y-5">
      <div className="bg-slate-900 border border-slate-800 rounded-2xl p-5 flex flex-wrap items-center justify-between gap-3">
        <div>
          <div className="text-xs text-slate-400">Room Code ({game.is_public ? 'Public' : 'Private'})</div>
          <div className="flex items-center gap-2 mt-0.5">
            <span className="text-2xl font-extrabold tracking-widest text-teal-300">{game.room_code}</span>
            <button
              onClick={() => { navigator.clipboard?.writeText(game.room_code); setCopied(true); setTimeout(() => setCopied(false), 1500); }}
              className="px-2.5 py-1 rounded-lg text-xs font-semibold bg-slate-800 hover:bg-slate-700 text-slate-200 border border-slate-700"
            >
              {copied ? 'Copied!' : 'Copy'}
            </button>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <VoiceChat roomChannel={`voice_wait_${gameId}`} userId={userId} displayName={me?.display_name || 'Player'} />
          {isHost && players.length < requiredTotal && (
            <button onClick={fillEmptyWithAI} className="px-3 py-2 rounded-xl text-xs font-bold bg-sky-600 hover:bg-sky-500 text-white">
              Fill Empty Seats with AI
            </button>
          )}
          <button onClick={leaveRoom} className="px-3 py-2 rounded-xl text-xs font-semibold bg-slate-800 hover:bg-slate-700 text-slate-300">
            Leave
          </button>
        </div>
      </div>

      {/* Room Rules (Turn Timer & AI Difficulty) */}
      <div className="bg-slate-900 border border-slate-800 rounded-2xl px-4 py-3 flex flex-wrap items-center justify-between gap-3 text-xs">
        <div className="flex items-center gap-2">
          <span className="text-slate-400 font-semibold">Turn Timer:</span>
          {isHost ? (
            <div className="flex gap-1">
              {[0, 30, 45, 60].map((sec) => (
                <button
                  key={sec}
                  type="button"
                  onClick={() => updateRoomOption({ turn_seconds: sec })}
                  className={`px-2.5 py-1 rounded-lg font-bold border ${
                    turnSeconds === sec
                      ? 'bg-teal-600 border-teal-400 text-white'
                      : 'bg-slate-800 border-slate-700 text-slate-300'
                  }`}
                >
                  {sec === 0 ? 'Off' : `${sec}s`}
                </button>
              ))}
            </div>
          ) : (
            <span className="font-bold text-teal-300">{turnSeconds === 0 ? 'Off' : `${turnSeconds}s`}</span>
          )}
        </div>

        <div className="flex items-center gap-2">
          <span className="text-slate-400 font-semibold">AI Level:</span>
          {isHost ? (
            <div className="flex gap-1">
              {(['casual', 'smart', 'ruthless'] as const).map((lvl) => (
                <button
                  key={lvl}
                  type="button"
                  onClick={() => updateRoomOption({ ai_difficulty: lvl })}
                  className={`px-2.5 py-1 rounded-lg font-bold capitalize border ${
                    aiDifficulty === lvl
                      ? 'bg-amber-500/20 border-amber-400 text-amber-200'
                      : 'bg-slate-800 border-slate-700 text-slate-300'
                  }`}
                >
                  {lvl}
                </button>
              ))}
            </div>
          ) : (
            <span className="font-bold text-amber-300 capitalize">{aiDifficulty}</span>
          )}
        </div>
      </div>

      {errorMsg && (
        <div className="bg-rose-500/15 border border-rose-500/50 text-rose-300 text-xs font-semibold rounded-xl px-4 py-3">
          {errorMsg}
        </div>
      )}

      {/* Team Selection */}
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
        <div className="bg-slate-900 border border-amber-500/40 rounded-2xl p-4 space-y-3">
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-bold text-amber-400 uppercase tracking-wider">Team Gold ({teamA.length}/{game.team_size})</h3>
            <button
              disabled={teamA.length >= game.team_size || me?.team === 'A'}
              onClick={() => chooseTeam('A')}
              className="px-3 py-1 rounded-lg text-xs font-bold bg-amber-500 hover:bg-amber-400 text-slate-950 disabled:opacity-40"
            >
              Join Gold
            </button>
          </div>
          <div className="space-y-1.5">
            {teamA.map((p) => (
              <div key={p.id} className="flex items-center justify-between bg-amber-500/15 border border-amber-500/35 rounded-xl px-3 py-2 text-xs">
                <span className="font-bold text-amber-300">{p.display_name} {p.player_id === game.host_player_id && !p.is_ai ? '(Host)' : ''}</span>
                <span className={`px-2 py-0.5 rounded-full font-bold ${p.is_ready ? 'bg-emerald-500/20 text-emerald-300' : 'bg-slate-800/80 text-slate-400'}`}>
                  {p.is_ready ? 'Ready' : 'Not Ready'}
                </span>
              </div>
            ))}
          </div>
        </div>

        <div className="bg-slate-900 border border-sky-500/40 rounded-2xl p-4 space-y-3">
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-bold text-sky-400 uppercase tracking-wider">Team Cobalt ({teamB.length}/{game.team_size})</h3>
            <button
              disabled={teamB.length >= game.team_size || me?.team === 'B'}
              onClick={() => chooseTeam('B')}
              className="px-3 py-1 rounded-lg text-xs font-bold bg-sky-500 hover:bg-sky-400 text-slate-950 disabled:opacity-40"
            >
              Join Cobalt
            </button>
          </div>
          <div className="space-y-1.5">
            {teamB.map((p) => (
              <div key={p.id} className="flex items-center justify-between bg-sky-500/15 border border-sky-500/35 rounded-xl px-3 py-2 text-xs">
                <span className="font-bold text-sky-300">{p.display_name} {p.player_id === game.host_player_id && !p.is_ai ? '(Host)' : ''}</span>
                <span className={`px-2 py-0.5 rounded-full font-bold ${p.is_ready ? 'bg-emerald-500/20 text-emerald-300' : 'bg-slate-800/80 text-slate-400'}`}>
                  {p.is_ready ? 'Ready' : 'Not Ready'}
                </span>
              </div>
            ))}
          </div>
        </div>
      </div>

      {unassigned.length > 0 && (
        <div className="bg-slate-900 border border-slate-800 rounded-xl p-3 text-xs text-slate-300">
          Waiting to pick a team: <strong>{unassigned.map((u) => u.display_name).join(', ')}</strong>
        </div>
      )}

      {/* Ready & Host Start Controls */}
      <div className="flex flex-wrap items-center justify-between gap-3 bg-slate-900 border border-slate-800 rounded-2xl p-4">
        <button
          disabled={!me?.team}
          onClick={toggleReady}
          className={`px-5 py-2.5 rounded-xl font-bold text-sm transition ${
            me?.is_ready
              ? 'bg-emerald-600 hover:bg-emerald-500 text-white'
              : 'bg-slate-800 hover:bg-slate-700 text-slate-200 border border-slate-700 disabled:opacity-40'
          }`}
        >
          {me?.is_ready ? '✓ Ready (Click to Unready)' : 'Click Ready'}
        </button>

        {isHost && hostHasTeam && (
          <button
            disabled={!canStart}
            onClick={startGame}
            className="px-6 py-2.5 rounded-xl font-bold text-sm bg-teal-600 hover:bg-teal-500 text-white disabled:bg-slate-800 disabled:text-slate-500 disabled:cursor-not-allowed transition"
          >
            {starting ? 'Starting...' : canStart ? 'Start Game' : `Waiting (${players.filter((p) => p.is_ready).length}/${requiredTotal} Ready)`}
          </button>
        )}
      </div>
    </div>
  );
}
