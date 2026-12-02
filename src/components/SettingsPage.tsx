import { useState } from 'react';
import { KeyRound, LogIn, LogOut, Settings, ShieldCheck, User } from 'lucide-react';
import { supabase } from '../lib/supabase';

interface SettingsPageProps {
  isLoggedIn: boolean;
  userHandle: string;
  username: string;
  onOpenAuth: () => void;
  onGoToLobby: () => void;
  onLogOff: () => void;
  onBack: () => void;
}

const DEFAULT_QUESTIONS = [
  'What is your favorite childhood game?',
  'What city were you born in?',
  "What is your first pet's name?",
  'What is your favorite food?',
];

export function SettingsPage({
  isLoggedIn,
  userHandle,
  username,
  onOpenAuth,
  onGoToLobby,
  onLogOff,
  onBack,
}: SettingsPageProps) {
  const [question, setQuestion] = useState(DEFAULT_QUESTIONS[0]);
  const [answer, setAnswer] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [msg, setMsg] = useState('');
  const [busy, setBusy] = useState(false);

  const handleSaveRecovery = async () => {
    if (!answer.trim()) {
      setMsg('Please enter a security answer.');
      return;
    }
    setBusy(true);
    setMsg('');
    try {
      const { data: { user } } = await supabase.auth.getUser();
      if (!user) throw new Error('Not signed in');
      const { error } = await supabase.rpc('set_security_recovery', {
        p_user_id: user.id,
        p_question: question,
        p_answer: answer,
      });
      if (error) throw error;
      setAnswer('');
      setMsg('Security question saved!');
    } catch (err: unknown) {
      setMsg(err instanceof Error ? err.message : 'Could not save security question.');
    } finally {
      setBusy(false);
    }
  };

  const handleChangePassword = async () => {
    if (newPassword.length < 6) {
      setMsg('New password must be at least 6 characters.');
      return;
    }
    setBusy(true);
    setMsg('');
    try {
      const { error } = await supabase.auth.updateUser({ password: newPassword });
      if (error) throw error;
      setNewPassword('');
      setMsg('Password updated successfully!');
    } catch (err: unknown) {
      setMsg(err instanceof Error ? err.message : 'Could not update password.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="min-h-screen bg-[#070d17] p-4 sm:p-6 flex items-center justify-center">
      <div className="w-full max-w-lg bg-gradient-to-b from-[#162133]/95 via-[#111927]/95 to-[#0b111c]/95 border border-slate-700/60 rounded-[2rem] p-6 sm:p-8 shadow-2xl space-y-6">
        <div className="flex items-center justify-between gap-3 border-b border-slate-800 pb-4">
          <div className="flex items-center gap-2.5">
            <Settings className="w-5 h-5 text-amber-300" />
            <h1
              style={{ fontFamily: "'Cinzel', Georgia, serif" }}
              className="text-xl sm:text-2xl font-extrabold tracking-wider uppercase text-amber-300"
            >
              Settings
            </h1>
          </div>
          <button
            onClick={onBack}
            className="px-3.5 py-1.5 rounded-full text-xs font-bold bg-slate-800 hover:bg-slate-700 text-slate-200 border border-slate-700 transition"
          >
            ← Back to Home
          </button>
        </div>

        <div className="rounded-2xl border border-slate-800 bg-slate-950/60 p-5 space-y-4">
          <div className="flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-teal-300">
            <User className="w-4 h-4" />
            Account
          </div>

          {isLoggedIn ? (
            <div className="space-y-4">
              <div className="rounded-xl bg-slate-900/90 border border-teal-500/30 px-4 py-3 flex items-center justify-between gap-3">
                <div>
                  <div className="text-sm font-bold text-white">{username}</div>
                  <div className="text-xs text-teal-300">@{userHandle}</div>
                </div>
                <span className="px-2.5 py-0.5 rounded-full text-[10px] font-bold uppercase bg-emerald-500/20 text-emerald-300 border border-emerald-500/40">
                  Signed In
                </span>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                <button
                  onClick={onGoToLobby}
                  className="w-full py-2.5 px-4 rounded-xl font-bold text-xs bg-teal-600 hover:bg-teal-500 text-white transition"
                >
                  Open Online Lobby
                </button>
                <button
                  onClick={onLogOff}
                  className="w-full inline-flex items-center justify-center gap-1.5 py-2.5 px-4 rounded-xl font-bold text-xs bg-rose-600/20 hover:bg-rose-600/35 text-rose-300 border border-rose-500/40 transition"
                >
                  <LogOut className="w-3.5 h-3.5" />
                  Log Off
                </button>
              </div>
            </div>
          ) : (
            <div className="space-y-3">
              <p className="text-xs sm:text-sm text-slate-400">
                Sign in or create a free User ID to play Online Multiplayer, add friends, and join private rooms.
              </p>
              <button
                onClick={onOpenAuth}
                className="w-full inline-flex items-center justify-center gap-2 py-3 px-5 rounded-full border border-amber-400/70 bg-gradient-to-r from-[#1a2438] via-[#4a3c24] to-[#1a2438] hover:border-amber-200 text-amber-100 hover:text-white text-sm font-bold tracking-wider uppercase transition"
              >
                <LogIn className="w-4 h-4" />
                Log In / Sign Up
              </button>
            </div>
          )}
        </div>

        {isLoggedIn && (
          <div className="rounded-2xl border border-slate-800 bg-slate-950/60 p-5 space-y-4">
            <div className="flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-amber-300">
              <ShieldCheck className="w-4 h-4" />
              Password &amp; Recovery
            </div>

            <div className="space-y-2">
              <select
                value={question}
                onChange={(e) => setQuestion(e.target.value)}
                className="w-full bg-slate-800 border border-slate-700 rounded-xl px-3 py-2 text-xs text-white"
              >
                {DEFAULT_QUESTIONS.map((q) => (
                  <option key={q} value={q}>{q}</option>
                ))}
              </select>
              <div className="flex gap-2">
                <input
                  value={answer}
                  onChange={(e) => setAnswer(e.target.value)}
                  placeholder="Security answer"
                  className="flex-1 bg-slate-800 border border-slate-700 rounded-xl px-3 py-2 text-xs text-white"
                />
                <button
                  disabled={busy}
                  onClick={handleSaveRecovery}
                  className="px-3.5 py-2 rounded-xl text-xs font-bold bg-amber-500 hover:bg-amber-400 text-slate-950"
                >
                  Save
                </button>
              </div>
            </div>

            <div className="flex gap-2 pt-2 border-t border-slate-800/80">
              <input
                type="password"
                value={newPassword}
                onChange={(e) => setNewPassword(e.target.value)}
                placeholder="New password (6+ chars)"
                className="flex-1 bg-slate-800 border border-slate-700 rounded-xl px-3 py-2 text-xs text-white"
              />
              <button
                disabled={busy}
                onClick={handleChangePassword}
                className="inline-flex items-center gap-1 px-3.5 py-2 rounded-xl text-xs font-bold bg-teal-600 hover:bg-teal-500 text-white"
              >
                <KeyRound className="w-3.5 h-3.5" />
                Update
              </button>
            </div>

            {msg && <div className="text-xs text-teal-300">{msg}</div>}
          </div>
        )}
      </div>
    </div>
  );
}
