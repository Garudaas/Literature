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

const GUIDE_SECTIONS_BY_LANG: Record<GuideLang, GuideSection[]> = {
  en: [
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
  ],
  ta: [
    {
      id: 'overview',
      title: '1. நோக்கம் & 48-சீட்டு தொகுப்பு',
      badge: 'அடிப்படை',
      imageSrc: '/guide/step1-hand.png',
      imageCaption: 'உங்கள் கையில் உள்ள சீட்டுகள் மேலே மேஜர் (10 புள்ளிகள்) மற்றும் கீழே மைனர் (5 புள்ளிகள்) வரிசையில் ♥ ♠ ♦ ♣ என அடுக்கப்பட்டிருக்கும்.',
      speechText:
        'பகுதி ஒன்று: நோக்கம் மற்றும் நாற்பத்தெட்டு சீட்டு தொகுப்பு. லிட்டரேச்சர் ஆறு வீரர்கள் மூன்றுக்கு மூன்று அல்லது எட்டு வீரர்கள் நான்குக்கு நான்கு அணிகளாக விளையாடும் குழு வியூக விளையாட்டு. நான்கு எட்டு சீட்டுகளும் நீக்கப்பட்டு, ஆறு சீட்டுகள் கொண்ட எட்டு செட்டுகள் இருக்கும். மேஜர் செட்டுகள் ஒன்பது முதல் ஏஸ் வரை தலா பத்து மதிப்பெண்கள், மைனர் செட்டுகள் இரண்டு முதல் ஏழு வரை தலா ஐந்து மதிப்பெண்கள். டீம் கோல்ட் மற்றும் டீம் கோபால்ட் அணிகள் மொத்த அறுபது மதிப்பெண்களில் அதிகபட்ச புள்ளிகளைப் பெறப் போட்டியிடுகின்றன.',
      paragraphs: [
        'லிட்டரேச்சர் 6 வீரர்கள் (3v3) அல்லது 8 வீரர்கள் (4v4) டீம் கோல்ட் மற்றும் டீம் கோபால்ட் அணிகளாகப் பிரிந்து விளையாடும் விளையாட்டு.',
        'நான்கு 8 சீட்டுகளும் நீக்கப்பட்டு, 48 சீட்டுகள் 6 சீட்டுகள் கொண்ட 8 செட்டுகளாகப் பிரிக்கப்பட்டுள்ளன: மேஜர் (🔺 9, 10, J, Q, K, A — தலா 10 புள்ளிகள்) மற்றும் மைனர் (🔻 2, 3, 4, 5, 6, 7 — தலா 5 புள்ளிகள்), ♥, ♠, ♦, ♣ வரிசையில்.',
        'உங்கள் கையில் உள்ள சீட்டுகள் தானாகவே மேலே மேஜர் வரிசையிலும் கீழே மைனர் வரிசையிலும் அடுக்கப்படும்.',
      ],
    },
    {
      id: 'ask-opponent',
      title: '2. எதிரணி வீரரிடம் சீட்டு கேட்பது',
      badge: 'உங்கள் முறை',
      imageSrc: '/guide/step2-call-opponent.png',
      imageCaption: '3-படி கால் பலகை: திறந்த செட்டைத் தேர்வு செய்து, இல்லாத சீட்டைத் தேர்வு செய்து, வீரரைத் தேர்வு செய்து CALL அழுத்தவும்.',
      speechText:
        'பகுதி இரண்டு: எதிரணி வீரரிடம் சீட்டு கேட்பது. உங்கள் முறை வரும்போது, உங்களிடம் குறைந்தது ஒரு சீட்டாவது இருக்கும் திறந்த செட்டைத் தேர்ந்தெடுங்கள். அந்த செட்டில் உங்களிடம் இல்லாத ஒரு சீட்டைத் தேர்வு செய்து, எதிரணி வீரர் ஒருவரைத் தேர்ந்தெடுத்து கால் பொத்தானை அழுத்துங்கள். அந்த சீட்டு அவரிடம் இருந்தால் அவர் உங்களுக்கு கொடுத்துவிடுவார், நீங்கள் தொடர்ந்து கேட்கலாம். இல்லையென்றால் உங்கள் முறை முடிந்து அந்த எதிரணி வீரருக்கு செல்லும்.',
      paragraphs: [
        'உங்களிடம் குறைந்தது 1 சீட்டாவது இருக்கும் திறந்த செட்டில் மட்டுமே நீங்கள் சீட்டு கேட்க முடியும்; உங்களிடம் ஏற்கனவே உள்ள சீட்டைக் கேட்க முடியாது.',
        'செட் தேர்வு → உங்களிடம் இல்லாத சீட் தேர்வு → எதிரணி வீரர் தேர்வு → CALL அழுத்தவும்.',
        'அவரிடம் அந்த சீட்டு இருந்தால் உங்கள் கைக்கு வரும், நீங்கள் தொடர்ந்து கேட்கலாம். இல்லையென்றால் முறை அந்த எதிரணி வீரருக்கு செல்லும்.',
      ],
    },
    {
      id: 'team-collect',
      title: '3. சொந்த அணியினருடன் செட் சேகரிப்பது',
      badge: 'அணி சேகரிப்பு',
      imageSrc: '/guide/step3-team-collect.png',
      imageCaption: 'திறந்த மேசை சேகரிப்பு: உங்கள் சீட்டுகள் மேசையில் வைக்கப்பட்டு, சொந்த அணி வீரர்கள் மட்டுமே தேர்வுக்குத் திறந்திருக்கும்.',
      speechText:
        'பகுதி மூன்று: சொந்த அணியினருடன் செட் சேகரிப்பது. ஒரு செட்டின் மீதமுள்ள சீட்டுகள் உங்கள் சொந்த அணியினரிடம் இருப்பதாக நம்பும்போது எப்போது வேண்டுமானாலும் சொந்த அணியிலிருந்து சேகரிக்கலாம். எதிரணியிடமிருந்து சில சீட்டுகளை சேகரித்த பிறகோ, அல்லது சொந்த அணி வீரரிடம் ஒரே ஒரு சீட்டு மட்டும் இருக்கும்போதோ கூட இதைச் செய்யலாம். சொந்த அணி வீரரிடம் கேட்கும்போது அந்த செட்டில் உங்களிடம் உள்ள சீட்டுகள் மேசையில் திறந்து வைக்கப்படும், மேலும் சொந்த அணி வீரர்களை மட்டுமே தேர்ந்தெடுக்க முடியும். ஆறு சீட்டுகளையும் சேகரித்தால் மேஜர் செட்டிற்கு பத்து புள்ளிகளும் மைனர் செட்டிற்கு ஐந்து புள்ளிகளும் கிடைக்கும்.',
      paragraphs: [
        'ஒரு செட்டின் மீதமுள்ள சீட்டுகள் உங்கள் சொந்த அணியினரிடம் இருப்பதாக நீங்கள் நம்பும்போது எப்போது வேண்டுமானாலும் சொந்த அணியிடமிருந்து சேகரிக்கலாம் — எதிரணியிடமிருந்து சில சீட்டுகளை சேகரித்த பிறகோ, அல்லது ஒரே ஒரு சீட்டை மட்டும் சொந்த அணி வீரரிடமிருந்து சேகரிக்கவோ கூட இதைச் செய்யலாம்.',
        'சொந்த அணி வீரரிடம் கேட்கும்போது, அந்த செட்டில் உங்களிடம் உள்ள சீட்டுகள் மேசையில் திறந்து வைக்கப்படும்; அந்த செட் முடியும் வரை சொந்த அணி வீரர்களை மட்டுமே தேர்ந்தெடுக்க முடியும்.',
        'ஆறு சீட்டுகளையும் சேகரித்தால் மேஜர் செட்டிற்கு +10 புள்ளிகள் அல்லது மைனர் செட்டிற்கு +5 புள்ளிகள் கிடைத்து, அந்த செட் 8-செட் பலகையில் பூட்டப்படும்.',
      ],
    },
    {
      id: 'wrong-call',
      title: '4. தவறான அணி கால் அபராதம்',
      badge: 'கவனம்',
      imageSrc: '/guide/step4-wrong-call.png',
      imageCaption: 'தவறான கால் வெளிப்பாடு: மீதமுள்ள சீட்டுகளும் அவை யாரிடம் உள்ளன என்பதும் காட்டப்பட்டு செட் எதிரணிக்கு வழங்கப்படும்.',
      speechText:
        'பகுதி நான்கு: தவறான அணி கால் அபராதம். சொந்த அணி வீரரிடம் சீட்டு கேட்கும்போது கவனமாக இருங்கள். நீங்கள் கேட்ட சீட்டு அந்த வீரரிடம் இல்லையென்றால் அந்த சேகரிப்பு உடனே தோல்வியடையும். அந்த செட்டின் மீதமுள்ள சீட்டுகளும் அவை உண்மையில் யாரிடம் உள்ளன என்பதும் வெளிப்படும். முழு செட்டும் அதன் மதிப்பெண்களும் எதிரணிக்கு வழங்கப்பட்டு, முறை எதிரணிக்கு செல்லும்.',
      paragraphs: [
        'சொந்த அணி வீரரிடம் அவரிடம் இல்லாத சீட்டைக் கேட்டால் அந்த சேகரிப்பு உடனே தோல்வியடையும்.',
        'அந்த செட்டின் மீதமுள்ள சீட்டுகளும் அவை உண்மையில் யாரிடம் உள்ளன என்பதும் மேசையில் காட்டப்படும்.',
        '"Close & Pass Turn" அழுத்தியதும் அந்த முழு செட்டும் (மேஜர் 10 புள்ளிகள் / மைனர் 5 புள்ளிகள்) எதிரணிக்கு வழங்கப்பட்டு முறை அவர்களுக்குச் செல்லும்.',
      ],
    },
    {
      id: 'scoreboard',
      title: '5. மதிப்பெண்கள், விருதுகள் & வெற்றி',
      badge: 'வெற்றி',
      imageSrc: '/guide/step5-scoreboard.png',
      imageCaption: 'நேரடி மதிப்பெண் பலகை (புள்ளிகள் & செட்டுகள்), 8-செட் நிலவரப் பலகை மற்றும் Desktop/Mobile மாற்றம்.',
      speechText:
        'பகுதி ஐந்து: மதிப்பெண்கள், விருதுகள் மற்றும் வெற்றி. வெல்லும் ஒவ்வொரு மேஜர் செட்டிற்கும் பத்து மதிப்பெண்களும், ஒவ்வொரு மைனர் செட்டிற்கும் ஐந்து மதிப்பெண்களும் கிடைக்கும். மொத்தம் அறுபது மதிப்பெண்கள். செட்டுகளின் எண்ணிக்கை அல்ல, மொத்த மதிப்பெண்களே வெற்றியாளரைத் தீர்மானிக்கும். முப்பதுக்கு முப்பது சமநிலை. எட்டு செட்டுகளும் முடிந்ததும், அதிகபட்ச மதிப்பெண்கள் பெற்ற அணி மற்றும் அதிகபட்ச செட்டுகள் சேகரித்த அணி என இரண்டு முடிவுகளும் அறிவிக்கப்படும்.',
      paragraphs: [
        'மதிப்பெண் முறை: ஒவ்வொரு மேஜர் செட்டிற்கும் 10 புள்ளிகள் (மொத்தம் 40) மற்றும் ஒவ்வொரு மைனர் செட்டிற்கும் 5 புள்ளிகள் (மொத்தம் 20) — ஆக மொத்தம் 60 புள்ளிகள்.',
        'இரண்டு ஆட்ட முடிவு அறிவிப்புகள்: 8 செட்டுகளும் முடிந்ததும் "Maximum points gathered" (வெற்றியாளரைத் தீர்மானிக்கும்; 30–30 சமநிலை) மற்றும் "Maximum suites collected" (8-இல் சேகரித்த செட்டுகள்) ஆகிய இரண்டும் அறிவிக்கப்படும்.',
        'ஒவ்வொரு நகர்வையும் Live Move Feed-இல் வண்ணக் குறியீட்டுடன் (சிவப்பு ♥ ♦, கருப்பு ♠ ♣) பார்க்கலாம்.',
      ],
    },
    {
      id: 'online-rooms',
      title: '6. ஆன்லைன் அறைகள், அணிகள், AI & வாய்ஸ் சாட்',
      badge: 'ஆன்லைன்',
      imageSrc: '/guide/step6-lobby-rooms.png',
      imageCaption: 'Public/Private அறைகள் உருவாக்கம், நண்பர்கள் அழைப்பு, அணி தேர்வு, AI நிரப்புதல் மற்றும் வாய்ஸ் சாட்.',
      speechText:
        'பகுதி ஆறு: ஆன்லைன் அறைகள், அணிகள், ஏ ஐ நிரப்புதல் மற்றும் வாய்ஸ் சாட். ஆன்லைன் லாபியில் ஆறு அல்லது எட்டு வீரர்கள் அறையை உருவாக்கலாம். யார் வேண்டுமானாலும் சேர பப்ளிக் அறையையோ, நண்பர்களுக்கு மட்டும் ஆறு இலக்க ரூம் கோட் கொண்ட பிரைவேட் அறையையோ தேர்வு செய்யலாம். வெயிட்டிங் ரூமில் டீம் கோல்ட் அல்லது டீம் கோபால்ட் அணியில் சேர்ந்து, காலியான இடங்களை ஹோஸ்ட் ஏ ஐ வீரர்களால் நிரப்பலாம். அனைவரும் ரெடி அழுத்தியதும் ஹோஸ்ட் ஆட்டத்தைத் தொடங்கலாம். வாய்ஸ் பொத்தான் மூலம் நேரலையாகப் பேசலாம்.',
      paragraphs: [
        'அறை உருவாக்கம் & அழைப்பு: 6 அல்லது 8 வீரர்கள் தேர்ந்தெடுத்து Public (அனைவரும் சேரலாம்) அல்லது Private (6 இலக்க Room Code / நண்பர் அழைப்பு) அறையை உருவாக்குங்கள்.',
        'அணி தேர்வு & AI: வெயிட்டிங் ரூமில் Team Gold அல்லது Team Cobalt-இல் சேருங்கள். வீரர்கள் குறைவாக இருந்தால் ஹோஸ்ட் "Fill Empty Seats with AI" மூலம் நிரப்பலாம்.',
        'ஆட்டம் தொடக்கம்: அனைவரும் Ready அழுத்தி இரு அணிகளும் சமமாக இருந்தால் ஹோஸ்ட் Start Game அழுத்தலாம்.',
        'வாய்ஸ் சாட்: வெயிட்டிங் ரூம் மற்றும் கேம் டேபிள் மேல் பட்டியில் உள்ள Voice பொத்தான் மூலம் நேரடியாகப் பேசலாம் (எப்போது வேண்டுமானாலும் Mute செய்யலாம்).',
      ],
    },
    {
      id: 'ethics',
      title: '7. விளையாட்டு நெறிமுறை & நேர்மையான ஆட்டம்',
      badge: 'நேர்மை',
      imageSrc: '/guide/step7-waiting-voice.png',
      imageCaption: 'வாய்ஸ் சாட்டை நேர்மையாகப் பயன்படுத்துங்கள் — உங்கள் சீட்டுகளை வெளியே வெளிப்படுத்தாதீர்கள்.',
      speechText:
        'பகுதி ஏழு: விளையாட்டு நெறிமுறை மற்றும் நேர்மையான ஆட்டம். லிட்டரேச்சர் முழுவதும் நினைவாற்றல் மற்றும் கணிப்பை அடிப்படையாகக் கொண்டது. திரையைக் காட்டுவது, சீட்டுகளை மெசேஜ் செய்வது, அல்லது வாய்ஸ் சாட்டில் ரகசிய குறிப்பு சொல்வது போன்ற ஏமாற்று வேலைகளை ஒருபோதும் செய்யாதீர்கள். அது ஆட்டத்தின் சுவாரசியத்தையும் ஆர்வத்தையும் அனைவருக்கும் கெடுத்துவிடும்.',
      paragraphs: [
        'ஏமாற்றுதல் / ரகசிய வெளிப்பாடு கூடாது: வாய்ஸ் சாட், மெசேஜ் அல்லது திரையைக் காட்டி உங்கள் சீட்டுகளை அணி வீரருக்கு ஒருபோதும் சொல்லாதீர்கள்.',
        'சுவாரசியத்தைக் காப்பாற்றுங்கள்: நினைவாற்றலும் கணிப்பும்தான் லிட்டரேச்சரின் உயிர். சீட்டுகளை வெளிப்படுத்துவது ஆட்டத்தின் ஆர்வத்தைக் கெடுத்துவிடும்.',
      ],
    },
    {
      id: 'pro-tips',
      title: '8. நிபுணர் வியூகங்கள் & சட்டப்பூர்வ குறிப்புகள்',
      badge: 'வியூகம்',
      speechText:
        'பகுதி எட்டு: நிபுணர் வியூகங்கள் மற்றும் சட்டப்பூர்வ குறிப்புகள். முதலாவது, சட்டப்பூர்வ குறிப்பு கொடுப்பது: உங்கள் அணி வீரர் ஒரு செட்டின் சீட்டுகளை எதிரணியிடமிருந்து சேகரித்துக் கொண்டிருக்கும்போது, அந்த செட்டில் உங்களிடமும் சீட்டுகள் இருப்பது அவருக்குத் தெரியாமல் இருந்தால், அவர் குருட்டாம்போக்காக சொந்த அணியில் கேட்பது ஆபத்தானது. அதற்குப் பதிலாக, அந்த செட்டில் எதிரணி வீரரிடம் வேண்டுமென்றே ஒரு தவறான கால் செய்தால், அந்த செட்டில் உங்களிடம் சீட்டு உள்ளது என்ற குறிப்பு உங்கள் அணி வீரருக்கு சட்டப்பூர்வமாகப் புரிந்துவிடும். இரண்டாவது, எதிரணி வீரர் உங்கள் அணி வீரருடன் ஒரு செட்டை சேகரிக்கும் முக்கிய கட்டத்தில் இருக்கும்போது அவரிடம் தேவையற்ற கால் செய்யாதீர்கள், அது அந்த முழு செட்டையும் இழக்க வழிவகுக்கும். மூன்றாவது, ஒரே நேரத்தில் பல செட்டுகளில் கால் செய்வது அனைவரின் நினைவாற்றலுக்கும் சவாலாக இருக்கும்; அது குழப்பத்தை ஏற்படுத்தலாம் அல்லது சிறந்த நினைவாற்றல் கொண்ட வீரருக்கு பெரிய சாதகமாகவும் மாறலாம்.',
      paragraphs: [
        'சட்டப்பூர்வ குறிப்பு கொடுப்பது: உங்கள் அணி வீரர் ஒரு செட்டை எதிரணியிடமிருந்து சேகரித்துக் கொண்டிருக்கும்போது, அந்த செட்டில் உங்களிடமும் சீட்டு(கள்) இருப்பது அவருக்குத் தெரியாமல் இருந்தால், அவர் சொந்த அணியில் குருட்டாம்போக்காகக் கேட்பது ஆபத்தானது. அதற்குப் பதிலாக, அந்த செட்டில் எதிரணி வீரரிடம் வேண்டுமென்றே ஒரு தவறான கால் செய்தால், அந்த செட்டில் உங்களிடம் சீட்டு உள்ளது என்ற குறிப்பு அவருக்குச் சட்டப்பூர்வமாகப் புரிந்துவிடும்.',
        'தேவையற்ற கால் எச்சரிக்கை: எதிரணி வீரர் உங்கள் அணி வீரருடன் ஒரு செட்டை சேகரிக்கும் முக்கிய கட்டத்தில் இருக்கும்போது, அந்த எதிரணி வீரரிடம் கவனக்குறைவாக கால் செய்தால் உங்கள் அணி அந்த முழு செட்டையும் இழக்க நேரிடும்.',
        'அதிக செட்டுகளைத் திறப்பது: ஒரே நேரத்தில் பல செட்டுகளில் கால் செய்வது அனைவரின் நினைவாற்றலுக்கும் சுமையாக இருக்கும். இது ஆட்டத்தில் குழப்பத்தை ஏற்படுத்தலாம் — அல்லது பல செட்டுகளை ஒரே நேரத்தில் நினைவில் வைத்திருக்கும் திறமையான வீரருக்கு பெரிய சாதகமாகவும் மாறலாம்.',
      ],
    },
  ],
  ml: [
    {
      id: 'overview',
      title: '1. ലക്ഷ്യം & 48-കാർഡ് ഡെക്ക്',
      badge: 'അടിസ്ഥാനം',
      imageSrc: '/guide/step1-hand.png',
      imageCaption: 'നിങ്ങളുടെ കയ്യിലെ കാർഡുകൾ മുകളിൽ മേജർ (10 പോയിന്റ്) താഴെ മൈനർ (5 പോയിന്റ്) എന്ന ക്രമത്തിൽ ♥ ♠ ♦ ♣ ആയി അടുക്കിയിരിക്കുന്നു.',
      speechText:
        'ഭാഗം ഒന്ന്: ലക്ഷ്യവും നാൽപ്പത്തിയെട്ട് കാർഡ് ഡെക്കും. ലിറ്ററേച്ചർ ആറ് കളിക്കാർ മൂന്നിന് എതിരെ മൂന്ന് അല്ലെങ്കിൽ എട്ട് കളിക്കാർ നാലിന് എതിരെ നാല് ടീമുകളായി കളിക്കുന്ന സ്ട്രാറ്റജി ഗെയിമാണ്. നാല് എട്ട് കാർഡുകളും നീക്കം ചെയ്ത് ആറ് കാർഡുകൾ വീതമുള്ള എട്ട് സെറ്റുകൾ ഉണ്ടാകും. മേജർ സെറ്റുകൾക്ക് പത്ത് പോയിന്റും മൈനർ സെറ്റുകൾക്ക് അഞ്ച് പോയിന്റും ലഭിക്കും. ടീം ഗോൾഡും ടീം കൊബാൾട്ടും ആകെ അറുപത് പോയിന്റിൽ പരമാവധി പോയിന്റുകൾ നേടാൻ മത്സരിക്കുന്നു.',
      paragraphs: [
        '6 കളിക്കാർ (3v3) അല്ലെങ്കിൽ 8 കളിക്കാർ (4v4) ടീം ഗോൾഡ്, ടീം കൊബാൾട്ട് എന്നീ രണ്ട് ടീമുകളായി പിരിഞ്ഞാണ് ലിറ്ററേച്ചർ കളിക്കുന്നത്.',
        'നാല് 8 കാർഡുകളും നീക്കം ചെയ്ത് 48 കാർഡുകൾ 6 കാർഡുകൾ വീതമുള്ള 8 സെറ്റുകളായി തിരിച്ചിരിക്കുന്നു: മേജർ (🔺 9, 10, J, Q, K, A — 10 പോയിന്റ് വീതം) കൂടാതെ മൈനർ (🔻 2, 3, 4, 5, 6, 7 — 5 പോയിന്റ് വീതം), ♥, ♠, ♦, ♣ ക്രമത്തിൽ.',
        'നിങ്ങളുടെ കയ്യിലെ കാർഡുകൾ മുകളിൽ മേജർ വരിയിലും താഴെ മൈനർ വരിയിലും സ്വയമേവ ക്രമീകരിക്കപ്പെടും.',
      ],
    },
    {
      id: 'ask-opponent',
      title: '2. എതിരാളിയോട് കാർഡ് ചോദിക്കൽ',
      badge: 'നിങ്ങളുടെ ഊഴം',
      imageSrc: '/guide/step2-call-opponent.png',
      imageCaption: '3-ഘട്ട കോൾ പാനൽ: തുറന്ന സെറ്റ്, ഇല്ലാത്ത കാർഡ്, കളിക്കാരൻ എന്നിവ തിരഞ്ഞെടുത്ത് CALL അമർത്തുക.',
      speechText:
        'ഭാഗം രണ്ട്: എതിരാളിയോട് കാർഡ് ചോദിക്കൽ. നിങ്ങളുടെ ഊഴം വരുമ്പോൾ, കയ്യിൽ കുറഞ്ഞത് ഒരു കാർഡെങ്കിലും ഉള്ള ഏതെങ്കിലും തുറന്ന സെറ്റ് തിരഞ്ഞെടുക്കുക. ആ സെറ്റിൽ കയ്യിലില്ലാത്ത ഒരു കാർഡും ഒരു എതിരാളിയെയും തിരഞ്ഞെടുത്ത് കോൾ അമർത്തുക. ആ കാർഡ് അവരുടെ കയ്യിലുണ്ടെങ്കിൽ അവർ നിങ്ങൾക്ക് നൽകും, നിങ്ങൾക്ക് തുടർന്നും ചോദിക്കാം. ഇല്ലെങ്കിൽ ഊഴം ആ എതിരാളിയിലേക്ക് മാറും.',
      paragraphs: [
        'നിങ്ങളുടെ കയ്യിൽ കുറഞ്ഞത് 1 കാർഡെങ്കിലും ഉള്ള തുറന്ന സെറ്റിൽ മാത്രമേ കാർഡ് ചോദിക്കാൻ കഴിയൂ; കയ്യിലുള്ള കാർഡ് ചോദിക്കാൻ കഴിയില്ല.',
        'സെറ്റ് തിരഞ്ഞെടുക്കുക → ഇല്ലാത്ത കാർഡ് തിരഞ്ഞെടുക്കുക → എതിരാളിയെ തിരഞ്ഞെടുക്കുക → CALL അമർത്തുക.',
        'അവരുടെ കയ്യിൽ കാർഡുണ്ടെങ്കിൽ അത് നിങ്ങൾക്ക് ലഭിക്കുകയും തുടർന്ന് കളിക്കുകയും ചെയ്യാം. ഇല്ലെങ്കിൽ ഊഴം ആ എതിരാളിക്ക് പോകും.',
      ],
    },
    {
      id: 'team-collect',
      title: '3. ടീമംഗങ്ങളോടൊപ്പം സെറ്റ് ശേഖരിക്കൽ',
      badge: 'ടീം ശേഖരണം',
      imageSrc: '/guide/step3-team-collect.png',
      imageCaption: 'ഓപ്പൺ ടേബിൾ ശേഖരണം: നിങ്ങളുടെ കാർഡുകൾ മേശപ്പുറത്ത് തുറന്നുവയ്ക്കും, സ്വന്തം ടീമംഗങ്ങളെ മാത്രം തിരഞ്ഞെടുക്കാം.',
      speechText:
        'ഭാഗം മൂന്ന്: ടീമംഗങ്ങളോടൊപ്പം സെറ്റ് ശേഖരിക്കൽ. ഒരു സെറ്റിലെ ബാക്കിയുള്ള കാർഡുകൾ നിങ്ങളുടെ സ്വന്തം ടീമിലാണെന്ന് വിശ്വസിക്കുന്ന ഏത് സമയത്തും നിങ്ങൾക്ക് ടീമംഗങ്ങളിൽ നിന്ന് ശേഖരിക്കാം. എതിരാളികളിൽ നിന്ന് ചില കാർഡുകൾ ശേഖരിച്ച ശേഷമോ, അല്ലെങ്കിൽ സ്വന്തം ടീമംഗത്തിന്റെ കയ്യിൽ ഒരൊറ്റ കാർഡ് മാത്രം ബാക്കിയുള്ളപ്പോഴോ ഇത് ചെയ്യാം. ടീമംഗത്തോട് ചോദിക്കുമ്പോൾ ആ സെറ്റിലെ നിങ്ങളുടെ കാർഡുകൾ മേശപ്പുറത്ത് തുറന്നുവയ്ക്കപ്പെടും, കൂടാതെ ടീമംഗങ്ങളെ മാത്രമേ തിരഞ്ഞെടുക്കാൻ കഴിയൂ. ആറ് കാർഡുകളും ശേഖരിച്ചാൽ മേജറിന് പത്ത് പോയിന്റും മൈനറിന് അഞ്ച് പോയിന്റും ലഭിക്കും.',
      paragraphs: [
        'ഒരു സെറ്റിലെ ബാക്കിയുള്ള കാർഡുകൾ സ്വന്തം ടീമിലാണെന്ന് വിശ്വസിക്കുമ്പോൾ എപ്പോൾ വേണമെങ്കിലും സ്വന്തം ടീമിൽ നിന്ന് ശേഖരിക്കാം — എതിരാളികളിൽ നിന്ന് ചില കാർഡുകൾ ശേഖരിച്ച ശേഷമോ, അല്ലെങ്കിൽ ഒരൊറ്റ കാർഡ് മാത്രം ടീമംഗത്തിൽ നിന്ന് ശേഖരിക്കാനോ ഇത് ചെയ്യാം.',
        'ടീമംഗത്തോട് ചോദിക്കുമ്പോൾ ആ സെറ്റിലെ നിങ്ങളുടെ കാർഡുകൾ മേശപ്പുറത്ത് തുറന്നുവയ്ക്കും; സെറ്റ് പൂർത്തിയാകുന്നത് വരെ ടീമംഗങ്ങളെ മാത്രമേ തിരഞ്ഞെടുക്കാൻ കഴിയൂ.',
        'ആറ് കാർഡുകളും ശേഖരിച്ചാൽ മേജറിന് +10 പോയിന്റോ മൈനറിന് +5 പോയിന്റോ ലഭിച്ച് ആ സെറ്റ് 8-സെറ്റ് ബോർഡിൽ ലോക്ക് ചെയ്യപ്പെടും.',
      ],
    },
    {
      id: 'wrong-call',
      title: '4. തെറ്റായ ടീം കോൾ പിഴ',
      badge: 'ശ്രദ്ധിക്കുക',
      imageSrc: '/guide/step4-wrong-call.png',
      imageCaption: 'തെറ്റായ കോൾ വെളിപ്പെടുത്തൽ: ബാക്കിയുള്ള കാർഡുകളും യഥാർത്ഥ ഉടമകളെയും കാണിച്ച് സെറ്റ് എതിരാളികൾക്ക് നൽകും.',
      speechText:
        'ഭാഗം നാല്: തെറ്റായ ടീം കോൾ പിഴ. ടീമംഗത്തോട് കാർഡ് ചോദിക്കുമ്പോൾ ശ്രദ്ധിക്കുക. നിങ്ങൾ ചോദിച്ച കാർഡ് ആ ടീമംഗത്തിന്റെ കയ്യിലില്ലെങ്കിൽ ശ്രമം ഉടൻ പരാജയപ്പെടും. സെറ്റിലെ ബാക്കിയുള്ള കാർഡുകളും അവ ആരുടെ കയ്യിലാണെന്നും വെളിപ്പെടുത്തും. മുഴുവൻ സെറ്റും അതിന്റെ പോയിന്റുകളും എതിർ ടീമിന് നൽകപ്പെടും.',
      paragraphs: [
        'ടീമംഗത്തിന്റെ കയ്യിലില്ലാത്ത കാർഡ് ചോദിച്ചാൽ ശേഖരണം ഉടൻ പരാജയപ്പെടും.',
        'ആ സെറ്റിലെ ബാക്കിയുള്ള കാർഡുകളും അവ യഥാർത്ഥത്തിൽ ആരുടെ കയ്യിലാണെന്നും മേശപ്പുറത്ത് കാണിക്കും.',
        '"Close & Pass Turn" അമർത്തുമ്പോൾ ആ മുഴുവൻ സെറ്റും (മേജർ 10 / മൈനർ 5 പോയിന്റ്) എതിർ ടീമിന് ലഭിക്കുകയും ഊഴം അവർക്ക് പോകുകയും ചെയ്യും.',
      ],
    },
    {
      id: 'scoreboard',
      title: '5. പോയിന്റുകൾ, അവാർഡുകൾ & വിജയം',
      badge: 'വിജയം',
      imageSrc: '/guide/step5-scoreboard.png',
      imageCaption: 'ലൈവ് സ്കോർബോർഡ് (പോയിന്റുകളും സ്യൂട്ടുകളും), 8-സെറ്റ് സ്റ്റാറ്റസ് ബോർഡ്, Desktop/Mobile ബട്ടണുകൾ.',
      speechText:
        'ഭാഗം അഞ്ച്: പോയിന്റുകൾ, അവാർഡുകൾ, വിജയം. ജയിക്കുന്ന ഓരോ മേജർ സെറ്റിനും പത്ത് പോയിന്റും ഓരോ മൈനർ സെറ്റിനും അഞ്ച് പോയിന്റും ലഭിക്കും. ആകെ അറുപത് പോയിന്റുകൾ. സെറ്റുകളുടെ എണ്ണമല്ല, ആകെ പോയിന്റുകളാണ് വിജയിയെ തീരുമാനിക്കുന്നത്. മുപ്പത്-മുപ്പത് സമനിലയാണ്. എട്ട് സെറ്റുകളും പൂർത്തിയാകുമ്പോൾ, പരമാവധി പോയിന്റുകൾ നേടിയ ടീമും പരമാവധി സ്യൂട്ടുകൾ ശേഖരിച്ച ടീമും പ്രഖ്യാപിക്കും.',
      paragraphs: [
        'പോയിന്റ് കണക്ക്: ഓരോ മേജർ സെറ്റിനും 10 പോയിന്റ് (ആകെ 40) കൂടാതെ ഓരോ മൈനർ സെറ്റിനും 5 പോയിന്റ് (ആകെ 20) — ആകെ 60 പോയിന്റ്.',
        'രണ്ട് വിജയ പ്രഖ്യാപനങ്ങൾ: 8 സെറ്റുകളും പൂർത്തിയാകുമ്പോൾ "Maximum points gathered" (വിജയിയെ തീരുമാനിക്കും; 30–30 സമനില) കൂടാതെ "Maximum suites collected" (8-ൽ ശേഖരിച്ച സെറ്റുകൾ) എന്നിവ പ്രഖ്യാപിക്കും.',
        'ഓരോ നീക്കവും Live Move Feed-ൽ നിറങ്ങളുടെ സഹായത്തോടെ (ചുവപ്പ് ♥ ♦, കറുപ്പ് ♠ ♣) പിന്തുടരാം.',
      ],
    },
    {
      id: 'online-rooms',
      title: '6. ഓൺലൈൻ റൂമുകൾ, ടീം, AI & വോയ്സ് ചാറ്റ്',
      badge: 'ഓൺലൈൻ',
      imageSrc: '/guide/step6-lobby-rooms.png',
      imageCaption: 'Public/Private റൂം നിർമ്മാണം, ക്ഷണം, ടീം തിരഞ്ഞെടുക്കൽ, AI ഫിൽ, വോയ്സ് ചാറ്റ്.',
      speechText:
        'ഭാഗം ആറ്: ഓൺലൈൻ റൂമുകൾ, ടീമുകൾ, എ ഐ ഫിൽ, വോയ്സ് ചാറ്റ്. ഓൺലൈൻ ലോബിയിൽ ആറ് അല്ലെങ്കിൽ എട്ട് കളിക്കാർക്കുള്ള റൂം ഉണ്ടാക്കാം. ആർക്കും ചേരാവുന്ന പബ്ലിക് റൂമോ, ആറക്ക റൂം കോഡ് വഴി സുഹൃത്തുക്കളെ മാത്രം ക്ഷണിക്കാൻ പ്രൈവറ്റ് റൂമോ തിരഞ്ഞെടുക്കാം. വെയിറ്റിംഗ് റൂമിൽ ടീം ഗോൾഡ് അല്ലെങ്കിൽ ടീം കൊബാൾട്ടിൽ ചേർന്ന്, ഒഴിവുള്ള സീറ്റുകൾ ഹോസ്റ്റിന് എ ഐ ഉപയോഗിച്ച് നിറയ്ക്കാം. എല്ലാവരും റെഡി അമർത്തിയാൽ ഹോസ്റ്റിന് കളി തുടങ്ങാം. വോയ്സ് ബട്ടൺ വഴി തത്സമയം സംസാരിക്കാം.',
      paragraphs: [
        'റൂം നിർമ്മാണവും ക്ഷണവും: 6 അല്ലെങ്കിൽ 8 കളിക്കാരെ തിരഞ്ഞെടുത്ത് Public (എല്ലാവർക്കും ചേരാം) അല്ലെങ്കിൽ Private (റൂം കോഡ് / സുഹൃത്ത് ക്ഷണം) റൂം ഉണ്ടാക്കുക.',
        'ടീം & AI ഫിൽ: വെയിറ്റിംഗ് റൂമിൽ Team Gold അല്ലെങ്കിൽ Team Cobalt തിരഞ്ഞെടുക്കുക. കളിക്കാർ കുറവാണെങ്കിൽ ഹോസ്റ്റിന് "Fill Empty Seats with AI" അമർത്താം.',
        'കളി തുടങ്ങൽ: എല്ലാവരും Ready അമർത്തി ടീമുകൾ തുല്യമായാൽ ഹോസ്റ്റിന് Start Game അമർത്താം.',
        'വോയ്സ് ചാറ്റ്: വെയിറ്റിംഗ് റൂമിലും ഗെയിം ടേബിളിലും മുകളിലുള്ള Voice ബട്ടൺ വഴി തത്സമയം സംസാരിക്കാം (എപ്പോൾ വേണമെങ്കിലും Mute ചെയ്യാം).',
      ],
    },
    {
      id: 'ethics',
      title: '7. ഗെയിം എത്തിക്സ് & സത്യസന്ധമായ കളി',
      badge: 'സത്യസന്ധത',
      imageSrc: '/guide/step7-waiting-voice.png',
      imageCaption: 'വോയ്സ് ചാറ്റ് സത്യസന്ധമായി ഉപയോഗിക്കുക — കാർഡുകൾ പുറത്ത് വെളിപ്പെടുത്തരുത്.',
      speechText:
        'ഭാഗം ഏഴ്: ഗെയിം എത്തിക്സും സത്യസന്ധമായ കളിയും. ലിറ്ററേച്ചർ പൂർണ്ണമായും ഓർമ്മശക്തിയും യുക്തിയും ആശ്രയിച്ചുള്ള കളിയാണ്. സ്ക്രീൻ കാണിക്കുകയോ, കാർഡുകൾ മെസ്സേജ് ചെയ്യുകയോ, വോയ്സ് ചാറ്റിൽ രഹസ്യ സൂചനകൾ നൽകുകയോ ചെയ്യരുത്. നിയമപരമായ കോളുകളില്ലാതെ കാർഡുകൾ വെളിപ്പെടുത്തുന്നത് കളിയുടെ ആവേശവും രസവും നശിപ്പിക്കും.',
      paragraphs: [
        'വഞ്ചനയോ രഹസ്യ വെളിപ്പെടുത്തലോ പാടില്ല: വോയ്സ് ചാറ്റിലൂടെയോ മെസ്സേജിലൂടെയോ സ്ക്രീൻ കാണിച്ചോ നിങ്ങളുടെ കാർഡുകൾ ടീമംഗങ്ങൾക്ക് പറഞ്ഞു കൊടുക്കരുത്.',
        'ആവേശം കാത്തുസൂക്ഷിക്കുക: ഓർമ്മശക്തിയും നിരീക്ഷണവുമാണ് ലിറ്ററേച്ചറിന്റെ രസം. കാർഡുകൾ രഹസ്യമായി പങ്കുവയ്ക്കുന്നത് കളിയുടെ ത്രിൽ ഇല്ലാതാക്കും.',
      ],
    },
    {
      id: 'pro-tips',
      title: '8. പ്രോ തന്ത്രങ്ങളും നിയമപരമായ സൂചനകളും',
      badge: 'പ്രോ ടിപ്പുകൾ',
      speechText:
        'ഭാഗം എട്ട്: പ്രോ തന്ത്രങ്ങളും നിയമപരമായ സൂചനകളും. ഒന്നാമതായി, നിയമപരമായ സൂചന നൽകൽ: നിങ്ങളുടെ ടീമംഗം എതിരാളികളിൽ നിന്ന് ഒരു സെറ്റ് ശേഖരിക്കുമ്പോൾ ആ സെറ്റിൽ നിങ്ങളുടെ കയ്യിലും കാർഡുകളുണ്ടെന്ന് അവർക്കറിയില്ലെങ്കിൽ, സ്വന്തം ടീമിൽ അന്ധമായി ചോദിക്കുന്നത് അപകടകരമാണ്. പകരം ആ സെറ്റിൽ എതിരാളിയോട് മനഃപൂർവ്വം ഒരു തെറ്റായ കോൾ നടത്തിയാൽ, ആ സെറ്റിൽ നിങ്ങളുടെ കയ്യിൽ കാർഡുണ്ടെന്ന സൂചന ടീമംഗത്തിന് നിയമപരമായി ലഭിക്കും. രണ്ടാമതായി, നിങ്ങളുടെ ടീമംഗവുമായി ഒരു സെറ്റ് ശേഖരിക്കുന്ന നിർണ്ണായക ഘട്ടത്തിലുള്ള എതിരാളിയോട് അനാവശ്യ കോൾ ചെയ്യരുത്, അത് ആ സെറ്റ് മുഴുവൻ നഷ്ടപ്പെടാൻ കാരണമാകും. മൂന്നാമതായി, ഒരേസമയം നിരവധി സെറ്റുകൾ തുറക്കുന്നത് എല്ലാവരുടെയും ഓർമ്മശക്തിക്ക് ഭാരമാകും; അത് ആശയക്കുഴപ്പം ഉണ്ടാക്കാം അല്ലെങ്കിൽ മികച്ച ഓർമ്മശക്തിയുള്ള കളിക്കാരന് വലിയ നേട്ടമാകാം.',
      paragraphs: [
        'നിയമപരമായ സൂചന നൽകൽ: നിങ്ങളുടെ ടീമംഗം എതിരാളികളിൽ നിന്ന് ഒരു സ്യൂട്ടിലെ കാർഡുകൾ ശേഖരിക്കുമ്പോൾ ആ സ്യൂട്ടിൽ നിങ്ങളുടെ കയ്യിലും കാർഡ്(കൾ) ഉണ്ടെന്ന് അവർക്കറിയില്ലെങ്കിൽ, സ്വന്തം ടീമിൽ അന്ധമായി ചോദിക്കുന്നത് അപകടകരമാണ്. പകരം ആ സ്യൂട്ടിൽ ഒരു എതിരാളിയോട് മനഃപൂർവ്വം തെറ്റായ കോൾ നടത്തിയാൽ, നിങ്ങളുടെ കയ്യിൽ കാർഡുണ്ടെന്ന സൂചന ടീമംഗത്തിന് നിയമപരമായി മനസ്സിലാകും.',
        'അനാവശ്യ കോളുകളിൽ ജാഗ്രത: നിങ്ങളുടെ ടീമംഗവുമായി ഒരു സെറ്റ് ശേഖരിക്കുന്ന നിർണ്ണായക ഘട്ടത്തിലുള്ള എതിരാളിയോട് അശ്രദ്ധമായി കോൾ ചെയ്താൽ നിങ്ങളുടെ ടീമിന് ആ മുഴുവൻ സെറ്റും നഷ്ടപ്പെടാം.',
        'അധികം സ്യൂട്ടുകൾ തുറക്കുന്നത്: ഒരേസമയം പല സ്യൂട്ടുകളിൽ കോൾ ചെയ്യുന്നത് എല്ലാവരുടെയും ഓർമ്മശക്തിക്ക് ഭാരമാകും. ഇത് കളിയിൽ ആശയക്കുഴപ്പം ഉണ്ടാക്കാം — അല്ലെങ്കിൽ ഒരേസമയം പല സ്യൂട്ടുകൾ ഓർത്തിരിക്കുന്ന മിടുക്കനായ കളിക്കാരന് വലിയ നേട്ടമാകാം.',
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
  noAudio: string;
  listen: string;
  v1Title: string;
  v1Sub: string;
  v2Title: string;
  v2Sub: string;
}> = {
  en: {
    heading: 'How to Play Literature',
    subtitle: 'Rules, Scoring (10 / 5 pts), Online Rooms, Ethics & Pro Strategy',
    close: 'Close ✕',
    readAloud: '🔊 Read Full Guide Aloud',
    resume: '▶ Resume Audio',
    pause: '⏸ Pause Audio',
    stop: '⏹ Stop',
    speed: 'Speed:',
    slow: '0.85x (Slow)',
    normal: '1.0x (Normal)',
    fast: '1.25x (Fast)',
    noAudio: 'Audio reader is not supported on this browser.',
    listen: '🔊 Listen',
    v1Title: 'Video 1: Rules & Scoring (1:33)',
    v1Sub: 'Narrated Walkthrough',
    v2Title: 'Video 2: Online Rooms, Ethics & Pro Tips (1:19)',
    v2Sub: 'Narrated Strategy Guide',
  },
  ta: {
    heading: 'லிட்டரேச்சர் விளையாடுவது எப்படி',
    subtitle: 'விதிகள், மதிப்பெண்கள் (10 / 5), ஆன்லைன் அறைகள், நேர்மை & வியூகங்கள்',
    close: 'மூடு ✕',
    readAloud: '🔊 முழு வழிகாட்டியையும் கேளுங்கள்',
    resume: '▶ தொடரவும்',
    pause: '⏸ இடைநிறுத்து',
    stop: '⏹ நிறுத்து',
    speed: 'வேகம்:',
    slow: '0.85x (மெதுவாக)',
    normal: '1.0x (இயல்பு)',
    fast: '1.25x (வேகமாக)',
    noAudio: 'இந்த உலாவியில் குரல் வாசிப்பு வசதி இல்லை.',
    listen: '🔊 கேளுங்கள்',
    v1Title: 'வீடியோ 1: விதிகள் & மதிப்பெண்கள் (தமிழ்)',
    v1Sub: 'தமிழ் குரல் வழிகாட்டி',
    v2Title: 'வீடியோ 2: ஆன்லைன் அறைகள், நேர்மை & வியூகங்கள் (தமிழ்)',
    v2Sub: 'தமிழ் வியூக வழிகாட்டி',
  },
  ml: {
    heading: 'ലിറ്ററേച്ചർ കളിക്കുന്നത് എങ്ങനെ',
    subtitle: 'നിയമങ്ങൾ, പോയിന്റുകൾ (10 / 5), ഓൺലൈൻ റൂമുകൾ, സത്യസന്ധത & തന്ത്രങ്ങൾ',
    close: 'അടയ്ക്കുക ✕',
    readAloud: '🔊 മുഴുവൻ ഗൈഡും കേൾക്കുക',
    resume: '▶ തുടരുക',
    pause: '⏸ താൽക്കാലികമായി നിർത്തുക',
    stop: '⏹ നിർത്തുക',
    speed: 'വേഗത:',
    slow: '0.85x (പതുക്കെ)',
    normal: '1.0x (സാധാരണ)',
    fast: '1.25x (വേഗത്തിൽ)',
    noAudio: 'ഈ ബ്രൗസറിൽ ഓഡിയോ റീഡർ ലഭ്യമല്ല.',
    listen: '🔊 കേൾക്കുക',
    v1Title: 'വീഡിയോ 1: നിയമങ്ങളും പോയിന്റുകളും (മലയാളം)',
    v1Sub: 'മലയാളം ശബ്ദ വിവരണം',
    v2Title: 'വീഡിയോ 2: ഓൺലൈൻ റൂമുകൾ, എത്തിക്സ് & പ്രോ ടിപ്പുകൾ (മലയാളം)',
    v2Sub: 'മലയാളം തന്ത്ര ഗൈഡ്',
  },
};

interface HowToPlayModalProps {
  onClose: () => void;
}

export function HowToPlayModal({ onClose }: HowToPlayModalProps) {
  const [lang, setLang] = useState<GuideLang>(() => getUserPreferences().guideLang);
  const [isSpeaking, setIsSpeaking] = useState(false);
  const [isPaused, setIsPaused] = useState(false);
  const [activeIdx, setActiveIdx] = useState<number | null>(null);
  const [rate, setRate] = useState(1);
  const [missingImgs, setMissingImgs] = useState<Record<string, boolean>>({});
  const [missingVideos, setMissingVideos] = useState<Record<string, boolean>>({});
  const playingRef = useRef(false);
  const sectionRefs = useRef<Record<string, HTMLDivElement | null>>({});

  const speechSupported = typeof window !== 'undefined' && 'speechSynthesis' in window;
  const sections = GUIDE_SECTIONS_BY_LANG[lang];
  const ui = UI_TEXT[lang];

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

  const handleLangChange = (nextLang: GuideLang) => {
    if (nextLang === lang) return;
    stopAudio();
    setMissingVideos({});
    setLang(nextLang);
  };

  const speakFrom = (startIndex: number, customRate = rate, targetLang: GuideLang = lang) => {
    if (!speechSupported) return;
    window.speechSynthesis.cancel();
    playingRef.current = true;
    setIsSpeaking(true);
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
        {/* Header + 3-Language Toggle + Audio Reader Bar */}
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

          {speechSupported ? (
            <div className="flex flex-wrap items-center justify-between gap-2 bg-slate-800/80 border border-slate-700 rounded-2xl px-3 py-2">
              <div className="flex items-center gap-2">
                <button
                  onClick={togglePlayPause}
                  className="px-3 py-1.5 rounded-xl text-xs font-bold bg-teal-600 hover:bg-teal-500 text-white"
                >
                  {!isSpeaking ? ui.readAloud : isPaused ? ui.resume : ui.pause}
                </button>
                {isSpeaking && (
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
                    if (isSpeaking && activeIdx !== null) speakFrom(activeIdx, nextRate, lang);
                  }}
                  className="bg-slate-900 border border-slate-700 text-xs rounded-lg px-2 py-1 text-slate-200"
                >
                  <option value={0.85}>{ui.slow}</option>
                  <option value={1}>{ui.normal}</option>
                  <option value={1.25}>{ui.fast}</option>
                </select>
              </div>
            </div>
          ) : (
            <div className="text-xs text-slate-400">{ui.noAudio}</div>
          )}
        </div>

        {/* Scrollable Content */}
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
                  {speechSupported && (
                    <button
                      onClick={() => speakFrom(idx, rate, lang)}
                      className="px-2.5 py-1 rounded-lg text-[11px] font-semibold bg-slate-800 hover:bg-slate-700 text-teal-300 border border-slate-700"
                    >
                      {ui.listen}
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
