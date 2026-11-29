import { useState } from 'react';
import { signInWithUserId, signUpWithUserId } from '../lib/supabase';

interface AuthScreenProps {
  onAuthenticated: (userId: string, userHandle: string, username: string) => void;
  onBack: () => void;
}

export function AuthScreen({ onAuthenticated, onBack }: AuthScreenProps) {
  const [mode, setMode] = useState<'login' | 'signup'>('login');
  const [userHandle, setUserHandle] = useState('');
  const [displayName, setDisplayName] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');

  const handleSubmit = async () => {
    setErrorMsg('');
    if (!userHandle.trim() || !password) {
      setErrorMsg('User ID and password are both required.');
      return;
    }
    if (mode === 'signup') {
      if (password.length < 6) {
        setErrorMsg('Password must be at least 6 characters.');
        return;
      }
      if (password !== confirmPassword) {
        setErrorMsg('Passwords do not match.');
        return;
      }
    }
    setBusy(true);
    try {
      const res =
        mode === 'signup'
          ? await signUpWithUserId(userHandle, password, displayName)
          : await signInWithUserId(userHandle, password);
      onAuthenticated(res.user.id, res.userHandle, mode === 'signup' ? displayName.trim() || res.userHandle : res.userHandle);
    } catch (err: unknown) {
      const raw = err instanceof Error ? err.message : 'Something went wrong.';
      setErrorMsg(
        raw.includes('Invalid login credentials')
          ? 'Wrong User ID or password.'
          : raw.includes('already registered')
            ? 'That User ID is already taken. Try logging in instead.'
            : raw
      );
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="min-h-screen bg-slate-950 flex items-center justify-center p-4">
      <div className="max-w-md w-full bg-slate-900 border border-slate-800 rounded-3xl p-6 sm:p-8 shadow-2xl space-y-5">
        <div className="text-center space-y-1">
          <h1 className="text-2xl font-extrabold text-white">{mode === 'login' ? 'Welcome Back' : 'Create Your Account'}</h1>
          <p className="text-xs text-slate-400">
            {mode === 'login' ? 'Log in with your User ID and password.' : 'Pick a unique User ID — friends use it to find and add you.'}
          </p>
        </div>

        <div className="flex bg-slate-800 rounded-xl p-1 border border-slate-700">
          <button
            type="button"
            onClick={() => { setMode('login'); setErrorMsg(''); }}
            className={`flex-1 py-2 rounded-lg text-xs font-bold transition ${mode === 'login' ? 'bg-teal-600 text-white' : 'text-slate-300'}`}
          >
            Log In
          </button>
          <button
            type="button"
            onClick={() => { setMode('signup'); setErrorMsg(''); }}
            className={`flex-1 py-2 rounded-lg text-xs font-bold transition ${mode === 'signup' ? 'bg-teal-600 text-white' : 'text-slate-300'}`}
          >
            Sign Up
          </button>
        </div>

        <div className="space-y-3">
          <div>
            <label className="block text-xs font-semibold text-slate-400 mb-1">User ID</label>
            <input
              value={userHandle}
              onChange={(e) => setUserHandle(e.target.value.replace(/\s/g, '').toLowerCase())}
              placeholder="e.g. aceplayer"
              autoComplete="username"
              className="w-full bg-slate-800 border border-slate-700 rounded-xl px-3 py-2.5 text-sm text-white focus:outline-none focus:ring-2 focus:ring-teal-500"
            />
          </div>

          {mode === 'signup' && (
            <div>
              <label className="block text-xs font-semibold text-slate-400 mb-1">Display Name (optional)</label>
              <input
                value={displayName}
                onChange={(e) => setDisplayName(e.target.value)}
                maxLength={16}
                placeholder="Shown at the table"
                className="w-full bg-slate-800 border border-slate-700 rounded-xl px-3 py-2.5 text-sm text-white focus:outline-none focus:ring-2 focus:ring-teal-500"
              />
            </div>
          )}

          <div>
            <label className="block text-xs font-semibold text-slate-400 mb-1">Password</label>
            <input
              type="password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder={mode === 'signup' ? 'At least 6 characters' : 'Your password'}
              autoComplete={mode === 'signup' ? 'new-password' : 'current-password'}
              className="w-full bg-slate-800 border border-slate-700 rounded-xl px-3 py-2.5 text-sm text-white focus:outline-none focus:ring-2 focus:ring-teal-500"
            />
          </div>

          {mode === 'signup' && (
            <div>
              <label className="block text-xs font-semibold text-slate-400 mb-1">Confirm Password</label>
              <input
                type="password"
                value={confirmPassword}
                onChange={(e) => setConfirmPassword(e.target.value)}
                autoComplete="new-password"
                className="w-full bg-slate-800 border border-slate-700 rounded-xl px-3 py-2.5 text-sm text-white focus:outline-none focus:ring-2 focus:ring-teal-500"
              />
            </div>
          )}
        </div>

        {errorMsg && (
          <div className="rounded-xl bg-rose-500/15 border border-rose-500/40 px-3 py-2 text-xs text-rose-200">{errorMsg}</div>
        )}

        <button
          disabled={busy}
          onClick={handleSubmit}
          className="w-full py-3 rounded-xl font-bold text-sm bg-teal-600 hover:bg-teal-500 text-white shadow transition disabled:opacity-50"
        >
          {busy ? 'Please wait…' : mode === 'login' ? 'Log In' : 'Create Account'}
        </button>

        <button onClick={onBack} className="w-full text-center text-xs text-slate-400 hover:text-white transition">
          ← Back to Home (offline modes still work without an account)
        </button>
      </div>
    </div>
  );
}
