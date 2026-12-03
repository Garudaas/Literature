import { useEffect, useState } from 'react';
import { Download, RefreshCw, X } from 'lucide-react';

declare const __APP_VERSION__: string | undefined;

export const APP_VERSION: string =
  typeof __APP_VERSION__ !== 'undefined' && __APP_VERSION__ ? __APP_VERSION__ : '5.1.6';

interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>;
}

export type UpdateBannerState = 'hidden' | 'update' | 'install';

interface UpdateBannerProps {
  state: UpdateBannerState;
  onUpdate: () => void;
  onInstall: () => void;
  onDismiss: () => void;
}

export function UpdateBanner({ state, onUpdate, onInstall, onDismiss }: UpdateBannerProps) {
  if (state === 'hidden') return null;

  return (
    <div className="fixed top-3 left-1/2 -translate-x-1/2 z-50 w-[calc(100%-1.5rem)] max-w-md">
      <div className="flex items-center gap-3 bg-slate-900 border border-teal-500/50 rounded-2xl px-4 py-3 shadow-2xl">
        {state === 'update' ? (
          <>
            <RefreshCw className="w-5 h-5 text-teal-300 flex-shrink-0" />
            <div className="flex-1 min-w-0">
              <div className="text-sm font-bold text-white">A new version is available</div>
              <div className="text-[11px] text-slate-400">Refresh to get the latest features and fixes.</div>
            </div>
            <button
              onClick={onUpdate}
              className="px-3 py-1.5 rounded-lg text-xs font-bold bg-teal-600 hover:bg-teal-500 text-white flex-shrink-0"
            >
              Update Now
            </button>
          </>
        ) : (
          <>
            <Download className="w-5 h-5 text-teal-300 flex-shrink-0" />
            <div className="flex-1 min-w-0">
              <div className="text-sm font-bold text-white">Install Literature</div>
              <div className="text-[11px] text-slate-400">Add it to your home screen for the full experience.</div>
            </div>
            <button
              onClick={onInstall}
              className="px-3 py-1.5 rounded-lg text-xs font-bold bg-teal-600 hover:bg-teal-500 text-white flex-shrink-0"
            >
              Install App
            </button>
          </>
        )}
        <button onClick={onDismiss} className="text-slate-500 hover:text-white flex-shrink-0">
          <X className="w-4 h-4" />
        </button>
      </div>
    </div>
  );
}

export function useInstallAndVersion() {
  const [bannerState, setBannerState] = useState<UpdateBannerState>('hidden');
  const [installEvent, setInstallEvent] = useState<BeforeInstallPromptEvent | null>(null);
  const [latestVersion, setLatestVersion] = useState<string | null>(null);

  const hasUpdate = Boolean(latestVersion && latestVersion !== APP_VERSION);

  const performUpdate = async () => {
    try {
      if ('caches' in window) {
        const keys = await caches.keys();
        await Promise.all(keys.map((k) => caches.delete(k)));
      }
      if ('serviceWorker' in navigator) {
        const reg = await navigator.serviceWorker.getRegistration();
        if (reg) {
          await reg.update();
          if (reg.waiting) {
            reg.waiting.postMessage({ type: 'SKIP_WAITING' });
            setTimeout(() => window.location.reload(), 300);
            return;
          }
        }
      }
    } catch {
      // ignore cache/SW errors and reload anyway
    }
    window.location.reload();
  };

  useEffect(() => {
    try {
      localStorage.setItem('lit_app_version', APP_VERSION);
    } catch {
      // ignore
    }

    const standalone =
      window.matchMedia('(display-mode: standalone)').matches ||
      Boolean((navigator as Navigator & { standalone?: boolean }).standalone);

    const onPrompt = (e: Event) => {
      e.preventDefault();
      setInstallEvent(e as BeforeInstallPromptEvent);
    };
    window.addEventListener('beforeinstallprompt', onPrompt);

    const check = async () => {
      let newerVersionExists = false;
      try {
        const res = await fetch(`/version.json?t=${Date.now()}`, { cache: 'no-store' });
        if (res.ok) {
          const remote = (await res.json()) as { version?: string };
          if (remote.version) {
            setLatestVersion(remote.version);
            if (remote.version !== APP_VERSION) {
              newerVersionExists = true;
            }
          }
        }
      } catch {
        // offline or not yet deployed — skip
      }

      if ('serviceWorker' in navigator) {
        try {
          const reg = await navigator.serviceWorker.getRegistration();
          await reg?.update();
        } catch {
          // ignore
        }
      }

      if (newerVersionExists) {
        setBannerState('update');
      } else if (!standalone && installEvent) {
        setBannerState('install');
      } else {
        setBannerState('hidden');
      }
    };

    check();
    const onInstalled = () => setBannerState('hidden');
    window.addEventListener('appinstalled', onInstalled);

    return () => {
      window.removeEventListener('beforeinstallprompt', onPrompt);
      window.removeEventListener('appinstalled', onInstalled);
    };
  }, [installEvent]);

  const triggerInstall = async () => {
    if (!installEvent) return;
    await installEvent.prompt();
    await installEvent.userChoice;
    setInstallEvent(null);
    setBannerState('hidden');
  };

  return {
    bannerState,
    performUpdate,
    triggerInstall,
    installedVersion: APP_VERSION,
    latestVersion,
    hasUpdate,
  };
}
