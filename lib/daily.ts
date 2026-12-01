import type { Question } from "./types";
import { QUESTIONS_PER_DAY } from "./scoring";

/**
 * Everyone plays the same edition. A new edition comes out at 00:00 GMT on every day listed
 * in EDITION_WEEKDAYS (today: all seven). On a day without an edition, the previous one stays
 * open. scripts/build_schedule.py mirrors this calendar.
 */
export const GAME_TIME_ZONE = "UTC";
/** Offset of GAME_TIME_ZONE: the day turns at 00:00 GMT for everyone. */
const GAME_UTC_OFFSET = "Z";
/** Edition #1: the game goes live on this day. */
export const LAUNCH_DATE = "2027-01-01";
/** Changing this reshuffles every future edition. Never change it after launch. */
const SHUFFLE_SEED = 0x5eed_c0de;

const DAY_MS = 86_400_000;

/** "YYYY-MM-DD" of `now` in the game time zone. */
export function gameDate(now: Date): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: GAME_TIME_ZONE,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(now);
}

function dayNumber(isoDate: string): number {
  return Math.round(Date.parse(`${isoDate}T00:00:00Z`) / DAY_MS);
}

/** Days of the week with a new edition: 0 = Sunday ... 6 = Saturday. Every day of the week. */
export const EDITION_WEEKDAYS: ReadonlySet<number> = new Set([0, 1, 2, 3, 4, 5, 6]);

/** Day 0 (1970-01-01) was a Thursday. */
function isWeekdayNumber(day: number): boolean {
  const dow = (((day + 4) % 7) + 7) % 7;
  return EDITION_WEEKDAYS.has(dow);
}

/** Edition days in [from, to] (day numbers, inclusive). */
function weekdaysBetween(from: number, to: number): number {
  if (to < from) return 0;
  const days = to - from + 1;
  let count = Math.floor(days / 7) * EDITION_WEEKDAYS.size;
  for (let d = from + Math.floor(days / 7) * 7; d <= to; d++) if (isWeekdayNumber(d)) count++;
  return count;
}

/** Is `now` a day with a new edition (GMT)? */
export function isEditionDay(now: Date): boolean {
  return isWeekdayNumber(dayNumber(gameDate(now)));
}

/**
 * Edition open at `now`: #1 is LAUNCH_DATE, then +1 on every edition day. On a day without
 * an edition it is the previous one. Before launch it is 0 or negative.
 */
export function editionFor(now: Date): number {
  const today = dayNumber(gameDate(now));
  const launch = dayNumber(LAUNCH_DATE);
  if (today < launch) return today - launch + 1;
  return weekdaysBetween(launch, today);
}

/** "YYYY-MM-DD" of edition n: the n-th edition day from LAUNCH_DATE. */
export function editionDate(n: number): string {
  let day = dayNumber(LAUNCH_DATE);
  while (!isWeekdayNumber(day)) day++;
  for (let k = 1; k < n; k++) {
    day++;
    while (!isWeekdayNumber(day)) day++;
  }
  return new Date(day * DAY_MS).toISOString().slice(0, 10);
}

export function isLaunched(now: Date): boolean {
  return editionFor(now) >= 1;
}

/** Milliseconds until launch (midnight of LAUNCH_DATE in the game time zone); 0 after it. */
export function msUntilLaunch(now: Date): number {
  return Math.max(0, Date.parse(`${LAUNCH_DATE}T00:00:00${GAME_UTC_OFFSET}`) - now.getTime());
}

/** Milliseconds until the next edition starts (next edition day at 00:00 GMT). */
export function msUntilNextEdition(now: Date): number {
  let day = dayNumber(gameDate(now)) + 1;
  while (!isWeekdayNumber(day)) day++;
  return Math.max(0, day * DAY_MS - now.getTime());
}

/** Deterministic PRNG (mulberry32). */
export function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Fisher-Yates with a seeded PRNG. Input is sorted by id first so file order does not matter. */
export function seededOrder<T extends { id: string }>(items: readonly T[], seed = SHUFFLE_SEED): T[] {
  const out = [...items].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  const rand = mulberry32(seed);
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    [out[i], out[j]] = [out[j]!, out[i]!];
  }
  return out;
}

/**
 * The questions of an edition: consecutive slices of one fixed shuffle of the pool,
 * so nothing repeats until the whole pool has been used.
 */
export function questionsForEdition(edition: number, pool: readonly Question[], perDay = QUESTIONS_PER_DAY): Question[] {
  if (pool.length === 0) return [];
  const order = seededOrder(pool);
  const count = Math.min(perDay, order.length);
  const start = ((edition - 1) * perDay) % order.length;
  return Array.from({ length: count }, (_, k) => order[(start + k) % order.length]!);
}
