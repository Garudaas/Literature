import { useEffect, useRef, useState } from 'react';
import { getUserPreferences } from './SettingsPage';

type GuideLang = 'en' | 'ta' | 'ml';

interface GuideSection {
  id: string;
  title: string;
  badge: string;
  imageSrc?: string;
  imageCaption?: string;
  speechText: string;
  paragraphs: string[];
}

const SECTION_START_TIMES: Record<GuideLang, number[]> = {
  en: [0.0, 44.5, 76.2, 98.4, 116.4, 134.5, 160.8, 181.6, 216.2, 248.1],
  ta: [0.0, 44.0, 74.0, 94.3, 110.6, 128.3, 156.9, 177.4, 211.4, 241.3],
  ml: [0.0, 39.8, 65.8, 83.5, 97.6, 113.0, 137.8, 155.4, 184.9, 210.8],
};

const GUIDE_SECTIONS_BY_LANG: Record<GuideLang, GuideSection[]> = {
  en: [
    {
      id: 'overview',
      title: '1. Goal & The 48-Card Royal Deck',
      badge: 'Basics',
      imageSrc: '/guide/step1-hand.png',
      imageCaption: 'Your Hand arranged by Major (top row, crimson/burgundy, 10 pts each) and Minor (bottom row, navy/blue, 5 pts each) in ♥ ♠ ♦ ♣ order.',
      speechText:
        'Section 1: Goal and the 48-Card Royal Deck. Literature is a 6-player 3 versus 3, or 8-player 4 versus 4 team strategy game. All four Eights are removed, leaving 48 Royal Deck cards divided into 8 sets of 6 cards each: Major sets from 9 to Ace in crimson worth 10 points each, and Minor sets from 2 to 7 in navy worth 5 points each, across Hearts, Spades, Diamonds, and Clubs. Team Gold and Team Cobalt compete to gather the maximum points out of 60.',
      paragraphs: [
        'Literature is played with 6 players (3v3) or 8 players (4v4) split into Team Gold and Team Cobalt.',
        'All four 8s are removed from a standard deck, leaving 48 Royal Deck cards grouped into 8 sets of 6: Major (crimson/burgundy — 9, 10, J, Q, K, A, 10 points each) and Minor (navy/blue — 2, 3, 4, 5, 6, 7, 5 points each) in Hearts (♥), Spades (♠), Diamonds (♦), and Clubs (♣).',
        'Your Hand is automatically sorted with Major sets on the top row and Minor sets on the bottom row.',
      ],
    },
    {
      id: 'ask-opponent',
      title: '2. Asking an Opponent for a Card',
      badge: 'Your Turn',
      imageSrc: '/guide/step2-call-opponent.png',
      imageCaption: 'CHOOSE CARD panel: pick a glowing Major or Minor suite, tap a rank glyph, tap a player in PLAYERS, and press CALL (or Enter on laptop).',
      speechText:
        'Section 2: Asking an Opponent for a Card. On your turn, open the Choose Card panel, pick any uncompleted suite where you already hold at least one card, pick a missing rank glyph, tap an opponent in Players, and tap Call or press Enter on a laptop. When the call succeeds, the asked card flies upward with a green glow and you keep your turn. On a miss, the card shakes in red and the turn passes to that opponent.',
      paragraphs: [
        'You may only call a card from an open (unclaimed) set if you already hold at least 1 card in that set, and you cannot ask for a card you already hold.',
        'In CHOOSE CARD: tap a Major or Minor suite (it grows with a golden glow) → tap a missing rank glyph → tap an opponent in PLAYERS → tap CALL (or press Enter on laptop; Esc clears your selection).',
        'If they have the card, it animates upward as Collected and you keep asking. If not, it shakes red and the turn passes to that opponent.',
      ],
    },
    {
      id: 'team-collect',
      title: '3. Collecting a Set with Teammates',
      badge: 'Collection Call',
      imageSrc: '/guide/step3-team-collect.png',
      imageCaption: 'Open Table Collection: your cards lay on the table and targets lock to teammates.',
      speechText:
        'Section 3: Collecting a Set with Teammates. You can collect from your own team at any point once you believe the remaining cards of a set are with your teammates — whether you already collected several cards from opponents, or only need a single remaining card. When you ask a teammate, your cards from that set are placed face up on the table, and target selection locks to teammates only. Collecting all 6 cards wins the set and launches team-colored confetti.',
      paragraphs: [
        'Own-team collection can happen at any time once you believe the remaining cards of that set are held by your teammates — even when you only need a single remaining card.',
        'When you ask a teammate, your cards in that set are laid face-up in the Open Table Collection area, and target selection locks to teammates until the set finishes.',
        'Collecting all 6 cards awards +10 points (Major) or +5 points (Minor), fires team-colored confetti (Gold or Cobalt), plays a fanfare, and lights up that suite on the SCORE BOARD.',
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
      title: '5. Scoring, Awards, Rematch & Leaderboard',
      badge: 'Winning',
      imageSrc: '/guide/step5-scoreboard.png',
      imageCaption: 'Team Gold & Team Cobalt Score Board with glowing claimed suites, 1-click Rematch, and Lobby Leaderboard.',
      speechText:
        'Section 5: Scoring, Awards, Rematch, and Leaderboard. Each Major set won earns 10 points, and each Minor set won earns 5 points, for a total of 60 points. Total points decide the winner, and 30 to 30 is a tie. At the end of the match, hosts can tap Rematch to keep teams or shuffle teams immediately without going back to the lobby. Finished online matches automatically appear in the Lobby Leaderboard with Rankings and Recent Matches.',
      paragraphs: [
        'Weighted Points: Each Major set earns 10 points (40 total) and each Minor set earns 5 points (20 total) — 60 points total.',
        'Dual End-of-Match Announcements: Shows both "Maximum points gathered" (decides the winner; 30–30 is a draw) and "Maximum suites collected" (out of 8). Team Gold or Team Cobalt confetti bursts for the winner.',
        '1-Click Rematch: Hosts can start an immediate Rematch (Keep Teams or Shuffle Teams) straight from the end-game panel.',
        'Leaderboard: Open 🏆 Leaderboard from the Online Lobby to view player Rankings (Wins, Losses, Draws, Win %, Suites, Points) and Recent Matches.',
      ],
    },
    {
      id: 'online-rooms',
      title: '6. Online Rooms, Teams, AI Fill & Voice Chat',
      badge: 'Online Guide',
      imageSrc: '/guide/step6-lobby-rooms.png',
      imageCaption: 'Create Public or Private rooms, invite friends, pick teams, fill empty seats with AI, and control Voice Chat & SFX volume.',
      speechText:
        'Section 6: Online Rooms, Teams, AI Fill, and Voice Chat. In the Online Lobby, create a 6-player or 8-player room. Choose Public or Private with a 6-character Room Code or direct Friend Invite. Inside the Waiting Room, choose Team Gold or Team Cobalt, and hosts can fill empty seats with AI. During the game, Hosts get separate My Controls and Host Controls sections with Mute All, SFX toggle, SFX Volume slider, Pause AI, and AI speed. Non-hosts get a single compact Controls box.',
      paragraphs: [
        'Create & Invite: Choose 6 or 8 players and pick Public or Private (join by Room Code or direct Friend Invite).',
        'Pick Teams & AI Fill: Join Team Gold or Team Cobalt in the Waiting Room. Hosts can click "Fill Empty Seats with AI" anytime.',
        'Host vs. Non-Host CONTROLS: Hosts get separate "My Controls" (Voice, On Phone, Lobby, Leave Game) and "Host Controls" (Mute All, SFX toggle + Volume slider, Pause/Resume AI, AI speed). Non-hosts get one compact box.',
        'Voice Chat: Talk live in both the Waiting Room and Game Table; mute/unmute individually or globally anytime.',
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
      imageSrc: '/guide/step8-controls-helpers.png',
      speechText:
        'Section 8: Pro Strategy and Legal Clues. First, giving a legal clue: whenever you hold cards in a suit your teammate is collecting from opponents without knowing you have cards in it, intentionally make a wrong call in that suit against an opponent so your teammate legally gets the clue. Second, avoid careless calls on opponents at a critical stage of collecting a set with your teammate. Third, beware of opening too many suits at once, which strains every player’s memory.',
      paragraphs: [
        'Giving a Legal Clue: If you hold card(s) in a suit your teammate is collecting from opponents without knowing you have them, make a wrong call in that suit against an opponent — your teammate legally receives the clue without a word spoken.',
        'Caution on Unnecessary Calls: Avoid careless calls on an opponent who is at a critical stage of collecting a set with your teammate.',
        'Too Many Open Suits: Juggling too many suits strains everyone’s memory — use it carefully or turn it into an advantage if you track cards well.',
      ],
    },
    {
      id: 'offline-local',
      title: '9. No-Internet & Local Wi-Fi Gaming',
      badge: 'Offline & LAN',
      imageSrc: '/guide/step9-themes-fun.png',
      speechText:
        'Section 9: No-Internet and Local Wi-Fi Gaming. Install literature.salmaali.in once while online so offline modes work anytime. Play solo versus AI or Pass and Play on a single phone — now upgraded with the exact same Royal Deck artwork, responsive 3-column laptop layout, reaction animations, SFX volume slider, and instant rematch. For local multiplayer without internet, connect devices to the same Wi-Fi or hotspot and use Local Wi-Fi Option 1 QR pairing or Option 2 laptop local server.',
      paragraphs: [
        'Install Once for Offline Use: Open literature.salmaali.in once while online and tap Install (or Add to Home Screen).',
        'Upgraded Offline Modes: Both "Play vs AI" and "Pass & Play" now share the Royal Deck cards, 3-column laptop layout, animated reactions, SFX volume slider, wake lock, and 1-click Rematch.',
        'Local Wi-Fi Option 1 (Phone-to-Phone QR / Code): Connect all devices to the same Wi-Fi or hotspot and pair with Offer/Answer QR codes — no server needed.',
        'Local Wi-Fi Option 2 (Laptop Local Server): Run "npm run local-host" on the host laptop and have players open the printed local link and enter the 6-digit Room Code.',
      ],
    },
    {
      id: 'new-features',
      title: '10. New Layout, Animated Reactions & Shortcuts',
      badge: 'What’s New',
      imageSrc: '/guide/step10-offline-leaderboard.png',
      speechText:
        'Section 10: New Layout, Animated Reactions, and Shortcuts. On laptop and wide screens, the table automatically expands into a full-width 3-column view to avoid scrolling: Literature Table, Score Board, and Quick Reactions on the left; Your Hand, Choose Card, and Controls in the center; Players and Live Move Feed on the right. Resize narrower or open on a phone and it automatically switches to the 6-section mobile stack. Quick Reactions now float directly on screen with custom sounds: clapping hands for Nice steal, blazing fire for Great call, tilting question marks for Thinking, sad-to-laughing for Unlucky, a dart hitting bullseye for Sharp memory, and a glittering trophy for GG. During the final 5 seconds of a turn, the table border pulses red with a soft warning tick.',
      paragraphs: [
        'Dynamic Responsive Layout: On laptop/wide screens (≥ 1024px), the board fills the screen in 3 columns (Left: Literature Table, SCORE BOARD, Quick Reactions · Center: Your Hand, CHOOSE CARD, CONTROLS · Right: PLAYERS, Spectators, Live Move Feed) to avoid scrolling. Shrink the window or play on mobile and it snaps cleanly to the 6-section mobile stack.',
        'Frameless Animated Quick Reactions + Sound: 👏 Nice steal! (side-profile clapping hands + applause) · 🔥 Great call! (blazing flame + crackle) · 🤔 Thinking... (floating ? marks + curious chime) · 😅 Unlucky! (sad → laughing flip + womp-womp/laugh) · 🎯 Sharp memory! (flying dart + bullseye chime) · 🏆 GG! (glittering trophy + fanfare).',
        'Smart Table Quality-of-Life: Last Call mini-banner inside the Literature Table between turns · Crimson border pulse + soft tick in the final 5 seconds · Mobile screen Wake Lock · Laptop shortcuts (Enter to Call, Esc to clear) · 0–100% SFX Volume slider.',
      ],
    },
  ],
  ta: [
    {
      id: 'overview',
      title: '1. நோக்கம் & 48-சீட்டு ராயல் தொகுப்பு',
      badge: 'அடிப்படை',
      imageSrc: '/guide/step1-hand.png',
      imageCaption: 'உங்கள் சீட்டுகள் மேலே மேஜர் (சிவப்பு, 10 புள்ளிகள்) மற்றும் கீழே மைனர் (நீலம், 5 புள்ளிகள்) வரிசையில் ♥ ♠ ♦ ♣ என அடுக்கப்பட்டிருக்கும்.',
      speechText:
        'பகுதி ஒன்று: நோக்கம் மற்றும் நாற்பத்தெட்டு சீட்டு ராயல் தொகுப்பு. லிட்டரேச்சர் ஆறு வீரர்கள் மூன்றுக்கு மூன்று அல்லது எட்டு வீரர்கள் நான்குக்கு நான்கு அணிகளாக விளையாடும் குழு வியூக விளையாட்டு. நான்கு எட்டு சீட்டுகளும் நீக்கப்பட்டு, மேஜர் பத்து புள்ளிகள் மற்றும் மைனர் ஐந்து புள்ளிகள் என அறுபது புள்ளிகளுக்குப் போட்டி நடைபெறும்.',
      paragraphs: [
        'லிட்டரேச்சர் 6 வீரர்கள் (3v3) அல்லது 8 வீரர்கள் (4v4) டீம் கோல்ட் மற்றும் டீம் கோபால்ட் அணிகளாகப் பிரிந்து விளையாடும் விளையாட்டு.',
        'நான்கு 8 சீட்டுகளும் நீக்கப்பட்டு, 48 ராயல் சீட்டுகள் 8 செட்டுகளாகப் பிரிக்கப்பட்டுள்ளன: மேஜர் (சிவப்பு — 9, 10, J, Q, K, A, தலா 10 புள்ளிகள்) மற்றும் மைனர் (நீலம் — 2, 3, 4, 5, 6, 7, தலா 5 புள்ளிகள்).',
        'உங்கள் சீட்டுகள் தானாகவே மேலே மேஜர் வரிசையிலும் கீழே மைனர் வரிசையிலும் அடுக்கப்படும்.',
      ],
    },
    {
      id: 'ask-opponent',
      title: '2. எதிரணி வீரரிடம் சீட்டு கேட்பது',
      badge: 'உங்கள் முறை',
      imageSrc: '/guide/step2-call-opponent.png',
      imageCaption: 'CHOOSE CARD பலகை: மேஜர்/மைனர் செட், இல்லாத எண், PLAYERS-இல் வீரர் தேர்வு செய்து CALL (அல்லது Enter) அழுத்தவும்.',
      speechText: 'பகுதி இரண்டு: எதிரணி வீரரிடம் சீட்டு கேட்பது. CHOOSE CARD பலகையில் செட், சீட்டு, வீரர் தேர்வு செய்து CALL அழுத்தவும் அல்லது லேப்டாப்பில் Enter அழுத்தவும்.',
      paragraphs: [
        'உங்களிடம் குறைந்தது 1 சீட்டாவது இருக்கும் திறந்த செட்டில் மட்டுமே சீட்டு கேட்க முடியும்.',
        'CHOOSE CARD-இல் செட் (ஒளிரும் சின்னம்) → இல்லாத எண் → PLAYERS-இல் எதிரணி வீரர் → CALL அழுத்தவும் (லேப்டாப்பில் Enter / Esc வசதி உள்ளது).',
        'சீட்டு கிடைத்தால் பச்சை ஒளியுடன் மேலே பறந்து சேரும்; இல்லையென்றால் சிவப்பில் அதிர்ந்து முறை எதிரணிக்குச் செல்லும்.',
      ],
    },
    {
      id: 'team-collect',
      title: '3. சொந்த அணியினருடன் செட் சேகரிப்பது',
      badge: 'அணி சேகரிப்பு',
      imageSrc: '/guide/step3-team-collect.png',
      imageCaption: 'திறந்த மேசை சேகரிப்பு: உங்கள் சீட்டுகள் மேசையில் வைக்கப்பட்டு, சொந்த அணி வீரர்கள் மட்டுமே தேர்வுக்குத் திறந்திருக்கும்.',
      speechText: 'பகுதி மூன்று: சொந்த அணியினருடன் செட் சேகரிப்பது. ஆறு சீட்டுகளும் சேகரித்தால் அணியின் நிறத்தில் கான்பெட்டி கொண்டாட்டத்துடன் புள்ளிகள் சேரும்.',
      paragraphs: [
        'மீதமுள்ள சீட்டுகள் சொந்த அணியினரிடம் இருப்பதாக நம்பும்போது எப்போது வேண்டுமானாலும் சேகரிக்கலாம்.',
        'அப்போது உங்கள் சீட்டுகள் மேசையில் திறந்து வைக்கப்படும்; சொந்த அணி வீரர்களை மட்டுமே தேர்ந்தெடுக்க முடியும்.',
        '6 சீட்டுகளும் சேகரித்தால் மேஜர் +10 / மைனர் +5 புள்ளிகள் கிடைத்து டீம் கோல்ட் அல்லது டீம் கோபால்ட் நிறத்தில் கான்பெட்டி வெடிக்கும்.',
      ],
    },
    {
      id: 'wrong-call',
      title: '4. தவறான அணி கால் அபராதம்',
      badge: 'கவனம்',
      imageSrc: '/guide/step4-wrong-call.png',
      imageCaption: 'தவறான கால் வெளிப்பாடு: மீதமுள்ள சீட்டுகளும் அவை யாரிடம் உள்ளன என்பதும் காட்டப்பட்டு செட் எதிரணிக்கு வழங்கப்படும்.',
      speechText: 'பகுதி நான்கு: தவறான அணி கால் அபராதம். தவறாகக் கேட்டால் முழு செட்டும் எதிரணிக்கு வழங்கப்படும்.',
      paragraphs: [
        'சொந்த அணி வீரரிடம் இல்லாத சீட்டைக் கேட்டால் சேகரிப்பு உடனே தோல்வியடையும்.',
        'மீதமுள்ள சீட்டுகளும் அவை உண்மையில் யாரிடம் உள்ளன என்பதும் காட்டப்படும்.',
        '"Close & Pass Turn" அழுத்தியதும் அந்த முழு செட்டும் எதிரணிக்குச் செல்லும்.',
      ],
    },
    {
      id: 'scoreboard',
      title: '5. மதிப்பெண்கள், மறுஆட்டம் & தரவரிசை',
      badge: 'வெற்றி',
      imageSrc: '/guide/step5-scoreboard.png',
      imageCaption: 'Team Gold / Cobalt மதிப்பெண் பலகை, ஒரே கிளிக் Rematch மற்றும் Lobby Leaderboard.',
      speechText: 'பகுதி ஐந்து: மதிப்பெண்கள், மறுஆட்டம் மற்றும் தரவரிசை. ஆட்டம் முடிந்ததும் ஹோஸ்ட் ஒரே கிளிக்கில் அதே அணிகள் அல்லது புதிய அணிகளுடன் மீண்டும் ஆடலாம்.',
      paragraphs: [
        'மேஜர் செட் = 10 புள்ளிகள் (40), மைனர் செட் = 5 புள்ளிகள் (20) — மொத்தம் 60 புள்ளிகள். 30–30 சமநிலை.',
        'ஆட்டம் முடிந்ததும் "Rematch (Keep Teams)" அல்லது "Rematch (Shuffle Teams)" மூலம் உடனே அடுத்த சுற்று தொடங்கலாம்.',
        'Online Lobby-இல் உள்ள 🏆 Leaderboard வழியாக வெற்றிகள், புள்ளிகள், வெற்றி சதவீதம் மற்றும் சமீபத்திய ஆட்டங்களைப் பார்க்கலாம்.',
      ],
    },
    {
      id: 'online-rooms',
      title: '6. ஆன்லைன் அறைகள், AI & வாய்ஸ் சாட்',
      badge: 'ஆன்லைன்',
      imageSrc: '/guide/step6-lobby-rooms.png',
      imageCaption: 'Public/Private அறைகள், அணி தேர்வு, AI நிரப்புதல், ஹோஸ்ட் கட்டுப்பாடுகள் மற்றும் SFX ஒலி அளவு.',
      speechText: 'பகுதி ஆறு: ஆன்லைன் அறைகள், AI நிரப்புதல் மற்றும் வாய்ஸ் சாட்.',
      paragraphs: [
        '6 அல்லது 8 வீரர்களுக்கு Public / Private (Room Code / நண்பர் அழைப்பு) அறையை உருவாக்கலாம்.',
        'ஹோஸ்ட்-க்கு தனித்தனியாக "My Controls" மற்றும் "Host Controls" (Mute All, SFX Volume slider, Pause AI, AI வேகம்) இருக்கும்.',
        'மற்ற வீரர்களுக்கு எளிமையான ஒரே CONTROLS பெட்டி இருக்கும்.',
      ],
    },
    {
      id: 'ethics',
      title: '7. விளையாட்டு நெறிமுறை & நேர்மையான ஆட்டம்',
      badge: 'நேர்மை',
      imageSrc: '/guide/step7-waiting-voice.png',
      imageCaption: 'வாய்ஸ் சாட்டை நேர்மையாகப் பயன்படுத்துங்கள் — உங்கள் சீட்டுகளை வெளியே வெளிப்படுத்தாதீர்கள்.',
      speechText: 'பகுதி ஏழு: விளையாட்டு நெறிமுறை மற்றும் நேர்மையான ஆட்டம்.',
      paragraphs: [
        'வாய்ஸ் சாட், மெசேஜ் அல்லது திரையைக் காட்டி உங்கள் சீட்டுகளை அணி வீரருக்கு ஒருபோதும் சொல்லாதீர்கள்.',
        'நினைவாற்றலும் கணிப்பும்தான் லிட்டரேச்சரின் உயிர்.',
      ],
    },
    {
      id: 'pro-tips',
      title: '8. நிபுணர் வியூகங்கள் & சட்டப்பூர்வ குறிப்புகள்',
      badge: 'வியூகம்',
      imageSrc: '/guide/step8-controls-helpers.png',
      speechText: 'பகுதி எட்டு: நிபுணர் வியூகங்கள் மற்றும் சட்டப்பூர்வ குறிப்புகள்.',
      paragraphs: [
        'சட்டப்பூர்வ குறிப்பு: அணி வீரருக்குத் தெரியாமல் உங்களிடம் அந்த செட்டின் சீட்டு இருந்தால், எதிரணியிடம் வேண்டுமென்றே தவறான கால் செய்து குறிப்பு தரலாம்.',
        'எதிரணி முக்கிய கட்டத்தில் செட் சேகரிக்கும்போது கவனக்குறைவான கால் செய்ய வேண்டாம்.',
        'ஒரே நேரத்தில் அதிக செட்டுகளைத் திறப்பது அனைவரின் நினைவாற்றலுக்கும் சவாலானது.',
      ],
    },
    {
      id: 'offline-local',
      title: '9. ஆஃப்லைன் & லோக்கல் Wi-Fi ஆட்டங்கள்',
      badge: 'ஆஃப்லைன்',
      imageSrc: '/guide/step9-themes-fun.png',
      speechText: 'பகுதி ஒன்பது: ஆஃப்லைன் மற்றும் லோக்கல் வைஃபை ஆட்டங்கள். இப்போது ஆஃப்லைன் ஆட்டமும் ராயல் சீட்டுகள் மற்றும் புதிய வடிவமைப்புடன் மேம்படுத்தப்பட்டுள்ளது.',
      paragraphs: [
        'ஆஃப்லைன் முறைகள் ("Play vs AI" & "Pass & Play") இப்போது அதே ராயல் சீட்டுகள், 3-வரிசை லேப்டாப் திரை, அனிமேஷன் எதிர்வினைகள், ஒலி அளவு கட்டுப்பாடு மற்றும் Rematch வசதியுடன் உள்ளன.',
        'லோக்கல் Wi-Fi Option 1 (QR / Code) மற்றும் Option 2 (Laptop Local Server) வழியாக இன்டர்நெட் இல்லாமலேயே நண்பர்களுடன் விளையாடலாம்.',
      ],
    },
    {
      id: 'new-features',
      title: '10. புதிய திரை அமைப்பு, அனிமேஷன் & குறுக்குவழிகள்',
      badge: 'புதியது',
      imageSrc: '/guide/step10-offline-leaderboard.png',
      speechText: 'பகுதி பத்து: புதிய திரை அமைப்பு, அனிமேஷன் எதிர்வினைகள் மற்றும் குறுக்குவழிகள்.',
      paragraphs: [
        'லேப்டாப்பில் 3-வரிசை முழுத் திரை (இடது: Literature Table, SCORE BOARD, Quick Reactions · நடு: Your Hand, CHOOSE CARD, CONTROLS · வலது: PLAYERS, Live Move Feed) — ஸ்க்ரோல் தேவையில்லை. மொபைலில் தானாக 6-பகுதி வரிசையாக மாறும்.',
        'பெட்டி இல்லாத நேரடி அனிமேஷன் + ஒலி: 👏 Nice steal! (கைதட்டல்) · 🔥 Great call! (எரியும் தீ) · 🤔 Thinking... (கேள்விக்குறி) · 😅 Unlucky! (சோகம் → சிரிப்பு) · 🎯 Sharp memory! (அம்பு இலக்கு) · 🏆 GG! (மின்னும் கோப்பை).',
        'கூடுதல் வசதிகள்: Last Call சிறு பலகை · கடைசி 5 வினாடிகளில் சிவப்பு ஒளி + டிக் ஒலி · மொபைல் திரை அணைந்துவிடாமல் தடுப்பு (Wake Lock) · Enter / Esc குறுக்குவழிகள் · 0–100% SFX ஒலி அளவு.',
      ],
    },
  ],
  ml: [
    {
      id: 'overview',
      title: '1. ലക്ഷ്യം & 48-കാർഡ് റോയൽ ഡെക്ക്',
      badge: 'അടിസ്ഥാനം',
      imageSrc: '/guide/step1-hand.png',
      imageCaption: 'കയ്യിലെ കാർഡുകൾ മുകളിൽ മേജർ (ചുവപ്പ്, 10 പോയിന്റ്) താഴെ മൈനർ (നീല, 5 പോയിന്റ്) ക്രമത്തിൽ ♥ ♠ ♦ ♣ ആയി അടുക്കിയിരിക്കുന്നു.',
      speechText:
        'ഭാഗം ഒന്ന്: ലക്ഷ്യവും നാൽപ്പത്തിയെട്ട് കാർഡ് റോയൽ ഡെക്കും. ലിറ്ററേച്ചർ ആറ് അല്ലെങ്കിൽ എട്ട് കളിക്കാർ ടീം ഗോൾഡ്, ടീം കൊബാൾട്ട് ആയി കളിക്കുന്ന ടീം സ്ട്രാറ്റജി ഗെയിമാണ്.',
      paragraphs: [
        '6 കളിക്കാർ (3v3) അല്ലെങ്കിൽ 8 കളിക്കാർ (4v4) ടീം ഗോൾഡ്, ടീം കൊബാൾട്ട് ആയി കളിക്കുന്നു.',
        'നാല് 8 കാർഡുകളും നീക്കി 48 റോയൽ കാർഡുകൾ 8 സെറ്റുകളായി തിരിച്ചിരിക്കുന്നു: മേജർ (ചുവപ്പ് — 10 പോയിന്റ്) & മൈനർ (നീല — 5 പോയിന്റ്).',
        'നിങ്ങളുടെ കാർഡുകൾ മുകളിൽ മേജർ വരിയിലും താഴെ മൈനർ വരിയിലും സ്വയമേവ അടുക്കി കാണിക്കും.',
      ],
    },
    {
      id: 'ask-opponent',
      title: '2. എതിരാളിയോട് കാർഡ് ചോദിക്കൽ',
      badge: 'നിങ്ങളുടെ ഊഴം',
      imageSrc: '/guide/step2-call-opponent.png',
      imageCaption: 'CHOOSE CARD പാനലിൽ സ്യൂട്ട്, റാങ്ക്, PLAYERS-ൽ കളിക്കാരൻ എന്നിവ തിരഞ്ഞെടുത്ത് CALL (അല്ലെങ്കിൽ Enter) അമർത്തുക.',
      speechText: 'ഭാഗം രണ്ട്: എതിരാളിയോട് കാർഡ് ചോദിക്കൽ. ലാപ്ടോപ്പിൽ Enter അമർത്തി കോൾ ചെയ്യാം.',
      paragraphs: [
        'നിങ്ങളുടെ കയ്യിൽ കുറഞ്ഞത് 1 കാർഡെങ്കിലും ഉള്ള തുറന്ന സെറ്റിൽ മാത്രമേ ചോദിക്കാൻ കഴിയൂ.',
        'CHOOSE CARD → സ്യൂട്ട് (തിളങ്ങുന്ന ചിഹ്നം) → റാങ്ക് → PLAYERS-ൽ എതിരാളി → CALL (ലാപ്ടോപ്പിൽ Enter / Esc).',
        'കാർഡ് ലഭിച്ചാൽ പച്ച തിളക്കത്തോടെ മുകളിലേക്ക് ഉയരും; ഇല്ലെങ്കിൽ ചുവപ്പിൽ വിറച്ച് ഊഴം എതിരാളിക്ക് പോകും.',
      ],
    },
    {
      id: 'team-collect',
      title: '3. ടീമംഗങ്ങളോടൊപ്പം സെറ്റ് ശേഖരിക്കൽ',
      badge: 'ടീം ശേഖരണം',
      imageSrc: '/guide/step3-team-collect.png',
      imageCaption: 'ഓപ്പൺ ടേബിൾ ശേഖരണം: കാർഡുകൾ മേശപ്പുറത്ത് തുറന്നുവയ്ക്കും, ടീമംഗങ്ങളെ മാത്രം തിരഞ്ഞെടുക്കാം.',
      speechText: 'ഭാഗം മൂന്ന്: ടീമംഗങ്ങളോടൊപ്പം സെറ്റ് ശേഖരിക്കൽ.',
      paragraphs: [
        'ബാക്കി കാർഡുകൾ ടീമിലാണെന്ന് ഉറപ്പുണ്ടെങ്കിൽ എപ്പോൾ വേണമെങ്കിലും സ്വന്തം ടീമിൽ നിന്ന് ശേഖരിക്കാം.',
        '6 കാർഡുകളും നേടിയാൽ മേജറിന് +10 / മൈനറിന് +5 പോയിന്റും ടീം നിറത്തിലുള്ള കൺഫെറ്റിയും ലഭിക്കും.',
      ],
    },
    {
      id: 'wrong-call',
      title: '4. തെറ്റായ ടീം കോൾ പിഴ',
      badge: 'ശ്രദ്ധിക്കുക',
      imageSrc: '/guide/step4-wrong-call.png',
      imageCaption: 'തെറ്റായ കോൾ വെളിപ്പെടുത്തൽ: ബാക്കി കാർഡുകളുടെ ഉടമകളെ കാണിച്ച് സെറ്റ് എതിരാളികൾക്ക് നൽകും.',
      speechText: 'ഭാഗം നാല്: തെറ്റായ ടീം കോൾ പിഴ.',
      paragraphs: [
        'ടീമംഗത്തിന്റെ കയ്യിലില്ലാത്ത കാർഡ് ചോദിച്ചാൽ ശേഖരണം ഉടൻ പരാജയപ്പെടും.',
        'ബാക്കിയുള്ള കാർഡുകളും ഉടമകളും വെളിപ്പെടുത്തി ആ സെറ്റ് എതിർ ടീമിന് നൽകും.',
      ],
    },
    {
      id: 'scoreboard',
      title: '5. പോയിന്റുകൾ, റീമാച്ച് & ലീഡർബോർഡ്',
      badge: 'വിജയം',
      imageSrc: '/guide/step5-scoreboard.png',
      imageCaption: 'Team Gold / Cobalt സ്കോർബോർഡ്, 1-ക്ലിക്ക് Rematch, Lobby Leaderboard.',
      speechText: 'ഭാഗം അഞ്ച്: പോയിന്റുകൾ, റീമാച്ച്, ലീഡർബോർഡ്.',
      paragraphs: [
        'മേജർ = 10 പോയിന്റ് (40), മൈനർ = 5 പോയിന്റ് (20) — ആകെ 60. 30–30 സമനില.',
        'കളി കഴിഞ്ഞാൽ ഹോസ്റ്റിന് "Rematch (Keep Teams)" അല്ലെങ്കിൽ "Rematch (Shuffle Teams)" വഴി ഉടൻ വീണ്ടും തുടങ്ങാം.',
        'Online Lobby-യിലെ 🏆 Leaderboard വഴി റാങ്കിംഗും സമീപകാല കളികളും കാണാം.',
      ],
    },
    {
      id: 'online-rooms',
      title: '6. ഓൺലൈൻ റൂമുകൾ, AI & വോയ്സ് ചാറ്റ്',
      badge: 'ഓൺലൈൻ',
      imageSrc: '/guide/step6-lobby-rooms.png',
      imageCaption: 'Public/Private റൂം, ടീം തിരഞ്ഞെടുക്കൽ, AI ഫിൽ, ഹോസ്റ്റ് കൺട്രോൾ & SFX ശബ്ദ അളവ്.',
      speechText: 'ഭാഗം ആറ്: ഓൺലൈൻ റൂമുകൾ, AI ഫിൽ, വോയ്സ് ചാറ്റ്.',
      paragraphs: [
        '6 അല്ലെങ്കിൽ 8 കളിക്കാർക്കായി Public / Private റൂം ഉണ്ടാക്കാം.',
        'ഹോസ്റ്റിന് "My Controls", "Host Controls" (Mute All, SFX Volume slider, Pause AI, AI സ്പീഡ്) എന്നീ രണ്ട് ബോക്സുകൾ ലഭിക്കും.',
        'മറ്റു കളിക്കാർക്ക് ഒറ്റ compact CONTROLS ബോക്സ്.',
      ],
    },
    {
      id: 'ethics',
      title: '7. ഗെയിം എത്തിക്സ് & സത്യസന്ധമായ കളി',
      badge: 'സത്യസന്ധത',
      imageSrc: '/guide/step7-waiting-voice.png',
      imageCaption: 'വോയ്സ് ചാറ്റ് സത്യസന്ധമായി ഉപയോഗിക്കുക — കാർഡുകൾ പുറത്ത് വെളിപ്പെടുത്തരുത്.',
      speechText: 'ഭാഗം ഏഴ്: ഗെയിം എത്തിക്സും സത്യസന്ധമായ കളിയും.',
      paragraphs: [
        'വോയ്സ് ചാറ്റിലൂടെയോ മെസ്സേജിലൂടെയോ സ്ക്രീൻ കാണിച്ചോ കാർഡുകൾ പറഞ്ഞു കൊടുക്കരുത്.',
        'ഓർമ്മശക്തിയും നിരീക്ഷണവുമാണ് ലിറ്ററേച്ചറിന്റെ രസം.',
      ],
    },
    {
      id: 'pro-tips',
      title: '8. പ്രോ തന്ത്രങ്ങളും നിയമപരമായ സൂചനകളും',
      badge: 'പ്രോ ടിപ്പുകൾ',
      imageSrc: '/guide/step8-controls-helpers.png',
      speechText: 'ഭാഗം എട്ട്: പ്രോ തന്ത്രങ്ങളും നിയമപരമായ സൂചനകളും.',
      paragraphs: [
        'നിയമപരമായ സൂചന: ടീമംഗത്തിന് അറിയാതെ നിങ്ങളുടെ കയ്യിൽ ആ സ്യൂട്ടിൽ കാർഡ് ഉണ്ടെങ്കിൽ, എതിരാളിയോട് മനഃപൂർവ്വം തെറ്റായ കോൾ ചെയ്ത് സൂചന നൽകാം.',
        'നിർണ്ണായക ഘട്ടത്തിലുള്ള എതിരാളിയോട് അശ്രദ്ധമായി കോൾ ചെയ്യരുത്.',
      ],
    },
    {
      id: 'offline-local',
      title: '9. ഓഫ്‌ലൈൻ & ലോക്കൽ Wi-Fi ഗെയിമിംഗ്',
      badge: 'ഓഫ്‌ലൈൻ',
      imageSrc: '/guide/step9-themes-fun.png',
      speechText: 'ഭാഗം ഒൻപത്: ഓഫ്‌ലൈൻ & ലോക്കൽ വൈഫൈ ഗെയിമിംഗ്.',
      paragraphs: [
        '"Play vs AI", "Pass & Play" മോഡുകളിലും ഇപ്പോൾ റോയൽ കാർഡുകൾ, 3-കോളം ലാപ്‌ടോപ്പ് ലേഔട്ട്, അനിമേറ്റഡ് പ്രതികരണങ്ങൾ, Rematch എന്നിവ ലഭ്യമാണ്.',
        'ഇന്റർനെറ്റില്ലാതെ ലോക്കൽ Wi-Fi Option 1 (QR / Code) അല്ലെങ്കിൽ Option 2 (Laptop Local Server) ഉപയോഗിച്ച് കളിക്കാം.',
      ],
    },
    {
      id: 'new-features',
      title: '10. പുതിയ ലേഔട്ട്, അനിമേഷൻ & ഷോർട്ട്കട്ടുകൾ',
      badge: 'പുതിയത്',
      imageSrc: '/guide/step10-offline-leaderboard.png',
      speechText: 'ഭാഗം പത്ത്: പുതിയ ലേഔട്ട്, അനിമേറ്റഡ് പ്രതികരണങ്ങൾ, ഷോർട്ട്കട്ടുകൾ.',
      paragraphs: [
        'ലാപ്‌ടോപ്പിൽ സ്ക്രോൾ കുറയ്ക്കുന്ന 3-കോളം ഫുൾ-സ്ക്രീൻ ലേഔട്ട് (ഇടത്: Literature Table, SCORE BOARD, Quick Reactions · നടു: Your Hand, CHOOSE CARD, CONTROLS · വലത്: PLAYERS, Live Move Feed). മൊബൈലിൽ 6-ഭാഗം സ്റ്റാക്ക്.',
        'ബോക്സ് ഇല്ലാത്ത അനിമേറ്റഡ് പ്രതികരണങ്ങൾ + ശബ്ദം: 👏 Nice steal! (കയ്യടി) · 🔥 Great call! (തീ) · 🤔 Thinking... · 😅 Unlucky! (സങ്കടം → ചിരി) · 🎯 Sharp memory! · 🏆 GG! (തിളങ്ങുന്ന ട്രോഫി).',
        'Last Call മിനി-ബാനർ · അവസാന 5 സെക്കൻഡിൽ ചുവപ്പ് തിളക്കം + ടിക്ക് ശബ്ദം · മൊബൈൽ Wake Lock · Enter / Esc ഷോർട്ട്കട്ടുകൾ · 0–100% SFX ശബ്ദ അളവ്.',
      ],
    },
  ],
};

const UI_TEXT: Record<GuideLang, {
  heading: string;
  subtitle: string;
  close: string;
  readAloud: string;
  resume: string;
  pause: string;
  stop: string;
  speed: string;
  slow: string;
  normal: string;
  fast: string;
  listen: string;
  v1Title: string;
  v1Sub: string;
  v2Title: string;
  v2Sub: string;
  desktopNoteTitle: string;
  desktopNoteBody: string;
}> = {
  en: {
    heading: 'How to Play Literature',
    subtitle: 'Rules, Scoring (10 / 5 pts), Royal Deck, Reactions, Online, Offline & Leaderboard',
    close: 'Close ✕',
    readAloud: '🔊 Listen to Full Guide',
    resume: '▶ Resume Audio',
    pause: '⏸ Pause Audio',
    stop: '⏹ Stop',
    speed: 'Speed:',
    slow: '0.85x (Slow)',
    normal: '1.0x (Normal)',
    fast: '1.25x (Fast)',
    listen: '🔊 Jump Here',
    v1Title: 'Video 1: Rules & Scoring',
    v1Sub: 'Narrated Walkthrough',
    v2Title: 'Video 2: Online Rooms, Ethics & Pro Tips',
    v2Sub: 'Narrated Strategy Guide',
    desktopNoteTitle: 'Display Note — Computer View',
    desktopNoteBody: 'This guide uses the wide computer screen layout, recommended for the best experience. Playing on a phone? Every exact same button and section is right there — simply stacked vertically for mobile.',
  },
  ta: {
    heading: 'லிட்டரேச்சர் விளையாடுவது எப்படி',
    subtitle: 'விதிகள், மதிப்பெண்கள் (10 / 5), ராயல் சீட்டுகள், ஆன்லைன், ஆஃப்லைன் & தரவரிசை',
    close: 'மூடு ✕',
    readAloud: '🔊 முழு வழிகாட்டியையும் கேளுங்கள்',
    resume: '▶ தொடரவும்',
    pause: '⏸ இடைநிறுத்து',
    stop: '⏹ நிறுத்து',
    speed: 'வேகம்:',
    slow: '0.85x (மெதுவாக)',
    normal: '1.0x (இயல்பு)',
    fast: '1.25x (வேகமாக)',
    listen: '🔊 இங்கிருந்து கேளுங்கள்',
    v1Title: 'வீடியோ 1: விதிகள் & மதிப்பெண்கள் (தமிழ்)',
    v1Sub: 'தமிழ் குரல் வழிகாட்டி',
    v2Title: 'வீடியோ 2: ஆன்லைன் அறைகள், நேர்மை & வியூகங்கள் (தமிழ்)',
    v2Sub: 'தமிழ் வியூக வழிகாட்டி',
    desktopNoteTitle: 'திரை குறிப்பு — கணினி அமைப்பு',
    desktopNoteBody: 'சிறந்த அனுபவத்திற்காக இந்த வழிகாட்டி கணினியின் அகன்ற திரையைப் பயன்படுத்துகிறது. மொபைலில் விளையாடுகிறீர்களா? அதே பொத்தான்களும் பகுதிகளும் உங்கள் திரையில் வரிசையாக அடுக்கப்பட்டிருக்கும்.',
  },
  ml: {
    heading: 'ലിറ്ററേച്ചർ കളിക്കുന്നത് എങ്ങനെ',
    subtitle: 'നിയമങ്ങൾ, പോയിന്റുകൾ (10 / 5), റോയൽ ഡെക്ക്, ഓൺലൈൻ, ഓഫ്‌ലൈൻ & ലീഡർബോർഡ്',
    close: 'അടയ്ക്കുക ✕',
    readAloud: '🔊 മുഴുവൻ ഗൈഡും കേൾക്കുക',
    resume: '▶ തുടരുക',
    pause: '⏸ താൽക്കാലികമായി നിർത്തുക',
    stop: '⏹ നിർത്തുക',
    speed: 'വേഗത:',
    slow: '0.85x (പതുക്കെ)',
    normal: '1.0x (സാധാരണ)',
    fast: '1.25x (വേഗത്തിൽ)',
    listen: '🔊 ഇവിടെ നിന്ന് കേൾക്കുക',
    v1Title: 'വീഡിയോ 1: നിയമങ്ങളും പോയിന്റുകളും (മലയാളം)',
    v1Sub: 'മലയാളം ശബ്ദ വിവരണം',
    v2Title: 'വീഡിയോ 2: ഓൺലൈൻ റൂമുകൾ, എത്തിക്സ് & പ്രോ ടിപ്പുകൾ (മലയാളം)',
    v2Sub: 'മലയാളം തന്ത്ര ഗൈഡ്',
    desktopNoteTitle: 'ഡിസ്‌പ്ലേ കുറിപ്പ് — കമ്പ്യൂട്ടർ വ്യൂ',
    desktopNoteBody: 'മികച്ച അനുഭവത്തിനായി ഈ ഗൈഡിൽ കമ്പ്യൂട്ടറിലെ വൈഡ് സ്ക്രീൻ ലേഔട്ടാണ് കാണിക്കുന്നത്. മൊബൈലിലാണോ കളിക്കുന്നത്? ഇതേ ബട്ടണുകളും ഭാഗങ്ങളും ഒന്നിന് താഴെ ഒന്നായി ക്രമീകരിച്ചിട്ടുണ്ട്.',
  },
};

interface HowToPlayModalProps {
  onClose: () => void;
}

function formatTime(sec: number): string {
  if (!Number.isFinite(sec) || sec < 0) return '0:00';
  const m = Math.floor(sec / 60);
  const s = Math.floor(sec % 60);
  return `${m}:${s < 10 ? '0' : ''}${s}`;
}

export function HowToPlayModal({ onClose }: HowToPlayModalProps) {
  const [lang, setLang] = useState<GuideLang>(() => getUserPreferences().guideLang);
  const [isPlaying, setIsPlaying] = useState(false);
  const [isPaused, setIsPaused] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [activeIdx, setActiveIdx] = useState<number | null>(null);
  const [rate, setRate] = useState(1);
  const [useFallbackTts, setUseFallbackTts] = useState(false);
  const [missingImgs, setMissingImgs] = useState<Record<string, boolean>>({});
  const [missingVideos, setMissingVideos] = useState<Record<string, boolean>>({});
  const audioRef = useRef(null as HTMLAudioElement | null);
  const playingRef = useRef(false);
  const sectionRefs = useRef({} as Record<string, HTMLDivElement | null>);

  const speechSupported = typeof window !== 'undefined' && 'speechSynthesis' in window;
  const sections = GUIDE_SECTIONS_BY_LANG[lang];
  const sectionStarts = SECTION_START_TIMES[lang];
  const ui = UI_TEXT[lang];
  const audioSrc = `/guide/guide-${lang}.mp3`;

  const stopAudio = () => {
    playingRef.current = false;
    if (audioRef.current) {
      audioRef.current.pause();
      audioRef.current.currentTime = 0;
    }
    if (speechSupported) window.speechSynthesis.cancel();
    setIsPlaying(false);
    setIsPaused(false);
    setCurrentTime(0);
    setActiveIdx(null);
  };

  useEffect(() => {
    return () => {
      playingRef.current = false;
      if (audioRef.current) audioRef.current.pause();
      if (speechSupported) window.speechSynthesis.cancel();
    };
  }, [speechSupported]);

  const handleLangChange = (nextLang: GuideLang) => {
    if (nextLang === lang) return;
    stopAudio();
    setUseFallbackTts(false);
    setMissingVideos({});
    setLang(nextLang);
  };

  const speakFallbackFrom = (startIndex: number, customRate = rate, targetLang: GuideLang = lang) => {
    if (!speechSupported) return;
    window.speechSynthesis.cancel();
    playingRef.current = true;
    setIsPlaying(true);
    setIsPaused(false);

    const list = GUIDE_SECTIONS_BY_LANG[targetLang];
    const voices = window.speechSynthesis.getVoices();
    const langPrefix = targetLang === 'ta' ? 'ta' : targetLang === 'ml' ? 'ml' : 'en';
    const preferredVoice = voices.find((v) => v.lang.toLowerCase().startsWith(langPrefix));

    const playNext = (idx: number) => {
      if (!playingRef.current || idx >= list.length) {
        stopAudio();
        return;
      }
      setActiveIdx(idx);
      const sec = list[idx];
      sectionRefs.current[sec.id]?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });

      const utter = new SpeechSynthesisUtterance(sec.speechText);
      utter.lang = targetLang === 'ta' ? 'ta-IN' : targetLang === 'ml' ? 'ml-IN' : 'en-US';
      if (preferredVoice) utter.voice = preferredVoice;
      utter.rate = customRate;
      utter.onend = () => {
        if (playingRef.current) playNext(idx + 1);
      };
      utter.onerror = () => stopAudio();
      window.speechSynthesis.speak(utter);
    };

    playNext(startIndex);
  };

  const togglePlayPause = () => {
    if (useFallbackTts) {
      if (!speechSupported) return;
      if (!isPlaying) speakFallbackFrom(0);
      else if (isPaused) {
        window.speechSynthesis.resume();
        setIsPaused(false);
      } else {
        window.speechSynthesis.pause();
        setIsPaused(true);
      }
      return;
    }

    const el = audioRef.current;
    if (!el) return;
    if (!isPlaying || isPaused) {
      el.playbackRate = rate;
      el.play()
        .then(() => {
          setIsPlaying(true);
          setIsPaused(false);
        })
        .catch(() => {
          setUseFallbackTts(true);
          speakFallbackFrom(0);
        });
    } else {
      el.pause();
      setIsPaused(true);
    }
  };

  const jumpToSection = (idx: number) => {
    // If jumping to Section 10 before new MP3s are recorded, speak it live via browser TTS
    if (idx >= 9 && (!duration || sectionStarts[idx] >= duration)) {
      speakFallbackFrom(idx, rate, lang);
      return;
    }
    if (useFallbackTts) {
      speakFallbackFrom(idx, rate, lang);
      return;
    }
    const el = audioRef.current;
    if (!el) return;
    const targetTime = sectionStarts[idx] ?? 0;
    const seekAndPlay = () => {
      el.currentTime = targetTime;
      setCurrentTime(targetTime);
      el.playbackRate = rate;
      el.play()
        .then(() => {
          setIsPlaying(true);
          setIsPaused(false);
          setActiveIdx(idx);
        })
        .catch(() => {
          setUseFallbackTts(true);
          speakFallbackFrom(idx, rate, lang);
        });
    };

    if (el.readyState >= 1) {
      seekAndPlay();
    } else {
      el.addEventListener('loadedmetadata', seekAndPlay, { once: true });
      el.load();
    }
  };

  const handleClose = () => {
    stopAudio();
    onClose();
  };

  const video1Src =
    lang === 'ta'
      ? '/guide/how-to-play-ta.mp4'
      : lang === 'ml'
        ? '/guide/how-to-play-ml.mp4'
        : '/guide/how-to-play.mp4';
  const video2Src =
    lang === 'ta'
      ? '/guide/how-to-play-pro-ta.mp4'
      : lang === 'ml'
        ? '/guide/how-to-play-pro-ml.mp4'
        : '/guide/how-to-play-pro.mp4';

  return (
    <div className="fixed inset-0 z-50 bg-slate-950/85 backdrop-blur-sm flex items-center justify-center p-3 sm:p-5">
      <div className="w-full max-w-3xl max-h-[90vh] bg-slate-900 border border-slate-700 rounded-3xl shadow-2xl flex flex-col overflow-hidden">
        <audio
          key={audioSrc}
          ref={audioRef}
          src={audioSrc}
          preload="metadata"
          onLoadedMetadata={(e) => setDuration(e.currentTarget.duration || 0)}
          onTimeUpdate={(e) => {
            const ct = e.currentTarget.currentTime;
            setCurrentTime(ct);
            let matchedIdx = 0;
            for (let i = 0; i < sectionStarts.length; i++) {
              if (ct + 0.25 >= sectionStarts[i]) matchedIdx = i;
            }
            setActiveIdx(matchedIdx);
          }}
          onEnded={stopAudio}
          onError={() => setUseFallbackTts(true)}
        />

        <div className="p-4 sm:p-5 border-b border-slate-800 space-y-3 bg-slate-900/95">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="text-lg sm:text-xl font-extrabold text-amber-300">{ui.heading}</h2>
              <p className="text-xs text-slate-400">{ui.subtitle}</p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <div className="inline-flex items-center bg-slate-800 border border-slate-700 rounded-full p-0.5">
                <button
                  onClick={() => handleLangChange('en')}
                  className={`px-3 py-1 rounded-full text-xs font-bold transition ${
                    lang === 'en' ? 'bg-amber-500 text-slate-950 shadow' : 'text-slate-300 hover:text-white'
                  }`}
                >
                  English
                </button>
                <button
                  onClick={() => handleLangChange('ta')}
                  className={`px-3 py-1 rounded-full text-xs font-bold transition ${
                    lang === 'ta' ? 'bg-amber-500 text-slate-950 shadow' : 'text-slate-300 hover:text-white'
                  }`}
                >
                  தமிழ்
                </button>
                <button
                  onClick={() => handleLangChange('ml')}
                  className={`px-3 py-1 rounded-full text-xs font-bold transition ${
                    lang === 'ml' ? 'bg-amber-500 text-slate-950 shadow' : 'text-slate-300 hover:text-white'
                  }`}
                >
                  മലയാളം
                </button>
              </div>
              <button
                onClick={handleClose}
                className="px-3 py-1.5 rounded-xl text-xs font-bold bg-slate-800 hover:bg-slate-700 text-slate-200 border border-slate-700"
              >
                {ui.close}
              </button>
            </div>
          </div>

          <div className="flex items-start gap-2.5 bg-amber-500/10 border border-amber-400/35 rounded-xl px-3 py-2">
            <span className="text-base leading-none mt-0.5" aria-hidden="true">💻</span>
            <p className="text-[11px] sm:text-xs text-amber-100/95 leading-snug">
              <strong className="text-amber-300 font-bold">{ui.desktopNoteTitle}:</strong>{' '}
              {ui.desktopNoteBody}
            </p>
          </div>

          <div className="bg-slate-800/80 border border-slate-700 rounded-2xl px-3 py-2 space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <button
                  onClick={togglePlayPause}
                  className="px-3 py-1.5 rounded-xl text-xs font-bold bg-teal-600 hover:bg-teal-500 text-white"
                >
                  {!isPlaying ? ui.readAloud : isPaused ? ui.resume : ui.pause}
                </button>
                {isPlaying && (
                  <button
                    onClick={stopAudio}
                    className="px-2.5 py-1.5 rounded-xl text-xs font-bold bg-rose-600/80 hover:bg-rose-500 text-white"
                  >
                    {ui.stop}
                  </button>
                )}
              </div>
              <div className="flex items-center gap-2">
                <span className="text-[11px] text-slate-400">{ui.speed}</span>
                <select
                  value={rate}
                  onChange={(e) => {
                    const nextRate = Number(e.target.value);
                    setRate(nextRate);
                    if (audioRef.current) audioRef.current.playbackRate = nextRate;
                    if (useFallbackTts && isPlaying && activeIdx !== null) speakFallbackFrom(activeIdx, nextRate, lang);
                  }}
                  className="bg-slate-900 border border-slate-700 text-xs rounded-lg px-2 py-1 text-slate-200"
                >
                  <option value={0.85}>{ui.slow}</option>
                  <option value={1}>{ui.normal}</option>
                  <option value={1.25}>{ui.fast}</option>
                </select>
              </div>
            </div>

            {!useFallbackTts && duration > 0 && (
              <div className="flex items-center gap-2 text-[11px] text-slate-400">
                <span>{formatTime(currentTime)}</span>
                <input
                  type="range"
                  min={0}
                  max={duration}
                  step={0.5}
                  value={currentTime}
                  onChange={(e) => {
                    const nextTime = Number(e.target.value);
                    setCurrentTime(nextTime);
                    if (audioRef.current) audioRef.current.currentTime = nextTime;
                  }}
                  className="flex-1 accent-teal-500 h-1.5 cursor-pointer"
                />
                <span>{formatTime(duration)}</span>
              </div>
            )}
          </div>
        </div>

        <div className="flex-1 overflow-y-auto p-4 sm:p-6 space-y-5">
          {!missingVideos[`${lang}-v1`] && (
            <div className="rounded-2xl border border-teal-500/40 bg-slate-950/80 overflow-hidden shadow-lg">
              <div className="px-4 py-2.5 border-b border-slate-800 flex items-center justify-between">
                <span className="text-xs font-bold uppercase tracking-wider text-teal-300">{ui.v1Title}</span>
                <span className="text-[11px] text-slate-400">{ui.v1Sub}</span>
              </div>
              <video
                key={`${lang}-v1`}
                src={video1Src}
                controls
                playsInline
                preload="metadata"
                onError={() => setMissingVideos((p) => ({ ...p, [`${lang}-v1`]: true }))}
                className="w-full max-h-80 bg-black"
              />
            </div>
          )}

          {!missingVideos[`${lang}-v2`] && (
            <div className="rounded-2xl border border-amber-500/40 bg-slate-950/80 overflow-hidden shadow-lg">
              <div className="px-4 py-2.5 border-b border-slate-800 flex items-center justify-between">
                <span className="text-xs font-bold uppercase tracking-wider text-amber-300">{ui.v2Title}</span>
                <span className="text-[11px] text-slate-400">{ui.v2Sub}</span>
              </div>
              <video
                key={`${lang}-v2`}
                src={video2Src}
                controls
                playsInline
                preload="metadata"
                onError={() => setMissingVideos((p) => ({ ...p, [`${lang}-v2`]: true }))}
                className="w-full max-h-80 bg-black"
              />
            </div>
          )}

          {sections.map((sec, idx) => {
            const isActive = activeIdx === idx;
            const imgMissing = missingImgs[sec.id];
            return (
              <div
                key={`${lang}-${sec.id}`}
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
                  <button
                    onClick={() => jumpToSection(idx)}
                    className="px-2.5 py-1 rounded-lg text-[11px] font-semibold bg-slate-800 hover:bg-slate-700 text-teal-300 border border-slate-700"
                  >
                    {ui.listen}
                  </button>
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
