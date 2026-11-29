import { useEffect, useState } from 'react';
import { supabase, touchLastSeen } from '../lib/supabase';
import { generateRoomCode } from '../lib/gameLogic';
import { FriendsPanel } from './FriendsPanel';
import { ShareLinkButton } from './ShareLinkButton';

interface PublicRoom {
  id: string;
  room_code: string;
  team_size: number;
  created_at: string;
}

interface InvitedRoom {
  id: string;
  room_code: string;
  team_size: number;
  is_public: boolean;
  from_user_id: string;
  inviter_name: string;
}

interface LobbyProps {
  userId: string;
  username: string;
  onNameChange: (name: string) => void;
  onEnterRoom: (gameId: string) => void;
}

export function Lobby({ userId, username, onNameChange, onEnterRoom }: LobbyProps) {
  const [publicRooms, setPublicRooms] = useState<PublicRoom[]>([]);
  const [invitedRooms, setInvitedRooms] = useState<InvitedRoom[]>([]);
  const [myHostedRoomIds, setMyHostedRoomIds] = useState<Set<string>>(new Set());
  const [joinCode, setJoinCode] = useState('');
  const [teamSize, setTeamSize] = useState<3 | 4>(3);
  const [isPublic, setIsPublic] = useState(true);
  const [busy, setBusy] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');

  const loadRooms = async () => {
    const [{ data: rooms }, { data: invites }] = await Promise.all([
      supabase
        .from('games')
        .select('id, room_code, team_size, host_player_id, created_at')
        .eq('status', 'waiting')
        .eq('is_public', true)
        .order('created_at', { ascending: false }),
      supabase
        .from('game_invites')
        .select('game_id, from_user_id, games!inner(id, room_code, team_size, is_public, status)')
        .eq('to_user_id', userId),
    ]);
    if (rooms) {
      setPublicRooms(rooms.map(({ host_player_id, ...r }) => r));
      setMyHostedRoomIds(new Set(rooms.filter((r) => r.host_player_id === userId).map((r) => r.id)));
    }
    if (invites) {
      const waitingInvites = invites.filter((i) => {
        const g = i.games as unknown as { status: string } | null;
        return g && g.status === 'waiting';
      });
      const inviterIds = [...new Set(waitingInvites.map((i) => i.from_user_id))];
      const { data: profiles } = inviterIds.length
        ? await supabase.from('player_profiles').select('id, username').in('id', inviterIds)
        : { data: [] };
      const nameById = new Map((profiles || []).map((p) => [p.id, p.username]));
      setInvitedRooms(
        waitingInvites.map((i) => {
          const g = i.games as unknown as { id: string; room_code: string; team_size: number; is_public: boolean };
          return { id: g.id, room_code: g.room_code, team_size: g.team_size, is_public: g.is_public, from_user_id: i.from_user_id, inviter_name: nameById.get(i.from_user_id) || 'A friend' };
        })
      );
    }
  };

  useEffect(() => {
    loadRooms();
    touchLastSeen(userId);
    const iv = window.setInterval(() => touchLastSeen(userId), 45_000);
    const ch = supabase
      .channel('lobby-rooms')
      .on('postgres_changes', { event: '*', schema: 'public', table: 'games' }, loadRooms)
      .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'game_invites', filter: `to_user_id=eq.${userId}` }, loadRooms)
      .subscribe();
    return () => {
      window.clearInterval(iv);
      supabase.removeChannel(ch);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [userId]);

  const handleCreateRoom = async () => {
    setBusy(true);
    setErrorMsg('');
    try {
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

  const handleJoinInvited = async (roomId: string) => {
    const game = invitedRooms.find((r) => r.id === roomId);
    if (!game) return;
    await handleJoinByCode(game.room_code);
  };

  const handleDeleteRoom = async (roomId: string) => {
    setBusy(true);
    setErrorMsg('');
    try {
      const { error } = await supabase.from('games').delete().eq('id', roomId);
      if (error) throw error;
      await loadRooms();
    } catch (err: unknown) {
      setErrorMsg(err instanceof Error ? err.message : 'Could not delete room');
    } finally {
      setBusy(false);
    }
  };

  const roomRow = (r: PublicRoom | InvitedRoom, invited: boolean) => {
    const isMine = myHostedRoomIds.has(r.id);
    return (
      <div key={r.id} className={`flex items-center justify-between rounded-xl px-3 py-2 border ${invited ? 'bg-teal-500/10 border-teal-500/40' : 'bg-slate-800/70 border-slate-700'}`}>
        <div className="min-w-0">
          <div className="flex items-center gap-2">
            <span className="text-sm font-bold text-white tracking-wider">{r.room_code}</span>
            {invited && (
              <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-teal-500/20 text-teal-300 border border-teal-500/40">
                Friend's Room
              </span>
            )}
            {!('is_public' in r) || r.is_public ? null : (
              <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-slate-700 text-slate-300">Private</span>
            )}
          </div>
          <div className="text-[11px] text-slate-400">
            {r.team_size * 2} Players
            {invited && ' from_user_id' in r && <span> · invited by {r.inviter_name}</span>}
          </div>
        </div>
        <div className="flex items-center gap-1.5 flex-shrink-0">
          {isMine && (
            <button
              onClick={() => handleDeleteRoom(r.id)}
              disabled={busy}
              className="px-2.5 py-1 rounded-lg text-[11px] font-bold bg-rose-600/20 hover:bg-rose-600/40 text-rose-300 border border-rose-500/40"
            >
              Delete
            </button>
          )}
          <button
            onClick={() => (invited ? handleJoinInvited(r.id) : handleJoinByCode(r.room_code))}
            className="px-3 py-1 rounded-lg text-xs font-bold bg-teal-600 hover:bg-teal-500 text-white"
          >
            Join
          </button>
        </div>
      </div>
    );
  };

  return (
    <div className="max-w-4xl mx-auto p-4 sm:p-6 space-y-6">
      <div className="bg-slate-900 border border-slate-800 rounded-2xl p-5 shadow-xl">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <span className="inline-block px-2.5 py-0.5 rounded-full text-[11px] font-semibold bg-teal-500/15 text-teal-300 border border-teal-500/30 mb-1">
              Signed in as @{username}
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
        <div className="space-y-4">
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

          <FriendsPanel userId={userId} refreshKey={0} />
        </div>

        {/* Join by Code + Rooms */}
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

          <ShareLinkButton />

          {invitedRooms.length > 0 && (
            <div>
              <div className="text-xs font-semibold uppercase tracking-wider text-teal-300 mb-2">Friend's Rooms</div>
              <div className="space-y-2">{invitedRooms.map((r) => roomRow(r, true))}</div>
            </div>
          )}

          <div>
            <div className="text-xs font-semibold uppercase tracking-wider text-slate-400 mb-2">Open Public Rooms</div>
            <div className="space-y-2 max-h-44 overflow-y-auto">
              {publicRooms.length === 0 && (
                <div className="text-xs text-slate-500 py-3 text-center border border-dashed border-slate-800 rounded-xl">
                  No open public rooms yet. Create one!
                </div>
              )}
              {publicRooms.map((r) => roomRow(r, false))}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
