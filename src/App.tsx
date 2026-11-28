import { useEffect, useState } from 'react';
import { ensureGuestSession, isSupabaseConfigured } from './lib/supabase';
import { Lobby } from './components/Lobby';
import { WaitingRoom } from './components/WaitingRoom';
import { GameTable } from './components/GameTable';

export default function App() {
  const [userId, setUserId] = useState<string | null>(null);
  const [username, setUsername] = useState('Guest');
  const [activeGameId, setActiveGameId] = useState<string | null>(null);
  const [screen, setScreen] = useState<'lobby' | 'waiting' | 'playing'>('lobby');
  const [error, setError] = useState('');

  useEffect(() => {
    if (!isSupabaseConfigured) return;
    ensureGuestSession()
      .then((res) => {
        if (res) {
          setUserId(res.user.id);
          setUsername(res.username);
        }
      })
      .catch((e) => setError(e.message));
  }, []);

  if (!isSupabaseConfigured) {
    return (
      <div className="min-h-screen flex items-center justify-center p-6">
        <div className="max-w-md bg-slate-900 border border-slate-800 rounded-2xl p-6 text-center space-y-3">
          <h1 className="text-xl font-bold text-white">Connect Supabase to Go Online</h1>
          <p className="text-sm text-slate-400">
            Add <code>VITE_SUPABASE_URL</code> and <code>VITE_SUPABASE_ANON_KEY</code> in your environment (or connect Supabase in Bolt.new), and run <code>supabase/migrations/001_literature_online_schema.sql</code>.
          </p>
        </div>
      </div>
    );
  }

  if (error) return <div className="p-8 text-center text-rose-400">{error}</div>;
  if (!userId) return <div className="p-8 text-center text-slate-400">Starting guest session...</div>;

  return (
    <div className="min-h-screen bg-slate-950">
      {screen === 'lobby' && (
        <Lobby
          userId={userId}
          username={username}
          onNameChange={setUsername}
          onEnterRoom={(id) => { setActiveGameId(id); setScreen('waiting'); }}
        />
      )}
      {screen === 'waiting' && activeGameId && (
        <WaitingRoom
          gameId={activeGameId}
          userId={userId}
          onLeave={() => { setActiveGameId(null); setScreen('lobby'); }}
          onGameStarted={() => setScreen('playing')}
        />
      )}
      {screen === 'playing' && activeGameId && (
        <GameTable
          gameId={activeGameId}
          userId={userId}
          onExit={() => { setActiveGameId(null); setScreen('lobby'); }}
        />
      )}
    </div>
  );
}
