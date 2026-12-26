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

const PENDING_JOIN_KEY = 'lit_pending_join_code';

function readInitialJoinCode(): string | null {
  if (typeof window === 'undefined') return null;
  try {
    const params = new URLSearchParams(window.location.search);
    const fromUrl = params.get('join')?.trim().toUpperCase();
    if (fromUrl && /^[A-Z0-9]{4,8}$/.test(fromUrl)) {
      localStorage.setItem(PENDING_JOIN_KEY, fromUrl);
      params.delete('join');
      const nextSearch = params.toString();
      const nextUrl = `${window.location.pathname}${nextSearch ? `?${nextSearch}` : ''}${window.location.hash}`;
      window.history.replaceState({}, '', nextUrl);
      return fromUrl;
    }
    const saved = localStorage.getItem(PENDING_JOIN_KEY)?.trim().toUpperCase();
    if (saved && /^[A-Z0-9]{4,8}$/.test(saved)) {
      return saved;
    }
  } catch {
    // ignore storage errors
  }
  return null;
}

type Screen = 'landing' | 'auth' | 'settings' | 'offline-ai' | 'offline-pass' | 'local-wifi' | 'lobby' | 'waiting' | 'playing' | 'admin' | 'leaderboard';

export default function App() {
  const [userId, setUserId] = useState<string | null>(null);
  const [userHandle, setUserHandle] = useState('');
  const [username, setUsername] = useState('Guest');
  const [authChecked, setAuthChecked] = useState(false);
  const [activeGameId, setActiveGameId] = useState<string | null>(null);
  const [pendingJoinCode, setPendingJoinCode] = useState<string | null>(() => readInitialJoinCode());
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

  // If the player opened an invite link (?join=ROOMCODE), automatically move them into the join flow
  useEffect(() => {
    if (!authChecked || !pendingJoinCode) return;
    if (screen === 'waiting' || screen === 'playing') return;
    if (userId) {
      if (screen !== 'lobby') setScreen('lobby');
    } else if (screen === 'landing') {
      setScreen('auth');
    }
  }, [authChecked, pendingJoinCode, userId, screen]);

  const clearPendingJoinCode = () => {
    setPendingJoinCode(null);
    try {
      localStorage.removeItem(PENDING_JOIN_KEY);
    } catch {
      // ignore storage errors
    }
  };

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

  const inviteNoticeBanner = pendingJoinCode && !userId ? (
    <div className="bg-teal-900/90 border-b border-teal-400/50 px-4 py-2.5 text-center text-xs font-semibold text-teal-100 flex flex-wrap items-center justify-center gap-2">
      <span>
        You&apos;re invited to room <strong className="tracking-widest text-amber-300">{pendingJoinCode}</strong> — sign in or create an account to join automatically!
      </span>
      <button
        type="button"
        onClick={clearPendingJoinCode}
        className="px-2 py-0.5 rounded bg-slate-800/80 text-[10px] font-bold text-slate-300 border border-slate-600"
      >
        Dismiss
      </button>
    </div>
  ) : null;

  if (screen === 'landing') {
    return (
      <>
        {banner}
        {inviteNoticeBanner}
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
    return (
      <>
        {banner}
        {inviteNoticeBanner}
        <AuthScreen onAuthenticated={handleAuthenticated} onBack={() => setScreen('landing')} />
      </>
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

  if (screen === 'admin') {
    return <AdminPanel onBack={() => setScreen('landing')} />;
  }

  if (screen === 'leaderboard') {
    return <LeaderboardScreen onBack={() => setScreen(userId ? 'lobby' : 'landing')} />;
  }

  if (!authChecked) return <div className="p-8 text-center text-slate-400">Checking session…</div>;

  if (!userId) {
    return (
      <>
        {banner}
        {inviteNoticeBanner}
        <AuthScreen onAuthenticated={handleAuthenticated} onBack={() => setScreen('landing')} />
      </>
    );
  }

  if (screen === 'lobby') {
    return (
      <>
        {banner}
        <div className="max-w-4xl mx-auto px-4 pt-3 flex items-center justify-between gap-2">
          <button onClick={() => setScreen('landing')} className="px-3 py-1.5 rounded-xl text-xs font-semibold bg-slate-800 hover:bg-slate-700 text-slate-200 border border-slate-700">
            ← Home
          </button>
          <div className="flex items-center gap-2">
            <button onClick={() => setScreen('leaderboard')} className="px-3 py-1.5 rounded-xl text-xs font-bold bg-amber-500/20 hover:bg-amber-500/35 text-amber-200 border border-amber-500/40">
              🏆 Leaderboard
            </button>
            <button onClick={() => setScreen('settings')} className="px-3 py-1.5 rounded-xl text-xs font-semibold bg-slate-800 hover:bg-slate-700 text-slate-200 border border-slate-700">
              Settings
            </button>
          </div>
        </div>
        <Lobby
          userId={userId}
          username={username}
          onNameChange={setUsername}
          pendingJoinCode={pendingJoinCode}
          onPendingJoinHandled={clearPendingJoinCode}
          onEnterRoom={(gid) => {
            clearPendingJoinCode();
            setActiveGameId(gid);
            setScreen('waiting');
          }}
        />
      </>
    );
  }

  if (screen === 'waiting' && activeGameId) {
    return (
      <>
        {banner}
        <WaitingRoom
          gameId={activeGameId}
          userId={userId}
          onLeave={() => {
            setActiveGameId(null);
            setScreen('lobby');
          }}
          onGameStarted={() => setScreen('playing')}
        />
      </>
    );
  }

  if (screen === 'playing' && activeGameId) {
    return (
      <>
        {banner}
        <GameTable
          gameId={activeGameId}
          userId={userId}
          onExit={() => {
            setActiveGameId(null);
            setScreen('lobby');
          }}
        />
      </>
    );
  }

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
