# Literature Online (Phase 2)

## How to Launch Online (Bolt.new or Vercel + Supabase)
1. **Create a free Supabase project** at https://supabase.com and enable **Anonymous Sign-Ins** under *Authentication -> Providers -> Anonymous*.
2. **Run the database setup**: Open *SQL Editor* in Supabase and run `supabase/migrations/001_literature_online_schema.sql`.
3. **Add your keys**: Set `VITE_SUPABASE_URL` and `VITE_SUPABASE_ANON_KEY` in `.env` (or connect Supabase in Bolt.new).
4. **Publish**: Run `npm install && npm run build` (or click Publish in Bolt.new).

# Literature — Royal Card Game

Play the classic team-based **Literature** card game online with friends, over local Wi-Fi, against smart AI bots, or via Pass & Play on a single device.

🌐 **Live App:** [https://literature.salmaali.in](https://www.google.com/search?q=https%3A%2F%2Fliterature.salmaali.in)

---

## Game Overview

- **Teams:** 6 players (**3v3**) or 8 players (**4v4**), split into **Team Gold** and **Team Cobalt**.
- **Deck:** 48 cards (all four `8`s removed), grouped into **8 sets of 6 cards**:
  - **Majors** (`9, 10, J, Q, K, A`) — **10 points** per suite
  - **Minors** (`2, 3, 4, 5, 6, 7`) — **5 points** per suite
  - Suits: Hearts (`♥`), Spades (`♠`), Diamonds (`♦`), Clubs (`♣`)
- **Winning:** Compete to score the most points out of **60** (with separate end-game tallies for **Maximum Points** and **Maximum Suites**).

---

## Game Modes

- **Online Multiplayer:** Real-time rooms with Supabase, live move feeds, voice chat, and spectator support.
- **Offline vs AI:** Play solo with **Casual**, **Smart**, or **Ruthless** AI teammates and opponents.
- **Pass & Play:** Share one phone or tablet with friends and pass turns around.
- **Local Wi-Fi:** Connect nearby devices on the same network.

---

## Room Types & Invite Links

When creating an online room, hosts can choose from three privacy options:

1. **Public:** Listed in the Lobby for everyone to join.
2. **Private (Invite):** Hidden from the Lobby; players join only with the **6-character room code** or **invite link**.
3. **Friends:** Automatically visible under **Friends' Rooms** for accepted friends (click to join anytime). Non-friends can still join using the room code or invite link.

Every room includes a **`Share Invite Link`** button (`https://literature.salmaali.in/?join=ROOMCODE`). Opening an invite link remembers the room code on the device and joins the player automatically whether they:
- are already logged in,
- log in with an existing account, or
- install the app, sign up, and log in first.

---

## Key Features

### Table & Calling Flow
- **Royal Deck artwork** (`public/icons/`) with custom cards, suit emblems, and rank glyphs.
- **Guided calling order:** On your turn, **PLAYERS** automatically moves below **`CHOOSE CARD`** and above **`CALL`** (*Suite → Rank → Player → Call*).
- **Quick Dropdown Picker:** Callers can also pick the next required choice directly inside the **Literature Table** without scrolling.
- **AutoFocus & Controls:** Smooth center-scroll on phones, subtle gold border pulse on laptops, 2-second scroll pause while reading the Move Feed, and an **`AutoFocus: On/Off`** toggle.
- **In-game Teammate Confirmation:** Clean Confirm / Cancel strip inside the table before calling a teammate (avoids accidental suite forfeits).
- **One-tap Continue Suite:** Quick pill after a steal to keep hunting the same suite.
- **Low-Card Highlights:** Subtle `1!` badge on players with 1 card left and dimmed rows for empty hands.
- **Suite Filter in Move Feed:** Filter past calls by suite (`♥M`, `♠m`, etc.).

### Social, Fun & Audio
- **Built-in Voice Chat** with per-player mute and host mute-all controls.
- **6 Animated Quick Reactions** with synthesized sound effects and an SFX volume slider.
- **30-Second Idle Nudge:** Gentle table glow and soft chime when a caller is idle (with a silent **`Mute Nudges`** toggle for the caller).
- **Spectator Mode & Live Guessing:** Watch matches live and guess `Has it ✅` / `Doesn't ❌` with a mini accuracy scoreboard.
- **Host Match Options:** **Lightning Mode** (15s turn timer), **Custom Team Names**, and optional **Memory Dots** helper for casual games.
- **Table Personalization:** **Table Felt Themes** (*Midnight, Emerald, Burgundy, Navy*), **Sound Moods** (*Royal, Arcade, Lounge*), and **Player Catchphrases** (*Yoink!, I knew it!, Plot twist!, Too easy!, Mind reader!, Oops!*).
- **Hot-Streak Flames & Suspense Animations:** `🔥3x` streak badges, suspense drumroll glow on big moments, and dramatic card-crack forfeit reveals.
- **Post-Match Recap & Leaderboard:** **Most Steals**, **Best Accuracy**, **Biggest Rivalry**, **Match Badges**, **Match Story Recap**, 1-click **Rematch (Keep / Shuffle Teams)**, and a live Supabase **Leaderboard**.

### Multilingual How-To-Play Guide
- Illustrated and narrated step-by-step guide available in **English (`en`)**, **Tamil (`ta`)**, and **Malayalam (`ml`)** inside `HowToPlayModal.tsx` and `public/guide/`.

---

## Tech Stack

- **Frontend:** React, TypeScript, Tailwind CSS, Vite, Lucide Icons, `canvas-confetti`
- **Backend & Real-time:** Supabase (Authentication, PostgreSQL, Realtime Broadcast & Presence)
- **Hosting:** Render (auto-deploys from the `main` branch)

---

## Local Development

1. **Install dependencies:**
   ```bash
   npm install
   ```

2. **Configure environment variables:**
   Create a `.env` file in the project root:
   ```env
   VITE_SUPABASE_URL=your_supabase_project_url
   VITE_SUPABASE_ANON_KEY=your_supabase_anon_key
   ```

3. **Run locally:**
   ```bash
   npm run dev
   ```

4. **Build for production:**
   ```bash
   npm run build
   ```

---

## Project Structure

```text
src/
  App.tsx                     # Screen routing, session check, & ?join= invite deep-link handler
  components/
    Lobby.tsx                 # Public, Invite, & Friends rooms, create/join flow, invite links
    WaitingRoom.tsx           # Team seating, host controls, voice chat, & Share Invite Link
    GameTable.tsx             # Online live game table, quick picker, nudges, reactions, themes
    OfflineTable.tsx          # Offline vs AI & Pass & Play table
    LeaderboardScreen.tsx     # Live player rankings & recent matches
    HowToPlayModal.tsx        # EN / TA / ML rules guide with synced audio timestamps
    SettingsPage.tsx          # Language, sound, & gameplay preferences
  lib/
    gameLogic.ts              # Deck, weighted scoring, AI moves, & card parsing
    soundEngine.ts            # Synthesized Web Audio sound effects
    i18n.ts                   # English, Tamil, & Malayalam translations
public/
  icons/                      # Royal Deck cards, emblems, ranks, & suite assets
  guide/                      # Guide audio (MP3), videos (MP4), & screenshots (PNG)
```

---

## Contributing / Deployment

Push changes to the **`main`** branch on GitHub — Render automatically builds and deploys the latest version to [literature.salmaali.in](https://www.google.com/search?q=https%3A%2F%2Fliterature.salmaali.in).
