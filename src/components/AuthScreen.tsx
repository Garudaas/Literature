import { useState } from 'react';
import { Eye, EyeOff } from 'lucide-react';
import { signInWithUserId, signUpWithUserId, supabase } from '../lib/supabase';

interface AuthScreenProps {
  onAuthenticated: (userId: string, userHandle: string, username: string) => void;
  onBack: () => void;
}

const DEFAULT_QUESTIONS = [
  'What is your favorite childhood game?',
  'What city were you born in?',
  "What is your first pet's name?",
  'What is your favorite food?',
];

export function AuthScreen({ onAuthenticated, onBack }: AuthScreenProps) {
  const [mode, setMode] = useState<'login' | 'signup' | 'forgot'>('login');
  const [userHandle, setUserHandle] = useState('');
  const [displayName, setDisplayName] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [showConfirmPassword, setShowConfirmPassword] = useState(false);
  const [securityQuestion, setSecurityQuestion] = useState(DEFAULT_QUESTIONS[0]);
  const [securityAnswer, setSecurityAnswer] = useState('');
  const [loadedQuestion, setLoadedQuestion] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');
  const [successMsg, setSuccessMsg] = useState('');

  const handleSubmit = async () => {
    setErrorMsg('');
    setSuccessMsg('');
    if (!userHandle.trim() || !password) {
      setErrorMsg('User ID and password are both required.');
      return;
    }
    if (mode === 'signup') {
      if (password !== confirmPassword) {
        setErrorMsg('Passwords do not match.');
        return;
      }
      if (!securityAnswer.trim()) {
        setErrorMsg('Please provide a security answer for password recovery.');
        return;
      }
      const chosenName = (displayName.trim() || userHandle.trim()).toLowerCase();
      const { data: existingName } = await supabase
        .from('player_profiles')
        .select('id')
        .ilike('username', chosenName)
        .maybeSingle();
      if (existingName) {
        setErrorMsg('That Display Name is already in use by another player.');
        return;
      }
    }
    setBusy(true);
    try {
      const res =
        mode === 'signup'
          ? await signUpWithUserId(userHandle, password, displayName)
          : await signInWithUserId(userHandle, password);

      if (mode === 'signup') {
        await supabase.rpc('set_security_recovery', {
          p_user_id: res.user.id,
          p_question: securityQuestion,
          p_answer: securityAnswer,
        });
      }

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

  const handleLookupQuestion = async () => {
    setErrorMsg('');
    setSuccessMsg('');
    if (!userHandle.trim()) {
      setErrorMsg('Enter your User ID first.');
      return;
    }
    setBusy(true);
    try {
      const { data, error } = await supabase.rpc('get_security_question', { p_handle: userHandle });
      if (error) throw new Error(error.message);
      if (!data) {
        setErrorMsg('No security question found for this User ID. If this is an older account, sign in and set one in Settings.');
        return;
      }
      setLoadedQuestion(data);
    } catch (err: unknown) {
      setErrorMsg(err instanceof Error ? err.message : 'Could not look up User ID.');
    } finally {
      setBusy(false);
    }
  };

  const handleResetPassword = async () => {
    setErrorMsg('');
    setSuccessMsg('');
    if (!securityAnswer.trim()) {
      setErrorMsg('Enter your security answer.');
      return;
    }
    if (!password) {
      setErrorMsg('Enter a new password.');
      return;
    }
    if (password !== confirmPassword) {
      setErrorMsg('Passwords do not match.');
      return;
    }
    setBusy(true);
    try {
      const { data: ok, error } = await supabase.rpc('reset_password_with_security_answer', {
        p_handle: userHandle,
        p_answer: securityAnswer,
        p_new_password: password,
      });
      if (error) throw new Error(error.message);
      if (!ok) {
        setErrorMsg('Incorrect security answer.');
        return;
      }
      setSuccessMsg('Password reset! You can now log in with your new password.');
      setMode('login');
      setLoadedQuestion(null);
      setSecurityAnswer('');
      setPassword('');
      setConfirmPassword('');
    } catch (err: unknown) {
      setErrorMsg(err instanceof Error ? err.message : 'Could not reset password.');
    } finally {
      setBusy(false);
    }
  };

  const renderPasswordInput = (
    val: string,
    onChange: (v: string) => void,
    shown: boolean,
    toggle: () => void,
    placeholder?: string,
    autoComplete?: string
  ) => (
    <div className="relative">
      <input
        type={shown ? 'text' : 'password'}
        value={val}
        onChange={(e) => onChange(e.target.value)}
        placeholder={placeholder}
        autoComplete={autoComplete}
        className="w-full bg-slate-800 border border-slate-700 rounded-xl pl-3 pr-10 py-2.5 text-sm text-white focus:outline-none focus:ring-2 focus:ring-teal-500"
      />
      <button
        type="button"
        onClick={toggle}
        title={shown ? 'Hide password' : 'Show password'}
        className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-white"
      >
        {shown ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
      </button>
    </div>
  );

  return (
    <div className="min-h-screen bg-slate-950 flex items-center justify-center p-4">
      <div className="max-w-md w-full bg-slate-900 border border-slate-800 rounded-3xl p-6 sm:p-8 shadow-2xl space-y-5">
        <div className="text-center space-y-1">
          <h1 className="text-2xl font-extrabold text-white">
            {mode === 'login' ? 'Welcome Back' : mode === 'signup' ? 'Create Your Account' : 'Reset Password'}
          </h1>
          <p className="text-xs text-slate-400">
            {mode === 'login'
              ? 'Log in with your User ID and password.'
              : mode === 'signup'
                ? 'Pick a unique User ID — friends use it to find and add you.'
                : 'Verify your security question to set a new password.'}
          </p>
        </div>

        {mode !== 'forgot' && (
          <div className="flex bg-slate-800 rounded-xl p-1 border border-slate-700">
            <button
              type="button"
              onClick={() => { setMode('login'); setErrorMsg(''); setSuccessMsg(''); }}
              className={`flex-1 py-2 rounded-lg text-xs font-bold transition ${mode === 'login' ? 'bg-teal-600 text-white' : 'text-slate-300'}`}
            >
              Log In
            </button>
            <button
              type="button"
              onClick={() => { setMode('signup'); setErrorMsg(''); setSuccessMsg(''); }}
              className={`flex-1 py-2 rounded-lg text-xs font-bold transition ${mode === 'signup' ? 'bg-teal-600 text-white' : 'text-slate-300'}`}
            >
              Sign Up
            </button>
          </div>
        )}

        {mode === 'forgot' ? (
          <div className="space-y-3">
            <div>
              <label className="block text-xs font-semibold text-slate-400 mb-1">User ID</label>
              <input
                value={userHandle}
                disabled={Boolean(loadedQuestion)}
                onChange={(e) => setUserHandle(e.target.value.replace(/\s/g, '').toLowerCase())}
                placeholder="e.g. vivaraj"
                className="w-full bg-slate-800 border border-slate-700 rounded-xl px-3 py-2.5 text-sm text-white disabled:opacity-60 focus:outline-none focus:ring-2 focus:ring-teal-500"
              />
            </div>

            {!loadedQuestion ? (
              <button
                disabled={busy}
                onClick={handleLookupQuestion}
                className="w-full py-3 rounded-xl font-bold text-sm bg-teal-600 hover:bg-teal-500 text-white shadow transition disabled:opacity-50"
              >
                {busy ? 'Checking…' : 'Continue'}
              </button>
            ) : (
              <>
                <div className="rounded-xl bg-slate-800/80 border border-amber-500/30 px-3 py-2.5">
                  <div className="text-[10px] font-bold uppercase tracking-wider text-amber-300">Security Question</div>
                  <div className="text-xs font-semibold text-white mt-0.5">{loadedQuestion}</div>
                </div>

                <div>
                  <label className="block text-xs font-semibold text-slate-400 mb-1">Your Answer</label>
                  <input
                    value={securityAnswer}
                    onChange={(e) => setSecurityAnswer(e.target.value)}
                    placeholder="Enter your security answer"
                    className="w-full bg-slate-800 border border-slate-700 rounded-xl px-3 py-2.5 text-sm text-white focus:outline-none focus:ring-2 focus:ring-teal-500"
                  />
                </div>

                <div>
                  <label className="block text-xs font-semibold text-slate-400 mb-1">New Password</label>
                  {renderPasswordInput(password, setPassword, showPassword, () => setShowPassword((v) => !v), 'Enter new password')}
                </div>

                <div>
                  <label className="block text-xs font-semibold text-slate-400 mb-1">Confirm New Password</label>
                  {renderPasswordInput(confirmPassword, setConfirmPassword, showConfirmPassword, () => setShowConfirmPassword((v) => !v))}
                </div>

                <button
                  disabled={busy}
                  onClick={handleResetPassword}
                  className="w-full py-3 rounded-xl font-bold text-sm bg-amber-500 hover:bg-amber-400 text-slate-950 shadow transition disabled:opacity-50"
                >
                  {busy ? 'Resetting…' : 'Reset Password'}
                </button>
              </>
            )}

            <button
              type="button"
              onClick={() => { setMode('login'); setLoadedQuestion(null); setErrorMsg(''); setSuccessMsg(''); }}
              className="w-full text-center text-xs text-teal-400 hover:text-teal-300"
            >
              ← Back to Log In
            </button>
          </div>
        ) : (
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
              <div className="flex items-center justify-between mb-1">
                <label className="block text-xs font-semibold text-slate-400">Password</label>
                {mode === 'login' && (
                  <button
                    type="button"
                    onClick={() => { setMode('forgot'); setLoadedQuestion(null); setPassword(''); setConfirmPassword(''); setErrorMsg(''); setSuccessMsg(''); }}
                    className="text-[11px] font-semibold text-amber-300 hover:text-amber-200 underline underline-offset-2"
                  >
                    Forgot Password?
                  </button>
                )}
              </div>
              {renderPasswordInput(
                password,
                setPassword,
                showPassword,
                () => setShowPassword((v) => !v),
                'Enter password',
                mode === 'signup' ? 'new-password' : 'current-password'
              )}
            </div>

            {mode === 'signup' && (
              <>
                <div>
                  <label className="block text-xs font-semibold text-slate-400 mb-1">Confirm Password</label>
                  {renderPasswordInput(
                    confirmPassword,
                    setConfirmPassword,
                    showConfirmPassword,
                    () => setShowConfirmPassword((v) => !v),
                    undefined,
                    'new-password'
                  )}
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-400 mb-1">Security Question (for password reset)</label>
                  <select
                    value={securityQuestion}
                    onChange={(e) => setSecurityQuestion(e.target.value)}
                    className="w-full bg-slate-800 border border-slate-700 rounded-xl px-3 py-2.5 text-xs text-white focus:outline-none focus:ring-2 focus:ring-teal-500"
                  >
                    {DEFAULT_QUESTIONS.map((q) => (
                      <option key={q} value={q}>{q}</option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-400 mb-1">Security Answer</label>
                  <input
                    value={securityAnswer}
                    onChange={(e) => setSecurityAnswer(e.target.value)}
                    placeholder="Used if you forget your password"
                    className="w-full bg-slate-800 border border-slate-700 rounded-xl px-3 py-2.5 text-sm text-white focus:outline-none focus:ring-2 focus:ring-teal-500"
                  />
                </div>
              </>
            )}

            <button
              disabled={busy}
              onClick={handleSubmit}
              className="w-full py-3 rounded-xl font-bold text-sm bg-teal-600 hover:bg-teal-500 text-white shadow transition disabled:opacity-50"
            >
              {busy ? 'Please wait…' : mode === 'login' ? 'Log In' : 'Create Account'}
            </button>
          </div>
        )}

        {errorMsg && (
          <div className="rounded-xl bg-rose-500/15 border border-rose-500/40 px-3 py-2 text-xs text-rose-200">{errorMsg}</div>
        )}
        {successMsg && (
          <div className="rounded-xl bg-emerald-500/15 border border-emerald-500/40 px-3 py-2 text-xs text-emerald-200">{successMsg}</div>
        )}

        <button onClick={onBack} className="w-full text-center text-xs text-slate-400 hover:text-white transition">
          ← Back to Home (offline modes still work without an account)
        </button>
      </div>
    </div>
  );
}
