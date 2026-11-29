import { useEffect, useState } from 'react';
import { ensureGuestSession, isSupabaseConfigured } from './lib/supabase';
import { LandingPage } from './components/LandingPage';
import { OfflineTable } from './components/OfflineTable';
import { Lobby } from './components/Lobby';
import { WaitingRoom } from './components/WaitingRoom';
import { GameTable } from './components/GameTable';
import { AdminPanel } from './components/AdminPanel';

type Screen = 'landing' | 'offline-ai' | 'offline-pass' | 'lobby' | 'waiting' | 'playing' | 'admin';

export default function App() {
  const [userId, setUserId] = useState<string | null>(null);
  const [username, setUsername] = useState('Guest');
  const [activeGameId, setActiveGameId] = useState<string | null>(null);
  const [screen, setScreen] = useState<Screen>('landing');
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

  if (screen === 'landing') {
    return (
      <LandingPage
        onPlayAI={() => setScreen('offline-ai')}
        onPlayPassAndPlay={() => setScreen('offline-pass')}
        onPlayOnline={() => setScreen('lobby')}
        onOpenAdmin={() => setScreen('admin')}
      />
    );
  }

  if (screen === 'offline-ai') {
    return <OfflineTable initialMode="ai" onBack={() => setScreen('landing')} />;
  }

  if (screen === 'offline-pass') {
    return <OfflineTable initialMode="pass" onBack={() => setScreen('landing')} />;
  }

  if (!isSupabaseConfigured) {
    return (
      <div className="min-h-screen flex items-center justify-center p-6">
        <div className="max-w-md bg-slate-900 border border-slate-800 rounded-2xl p-6 text-center space-y-3">
          <h1 className="text-xl font-bold text-white">Connect Supabase to Go Online</h1>
          <p className="text-sm text-slate-400">
            Add <code>VITE_SUPABASE_URL</code> and <code>VITE_SUPABASE_ANON_KEY</code> in your environment.
          </p>
          <button onClick={() => setScreen('landing')} className="px-4 py-2 rounded-xl bg-slate-800 text-xs text-white">Back to Home</button>
        </div>
      </div>
    );
  }

  if (error) {
    return (
      <div className="p-8 text-center space-y-3">
        <div className="text-rose-400">{error}</div>
        <button onClick={() => setScreen('landing')} className="px-4 py-2 rounded-xl bg-slate-800 text-xs text-white">Back to Home</button>
      </div>
    );
  }

  if (!userId) return <div className="p-8 text-center text-slate-400">Starting guest session...</div>;

  return (
    <div className="min-h-screen bg-slate-950">
      {screen === 'admin' && <AdminPanel onBack={() => setScreen('landing')} />}
      {screen === 'lobby' && (
        <div>
          <div className="max-w-4xl mx-auto px-4 pt-4">
            <button onClick={() => setScreen('landing')} className="text-xs text-slate-400 hover:text-white">← Back to Home</button>
          </div>
          <Lobby
            userId={userId}
            username={username}
            onNameChange={setUsername}
            onEnterRoom={(id) => { setActiveGameId(id); setScreen('waiting'); }}
          />
        </div>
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
