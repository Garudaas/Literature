import { useEffect, useRef, useState } from 'react';
import { Check, Copy, Download, Play, Share2, Volume2, VolumeX, Wifi } from 'lucide-react';
import { HowToPlayModal } from './HowToPlayModal';
import { getUserPreferences } from './SettingsPage';
import { t } from '../lib/i18n';

interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>;
}

interface LandingPageProps {
  onPlayAI: () => void;
  onPlayPassAndPlay?: () => void;
  onPlayLocalWifi: () => void;
  onPlayOnline: () => void;
  onOpenAdmin: () => void;
  onOpenSettings: () => void;
  installedVersion: string;
  latestVersion: string | null;
  hasUpdate: boolean;
  onUpgrade: () => void;
}

const INTRO_SEEN_KEY = 'literature_intro_played_v1';

export function LandingPage({
  onPlayAI,
  onPlayLocalWifi,
  onPlayOnline,
  onOpenAdmin,
  onOpenSettings,
  installedVersion,
  latestVersion,
  hasUpdate,
  onUpgrade,
}: LandingPageProps) {
  const prefs = getUserPreferences();
  const lang = prefs.guideLang;

  const [installEvent, setInstallEvent] = useState<BeforeInstallPromptEvent | null>(null);
  const [standalone, setStandalone] = useState(false);
  const [copied, setCopied] = useState(false);
  const [showHowToPlay, setShowHowToPlay] = useState(false);
  const [showIntro, setShowIntro] = useState(() => {
    try {
      if (prefs.skipLaunchIntro) return false;
      return !sessionStorage.getItem(INTRO_SEEN_KEY);
    } catch {
      return true;
    }
  });
  const [introFading, setIntroFading] = useState(false);
  const [introMuted, setIntroMuted] = useState(() => prefs.soundMuted);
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

  useEffect(() => {
    if (!showIntro) return;
    const v = videoRef.current;
    if (!v) return;
    const prefMuted = getUserPreferences().soundMuted;
    v.muted = prefMuted;
    v.volume = 1;
    v.play()
      .then(() => setIntroMuted(prefMuted))
      .catch(() => {
        v.muted = true;
        setIntroMuted(true);
        v.play().catch(() => finishIntro());
      });
  }, [showIntro]);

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

  const toggleIntroMute = () => {
    const v = videoRef.current;
    if (!v) return;
    const next = !introMuted;
    v.muted = next;
    setIntroMuted(next);
    if (!next) {
      v.volume = 1;
      v.play().catch(() => {});
    }
  };

  const replayIntro = () => {
    const prefMuted = getUserPreferences().soundMuted;
    setIntroFading(false);
    setIntroMuted(prefMuted);
    setShowIntro(true);
    window.setTimeout(() => {
      const v = videoRef.current;
      if (v) {
        v.currentTime = 0;
        v.muted = prefMuted;
        v.volume = 1;
        v.play().catch(() => {
          v.muted = true;
          setIntroMuted(true);
          v.play().catch(() => finishIntro());
        });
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

  const pillBtnClass =
    'w-full py-3.5 px-6 rounded-full border border-amber-400/60 bg-gradient-to-b from-[#1a2438] via-[#111929] to-[#0b111e] hover:border-amber-300 hover:shadow-[0_0_24px_rgba(251,191,36,0.28)] text-amber-100 hover:text-white tracking-[0.14em] uppercase text-sm sm:text-base font-bold shadow-[inset_0_1px_0_rgba(255,255,255,0.12),0_8px_20px_rgba(0,0,0,0.45)] transition-all duration-200 active:scale-[0.99]';

  return (
    <div className="min-h-screen bg-[#070d17] flex flex-col justify-between p-4 sm:p-6 relative overflow-hidden">
      <div className="pointer-events-none fixed inset-0 bg-[radial-gradient(circle_at_50%_30%,rgba(30,58,88,0.28),transparent_65%)]" />

      {showIntro && (
        <div
          className={`fixed inset-0 z-50 bg-[#070d17] flex items-center justify-center transition-opacity duration-500 ${
            introFading ? 'opacity-0 pointer-events-none' : 'opacity-100'
          }`}
        >
          <video
            ref={videoRef}
            src="/launch-intro.mp4"
            playsInline
            preload="auto"
            onEnded={finishIntro}
            onError={finishIntro}
            className="w-full h-full object-contain max-w-4xl"
          />
          <div className="absolute top-5 right-5 flex items-center gap-2">
            <button
              onClick={toggleIntroMute}
              className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-full text-xs font-bold bg-slate-900/85 hover:bg-slate-800 text-amber-200 border border-amber-500/40 backdrop-blur transition"
            >
              {introMuted ? <VolumeX className="w-3.5 h-3.5 text-rose-400" /> : <Volume2 className="w-3.5 h-3.5 text-emerald-400" />}
              {introMuted ? 'Tap for Sound' : 'Sound On'}
            </button>
            <button
              onClick={finishIntro}
              className="px-4 py-1.5 rounded-full text-xs font-bold bg-slate-900/85 hover:bg-slate-800 text-amber-200 border border-amber-500/40 backdrop-blur transition"
            >
              Skip ›
            </button>
          </div>
        </div>
      )}

      <div className="flex-1 flex items-center justify-center pt-20 sm:pt-24 pb-4 relative z-10">
        <div className="relative max-w-lg w-full bg-gradient-to-b from-[#162133]/95 via-[#111927]/95 to-[#0b111c]/95 border border-slate-700/60 rounded-[2.2rem] px-6 sm:px-10 pt-24 sm:pt-28 pb-8 shadow-[0_30px_80px_rgba(0,0,0,0.75),inset_0_1px_0_rgba(255,255,255,0.08)]">
          <div className="absolute -top-20 sm:-top-24 left-1/2 -translate-x-1/2">
            <div className="relative">
              <div className="absolute -inset-3 rounded-[2rem] bg-gradient-to-tr from-amber-400/25 via-sky-400/20 to-amber-300/25 blur-xl pointer-events-none" />
              <img
                src="/icon.png"
                alt="Literature Icon"
                className="relative w-36 h-36 sm:w-44 sm:h-44 rounded-[1.85rem] border-2 border-amber-400/60 shadow-[0_16px_40px_rgba(0,0,0,0.7)] object-fill"
              />
            </div>
          </div>

          <div className="pointer-events-none select-none absolute top-5 left-5 sm:left-8 flex items-start gap-3 sm:gap-5 opacity-75">
            <div className="flex flex-col items-center gap-2">
              <span className="text-3xl sm:text-4xl text-rose-600 drop-shadow-[0_0_10px_rgba(225,29,72,0.5)]">♥</span>
              <span className="text-base sm:text-lg text-rose-500/35 ml-3">♥</span>
            </div>
            <div className="flex flex-col items-center gap-2 mt-1">
              <span className="text-3xl sm:text-4xl text-rose-600 drop-shadow-[0_0_10px_rgba(225,29,72,0.5)]">♦</span>
              <span className="text-xl sm:text-2xl text-slate-400/40 -ml-4">♠</span>
            </div>
          </div>

          <div className="pointer-events-none select-none absolute top-5 right-5 sm:right-8 flex items-start gap-3 sm:gap-5 opacity-75">
            <div className="flex flex-col items-center gap-2 mt-1">
              <span className="text-3xl sm:text-4xl text-slate-300/80 drop-shadow-[0_0_10px_rgba(148,163,184,0.45)]">♠</span>
              <span className="text-xl sm:text-2xl text-rose-500/45 ml-4">♦</span>
            </div>
            <div className="flex flex-col items-center gap-2">
              <span className="text-3xl sm:text-4xl text-slate-300/80 drop-shadow-[0_0_10px_rgba(148,163,184,0.45)]">♣</span>
              <span className="text-base sm:text-lg text-slate-400/35 -ml-3">♣</span>
            </div>
          </div>

          <div className="text-center space-y-1 mb-7">
            <h1
              style={{ fontFamily: "'Cinzel', Georgia, serif" }}
              className="text-4xl sm:text-5xl font-black tracking-wider uppercase bg-gradient-to-b from-amber-100 via-amber-400 to-amber-700 bg-clip-text text-transparent drop-shadow-[0_3px_12px_rgba(245,158,11,0.4)]"
            >
              Literature
            </h1>
            <div
              style={{ fontFamily: "'Cinzel', Georgia, serif" }}
              className="text-xs sm:text-sm font-bold tracking-[0.26em] uppercase text-amber-200/90"
            >
              {t(lang, 'subtitle')}
            </div>
          </div>

          <div className="max-w-xs mx-auto space-y-3.5" style={{ fontFamily: "'Cinzel', Georgia, serif" }}>
            <button
              onClick={onPlayAI}
              className="relative overflow-hidden w-full py-3.5 px-6 rounded-full border border-amber-300/80 bg-gradient-to-r from-[#1a2438] via-[#4a3c24] to-[#1a2438] hover:border-amber-200 hover:shadow-[0_0_28px_rgba(251,191,36,0.4)] text-amber-100 hover:text-white tracking-[0.14em] uppercase text-sm sm:text-base font-bold shadow-[inset_0_1px_0_rgba(255,255,255,0.22),0_10px_24px_rgba(0,0,0,0.5)] transition-all duration-200 active:scale-[0.99]"
            >
              {t(lang, 'playOffline')}
            </button>

            <button
              onClick={onPlayLocalWifi}
              className="w-full py-3.5 px-6 rounded-full border border-teal-400/70 bg-gradient-to-b from-[#132933] via-[#0e1f28] to-[#09151c] hover:border-teal-300 hover:shadow-[0_0_24px_rgba(45,212,191,0.28)] text-teal-100 hover:text-white tracking-[0.12em] uppercase text-sm font-bold shadow-[inset_0_1px_0_rgba(255,255,255,0.12),0_8px_20px_rgba(0,0,0,0.45)] transition-all duration-200 active:scale-[0.99] flex items-center justify-center gap-2"
            >
              <Wifi className="w-4 h-4 text-teal-300" />
              Local Wi-Fi (Offline)
            </button>

            <button onClick={onPlayOnline} className={pillBtnClass}>
              {t(lang, 'multiplayer')}
            </button>

            <button onClick={() => setShowHowToPlay(true)} className={pillBtnClass}>
              {t(lang, 'howToPlay')}
            </button>

            <button onClick={onOpenSettings} className={pillBtnClass}>
              {t(lang, 'settings')}
            </button>
          </div>

          <div className="mt-7 pt-5 border-t border-slate-800/80 flex flex-wrap items-center justify-center gap-2">
            <button
              onClick={handleCopyLink}
              className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-full text-[11px] font-semibold bg-slate-900/90 hover:bg-slate-800 text-slate-300 border border-slate-700/80 transition"
            >
              {copied ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5 text-amber-300" />}
              {copied ? t(lang, 'linkCopied') : t(lang, 'copyInstallLink')}
            </button>
            <button
              onClick={handleShareLink}
              className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-full text-[11px] font-semibold bg-slate-900/90 hover:bg-slate-800 text-amber-200 border border-amber-500/40 transition"
            >
              <Share2 className="w-3.5 h-3.5" />
              {t(lang, 'shareGame')}
            </button>
            {installEvent && !standalone && (
              <button
                onClick={handleInstall}
                className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-full text-[11px] font-semibold bg-teal-600/20 hover:bg-teal-600/35 text-teal-300 border border-teal-500/50 transition"
              >
                <Download className="w-3.5 h-3.5" />
                {t(lang, 'installApp')}
              </button>
            )}
          </div>
        </div>
      </div>

      {/* Bottom Creator Crest + Footer Links + App Version */}
      <footer className="flex flex-col items-center justify-center gap-2 pt-2 pb-1 relative z-10">
        <img
          src="/VivaGarudaaLogo.png"
          alt="VivaGarudaa"
          className="h-16 sm:h-20 w-auto object-contain drop-shadow-[0_4px_18px_rgba(245,158,11,0.35)] opacity-95"
        />
        <div className="flex items-center justify-center gap-4">
          <button
            onClick={replayIntro}
            className="inline-flex items-center gap-1 text-[11px] text-slate-500 hover:text-amber-300 transition"
          >
            <Play className="w-3 h-3" />
            {t(lang, 'replayIntro')}
          </button>
          <span className="text-slate-700">·</span>
          <button
            onClick={onOpenAdmin}
            className="text-[11px] text-slate-500 hover:text-slate-300 underline underline-offset-4 transition"
          >
            Admin
          </button>
        </div>
        <div className="text-[11px] text-slate-500">
          App Version: <span className="text-slate-300 font-semibold">{installedVersion}</span>{' '}
          {hasUpdate && latestVersion ? (
            <>
              (
              <button
                onClick={onUpgrade}
                className="text-teal-400 hover:text-teal-300 underline underline-offset-2 font-semibold"
              >
                upgrade to current version {latestVersion}
              </button>
              )
            </>
          ) : (
            <span className="text-emerald-400/90">(current)</span>
          )}
        </div>
      </footer>

      {showHowToPlay && <HowToPlayModal onClose={() => setShowHowToPlay(false)} />}
    </div>
  );
}
