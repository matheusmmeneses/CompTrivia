import type { Locale } from "./types";

// ---------------------------------------------------------------- public shapes (API responses)

export interface PublicUser {
  id: string;
  username: string;
  displayName: string;
  hasPassword: boolean;
  hasGoogle: boolean;
  /** The game's creator (see CREATOR_BADGE). */
  creator: boolean;
}

export interface Records {
  /** Editions played in a row, ending today (or yesterday, if today is not played yet). */
  currentStreak: number;
  bestStreak: number;
  bestTotal: number;
  bestEdition: number | null;
  played: number;
  /** Account score: sum of every counted day's total. Drives the badges. */
  xp: number;
}

export interface MeResponse {
  user: PublicUser | null;
  records: Records | null;
  googleEnabled: boolean;
}

export interface FriendEntry {
  id: string;
  username: string;
  displayName: string;
  /** Today's total, or null if not played yet. */
  today: number | null;
  bestTotal: number;
  currentStreak: number;
  xp: number;
  isMe: boolean;
  creator: boolean;
}

export interface FriendsResponse {
  leaderboard: FriendEntry[];
  incoming: { id: string; username: string; displayName: string }[];
  outgoing: { id: string; username: string; displayName: string }[];
}

// ---------------------------------------------------------------- validation

export const USERNAME = /^[a-z0-9_]{3,20}$/;
export const PASSWORD_MIN = 8;

export function normalizeUsername(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const u = raw.trim().toLowerCase();
  return USERNAME.test(u) ? u : null;
}

// ---------------------------------------------------------------- records

/** Records from the editions a user has (one total per edition). */
export function computeRecords(results: readonly { edition: number; total: number }[], currentEdition: number): Records {
  const byEdition = new Map<number, number>();
  for (const r of results) byEdition.set(r.edition, r.total);
  const editions = [...byEdition.keys()].sort((a, b) => a - b);

  let bestStreak = 0;
  let run = 0;
  let prev = -Infinity;
  for (const e of editions) {
    run = e === prev + 1 ? run + 1 : 1;
    bestStreak = Math.max(bestStreak, run);
    prev = e;
  }

  let currentStreak = 0;
  let e = byEdition.has(currentEdition) ? currentEdition : currentEdition - 1;
  while (byEdition.has(e)) {
    currentStreak++;
    e--;
  }

  let bestTotal = 0;
  let bestEdition: number | null = null;
  let xp = 0;
  for (const [edition, total] of byEdition) {
    xp += total;
    if (total > bestTotal || (total === bestTotal && bestEdition === null)) {
      bestTotal = total;
      bestEdition = edition;
    }
  }
  return { currentStreak, bestStreak, bestTotal, bestEdition, played: editions.length, xp };
}

// ---------------------------------------------------------------- badges

export interface Badge {
  id: string;
  /** Account score (xp) needed. */
  min: number;
  /** 8x8 pixel icon, rows of "#" (filled) and "." (empty). */
  icon: string[];
  color: string;
  label: Record<Locale, string>;
}

/**
 * Career ladder. Each step is harder than the last: the gap to the next badge roughly
 * doubles (1k, 2k, 4k, 8k, 15k, 25k, 40k, 65k). At ~200 points a day that is about
 * Junior in a week, Senior in a month, Principal in five months and Computer Master
 * after more than two years of daily play.
 */
export const BADGES: readonly Badge[] = [
  {
    id: "intern",
    min: 0,
    color: "#a8764a",
    label: { en: "Intern", "pt-BR": "Estagiário", es: "Becario" },
    icon: ["........", "..####..", ".#....#.", ".#.##.#.", ".#....#.", "..####..", "...##...", "..####.."],
  },
  {
    id: "junior",
    min: 1000,
    color: "#ff8c42",
    label: { en: "Junior Dev", "pt-BR": "Dev Júnior", es: "Dev Junior" },
    icon: ["........", ".######.", ".#....#.", ".#.#..#.", ".#..#.#.", ".#....#.", ".######.", "..#..#.."],
  },
  {
    id: "mid",
    min: 3000,
    color: "#ffd24a",
    label: { en: "Mid-level Dev", "pt-BR": "Dev Pleno", es: "Dev Semi-senior" },
    icon: ["........", ".#....#.", "#......#", "#..##..#", "#......#", ".#....#.", "........", "........"],
  },
  {
    id: "senior",
    min: 7000,
    color: "#4fd27a",
    label: { en: "Senior Dev", "pt-BR": "Dev Sênior", es: "Dev Senior" },
    icon: ["...##...", "..####..", ".######.", "########", "...##...", "...##...", "...##...", "..####.."],
  },
  {
    id: "staff",
    min: 15000,
    color: "#4fa3ff",
    label: { en: "Staff Engineer", "pt-BR": "Staff Engineer", es: "Staff Engineer" },
    icon: ["#.#.#.#.", "########", "#......#", "#.####.#", "#.#..#.#", "#.####.#", "#......#", "########"],
  },
  {
    id: "principal",
    min: 30000,
    color: "#5ef2c8",
    label: { en: "Principal Engineer", "pt-BR": "Principal Engineer", es: "Principal Engineer" },
    icon: ["...#....", "..###...", ".#####..", "#######.", ".#####..", "..###...", "...#....", "........"],
  },
  {
    id: "architect",
    min: 55000,
    color: "#b06cff",
    label: { en: "Software Architect", "pt-BR": "Arquiteto de Software", es: "Arquitecto de Software" },
    icon: ["...##...", "..#..#..", ".#....#.", "########", ".#.##.#.", ".#.##.#.", ".#.##.#.", "########"],
  },
  {
    id: "cto",
    min: 95000,
    color: "#ff6ad5",
    label: { en: "CTO", "pt-BR": "CTO", es: "CTO" },
    icon: ["#..#..#.", "########", "#......#", "#.#..#.#", "#......#", "#.####.#", "#......#", "########"],
  },
  {
    id: "master",
    min: 160000,
    color: "#ffffff",
    label: { en: "Computer Master", "pt-BR": "Computer Master", es: "Computer Master" },
    icon: ["#.#..#.#", ".######.", "##.##.##", ".######.", ".##..##.", ".######.", "#.#..#.#", "........"],
  },
];

/**
 * Not earned with points: shown only on the creator's account, the Google account whose id is
 * CREATOR_GOOGLE_SUB on the server. Its username is reserved so nobody else can take it.
 */
export const CREATOR_USERNAME = "matheus_mendonca";
export const CREATOR_BADGE: Badge = {
  id: "creator",
  min: Number.POSITIVE_INFINITY,
  color: "#ffcc33",
  label: { en: "Game Creator", "pt-BR": "Criador do Jogo", es: "Creador del Juego" },
  icon: ["........", "#..##..#", "#.####.#", "########", "##.##.##", "########", "########", "........"],
};

export function badgeFor(xp: number): Badge {
  let current = BADGES[0]!;
  for (const b of BADGES) if (xp >= b.min) current = b;
  return current;
}

export function nextBadge(xp: number): Badge | null {
  return BADGES.find((b) => b.min > xp) ?? null;
}
