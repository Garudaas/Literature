interface LandingPageProps {
  onPlayAI: () => void;
  onPlayPassAndPlay: () => void;
  onPlayOnline: () => void;
  onOpenAdmin: () => void;
}

export function LandingPage({ onPlayAI, onPlayPassAndPlay, onPlayOnline, onOpenAdmin }: LandingPageProps) {
  return (
    <div className="min-h-screen bg-slate-950 flex flex-col justify-between p-4 sm:p-6">
      <div className="flex-1 flex items-center justify-center">
        <div className="max-w-2xl w-full bg-slate-900 border border-slate-800 rounded-3xl p-6 sm:p-10 shadow-2xl space-y-6">
          <div className="text-center space-y-2">
            <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full text-xs font-semibold bg-teal-500/15 text-teal-300 border border-teal-500/30">
              48-Card Team Strategy · No Sign-In Required
            </div>
            <h1 className="text-3xl sm:text-4xl font-extrabold text-white tracking-tight">Literature</h1>
            <p className="text-sm text-slate-400 max-w-md mx-auto">
              Master memory, deduction, and team coordination on a clean modern card table.
            </p>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <button
              onClick={onPlayAI}
              className="group text-left bg-slate-800/80 hover:bg-slate-800 border border-amber-500/40 hover:border-amber-400 rounded-2xl p-4 transition space-y-1.5"
            >
              <div className="text-xs font-bold uppercase tracking-wider text-amber-400">Solo · Offline</div>
              <div className="text-base font-extrabold text-white">Play vs AI</div>
              <p className="text-xs text-slate-400">Human-paced AI turns with Pause, Step Next &amp; speed controls.</p>
            </button>

            <button
              onClick={onPlayPassAndPlay}
              className="group text-left bg-slate-800/80 hover:bg-slate-800 border border-sky-500/40 hover:border-sky-400 rounded-2xl p-4 transition space-y-1.5"
            >
              <div className="text-xs font-bold uppercase tracking-wider text-sky-400">Local · Multi-Seat</div>
              <div className="text-base font-extrabold text-white">Pass &amp; Play</div>
              <p className="text-xs text-slate-400">Switch between seats locally to test calls, surrenders &amp; locks.</p>
            </button>

            <button
              onClick={onPlayOnline}
              className="group text-left bg-teal-600/20 hover:bg-teal-600/30 border border-teal-500/60 hover:border-teal-400 rounded-2xl p-4 transition space-y-1.5"
            >
              <div className="text-xs font-bold uppercase tracking-wider text-teal-300">Live Rooms · Guest</div>
              <div className="text-base font-extrabold text-white">Online Multiplayer</div>
              <p className="text-xs text-slate-300">Create public/private rooms, pick teams &amp; fill empty seats with AI.</p>
            </button>
          </div>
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
    </div>
  );
}
