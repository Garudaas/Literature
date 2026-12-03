import { useEffect, useState } from 'react';
import {
  Eye,
  EyeOff,
  Gamepad2,
  Globe,
  KeyRound,
  LogIn,
  LogOut,
  RefreshCw,
  RotateCcw,
  Settings,
  ShieldCheck,
  Trophy,
  User,
  Volume2,
} from 'lucide-react';
import { supabase } from '../lib/supabase';
import { sound } from '../lib/soundEngine';
import { AIDifficulty } from '../lib/gameLogic';
import { AppLang, t } from '../lib/i18n';

interface SettingsPageProps {
  isLoggedIn: boolean;
  userHandle: string;
  username: string;
  onOpenAuth: () => void;
  onGoToLobby: () => void;
  onLogOff: () => void;
  onBack: () => void;
  installedVersion: string;
  latestVersion: string | null;
  hasUpdate: boolean;
  onUpgrade: () => void;
}

export interface UserPreferences {
  confirmIntraCall: boolean;
  defaultAiSpeedMs: 2200 | 1500 | 800;
  defaultAiDifficulty: AIDifficulty;
  defaultTableSize: 6 | 8;
  soundMuted: boolean;
  skipLaunchIntro: boolean;
  voiceAutoMute: boolean;
  guideLang: AppLang;
  cardSize: 'standard' | 'large';
  showLocationInLobby: boolean;
}

const PREFS_KEY = 'literature_prefs_v1';

export const DEFAULT_PREFERENCES: UserPreferences = {
  confirmIntraCall: true,
  defaultAiSpeedMs: 1500,
  defaultAiDifficulty: 'smart',
  defaultTableSize: 6,
  soundMuted: false,
  skipLaunchIntro: false,
  voiceAutoMute: false,
  guideLang: 'en',
  cardSize: 'standard',
  showLocationInLobby: true,
};

export function getUserPreferences(): UserPreferences {
  try {
    const raw = localStorage.getItem(PREFS_KEY);
    if (!raw) return DEFAULT_PREFERENCES;
    return { ...DEFAULT_PREFERENCES, ...JSON.parse(raw) };
  } catch {
    return DEFAULT_PREFERENCES;
  }
}

function saveUserPreferences(prefs: UserPreferences) {
  try {
    localStorage.setItem(PREFS_KEY, JSON.stringify(prefs));
  } catch {
    // ignore storage quota errors
  }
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
  installedVersion,
  latestVersion,
  hasUpdate,
  onUpgrade,
}: SettingsPageProps) {
  const [prefs, setPrefs] = useState<UserPreferences>(() => getUserPreferences());
  const [displayName, setDisplayName] = useState(username);
  const [location, setLocation] = useState('The Salmaali island');
  const [stats, setStats] = useState({ matches_played: 0, wins: 0, total_points: 0, sets_collected: 0 });
  const [profileMsg, setProfileMsg] = useState('');
  const [question, setQuestion] = useState(DEFAULT_QUESTIONS[0]);
  const [answer, setAnswer] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [showNewPassword, setShowNewPassword] = useState(false);
  const [msg, setMsg] = useState('');
  const [prefsMsg, setPrefsMsg] = useState('');
  const [busy, setBusy] = useState(false);

  const lang = prefs.guideLang;

  useEffect(() => {
    setDisplayName(username);
  }, [username]);

  useEffect(() => {
    if (!isLoggedIn) return;
    let active = true;
    (async () => {
      const { data: { user } } = await supabase.auth.getUser();
      if (!user || !active) return;
      const { data } = await supabase
        .from('player_profiles')
        .select('username, location, matches_played, wins, total_points, sets_collected')
        .eq('id', user.id)
        .maybeSingle();
      if (data && active) {
        if (data.username) setDisplayName(data.username);
        if (data.location) setLocation(data.location);
        setStats({
          matches_played: data.matches_played ?? 0,
          wins: data.wins ?? 0,
          total_points: data.total_points ?? 0,
          sets_collected: data.sets_collected ?? 0,
        });
      }
    })();
    return () => {
      active = false;
    };
  }, [isLoggedIn]);

  const updatePref = <K extends keyof UserPreferences>(key: K, value: UserPreferences[K]) => {
    setPrefs((prev) => {
      const next = { ...prev, [key]: value };
      saveUserPreferences(next);
      if (key === 'soundMuted') {
        sound.setMuted(Boolean(value));
      }
      return next;
    });
    setPrefsMsg('Preferences saved.');
    window.setTimeout(() => setPrefsMsg(''), 1800);
  };

  const handleResetPrefs = () => {
    setPrefs(DEFAULT_PREFERENCES);
    saveUserPreferences(DEFAULT_PREFERENCES);
    sound.setMuted(DEFAULT_PREFERENCES.soundMuted);
    setPrefsMsg('Preferences reset to defaults.');
    window.setTimeout(() => setPrefsMsg(''), 2000);
  };

  const handleSaveProfile = async () => {
    const cleanName = displayName.trim();
    if (!cleanName) {
      setProfileMsg('Display name cannot be empty.');
      return;
    }
    setBusy(true);
    setProfileMsg('');
    try {
      const { data: { user } } = await supabase.auth.getUser();
      if (!user) throw new Error('Not signed in');

      const { data: taken } = await supabase
        .from('player_profiles')
        .select('id')
        .ilike('username', cleanName)
        .neq('id', user.id)
        .maybeSingle();

      if (taken) {
        setProfileMsg('That Display Name is already in use by another player.');
        return;
      }

      const { error } = await supabase
        .from('player_profiles')
        .update({
          username: cleanName,
          location: location.trim() || 'The Salmaali island',
        })
        .eq('id', user.id);
      if (error) throw new Error(error.message);
      setProfileMsg('Profile updated!');
    } catch (err: unknown) {
      setProfileMsg(err instanceof Error ? err.message : 'Could not update profile.');
    } finally {
      setBusy(false);
    }
  };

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
      if (error) throw new Error(error.message);
      setAnswer('');
      setMsg('Security question saved!');
    } catch (err: unknown) {
      setMsg(err instanceof Error ? err.message : 'Could not save security question.');
    } finally {
      setBusy(false);
    }
  };

  const handleChangePassword = async () => {
    if (!newPassword) {
      setMsg('Please enter a new password.');
      return;
    }
    setBusy(true);
    setMsg('');
    try {
      const { error } = await supabase.auth.updateUser({ password: newPassword });
      if (error) throw new Error(error.message);
      setNewPassword('');
      setMsg('Password updated successfully!');
    } catch (err: unknown) {
      setMsg(err instanceof Error ? err.message : 'Could not update password.');
    } finally {
      setBusy(false);
    }
  };

  const toggleBtn = (on: boolean, onClick: () => void, labelOn = 'On', labelOff = 'Off') => (
    <button
      type="button"
      onClick={onClick}
      className={`px-3 py-1 rounded-full text-[11px] font-bold border transition ${
        on
          ? 'bg-teal-500/20 border-teal-400/60 text-teal-200'
          : 'bg-slate-800 border-slate-700 text-slate-400 hover:text-slate-200'
      }`}
    >
      {on ? labelOn : labelOff}
    </button>
  );

  return (
    <div className="min-h-screen bg-[#070d17] p-4 sm:p-6 flex items-center justify-center">
      <div className="w-full max-w-lg bg-gradient-to-b from-[#162133]/95 via-[#111927]/95 to-[#0b111c]/95 border border-slate-700/60 rounded-[2rem] p-6 sm:p-8 shadow-2xl space-y-5">
        <div className="flex items-center justify-between gap-3 border-b border-slate-800 pb-4">
          <div className="flex items-center gap-2.5">
            <Settings className="w-5 h-5 text-amber-300" />
            <h1
              style={{ fontFamily: "'Cinzel', Georgia, serif" }}
              className="text-xl sm:text-2xl font-extrabold tracking-wider uppercase text-amber-300"
            >
              {t(lang, 'settings')}
            </h1>
          </div>
          <button
            onClick={onBack}
            className="px-3.5 py-1.5 rounded-full text-xs font-bold bg-slate-800 hover:bg-slate-700 text-slate-200 border border-slate-700 transition"
          >
            {t(lang, 'backToHome')}
          </button>
        </div>

        {/* Account */}
        <div className="rounded-2xl border border-slate-800 bg-slate-950/60 p-5 space-y-4">
          <div className="flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-teal-300">
            <User className="w-4 h-4" />
            Account
          </div>

          {isLoggedIn ? (
            <div className="space-y-4">
              <div className="rounded-xl bg-slate-900/90 border border-teal-500/30 px-4 py-3 flex items-center justify-between gap-3">
                <div>
                  <div className="text-sm font-bold text-white">{displayName || username}</div>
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

        {/* My Stats */}
        {isLoggedIn && (
          <div className="rounded-2xl border border-slate-800 bg-slate-950/60 p-5 space-y-3">
            <div className="flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-amber-300">
              <Trophy className="w-4 h-4" />
              {t(lang, 'myStats')}
            </div>
            <div className="grid grid-cols-4 gap-2 text-center">
              <div className="rounded-xl bg-slate-900 border border-slate-800 p-2.5">
                <div className="text-base font-extrabold text-white">{stats.matches_played}</div>
                <div className="text-[10px] text-slate-400">{t(lang, 'matches')}</div>
              </div>
              <div className="rounded-xl bg-slate-900 border border-slate-800 p-2.5">
                <div className="text-base font-extrabold text-emerald-300">{stats.wins}</div>
                <div className="text-[10px] text-slate-400">{t(lang, 'wins')}</div>
              </div>
              <div className="rounded-xl bg-slate-900 border border-slate-800 p-2.5">
                <div className="text-base font-extrabold text-amber-300">{stats.total_points}</div>
                <div className="text-[10px] text-slate-400">{t(lang, 'points')}</div>
              </div>
              <div className="rounded-xl bg-slate-900 border border-slate-800 p-2.5">
                <div className="text-base font-extrabold text-sky-300">{stats.sets_collected}</div>
                <div className="text-[10px] text-slate-400">{t(lang, 'suites')}</div>
              </div>
            </div>
          </div>
        )}

        {/* Profile & Privacy */}
        {isLoggedIn && (
          <div className="rounded-2xl border border-slate-800 bg-slate-950/60 p-5 space-y-3">
            <div className="flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-sky-300">
              <User className="w-4 h-4" />
              Profile &amp; Privacy
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              <input
                value={displayName}
                onChange={(e) => setDisplayName(e.target.value)}
                placeholder="Display Name"
                className="bg-slate-800 border border-slate-700 rounded-xl px-3 py-2 text-xs text-white"
              />
              <input
                value={location}
                onChange={(e) => setLocation(e.target.value)}
                placeholder="Location (optional)"
                className="bg-slate-800 border border-slate-700 rounded-xl px-3 py-2 text-xs text-white"
              />
            </div>
            <div className="flex items-center justify-between gap-3 pt-1">
              <span className="text-xs text-slate-300">Show location in Lobby</span>
              {toggleBtn(prefs.showLocationInLobby, () =>
                updatePref('showLocationInLobby', !prefs.showLocationInLobby)
              )}
            </div>
            <div className="flex items-center justify-between gap-2 pt-1">
              <span className="text-xs text-teal-300">{profileMsg}</span>
              <button
                disabled={busy}
                onClick={handleSaveProfile}
                className="px-3.5 py-1.5 rounded-xl text-xs font-bold bg-sky-600 hover:bg-sky-500 text-white transition"
              >
                Save Profile
              </button>
            </div>
          </div>
        )}

        {/* Gameplay & Controls */}
        <div className="rounded-2xl border border-slate-800 bg-slate-950/60 p-5 space-y-3.5">
          <div className="flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-amber-300">
            <Gamepad2 className="w-4 h-4" />
            Gameplay &amp; Controls
          </div>

          <div className="flex items-center justify-between gap-3">
            <div>
              <div className="text-xs font-semibold text-slate-200">Confirm Same-Team Call</div>
              <div className="text-[11px] text-slate-400">Prevents accidental teammate calls</div>
            </div>
            {toggleBtn(prefs.confirmIntraCall, () =>
              updatePref('confirmIntraCall', !prefs.confirmIntraCall)
            )}
          </div>

          <div className="flex items-center justify-between gap-3">
            <span className="text-xs font-semibold text-slate-200">Default AI Difficulty</span>
            <div className="flex gap-1.5">
              {([
                ['casual', 'Casual'],
                ['smart', 'Smart'],
                ['ruthless', 'Ruthless'],
              ] as const).map(([diff, label]) => (
                <button
                  key={diff}
                  type="button"
                  onClick={() => updatePref('defaultAiDifficulty', diff)}
                  className={`px-2.5 py-1 rounded-lg text-[11px] font-bold border transition ${
                    prefs.defaultAiDifficulty === diff
                      ? 'bg-amber-500/20 border-amber-400/60 text-amber-200'
                      : 'bg-slate-800 border-slate-700 text-slate-400'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>

          <div className="flex items-center justify-between gap-3">
            <span className="text-xs font-semibold text-slate-200">Default AI Speed</span>
            <div className="flex gap-1.5">
              {([
                [2200, 'Slow'],
                [1500, 'Normal'],
                [800, 'Fast'],
              ] as const).map(([ms, label]) => (
                <button
                  key={ms}
                  type="button"
                  onClick={() => updatePref('defaultAiSpeedMs', ms)}
                  className={`px-2.5 py-1 rounded-lg text-[11px] font-bold border transition ${
                    prefs.defaultAiSpeedMs === ms
                      ? 'bg-amber-500/20 border-amber-400/60 text-amber-200'
                      : 'bg-slate-800 border-slate-700 text-slate-400'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>

          <div className="flex items-center justify-between gap-3">
            <span className="text-xs font-semibold text-slate-200">Default Table Size</span>
            <div className="flex gap-1.5">
              {([6, 8] as const).map((sz) => (
                <button
                  key={sz}
                  type="button"
                  onClick={() => updatePref('defaultTableSize', sz)}
                  className={`px-2.5 py-1 rounded-lg text-[11px] font-bold border transition ${
                    prefs.defaultTableSize === sz
                      ? 'bg-amber-500/20 border-amber-400/60 text-amber-200'
                      : 'bg-slate-800 border-slate-700 text-slate-400'
                  }`}
                >
                  {sz} Players
                </button>
              ))}
            </div>
          </div>
        </div>

        {/* Audio, Video & Voice */}
        <div className="rounded-2xl border border-slate-800 bg-slate-950/60 p-5 space-y-3.5">
          <div className="flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-emerald-300">
            <Volume2 className="w-4 h-4" />
            Audio, Video &amp; Voice
          </div>

          <div className="flex items-center justify-between gap-3">
            <span className="text-xs font-semibold text-slate-200">Sound Effects</span>
            {toggleBtn(!prefs.soundMuted, () => updatePref('soundMuted', !prefs.soundMuted), 'On', 'Muted')}
          </div>

          <div className="flex items-center justify-between gap-3">
            <span className="text-xs font-semibold text-slate-200">Launch Intro Video</span>
            {toggleBtn(
              !prefs.skipLaunchIntro,
              () => updatePref('skipLaunchIntro', !prefs.skipLaunchIntro),
              'Play',
              'Skip'
            )}
          </div>

          <div className="flex items-center justify-between gap-3">
            <span className="text-xs font-semibold text-slate-200">Auto-Mute Mic in Voice Chat</span>
            {toggleBtn(prefs.voiceAutoMute, () => updatePref('voiceAutoMute', !prefs.voiceAutoMute))}
          </div>
        </div>

        {/* Display & Language */}
        <div className="rounded-2xl border border-slate-800 bg-slate-950/60 p-5 space-y-3.5">
          <div className="flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-purple-300">
            <Globe className="w-4 h-4" />
            Display &amp; Language
          </div>

          <div className="flex items-center justify-between gap-3">
            <span className="text-xs font-semibold text-slate-200">App &amp; Guide Language</span>
            <div className="flex gap-1.5">
              {([
                ['en', 'English'],
                ['ta', 'தமிழ்'],
                ['ml', 'മലയാളം'],
              ] as const).map(([code, label]) => (
                <button
                  key={code}
                  type="button"
                  onClick={() => updatePref('guideLang', code)}
                  className={`px-2.5 py-1 rounded-lg text-[11px] font-bold border transition ${
                    prefs.guideLang === code
                      ? 'bg-purple-500/20 border-purple-400/60 text-purple-200'
                      : 'bg-slate-800 border-slate-700 text-slate-400'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>

          <div className="flex items-center justify-between gap-3">
            <span className="text-xs font-semibold text-slate-200">Card Size</span>
            <div className="flex gap-1.5">
              {([
                ['standard', 'Standard'],
                ['large', 'Large'],
              ] as const).map(([val, label]) => (
                <button
                  key={val}
                  type="button"
                  onClick={() => updatePref('cardSize', val)}
                  className={`px-2.5 py-1 rounded-lg text-[11px] font-bold border transition ${
                    prefs.cardSize === val
                      ? 'bg-purple-500/20 border-purple-400/60 text-purple-200'
                      : 'bg-slate-800 border-slate-700 text-slate-400'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>
        </div>

        {/* Password & Recovery */}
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
                  <option key={q} value={q}>
                    {q}
                  </option>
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
              <div className="relative flex-1">
                <input
                  type={showNewPassword ? 'text' : 'password'}
                  value={newPassword}
                  onChange={(e) => setNewPassword(e.target.value)}
                  placeholder="New password"
                  className="w-full bg-slate-800 border border-slate-700 rounded-xl pl-3 pr-9 py-2 text-xs text-white"
                />
                <button
                  type="button"
                  onClick={() => setShowNewPassword((v) => !v)}
                  title={showNewPassword ? 'Hide password' : 'Show password'}
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-white"
                >
                  {showNewPassword ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
                </button>
              </div>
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

        {/* App Version */}
        <div className="rounded-2xl border border-slate-800 bg-slate-950/60 p-4 flex flex-wrap items-center justify-between gap-2 text-xs">
          <div className="text-slate-300">
            Installed Version: <strong className="text-white">{installedVersion}</strong>{' '}
            {!hasUpdate && <span className="text-emerald-400 font-semibold">(current)</span>}
          </div>
          {hasUpdate && latestVersion && (
            <button
              onClick={onUpgrade}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-bold bg-teal-600 hover:bg-teal-500 text-white"
            >
              <RefreshCw className="w-3.5 h-3.5" />
              upgrade to current version {latestVersion}
            </button>
          )}
        </div>

        <div className="flex items-center justify-between pt-1">
          <span className="text-xs text-teal-300">{prefsMsg}</span>
          <button
            type="button"
            onClick={handleResetPrefs}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-[11px] font-bold bg-slate-800/80 hover:bg-slate-800 text-slate-300 border border-slate-700 transition"
          >
            <RotateCcw className="w-3 h-3" />
            Reset Preferences
          </button>
        </div>
      </div>
    </div>
  );
}
