import { useEffect, useRef, useState } from 'react';
import { BookOpen, Check, Copy, Download, Play, Share2 } from 'lucide-react';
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

const INTRO_SEEN_KEY = 'literature_intro_played_v1';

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
  const [showIntro, setShowIntro] = useState(() => {
    try {
      return !sessionStorage.getItem(INTRO_SEEN_KEY);
    } catch {
      return true;
    }
  });
  const [introFading, setIntroFading] = useState(false);
  const videoRef = useRef<HTMLVideoElement | null>(null);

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

  const finishIntro = () => {
    try {
      sessionStorage.setItem(INTRO_SEEN_KEY, '1');
    } catch {
      // ignore storage errors
    }
    setIntroFading(true);
    window.setTimeout(() => {
      setShowIntro(false);
      setIntroFading(false);
    }, 450);
  };

  const replayIntro = () => {
    setIntroFading(false);
    setShowIntro(true);
    window.setTimeout(() => {
      if (videoRef.current) {
        videoRef.current.currentTime = 0;
        videoRef.current.play().catch(() => finishIntro());
      }
    }, 50);
  };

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
    <div className="min-h-screen bg-[#020617] flex flex-col justify-between p-4 sm:p-6 relative overflow-hidden">
      {/* Opening Launch Splash Video Overlay */}
      {showIntro && (
        <div
          className={`fixed inset-0 z-50 bg-[#020617] flex items-center justify-center transition-opacity duration-500 ${
            introFading ? 'opacity-0 pointer-events-none' : 'opacity-100'
          }`}
        >
          <video
            ref={videoRef}
            src="/launch-intro.mp4"
            autoPlay
            muted
            playsInline
            onEnded={finishIntro}
            onError={finishIntro}
            className="w-full h-full object-contain max-w-5xl"
          />
          <button
            onClick={finishIntro}
            className="absolute top-5 right-5 px-4 py-1.5 rounded-full text-xs font-bold bg-slate-900/80 hover:bg-slate-800 text-amber-200 border border-amber-500/40 backdrop-blur transition"
          >
            Skip ›
          </button>
        </div>
      )}

      {/* Main Landing Panel matching the Launch Video's Final Layout */}
      <div className="flex-1 flex items-center justify-center py-4">
        <div className="max-w-xl w-full bg-slate-900/90 backdrop-blur-md border border-amber-500/25 rounded-[2rem] p-6 sm:p-9 shadow-[0_0_70px_rgba(245,158,11,0.12)] space-y-6">
          {/* Top-Center Assembled Icon + Gold Title */}
          <div className="text-center space-y-3">
            <div className="relative inline-block">
              <div className="absolute -inset-2 rounded-[2rem] bg-gradient-to-tr from-amber-500/25 via-teal-400/15 to-amber-300/25 blur-xl pointer-events-none" />
              <img
                src="/icon.png"
                alt="Literature Icon"
                className="relative w-44 h-44 sm:w-48 sm:h-48 mx-auto rounded-[1.85rem] border border-amber-400/40 shadow-2xl object-fill"
              />
            </div>

            <div className="space-y-1 pt-1">
              <div className="flex items-center justify-center gap-3 text-base sm:text-lg">
                <span className="text-rose-500 drop-shadow">♥</span>
                <span className="text-rose-500 drop-shadow">♦</span>
                <span className="text-slate-200 drop-shadow">♠</span>
                <span className="text-slate-200 drop-shadow">♣</span>
              </div>
              <h1
                style={{ fontFamily: "'Cinzel', Georgia, serif" }}
                className="text-4xl sm:text-5xl font-black tracking-wider uppercase bg-gradient-to-b from-amber-100 via-amber-400 to-amber-700 bg-clip-text text-transparent drop-shadow-[0_2px_12px_rgba(245,158,11,0.4)]"
              >
                Literature
              </h1>
              <div
                style={{ fontFamily: "'Cinzel', Georgia, serif" }}
                className="text-[11px] sm:text-xs font-bold tracking-[0.3em] uppercase text-amber-300/90"
              >
                — The Card Game —
              </div>
            </div>

            <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full text-[11px] font-semibold bg-teal-500/10 text-teal-300 border border-teal-500/30">
              48-Card Team Strategy · Major 10 pts · Minor 5 pts
            </div>
          </div>

          {/* Sleek Stacked Menu Buttons */}
          <div className="space-y-2.5">
            <button
              onClick={onPlayOnline}
              className="w-full text-left bg-gradient-to-r from-teal-600/25 to-slate-800/90 hover:from-teal-600/35 hover:to-slate-800 border border-teal-400/50 rounded-2xl px-5 py-4 transition flex items-center justify-between gap-3 group"
            >
              <div>
                <div className="text-[11px] font-bold uppercase tracking-wider text-teal-300">Live Rooms · Voice Chat</div>
                <div className="text-base sm:text-lg font-extrabold text-white">Online Multiplayer</div>
                <p className="text-xs text-slate-300/90 mt-0.5">Public/Private rooms, friend invites &amp; AI seat fill.</p>
              </div>
              <span className="text-teal-300 text-lg font-bold group-hover:translate-x-0.5 transition">›</span>
            </button>

            <button
              onClick={onPlayAI}
              className="w-full text-left bg-gradient-to-r from-amber-500/15 to-slate-800/90 hover:from-amber-500/25 hover:to-slate-800 border border-amber-500/40 rounded-2xl px-5 py-4 transition flex items-center justify-between gap-3 group"
            >
              <div>
                <div className="text-[11px] font-bold uppercase tracking-wider text-amber-400">Solo · Local</div>
                <div className="text-base sm:text-lg font-extrabold text-white">Offline - with AI / Multi seat</div>
                <p className="text-xs text-slate-400 mt-0.5">Play vs AI with speed/pause controls or Pass &amp; Play locally.</p>
              </div>
              <span className="text-amber-400 text-lg font-bold group-hover:translate-x-0.5 transition">›</span>
            </button>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 pt-1">
              {isLoggedIn ? (
                <button
                  onClick={onLogin}
                  className="w-full py-3 rounded-2xl font-bold text-sm bg-slate-800/90 hover:bg-slate-800 text-teal-300 border border-teal-500/40 transition"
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
          </div>

          {/* Copy & Share Install Link */}
          <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2 bg-slate-950/60 border border-slate-800 rounded-2xl p-2.5">
            <span className="flex-1 text-xs text-slate-400 truncate px-2">{installUrl}</span>
            <div className="flex items-center gap-2">
              <button
                onClick={handleCopyLink}
                className="flex-1 sm:flex-initial inline-flex items-center justify-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-semibold bg-slate-800 hover:bg-slate-700 text-slate-200 border border-slate-700 transition"
              >
                {copied ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5" />}
                {copied ? 'Copied!' : 'Copy Link'}
              </button>
              <button
                onClick={handleShareLink}
                className="flex-1 sm:flex-initial inline-flex items-center justify-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-semibold bg-teal-600 hover:bg-teal-500 text-white transition"
              >
                <Share2 className="w-3.5 h-3.5" />
                Share
              </button>
            </div>
          </div>

          {installEvent && !standalone && (
            <button
              onClick={handleInstall}
              className="w-full flex items-center justify-center gap-2 py-3 rounded-2xl font-bold text-sm bg-slate-800/90 hover:bg-slate-700 text-teal-300 border border-teal-500/40 transition"
            >
              <Download className="w-4 h-4" />
              Install App on This Device
            </button>
          )}
        </div>
      </div>

      <footer className="flex items-center justify-center gap-4 pt-3">
        <button
          onClick={replayIntro}
          className="inline-flex items-center gap-1 text-[11px] text-slate-500 hover:text-amber-300 transition"
        >
          <Play className="w-3 h-3" />
          Replay Intro
        </button>
        <span className="text-slate-700">·</span>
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
