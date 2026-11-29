import { useEffect, useState } from 'react';
import { supabase, ensureGuestSession } from '../lib/supabase';
import { generateRoomCode } from '../lib/gameLogic';

interface PublicRoom {
  id: string;
  room_code: string;
  team_size: number;
  created_at: string;
}

interface LobbyProps {
  userId: string;
  username: string;
  onNameChange: (name: string) => void;
  onEnterRoom: (gameId: string) => void;
}

export function Lobby({ userId, username, onNameChange, onEnterRoom }: LobbyProps) {
  const [publicRooms, setPublicRooms] = useState<PublicRoom[]>([]);
  const [joinCode, setJoinCode] = useState('');
  const [teamSize, setTeamSize] = useState<3 | 4>(3);
  const [isPublic, setIsPublic] = useState(true);
  const [busy, setBusy] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');

  const loadRooms = async () => {
    const { data } = await supabase
      .from('games')
      .select('id, room_code, team_size, created_at')
      .eq('status', 'waiting')
      .eq('is_public', true)
      .order('created_at', { ascending: false });
    if (data) setPublicRooms(data);
  };

  useEffect(() => {
    loadRooms();
    const ch = supabase
      .channel('lobby-rooms')
      .on('postgres_changes', { event: '*', schema: 'public', table: 'games' }, loadRooms)
      .subscribe();
    return () => { supabase.removeChannel(ch); };
  }, []);

  const handleCreateRoom = async () => {
    setBusy(true);
    setErrorMsg('');
    try {
      await ensureGuestSession(username);
      const roomCode = generateRoomCode();
      const { data: game, error } = await supabase
        .from('games')
        .insert({
          room_code: roomCode,
          is_public: isPublic,
          team_size: teamSize,
          host_player_id: userId,
          status: 'waiting',
        })
        .select()
        .single();
      if (error || !game) throw error || new Error('Failed to create room');

      // Join host with team = null so host chooses team explicitly in Waiting Room
      await supabase.from('game_players').insert({
        game_id: game.id,
        player_id: userId,
        display_name: username || 'Host',
        team: null,
        is_ready: false,
        is_ai: false,
      });

      onEnterRoom(game.id);
    } catch (err: unknown) {
      setErrorMsg(err instanceof Error ? err.message : 'Could not create room');
    } finally {
      setBusy(false);
    }
  };

  const handleJoinByCode = async (codeOverride?: string) => {
    const code = (codeOverride ?? joinCode).trim().toUpperCase();
    if (!code) return;
    setBusy(true);
    setErrorMsg('');
    try {
      await ensureGuestSession(username);
      const { data: game, error } = await supabase
        .from('games')
        .select('id, status, team_size')
        .eq('room_code', code)
        .maybeSingle();
      if (error || !game) throw new Error('Room not found');
      if (game.status !== 'waiting') throw new Error('Game already started');

      const { data: existing } = await supabase
        .from('game_players')
        .select('id')
        .eq('game_id', game.id)
        .eq('player_id', userId)
        .maybeSingle();

      if (!existing) {
        await supabase.from('game_players').insert({
          game_id: game.id,
          player_id: userId,
          display_name: username || 'Guest',
          team: null,
          is_ready: false,
          is_ai: false,
        });
      }
      onEnterRoom(game.id);
    } catch (err: unknown) {
      setErrorMsg(err instanceof Error ? err.message : 'Could not join room');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="max-w-4xl mx-auto p-4 sm:p-6 space-y-6">
      <div className="bg-slate-900 border border-slate-800 rounded-2xl p-5 shadow-xl">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <span className="inline-block px-2.5 py-0.5 rounded-full text-[11px] font-semibold bg-teal-500/15 text-teal-300 border border-teal-500/30 mb-1">
              Guest Play Active · No Sign-In Required
            </span>
            <h2 className="text-xl sm:text-2xl font-extrabold text-white">Online Multiplayer Lobby</h2>
          </div>
          <div className="flex items-center gap-2">
            <label className="text-xs text-slate-400 font-semibold">Your Name:</label>
            <input
              value={username}
              onChange={(e) => onNameChange(e.target.value)}
              maxLength={16}
              className="bg-slate-800 border border-slate-700 rounded-xl px-3 py-1.5 text-sm text-white focus:outline-none focus:ring-2 focus:ring-teal-500"
            />
          </div>
        </div>
        {errorMsg && (
          <div className="mt-3 rounded-xl bg-rose-500/15 border border-rose-500/40 px-3 py-2 text-xs text-rose-200">
            {errorMsg}
          </div>
        )}
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        {/* Create Room */}
        <div className="bg-slate-900 border border-slate-800 rounded-2xl p-5 space-y-4">
          <h3 className="text-base font-bold text-white">Create a Room</h3>
          <div className="grid grid-cols-2 gap-2">
            <button
              type="button"
              onClick={() => setTeamSize(3)}
              className={`py-2 rounded-xl text-xs font-semibold border ${teamSize === 3 ? 'border-teal-500 bg-teal-500/20 text-teal-200' : 'border-slate-700 bg-slate-800 text-slate-300'}`}
            >
              6 Players (3v3)
            </button>
            <button
              type="button"
              onClick={() => setTeamSize(4)}
              className={`py-2 rounded-xl text-xs font-semibold border ${teamSize === 4 ? 'border-teal-500 bg-teal-500/20 text-teal-200' : 'border-slate-700 bg-slate-800 text-slate-300'}`}
            >
              8 Players (4v4)
            </button>
          </div>
          <div className="grid grid-cols-2 gap-2">
            <button
              type="button"
              onClick={() => setIsPublic(true)}
              className={`py-2 rounded-xl text-xs font-semibold border ${isPublic ? 'border-teal-500 bg-teal-500/20 text-teal-200' : 'border-slate-700 bg-slate-800 text-slate-300'}`}
            >
              Public Room
            </button>
            <button
              type="button"
              onClick={() => setIsPublic(false)}
              className={`py-2 rounded-xl text-xs font-semibold border ${!isPublic ? 'border-teal-500 bg-teal-500/20 text-teal-200' : 'border-slate-700 bg-slate-800 text-slate-300'}`}
            >
              Private (Code Only)
            </button>
          </div>
          <button
            disabled={busy}
            onClick={handleCreateRoom}
            className="w-full py-3 rounded-xl font-bold text-sm bg-teal-600 hover:bg-teal-500 text-white shadow transition disabled:opacity-50"
          >
            Create Room
          </button>
        </div>

        {/* Join by Code + Public Rooms */}
        <div className="bg-slate-900 border border-slate-800 rounded-2xl p-5 space-y-4">
          <h3 className="text-base font-bold text-white">Join a Room</h3>
          <div className="flex gap-2">
            <input
              value={joinCode}
              onChange={(e) => setJoinCode(e.target.value.toUpperCase())}
              placeholder="Enter 6-digit Room Code"
              maxLength={6}
              className="flex-1 bg-slate-800 border border-slate-700 rounded-xl px-3 py-2 text-sm uppercase tracking-widest text-white"
            />
            <button
              disabled={busy || !joinCode.trim()}
              onClick={() => handleJoinByCode()}
              className="px-4 py-2 rounded-xl font-bold text-sm bg-amber-500 hover:bg-amber-400 text-slate-950 disabled:opacity-40"
            >
              Join
            </button>
          </div>

          <div>
            <div className="text-xs font-semibold uppercase tracking-wider text-slate-400 mb-2">Open Public Rooms</div>
            <div className="space-y-2 max-h-44 overflow-y-auto">
              {publicRooms.length === 0 && (
                <div className="text-xs text-slate-500 py-3 text-center border border-dashed border-slate-800 rounded-xl">
                  No open public rooms yet. Create one!
                </div>
              )}
              {publicRooms.map((r) => (
                <div key={r.id} className="flex items-center justify-between bg-slate-800/70 border border-slate-700 rounded-xl px-3 py-2">
                  <div>
                    <span className="text-sm font-bold text-white tracking-wider">{r.room_code}</span>
                    <span className="ml-2 text-xs text-slate-400">{r.team_size * 2} Players</span>
                  </div>
                  <button
                    onClick={() => handleJoinByCode(r.room_code)}
                    className="px-3 py-1 rounded-lg text-xs font-bold bg-teal-600 hover:bg-teal-500 text-white"
                  >
                    Join
                  </button>
                </div>
              ))}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
