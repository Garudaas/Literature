import { useEffect, useState } from 'react';
import { BookOpen, Check, Copy, Download, Share2 } from 'lucide-react';
import { HowToPlayModal } from './HowToPlayModal';

interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>;
}

interface LandingPageProps {
  onPlayAI: () => void;
  onPlayPassAndPlay?: () => void;
  onPlayOnline: () => void;
  onOpenAdmin: () => void;
  onLogin: () => void;
  isLoggedIn: boolean;
  userHandle: string;
}

export function LandingPage({
  onPlayAI,
  onPlayOnline,
  onOpenAdmin,
  onLogin,
  isLoggedIn,
  userHandle,
}: LandingPageProps) {
  const [installEvent, setInstallEvent] = useState<BeforeInstallPromptEvent | null>(null);
  const [standalone, setStandalone] = useState(false);
  const [copied, setCopied] = useState(false);
  const [showHowToPlay, setShowHowToPlay] = useState(false);

  const installUrl = typeof window !== 'undefined' ? `${window.location.origin}/?install=1` : '';

  useEffect(() => {
    setStandalone(
      window.matchMedia('(display-mode: standalone)').matches ||
        Boolean((navigator as Navigator & { standalone?: boolean }).standalone)
    );
    const onPrompt = (e: Event) => {
      e.preventDefault();
      setInstallEvent(e as BeforeInstallPromptEvent);
    };
    window.addEventListener('beforeinstallprompt', onPrompt);
    window.addEventListener('appinstalled', () => setInstallEvent(null));
    return () => window.removeEventListener('beforeinstallprompt', onPrompt);
  }, []);

  const handleInstall = async () => {
    if (!installEvent) return;
    await installEvent.prompt();
    await installEvent.userChoice;
    setInstallEvent(null);
  };

  const handleCopyLink = async () => {
    try {
      await navigator.clipboard.writeText(installUrl);
    } catch {
      const ta = document.createElement('textarea');
      ta.value = installUrl;
      document.body.appendChild(ta);
      ta.select();
      document.execCommand('copy');
      ta.remove();
    }
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  const handleShareLink = async () => {
    if (navigator.share) {
      try {
        await navigator.share({
          title: 'Literature Card Game',
          text: 'Install and play Literature with me!',
          url: installUrl,
        });
        return;
      } catch {
        // User cancelled or share unsupported; fall back to copy
      }
    }
    await handleCopyLink();
  };

  return (
    <div className="min-h-screen bg-slate-950 flex flex-col justify-between p-4 sm:p-6">
      <div className="flex-1 flex items-center justify-center">
        <div className="max-w-2xl w-full bg-slate-900 border border-slate-800 rounded-3xl p-6 sm:p-10 shadow-2xl space-y-6">
          <div className="text-center space-y-3">
            <img
              src="/icon.png"
              alt="Literature Icon"
              className="w-full max-w-[300px] sm:max-w-[220px] aspect-square mx-auto rounded-[2rem] shadow-2xl object-fill"
            />
            <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full text-xs font-semibold bg-teal-500/15 text-teal-300 border border-teal-500/30">
              48-Card Team Strategy · No Sign-In Required
            </div>

            <div className="space-y-1 pt-1">
              <div className="flex items-center justify-center gap-3 text-lg sm:text-xl">
                <span className="text-rose-500 drop-shadow">♥</span>
                <span className="text-rose-500 drop-shadow">♦</span>
                <span className="text-slate-200 drop-shadow">♠</span>
                <span className="text-slate-200 drop-shadow">♣</span>
              </div>
              <h1
                style={{ fontFamily: "'Cinzel', Georgia, serif" }}
                className="text-4xl sm:text-5xl font-black tracking-wider uppercase bg-gradient-to-b from-amber-200 via-amber-400 to-amber-700 bg-clip-text text-transparent drop-shadow-[0_2px_10px_rgba(245,158,11,0.35)]"
              >
                Literature
              </h1>
              <div
                style={{ fontFamily: "'Cinzel', Georgia, serif" }}
                className="text-[11px] sm:text-xs font-bold tracking-[0.28em] uppercase text-amber-300/90"
              >
                — The Card Game —
              </div>
            </div>

            <p className="text-sm text-slate-400 max-w-md mx-auto">
              Master memory, deduction, and team coordination on a clean modern card table.
            </p>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <button
              onClick={onPlayAI}
              className="group text-left bg-slate-800/80 hover:bg-slate-800 border border-amber-500/40 hover:border-amber-400 rounded-2xl p-4 transition space-y-1.5"
            >
              <div className="text-xs font-bold uppercase tracking-wider text-amber-400">Solo · Local</div>
              <div className="text-base font-extrabold text-white">Offline - with AI / Multi seat</div>
              <p className="text-xs text-slate-400">
                Play with all AI players in human-paced AI turns with pause, step next and speed controls, or play against yourselves to learn or test strategies, test the game by testing calls, surrenders &amp; locks, by switching between player seats locally.
              </p>
            </button>

            <button
              onClick={onPlayOnline}
              className="group text-left bg-teal-600/20 hover:bg-teal-600/30 border border-teal-500/60 hover:border-teal-400 rounded-2xl p-4 transition space-y-1.5"
            >
              <div className="text-xs font-bold uppercase tracking-wider text-teal-300">Live Rooms · Guest</div>
              <div className="text-base font-extrabold text-white">Online Multiplayer</div>
              <p className="text-xs text-slate-300">
                Create public/private rooms, pick teams &amp; fill empty seats with AI.
              </p>
            </button>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            {isLoggedIn ? (
              <button
                onClick={onLogin}
                className="w-full py-3 rounded-2xl font-bold text-sm bg-teal-600/20 hover:bg-teal-600/30 text-teal-300 border border-teal-500/60 transition"
              >
                Go to Lobby (@{userHandle})
              </button>
            ) : (
              <button
                onClick={onLogin}
                className="w-full py-3 rounded-2xl font-bold text-sm bg-teal-600 hover:bg-teal-500 text-white shadow transition"
              >
                Log In / Sign Up
              </button>
            )}

            <button
              onClick={() => setShowHowToPlay(true)}
              className="w-full flex items-center justify-center gap-2 py-3 rounded-2xl font-bold text-sm bg-amber-500/15 hover:bg-amber-500/25 text-amber-300 border border-amber-500/40 transition"
            >
              <BookOpen className="w-4 h-4" />
              How to Play (Text, Audio &amp; Video)
            </button>
          </div>

          {/* Copy & Share Install Link */}
          <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2 bg-slate-800/50 border border-slate-700/70 rounded-2xl p-3">
            <span className="flex-1 text-xs text-slate-300 truncate px-1">{installUrl}</span>
            <div className="flex items-center gap-2">
              <button
                onClick={handleCopyLink}
                className="flex-1 sm:flex-initial inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-xl text-xs font-semibold bg-slate-800 hover:bg-slate-700 text-slate-200 border border-slate-600 transition"
              >
                {copied ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5" />}
                {copied ? 'Copied!' : 'Copy Install Link'}
              </button>
              <button
                onClick={handleShareLink}
                className="flex-1 sm:flex-initial inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-xl text-xs font-semibold bg-teal-600 hover:bg-teal-500 text-white transition"
              >
                <Share2 className="w-3.5 h-3.5" />
                Share
              </button>
            </div>
          </div>

          {installEvent && !standalone && (
            <button
              onClick={handleInstall}
              className="w-full flex items-center justify-center gap-2 py-3 rounded-2xl font-bold text-sm bg-slate-800 hover:bg-slate-700 text-teal-300 border border-teal-500/40 transition"
            >
              <Download className="w-4 h-4" />
              Install App on This Device
            </button>
          )}
        </div>
      </div>

      <footer className="text-center pt-4">
        <button
          onClick={onOpenAdmin}
          className="text-[11px] text-slate-500 hover:text-slate-300 underline underline-offset-4 transition"
        >
          Admin
        </button>
      </footer>

      {showHowToPlay && <HowToPlayModal onClose={() => setShowHowToPlay(false)} />}
    </div>
  );
}
