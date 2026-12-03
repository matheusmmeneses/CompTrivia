<div align="center">

```
 ╔════════════════════════════════════════════════════════╗
 ║                                                        ║
 ║        C  O  M  P   T  R  I  V  I  A                   ║
 ║                                                        ║
 ║   > BIOS v1.0 ............................ OK          ║
 ║   > MEMORY TEST ...................... 640K OK         ║
 ║   > 7 PROMPTS · 25 SECONDS · RARE ANSWERS DIVE_        ║
 ║                                                        ║
 ╚════════════════════════════════════════════════════════╝
```

### The daily computer-science trivia where the **rarest** answer wins.

There are only 10 types of people in the world: those who understand binary and those who don’t.

![Next.js](https://img.shields.io/badge/Next.js-15-000?logo=nextdotjs)
![TypeScript](https://img.shields.io/badge/TypeScript-strict-3178c6?logo=typescript&logoColor=white)
![SQLite](https://img.shields.io/badge/SQLite-node%3Asqlite-003b57?logo=sqlite)
![Languages](https://img.shields.io/badge/i18n-EN%20·%20PT--BR%20·%20ES-5ef2c8)
![Launch](https://img.shields.io/badge/launch-2027--01--01-ffd24a)
![Tests](https://img.shields.io/badge/tests-passing-4fd27a)

[How to play](#%EF%B8%8F-how-to-play) · [Features](#-features) · [Accounts](#-accounts-friends-and-badges) · [Security](#-security-and-privacy) · [Questions](#-the-questions) · [Run it](#-run-it-locally) · [Contributing](#-contributing)

</div>

---

## 🕹️ How to play

CompTrivia opens on **January 1, 2027**. Until then the site shows a countdown; after that, a new
edition boots up **every day at 00:00 GMT**, weekends included: 365 editions in 2027.

Everyone in the world gets the same **7 prompts**, like *"Name a programming language influenced
by Simula"*. For each one you have **25 seconds**:

- Type an answer and press Enter. If it's accepted, it's locked in and you move on.
- **Wrong guesses cost nothing.** The game says *"Invalid answer"*, clears the box and the clock
  keeps running, so keep trying.
- Close but not quite (`Pyhton`)? You get a **"Did you mean…?"**: press Enter again to confirm.
- If the time runs out with no accepted answer, that prompt scores 0.

Any accepted answer scores, but **rarer answers score more** and drag your data packet deeper
into the machine:

| | Tier | Points per answer | What it means |
|:-:|---|:-:|---|
| ⬛ | **Page fault** | 0 | Time ran out |
| 🟫 | **Magnetic Tape** | 1 – 24 | The answer everyone thought of first |
| 🟧 | **SSD** | 25 – 39 | Solid, a bit off the beaten path |
| 🟨 | **RAM** | 40 – 54 | Main memory: now we're talking |
| 🟩 | **L2 Cache** | 55 – 69 | Close to the core |
| 🟦 | **L1 Cache** | 70 – 84 | Very few players get here |
| 🟪 | **Register** | 85 – 100 | Inside the CPU. Absurdly rare |


```
Name a programming language influenced by Simula
C++ ................ 12 pts  🟫  tape
Smalltalk .......... 61 pts  🟩  L2
BETA ............... 98 pts  🟪  register   ← one in a million
```

The best possible day is **700 points**. At the end you get a **core dump**:

- your score against everyone who played that day ("better than 84% of today's 1,204 players");
- a dive log of your 7 answers and every accepted answer with its value;
- an emoji grid to share as text, on WhatsApp, X or Telegram, or as an **Instagram story image**.

```
CompTrivia #42 · 512/700 · L1 Cache
🟪🟦⬛🟩🟨🟧🟦
```

**Missed a day?** Open the **Archive** to play previous editions. Yesterday's still counts until
00:00 GMT; older ones are **practice**: you see how you would have ranked among that day's
players, but they don't change your score or your streak.

## ✨ Features

<table>
<tr>
<td width="50%" valign="top">

**🎮 The game**
- Pixel-art **CRT monitor** with a BIOS boot and a canvas cutaway of the machine
- Typos forgiven (`Pyhton` → Python), but `Java` ≠ `JavaScript` and `C` ≠ `C#` ≠ `C++`
- Answers in any of the three languages: *Linguagem de montagem* = *Assembly language*
- Trilingual UI: **English · Português · Español**
- **8-bit sound effects** (synthesized, no audio files), with an on/off switch in Settings
- **Less animations** mode for slower computers

</td>
<td width="50%" valign="top">

**🌐 Social**
- Real **score distribution** of the day
- **Accounts** with Google or username + password
- **Friends leaderboard**, streaks and best result
- A **career ladder of badges**, from Intern to *Computer Master*
- **Suggestions** tab: ideas and bug reports go straight to the developer

</td>
</tr>
<tr>
<td valign="top">

**🧠 Fair by design**
- The server **re-scores** every result, so points can't be faked
- Tempting wrong answers (`reject` lists) are never "corrected" into right ones
- One result per player per edition, even across devices
- Tomorrow's questions can't be fetched early
- The question text can't be copied

</td>
<td valign="top">

**📚 Data you can trust**
- Rarity from **Wikidata** and **Wikipedia pageviews**, later from **real player picks**
- Append-only calendar: a day already played never changes
- Public archive of finished editions as **JSON** and **CSV**

</td>
</tr>
</table>

## 👥 Accounts, friends and badges

You can play without an account. Your results stay on your device and still count in the day's
statistics. Sign in, with Google or a username and password, to keep your streaks across devices,
add friends and climb the badge ladder. Results you played before signing in are moved to your
account.

**Usernames.** Choose one when you sign up; with Google it starts from your Google name
(`Ada Lovelace` → `ada_lovelace`). Change it any time with **Change username** in the Account
tab: the first change is free, then once every 7 days. Usernames are unique (`Ada` and `ada`
are the same name). Two kinds are refused:

- **Reserved:** names that pose as staff or the game (`admin`, `support_team`, `moderator`,
  `comptrivia`...), including disguised spellings like `4dm1n`;
- **Offensive:** slurs and profanity in English, Portuguese and Spanish, including leetspeak,
  stretched letters and underscores.

**Badges.** Your account score is the sum of every day you played. Each step of the career ladder
is harder than the last:

| Badge | Account score |
|---|--:|
| Intern | 0 |
| Junior Dev | 1,000 |
| Mid-level Dev | 3,000 |
| Senior Dev | 7,000 |
| Staff Engineer | 15,000 |
| Principal Engineer | 30,000 |
| Software Architect | 55,000 |
| CTO | 95,000 |
| **Computer Master** | 160,000 |

At about 200 points a day, that is Junior in a week, Senior in a month and Computer Master after
more than two years. One gold badge can't be earned at all: **Game Creator** belongs to the
creator's account, and the creator's username is reserved for it.

**Suggestions.** The Suggestions tab sends an improvement, a bug, a question idea or anything else.
Signed-in players can tick **Send anonymously** so no account is linked. No email or personal data
is ever collected.

## 🔒 Security and privacy

- **No personal data:** no email is stored, not even for Google accounts (only an account id).
  Passwords are hashed with **scrypt**, and sessions are random tokens of which only a hash is kept.
- **Attacks blocked:**
  - every SQL query is parameterized;
  - player text is always shown as text, never as HTML;
  - state-changing requests must come from the site itself (CSRF);
  - a strict **Content-Security-Policy** and anti-framing headers;
  - request bodies are capped at 16 KB;
  - **rate limits** on sign-in, sign-up, results, suggestions and the archive.
- `npm audit` reports **0 vulnerabilities**.

## 📚 The questions

About **3,000** questions in English, Portuguese and Spanish: hand-written computer science
prompts plus questions built from Wikidata, each checked for enough answers, clean spellings and
no near-duplicates. The 2027 calendar has **365 editions × 7 = 2,555 prompts**, none repeated,
with categories spread through the year so most days are about software, languages, systems and
the people of computing.

The browser only ever receives the questions of the edition being played, and never before its
day.

## 🚀 Run it locally

**Requirement:** Node.js **22.13+** (for the built-in SQLite).

```bash
git clone <repository-url> comptrivia && cd comptrivia
npm install
npm run dev            # → http://localhost:3000
```

| Command | What it does |
|---|---|
| `npm run dev` | Development server with hot reload |
| `npm test` | Test suite |
| `npm run typecheck` | Type check |
| `npm run build` / `npm start` | Production build and server |

The public code comes with a few **demo questions** (planets, months, instruments...). The
game's real questions are not in this repository: they only exist on the game's server.

Google sign-in is optional: without it, username + password accounts work out of the box.

## 🤝 Contributing

Ideas, question suggestions and bug reports are very welcome, and they all come to me:

- in the game, through the **Suggestions** tab (you can send it anonymously);
- or by opening an **issue** here on GitHub.

I review every suggestion and make the changes myself, so pull requests are not accepted.
Please don't post spoilers for upcoming editions. 🙂

## 🙏 Credits

- Data: [Wikidata](https://www.wikidata.org) (CC0), [Wikimedia pageviews API](https://wikimedia.org/api/rest_v1/),
  queried through [QLever](https://qlever.cs.uni-freiburg.de) (University of Freiburg)
- Fonts: [Silkscreen](https://fonts.google.com/specimen/Silkscreen) and [VT323](https://fonts.google.com/specimen/VT323) (SIL Open Font License)
- Created by **@matheus_mendonca**, the one with the gold badge
- Inspired by the joy of daily word and trivia games

## 📜 License

**Source available, view only.** You can read and study the code, but not modify it, copy it
into other projects or redistribute it without permission. This is not an open-source license.
The game's questions, answers and calendar are not published. See [LICENSE](LICENSE).

<div align="center">

```
> SHUTDOWN -h now ........ see you at 00:00 GMT_
```

</div>
