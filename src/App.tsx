import { useEffect, useState } from 'react';
import { getStoredSession, isSupabaseConfigured, logOff, touchLastSeen } from './lib/supabase';
import { sound } from './lib/soundEngine';
import { LandingPage } from './components/LandingPage';
import { OfflineTable } from './components/OfflineTable';
import { LocalMultiplayerHub } from './components/LocalMultiplayerHub';
import { AuthScreen } from './components/AuthScreen';
import { getUserPreferences, SettingsPage } from './components/SettingsPage';
import { Lobby } from './components/Lobby';
import { WaitingRoom } from './components/WaitingRoom';
import { GameTable } from './components/GameTable';
import { AdminPanel } from './components/AdminPanel';
import { LeaderboardScreen } from './components/LeaderboardScreen';
import { UpdateBanner, useInstallAndVersion } from './components/UpdateBanner';

type Screen = 'landing' | 'auth' | 'settings' | 'offline-ai' | 'offline-pass' | 'local-wifi' | 'lobby' | 'waiting' | 'playing' | 'admin' | 'leaderboard';

export default function App() {
  const [userId, setUserId] = useState<string | null>(null);
  const [userHandle, setUserHandle] = useState('');
  const [username, setUsername] = useState('Guest');
  const [authChecked, setAuthChecked] = useState(false);
  const [activeGameId, setActiveGameId] = useState<string | null>(null);
  const [screen, setScreen] = useState<Screen>(() => {
    if (typeof window !== 'undefined' && new URLSearchParams(window.location.search).get('local') === '1') {
      return 'local-wifi';
    }
    return 'landing';
  });
  const [error] = useState('');
  const [bannerDismissed, setBannerDismissed] = useState(false);
  const {
    bannerState,
    performUpdate,
    triggerInstall,
    installedVersion,
    latestVersion,
    hasUpdate,
  } = useInstallAndVersion();

  useEffect(() => {
    sound.setMuted(getUserPreferences().soundMuted);
  }, []);

  useEffect(() => {
    if (!isSupabaseConfigured) {
      setAuthChecked(true);
      return;
    }
    getStoredSession()
      .then((res) => {
        if (res) {
          setUserId(res.user.id);
          setUserHandle(res.userHandle);
          setUsername(res.username);
        }
      })
      .catch(() => {})
      .finally(() => setAuthChecked(true));
  }, []);

  useEffect(() => {
    if (userId) touchLastSeen(userId);
  }, [userId]);

  const handleAuthenticated = (id: string, handle: string, name: string) => {
    setUserId(id);
    setUserHandle(handle);
    setUsername(name);
    setScreen('lobby');
  };

  const handleLogOff = async () => {
    await logOff();
    setUserId(null);
    setUserHandle('');
    setUsername('Guest');
    setScreen('landing');
  };

  const banner = (
    <UpdateBanner
      state={bannerDismissed ? 'hidden' : bannerState}
      onUpdate={performUpdate}
      onInstall={triggerInstall}
      onDismiss={() => setBannerDismissed(true)}
    />
  );

  if (screen === 'landing') {
    return (
      <>
        {banner}
        <LandingPage
          onPlayAI={() => setScreen('offline-ai')}
          onPlayPassAndPlay={() => setScreen('offline-pass')}
          onPlayLocalWifi={() => setScreen('local-wifi')}
          onPlayOnline={() => setScreen(userId ? 'lobby' : 'auth')}
          onOpenAdmin={() => setScreen('admin')}
          onOpenSettings={() => setScreen('settings')}
          installedVersion={installedVersion}
          latestVersion={latestVersion}
          hasUpdate={hasUpdate}
          onUpgrade={performUpdate}
        />
      </>
    );
  }

  if (screen === 'local-wifi') {
    return <LocalMultiplayerHub initialName={username !== 'Guest' ? username : ''} onBack={() => setScreen('landing')} />;
  }

  if (screen === 'settings') {
    return (
      <SettingsPage
        isLoggedIn={Boolean(userId)}
        userHandle={userHandle}
        username={username}
        onOpenAuth={() => setScreen('auth')}
        onGoToLobby={() => setScreen('lobby')}
        onLogOff={handleLogOff}
        onBack={() => setScreen('landing')}
        installedVersion={installedVersion}
        latestVersion={latestVersion}
        hasUpdate={hasUpdate}
        onUpgrade={performUpdate}
      />
    );
  }

  if (screen === 'auth') {
    return <AuthScreen onAuthenticated={handleAuthenticated} onBack={() => setScreen('settings')} />;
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

  if (screen === 'admin') {
    return <AdminPanel onBack={() => setScreen('landing')} />;
  }

  if (screen === 'leaderboard') {
    return <LeaderboardScreen onBack={() => setScreen(userId ? 'lobby' : 'landing')} />;
  }

  if (!authChecked) return <div className="p-8 text-center text-slate-400">Checking session…</div>;

  if (!userId) {
    return <AuthScreen onAuthenticated={handleAuthenticated} onBack={() => setScreen('landing')} />;
  }

  return (
    <div className="min-h-screen bg-slate-950">
      {banner}
      {screen === 'lobby' && (
        <div>
          <div className="max-w-4xl mx-auto px-4 pt-4 flex flex-wrap items-center justify-between gap-2">
            <button onClick={() => setScreen('landing')} className="text-xs text-slate-400 hover:text-white">← Back to Home</button>
            <div className="flex items-center gap-3">
              <button
                onClick={() => setScreen('leaderboard')}
                className="px-3 py-1 rounded-lg text-xs font-bold bg-amber-500/20 hover:bg-amber-500/30 border border-amber-400/50 text-amber-300 transition"
              >
                🏆 Leaderboard
              </button>
              <button onClick={handleLogOff} className="text-xs font-semibold text-rose-400 hover:text-rose-300">
                Log Off (@{userHandle})
              </button>
            </div>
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
