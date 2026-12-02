import { useEffect, useRef, useState } from 'react';

interface GuideSection {
  id: string;
  title: string;
  badge: string;
  imageSrc?: string;
  imageCaption?: string;
  speechText: string;
  paragraphs: string[];
}

const GUIDE_SECTIONS: GuideSection[] = [
  {
    id: 'overview',
    title: '1. Goal & The 48-Card Deck',
    badge: 'Basics',
    imageSrc: '/guide/step1-hand.png',
    imageCaption: 'Your hand arranged by Major (top row, 10 pts each) and Minor (bottom row, 5 pts each) in ♥ ♠ ♦ ♣ order.',
    speechText:
      'Section 1: Goal and the 48-Card Deck. Literature is a 6-player 3 versus 3, or 8-player 4 versus 4 team strategy game. All four Eights are removed, leaving 48 cards divided into 8 sets of 6 cards each: Major sets from 9 to Ace worth 10 points each, and Minor sets from 2 to 7 worth 5 points each, across Hearts, Spades, Diamonds, and Clubs. Team Gold and Team Cobalt compete to gather the maximum points out of 60.',
    paragraphs: [
      'Literature is played with 6 players (3v3) or 8 players (4v4) split into Team Gold and Team Cobalt.',
      'All four 8s are removed from a standard deck, leaving 48 cards grouped into 8 sets of 6 cards: Major (🔺 9, 10, J, Q, K, A — 10 points each) and Minor (🔻 2, 3, 4, 5, 6, 7 — 5 points each) in Hearts (♥), Spades (♠), Diamonds (♦), and Clubs (♣).',
      'Your hand is automatically sorted with Major sets on the top row and Minor sets on the bottom row.',
    ],
  },
  {
    id: 'ask-opponent',
    title: '2. Asking an Opponent for a Card',
    badge: 'Your Turn',
    imageSrc: '/guide/step2-call-opponent.png',
    imageCaption: '3-Step Call Panel: pick an open set, pick a missing card, pick a player, and tap CALL.',
    speechText:
      'Section 2: Asking an Opponent for a Card. On your turn, pick any uncompleted set where you already hold at least one card. Choose a missing card from that set, select an opponent, and tap Call. If that opponent holds the card, they must hand it over and you keep your turn. If they do not have it, your turn ends and passes to that opponent.',
    paragraphs: [
      'You may only call a card from an open (unclaimed) set if you already hold at least 1 card in that set, and you cannot ask for a card you already hold.',
      'Select the Set → select the missing Card → select an Opponent → tap CALL.',
      'If they have the card, it moves to your hand and you continue asking. If not, the turn passes to the opponent you asked.',
    ],
  },
  {
    id: 'team-collect',
    title: '3. Collecting a Set with Teammates',
    badge: 'Collection Call',
    imageSrc: '/guide/step3-team-collect.png',
    imageCaption: 'Open Table Collection: your cards lay on the table and targets lock to teammates.',
    speechText:
      'Section 3: Collecting a Set with Teammates. You can collect from your own team at any point once you believe the remaining cards of a set are with your teammates — whether you already collected several cards of that set from opponents, or only need to collect a single remaining card from a teammate. When you ask a teammate, your cards from that set are placed face up on the table, and target selection locks to teammates only. Collecting all 6 cards wins the set and awards 10 points for a Major set or 5 points for a Minor set.',
    paragraphs: [
      'Own-team collection can happen at any time once you believe the remaining cards of that set are held by your teammates — even after you have already collected several cards of that set from opponents, or even when you only need a single remaining card from a teammate.',
      'When you ask a teammate, your cards in that set are laid face-up in the Open Table Collection area, and target selection locks to teammates until the set finishes.',
      'Collecting all 6 cards awards +10 points for a Major set or +5 points for a Minor set, plays a victory fanfare, and locks that set on the 8-Set Status Board.',
    ],
  },
  {
    id: 'wrong-call',
    title: '4. Wrong Teammate Call Penalty',
    badge: 'Watch Out',
    imageSrc: '/guide/step4-wrong-call.png',
    imageCaption: 'Wrong Reveal: remaining cards and actual owners are shown before the set is forfeited.',
    speechText:
      'Section 4: Wrong Teammate Call Penalty. Be careful when calling a teammate. If the teammate you ask does not have that card, the call fails immediately. All remaining cards in that set and their actual owners are revealed, the entire set and its points are forfeited to the opposing team, and the turn passes to an opponent.',
    paragraphs: [
      'If you ask a teammate for a card they do NOT hold, the collection fails immediately.',
      'The table reveals the remaining cards of that set along with who actually holds them.',
      'Tap "Close & Pass Turn" — the entire set (10 pts for Major or 5 pts for Minor) is awarded to the opposing team and the turn passes to them.',
    ],
  },
  {
    id: 'scoreboard',
    title: '5. Scoring, Awards & Winning',
    badge: 'Winning',
    imageSrc: '/guide/step5-scoreboard.png',
    imageCaption: 'Live Scoreboard (Points & Suites), 8-Set Status Board, and Desktop/Mobile view controls.',
    speechText:
      'Section 5: Scoring, Awards, and Winning. Each Major set won earns 10 points, and each Minor set won earns 5 points, for a total of 60 points across all 8 sets. Total points decide the winner — not the number of sets, and 30 to 30 is a tie. When all 8 sets are claimed, the app announces two scores: Maximum points gathered and Maximum suites collected. Use the Live Move Feed to track every move and toggle Desktop or Mobile view anytime.',
    paragraphs: [
      'Weighted Points: Each Major set won earns 10 points (40 pts total) and each Minor set won earns 5 points (20 pts total) — 60 points total.',
      'Two End-of-Match Announcements: When all 8 sets are claimed, the match announces both "Maximum points gathered" (which decides the winner; 30–30 is a draw) and "Maximum suites collected" (total sets won out of 8).',
      'Use the Live Move Feed to track every ask, collection, and miss — every card mention is color-coded (red for ♥ ♦, black for ♠ ♣).',
    ],
  },
  {
    id: 'online-rooms',
    title: '6. Online Rooms, Teams, AI Fill & Voice Chat',
    badge: 'Online Guide',
    imageSrc: '/guide/step6-lobby-rooms.png',
    imageCaption: 'Create Public or Private rooms, invite friends, pick teams, fill empty seats with AI, and use Voice Chat.',
    speechText:
      'Section 6: Online Rooms, Teams, AI Fill, and Voice Chat. In the Online Lobby, create a 6-player or 8-player room. Choose Public so anyone in the lobby can join, or Private to play only with friends using the 6-character Room Code or direct Friend Invite. Inside the Waiting Room, every player chooses Team Gold or Team Cobalt. If seats are empty, the host can click Fill Empty Seats with AI. Once every human player clicks Ready and both teams are balanced, the host clicks Start Game. You can also tap the Voice button in the top bar of both the Waiting Room and Game Table to talk live with other players.',
    paragraphs: [
      'Create & Invite: In the Online Lobby, choose 6 or 8 players and pick Public (visible to everyone) or Private (join by Room Code or direct Friend Invite).',
      'Pick Teams & AI Fill: In the Waiting Room, join Team Gold or Team Cobalt. Short on players? The host can click "Fill Empty Seats with AI" anytime.',
      'Start Game: Every player must click Ready and both teams must be balanced before the host can click Start Game.',
      'Voice Chat: Tap the Voice button in the top bar of the Waiting Room or Game Table to speak live with players in your room (mute/unmute anytime).',
    ],
  },
  {
    id: 'ethics',
    title: '7. Game Ethics & Fair Play',
    badge: 'Fair Play',
    imageSrc: '/guide/step7-waiting-voice.png',
    imageCaption: 'Keep Voice Chat fun and fair — never reveal your cards outside the game.',
    speechText:
      'Section 7: Game Ethics and Fair Play. Literature relies completely on memory, deduction, and reading the table. Never cheat by showing your screen, messaging your cards, or whispering hints over voice chat. Revealing cards outside legal game calls destroys the suspense, thrill, and fun for everyone.',
    paragraphs: [
      'No Cheating or Secret Revealing: Never tell teammates which cards you hold over Voice Chat, text messages, or by showing your screen.',
      'Preserve the Thrill: Literature is built on deduction and nerve. Secretly sharing cards ruins the tension and fairness of the match.',
    ],
  },
  {
    id: 'pro-tips',
    title: '8. Pro Strategy & Legal Clues',
    badge: 'Pro Tips',
    speechText:
      'Section 8: Pro Strategy and Legal Clues. First, giving a legal clue: whenever you hold one or more cards in a suit that your teammate is collecting from opponents without knowing you have cards in it, calling teammates blindly risks forfeiting the set. Instead, intentionally make a wrong call in that suit against an opponent. Your turn passes safely, and your teammate legally gets the clue that you hold cards in that suit. Second, avoid unnecessary calls: never make a careless call on an opponent who is at a critical point of collecting a set with your teammate, as giving them the turn or card can cost your team the entire set. Third, beware of opening too many suits: juggling too many different suits at once burdens every player’s memory. That confusion can derail a match, or become a powerful weapon if you are skilled at tracking multiple suits simultaneously.',
    paragraphs: [
      'Giving a Legal Clue: Whenever you hold card(s) in a suit that your teammate is actively collecting from opponents without knowing you have cards in that suit, calling your teammate blindly risks forfeiting the set. Instead, intentionally make a wrong call in that suit against an opponent — your teammate legally receives the clue that you hold cards in that suit without a word spoken.',
      'Caution on Unnecessary Calls: If an opponent is at a critical stage of collecting a set with your teammate, avoid making a careless call on that opponent — handing them the turn or a missing card can cause your team to lose the entire set.',
      'Too Many Open Suits: Calling across too many different suits at once strains everyone’s memory. That confusion can ruin the flow for casual players — or become a decisive advantage if you are skilled at tracking multiple suit calls at the same time.',
    ],
  },
];

interface HowToPlayModalProps {
  onClose: () => void;
}

export function HowToPlayModal({ onClose }: HowToPlayModalProps) {
  const [isSpeaking, setIsSpeaking] = useState(false);
  const [isPaused, setIsPaused] = useState(false);
  const [activeIdx, setActiveIdx] = useState<number | null>(null);
  const [rate, setRate] = useState(1);
  const [missingImgs, setMissingImgs] = useState<Record<string, boolean>>({});
  const [missingVideos, setMissingVideos] = useState<Record<string, boolean>>({});
  const playingRef = useRef(false);
  const sectionRefs = useRef<Record<string, HTMLDivElement | null>>({});

  const speechSupported = typeof window !== 'undefined' && 'speechSynthesis' in window;

  const stopAudio = () => {
    playingRef.current = false;
    if (speechSupported) window.speechSynthesis.cancel();
    setIsSpeaking(false);
    setIsPaused(false);
    setActiveIdx(null);
  };

  useEffect(() => {
    return () => {
      playingRef.current = false;
      if (speechSupported) window.speechSynthesis.cancel();
    };
  }, [speechSupported]);

  const speakFrom = (startIndex: number, customRate = rate) => {
    if (!speechSupported) return;
    window.speechSynthesis.cancel();
    playingRef.current = true;
    setIsSpeaking(true);
    setIsPaused(false);

    const playNext = (idx: number) => {
      if (!playingRef.current || idx >= GUIDE_SECTIONS.length) {
        stopAudio();
        return;
      }
      setActiveIdx(idx);
      const sec = GUIDE_SECTIONS[idx];
      sectionRefs.current[sec.id]?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });

      const utter = new SpeechSynthesisUtterance(sec.speechText);
      utter.rate = customRate;
      utter.onend = () => {
        if (playingRef.current) playNext(idx + 1);
      };
      utter.onerror = () => {
        stopAudio();
      };
      window.speechSynthesis.speak(utter);
    };

    playNext(startIndex);
  };

  const togglePlayPause = () => {
    if (!speechSupported) return;
    if (!isSpeaking) {
      speakFrom(0);
    } else if (isPaused) {
      window.speechSynthesis.resume();
      setIsPaused(false);
    } else {
      window.speechSynthesis.pause();
      setIsPaused(true);
    }
  };

  const handleClose = () => {
    stopAudio();
    onClose();
  };

  return (
    <div className="fixed inset-0 z-50 bg-slate-950/85 backdrop-blur-sm flex items-center justify-center p-3 sm:p-5">
      <div className="w-full max-w-3xl max-h-[90vh] bg-slate-900 border border-slate-700 rounded-3xl shadow-2xl flex flex-col overflow-hidden">
        {/* Header + Audio Reader Bar */}
        <div className="p-4 sm:p-5 border-b border-slate-800 space-y-3 bg-slate-900/95">
          <div className="flex items-center justify-between gap-3">
            <div>
              <h2 className="text-lg sm:text-xl font-extrabold text-amber-300">How to Play Literature</h2>
              <p className="text-xs text-slate-400">Rules, Scoring (10 / 5 pts), Online Rooms, Ethics &amp; Pro Strategy</p>
            </div>
            <button
              onClick={handleClose}
              className="px-3 py-1.5 rounded-xl text-xs font-bold bg-slate-800 hover:bg-slate-700 text-slate-200 border border-slate-700"
            >
              Close ✕
            </button>
          </div>

          {speechSupported ? (
            <div className="flex flex-wrap items-center justify-between gap-2 bg-slate-800/80 border border-slate-700 rounded-2xl px-3 py-2">
              <div className="flex items-center gap-2">
                <button
                  onClick={togglePlayPause}
                  className="px-3 py-1.5 rounded-xl text-xs font-bold bg-teal-600 hover:bg-teal-500 text-white"
                >
                  {!isSpeaking ? '🔊 Read Full Guide Aloud' : isPaused ? '▶ Resume Audio' : '⏸ Pause Audio'}
                </button>
                {isSpeaking && (
                  <button
                    onClick={stopAudio}
                    className="px-2.5 py-1.5 rounded-xl text-xs font-bold bg-rose-600/80 hover:bg-rose-500 text-white"
                  >
                    ⏹ Stop
                  </button>
                )}
              </div>
              <div className="flex items-center gap-2">
                <span className="text-[11px] text-slate-400">Speed:</span>
                <select
                  value={rate}
                  onChange={(e) => {
                    const nextRate = Number(e.target.value);
                    setRate(nextRate);
                    if (isSpeaking && activeIdx !== null) speakFrom(activeIdx, nextRate);
                  }}
                  className="bg-slate-900 border border-slate-700 text-xs rounded-lg px-2 py-1 text-slate-200"
                >
                  <option value={0.85}>0.85x (Slow)</option>
                  <option value={1}>1.0x (Normal)</option>
                  <option value={1.25}>1.25x (Fast)</option>
                </select>
              </div>
            </div>
          ) : (
            <div className="text-xs text-slate-400">Audio reader is not supported on this browser.</div>
          )}
        </div>

        {/* Scrollable Content */}
        <div className="flex-1 overflow-y-auto p-4 sm:p-6 space-y-5">
          {/* Video 1: Core Rules */}
          {!missingVideos['v1'] && (
            <div className="rounded-2xl border border-teal-500/40 bg-slate-950/80 overflow-hidden shadow-lg">
              <div className="px-4 py-2.5 border-b border-slate-800 flex items-center justify-between">
                <span className="text-xs font-bold uppercase tracking-wider text-teal-300">Video 1: Rules &amp; Scoring (1:33)</span>
                <span className="text-[11px] text-slate-400">Narrated Walkthrough</span>
              </div>
              <video
                src="/guide/how-to-play.mp4"
                controls
                playsInline
                preload="metadata"
                onError={() => setMissingVideos((p) => ({ ...p, v1: true }))}
                className="w-full max-h-80 bg-black"
              />
            </div>
          )}

          {/* Video 2: Online Rooms, Ethics & Pro Tips */}
          {!missingVideos['v2'] && (
            <div className="rounded-2xl border border-amber-500/40 bg-slate-950/80 overflow-hidden shadow-lg">
              <div className="px-4 py-2.5 border-b border-slate-800 flex items-center justify-between">
                <span className="text-xs font-bold uppercase tracking-wider text-amber-300">Video 2: Online Rooms, Ethics &amp; Pro Tips (1:19)</span>
                <span className="text-[11px] text-slate-400">Narrated Strategy Guide</span>
              </div>
              <video
                src="/guide/how-to-play-pro.mp4"
                controls
                playsInline
                preload="metadata"
                onError={() => setMissingVideos((p) => ({ ...p, v2: true }))}
                className="w-full max-h-80 bg-black"
              />
            </div>
          )}

          {GUIDE_SECTIONS.map((sec, idx) => {
            const isActive = activeIdx === idx;
            const imgMissing = missingImgs[sec.id];
            return (
              <div
                key={sec.id}
                ref={(el) => { sectionRefs.current[sec.id] = el; }}
                className={`rounded-2xl border p-4 space-y-3 transition ${
                  isActive
                    ? 'bg-teal-500/10 border-teal-400 ring-1 ring-teal-400/50'
                    : 'bg-slate-950/60 border-slate-800'
                }`}
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <span className="px-2 py-0.5 rounded-full text-[10px] font-bold uppercase tracking-wider bg-amber-500/20 text-amber-300 border border-amber-500/40">
                      {sec.badge}
                    </span>
                    <h3 className="text-sm sm:text-base font-extrabold text-white">{sec.title}</h3>
                  </div>
                  {speechSupported && (
                    <button
                      onClick={() => speakFrom(idx)}
                      className="px-2.5 py-1 rounded-lg text-[11px] font-semibold bg-slate-800 hover:bg-slate-700 text-teal-300 border border-slate-700"
                    >
                      🔊 Listen
                    </button>
                  )}
                </div>

                <div className="space-y-2 text-xs sm:text-sm text-slate-300 leading-relaxed">
                  {sec.paragraphs.map((p, i) => (
                    <p key={i}>{p}</p>
                  ))}
                </div>

                {sec.imageSrc && (
                  <div className="rounded-xl overflow-hidden border border-slate-800 bg-slate-900">
                    {!imgMissing ? (
                      <img
                        src={sec.imageSrc}
                        alt={sec.imageCaption}
                        onError={() => setMissingImgs((prev) => ({ ...prev, [sec.id]: true }))}
                        className="w-full max-h-72 object-contain bg-slate-950"
                      />
                    ) : (
                      <div className="p-4 text-center text-xs text-slate-500">
                        Example image slot: <code className="text-slate-300">public{sec.imageSrc}</code>
                      </div>
                    )}
                    {sec.imageCaption && (
                      <div className="px-3 py-1.5 text-[11px] text-slate-400 border-t border-slate-800 bg-slate-900/90">
                        {sec.imageCaption}
                      </div>
                    )}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}
