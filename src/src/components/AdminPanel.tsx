import { useState } from 'react';
import { supabase } from '../lib/supabase';

interface AdminGameRow {
  id: string;
  room_code: string;
  status: string;
  is_public: boolean;
  team_size: number;
  created_at: string;
  player_count: number;
}

interface AdminPanelProps {
  onBack: () => void;
}

export function AdminPanel({ onBack }: AdminPanelProps) {
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [authed, setAuthed] = useState(false);
  const [authError, setAuthError] = useState('');
  const [games, setGames] = useState<AdminGameRow[]>([]);
  const [loading, setLoading] = useState(false);
  const [statusMsg, setStatusMsg] = useState('');

  const loadGames = async () => {
    setLoading(true);
    const { data, error } = await supabase.rpc('list_all_games_admin');
    if (!error && data) {
      setGames(data as AdminGameRow[]);
    } else {
      // Fallback to direct query for waiting games if RPC isn't installed yet
      const { data: fallback } = await supabase.from('games').select('id, room_code, status, is_public, team_size, created_at').order('created_at', { ascending: false });
      if (fallback) {
        setGames(fallback.map((g) => ({ ...g, player_count: 0 })));
      }
    }
    setLoading(false);
  };

  const handleLogin = (e: React.FormEvent) => {
    e.preventDefault();
    if (username === 'admin' && password === 'admin') {
      setAuthed(true);
      setAuthError('');
      loadGames();
    } else {
      setAuthError('Invalid admin credentials.');
    }
  };

  const deleteGame = async (id: string, code: string) => {
    const { error } = await supabase.rpc('delete_dormant_game', { p_game_id: id });
    if (error) {
      await supabase.from('games').delete().eq('id', id);
    }
    setStatusMsg(`Cleared room ${code}.`);
    loadGames();
  };

  const clearAllDormant = async () => {
    const dormant = games.filter((g) => g.status !== 'in_progress' || (Date.now() - new Date(g.created_at).getTime() > 2 * 3600 * 1000));
    for (const g of dormant) {
      await supabase.rpc('delete_dormant_game', { p_game_id: g.id });
    }
    setStatusMsg(`Cleared ${dormant.length} dormant room(s).`);
    loadGames();
  };

  if (!authed) {
    return (
      <div className="min-h-screen bg-slate-950 flex items-center justify-center p-4">
        <form onSubmit={handleLogin} className="max-w-sm w-full bg-slate-900 border border-slate-800 rounded-2xl p-6 space-y-4 shadow-2xl">
          <div className="flex items-center justify-between">
            <h2 className="text-lg font-bold text-white">Admin Login</h2>
            <button type="button" onClick={onBack} className="text-xs text-slate-400 hover:text-white">Back</button>
          </div>
          {authError && <div className="text-xs text-rose-400 bg-rose-500/10 border border-rose-500/30 rounded-lg px-3 py-2">{authError}</div>}
          <div>
            <label className="block text-xs text-slate-400 mb-1">Admin ID</label>
            <input value={username} onChange={(e) => setUsername(e.target.value)} className="w-full bg-slate-800 border border-slate-700 rounded-xl px-3 py-2 text-sm text-white" />
          </div>
          <div>
            <label className="block text-xs text-slate-400 mb-1">Password</label>
            <input type="password" value={password} onChange={(e) => setPassword(e.target.value)} className="w-full bg-slate-800 border border-slate-700 rounded-xl px-3 py-2 text-sm text-white" />
          </div>
          <button type="submit" className="w-full py-2.5 rounded-xl font-bold text-sm bg-teal-600 hover:bg-teal-500 text-white">Sign In</button>
        </form>
      </div>
    );
  }

  return (
    <div className="max-w-4xl mx-auto p-4 sm:p-6 space-y-4">
      <div className="bg-slate-900 border border-slate-800 rounded-2xl p-5 flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-lg font-bold text-white">Admin Room Cleanup</h2>
          <p className="text-xs text-slate-400">Clear dormant, completed, or idle rooms.</p>
        </div>
        <div className="flex items-center gap-2">
          <button onClick={clearAllDormant} className="px-3 py-2 rounded-xl text-xs font-bold bg-rose-600 hover:bg-rose-500 text-white">
            Clear All Dormant
          </button>
          <button onClick={loadGames} className="px-3 py-2 rounded-xl text-xs font-semibold bg-slate-800 text-slate-200 border border-slate-700">
            Refresh
          </button>
          <button onClick={onBack} className="px-3 py-2 rounded-xl text-xs font-semibold bg-slate-800 text-slate-300">
            Home
          </button>
        </div>
      </div>

      {statusMsg && <div className="text-xs text-emerald-300 bg-emerald-500/10 border border-emerald-500/30 rounded-xl px-4 py-2">{statusMsg}</div>}

      <div className="bg-slate-900 border border-slate-800 rounded-2xl overflow-hidden">
        {loading ? (
          <div className="p-6 text-center text-xs text-slate-400">Loading rooms...</div>
        ) : games.length === 0 ? (
          <div className="p-6 text-center text-xs text-slate-500">No rooms found in database.</div>
        ) : (
          <div className="divide-y divide-slate-800">
            {games.map((g) => (
              <div key={g.id} className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 text-xs">
                <div>
                  <span className="font-bold text-white tracking-wider">{g.room_code}</span>
                  <span className="ml-2 px-2 py-0.5 rounded-full bg-slate-800 text-slate-300">{g.status}</span>
                  <span className="ml-2 text-slate-400">{g.is_public ? 'Public' : 'Private'} · {g.team_size * 2}p</span>
                  <div className="text-[11px] text-slate-500 mt-0.5">Created: {new Date(g.created_at).toLocaleString()}</div>
                </div>
                <button
                  onClick={() => deleteGame(g.id, g.room_code)}
                  className="px-3 py-1.5 rounded-lg font-bold bg-rose-600/20 hover:bg-rose-600 text-rose-300 hover:text-white border border-rose-500/40 transition"
                >
                  Delete
                </button>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
