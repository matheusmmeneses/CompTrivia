# Architecture

How CompTrivia works under the hood. For the quick tour see the [README](../README.md).

## Overview

```mermaid
flowchart LR
    subgraph Browser
      UI[Game.tsx<br/>CRT UI + canvas scene]
      LS[(localStorage<br/>progress, settings)]
    end
    subgraph Server["Next.js server (Node)"]
      ED[/api/edition/]
      RES[/api/results/]
      ARC[/api/editions/]
      AUTH[/api/auth/* · /api/me · /api/friends/]
      BANK[bank.ts<br/>questions + schedule]
      DB[(SQLite<br/>.data/comptrivia.db)]
    end
    UI -- today's 7 questions --> ED --> BANK
    UI -- answers on finish --> RES --> DB
    RES -- score histogram --> UI
    ARC --> DB
    AUTH --> DB
    UI <--> LS
```

- The **browser** only ever receives the 7 questions of the edition it plays (`GET /api/edition?n=N`).
  Future editions stay on the server.
- Answer **matching runs in the browser** (instant feedback); the **server re-scores** every result
  from the answer ids, so points cannot be faked.
- **Editions**: every day at 00:00 GMT from 2027-01-01 (the days of the week are set in
  `EDITION_WEEKDAYS`, `lib/daily.ts`; a day without an edition keeps the previous one open). Before launch the site shows a countdown; `npm run dev` adds an unsaved test run.

## Answer matching

`lib/normalize.ts`, `lib/distance.ts`, `lib/matcher.ts` (pure functions, heavily tested).

1. **Normalize**: accents removed, lowercase, everything except letters, digits, `#` and `+`
   dropped — so `C`, `C#` and `C++` stay distinct, and `Node.js` = `node js`.
2. **Exact match** on any alias wins.
3. **Fuzzy match** (Levenshtein + adjacent transposition) only for keys of 5+ characters:
   1 edit for 5–8 characters, 2 edits for 9+. The budget uses the shorter key.
4. The closest owner must be **unique**. Ties between answers are "ambiguous"; if a `reject`
   entry is closest (or tied), the input is wrong — players never get the benefit of the doubt
   toward a wrong answer.
5. **"Did you mean"**: a near miss beyond the typo budget (or a related `suggest` term such as
   `Node.js` → JavaScript) proposes one answer, once per question; the player confirms by
   sending again. Can be turned off in Settings.

## Scoring and depth

- `points = round(10 + 90 × rarity)`: 10 for the most obvious answer, 100 for the rarest.
- Six tiers named after the memory hierarchy, from magnetic tape to CPU registers. The day's
  tier is the average over the 7 questions; the data packet in the scene sinks accordingly.

## Rarity

Rarity is always **relative to the other answers of the same question** (0 = most obvious, 1 = most
obscure), squeezed into [0.02, 0.98]:

```
rarity = (log_scale + rank) / 2
```

The log part keeps real gaps; the rank part stops one huge outlier from flattening everyone else.

| Questions | Popularity signal |
| --- | --- |
| Hand-written (`data/questions.source.json`) | 90 days of English Wikipedia pageviews (redirects resolved), optional PyPI downloads / GitHub stars, `manual_rarity` fallback, `rarity_override` to pin an answer. |
| Generated (`data/generated/*.json`) | Wikidata sitelinks: how many Wikipedias have an article about the answer. |
| Both, over time | `npm run rarity -- --players` blends in what real players picked. Weight 0 under 30 players per question, up to 2× the prior at 300+. |

## Data

The questions, answers and edition calendar are **not part of this repository**. They live in a
private repository that is checked out as `data/` locally and on the server (the public code
ignores `data/`). When `data/` is missing, `lib/server/bank.ts` falls back to `data-sample/`:
ten demo questions with no calendar, so every edition is drawn from them. That is enough to run
the game and the tests.

| Source | What it is |
| --- | --- |
| `data/` (private) | The question bank and the append-only calendar: a day already played never changes. |
| `data-sample/` | Demo questions for the public code. |
| SQLite `results` | One row per player and edition: total, points, and what they picked per question. |
| `GET /api/editions[?format=json\|csv]` | Archive of finished editions: prompts → tiers (deepest first) → answers with points and how many players picked them. Today's edition is never exposed. |

## Backend

- **Storage**: SQLite through Node's built-in `node:sqlite` (Node 22.13+), file `.data/comptrivia.db`
  (`COMPTRIVIA_DB` to move it). Schema and migrations in `lib/server/db.ts`. Needs a persistent
  disk; on serverless hosts, implement `ScoreStore` (`lib/server/scoreStore.ts`) over a hosted DB.
- **Results**: `POST /api/results` (edition, anonymous random player id, answer ids). Only today's
  and the previous edition are accepted; first result per player wins; a signed-in user counts
  once per edition across devices.
- **Accounts**: username + password (scrypt) or Google OAuth (authorization code flow, state
  cookie checked in constant time). Sessions are random tokens in an HttpOnly, SameSite=Lax
  cookie; only their SHA-256 is stored. Cookie-authenticated routes accept same-origin JSON only.
  Login and registration are rate-limited.
- **Usernames**: chosen at sign-up, or derived from the Google name, and changeable in the
  Account tab (`POST /api/me/username`; first change free, then once every 7 days).
  `lib/server/usernamePolicy.ts` refuses names that pose as staff, the game or its creator and
  offensive ones (en/pt/es, leetspeak and stretched letters included).
- **Growth**: finished editions (older than yesterday, which no longer accept results) are
  counted once and kept in memory, and their archive is served with a one-day cache header;
  expired sessions are purged hourly. Backups: `npm run backup` snapshots and Litestream
  (`litestream.yml`, see docs/DEPLOY.md).
- **Suggestions**: `POST /api/feedback` stores ideas and bug reports in the `feedback` table and,
  if `FEEDBACK_WEBHOOK_URL` is a Discord/Slack webhook, forwards them there with mentions disabled.
- **Friends**: requests by username, accept/decline/remove; the leaderboard ranks today's totals.
- **Records and badges**: streaks, best result, days played and account score are computed from
  the results table (`lib/account.ts`). Badges follow a career ladder whose gaps grow at every step.
- **Domain**: everything domain-dependent (OAuth redirects, Secure cookies, origin checks) goes
  through `PUBLIC_URL` (`lib/server/site.ts`).

## Security

- **Injection**: every SQL statement is parameterized; React renders user text as text (no
  `dangerouslySetInnerHTML`, no `eval`).
- **CSRF**: state-changing routes accept only same-origin `application/json` (`lib/server/http.ts`).
- **Headers** (`next.config.ts`): Content-Security-Policy (`default-src 'self'`, no framing, no
  plugins), `X-Frame-Options: DENY`, `nosniff`, strict referrer, Permissions-Policy, COOP and, in
  production, HSTS. `X-Powered-By` is off.
- **Input**: bodies over 16 KB are refused; names and messages lose control and bidi-override
  characters and are length-capped (`lib/server/sanitize.ts`).
- **Abuse**: per-IP and per-account rate limits on login, registration, results, suggestions and the
  archive (`lib/server/rateLimit.ts`; the client IP is the last `X-Forwarded-For` hop, or none with
  `TRUST_PROXY=0`).
- **Secrets**: scrypt password hashes and session-token hashes never leave the server.
- `tests/security.test.ts` replays these attacks (CSRF, SQL injection, XSS, forged sessions, brute
  force, score tampering, spoilers, webhook abuse) against the real route handlers.

## Tests

- `npm test` — Vitest: matcher, scoring, calendar, sharing, stats, accounts, friends, Google
  callback, archive, security (attack replays), and **every question in the bank** (unique ids, matcher-valid, enough answers).
- `npm run test:py` — Python `unittest`: rarity builder, schedule builder, question generator (offline).
