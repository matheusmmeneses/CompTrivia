import "server-only";
import { buildArchive, type ArchiveEdition, type ArchiveIndexEntry } from "@/lib/archive";
import { editionFor } from "@/lib/daily";
import { editionDate } from "@/lib/editions";
import { editionQuestions } from "@/lib/server/bank";
import { getStore } from "./scoreStore";

/** Last edition that can be archived: yesterday (today's answers stay secret). */
export function lastClosedEdition(now = new Date()): number {
  return editionFor(now) - 1;
}

/**
 * Results are accepted for today's and yesterday's edition only, so an edition older than that
 * never changes again: its counts are read from the database once and kept in memory.
 */
export function isFinalEdition(n: number, now = new Date()): boolean {
  return n <= editionFor(now) - 2;
}

type Tally = { picks: Map<string, Map<string | null, number>>; players: number };
const finalTallies = new Map<number, Tally>();
const finalCounts = new Map<number, number>();

/** Forgets cached editions (tests, or after editing results by hand). */
export function clearArchiveCache(): void {
  finalTallies.clear();
  finalCounts.clear();
}

function playersOf(n: number, now: Date): number {
  const cached = finalCounts.get(n);
  if (cached !== undefined) return cached;
  const count = getStore().countFor(n);
  if (isFinalEdition(n, now)) finalCounts.set(n, count);
  return count;
}

function tallyOf(n: number, now: Date): Tally {
  const cached = finalTallies.get(n);
  if (cached) return cached;
  const tally = { picks: getStore().pickCounts(n), players: playersOf(n, now) };
  if (isFinalEdition(n, now)) finalTallies.set(n, tally);
  return tally;
}

export function archiveIndex(now = new Date()): ArchiveIndexEntry[] {
  const out: ArchiveIndexEntry[] = [];
  for (let n = lastClosedEdition(now); n >= 1; n--) out.push({ n, date: editionDate(n), players: playersOf(n, now) });
  return out;
}

export function archiveEdition(n: number, now = new Date()): ArchiveEdition {
  const { picks, players } = tallyOf(n, now);
  return buildArchive(n, editionDate(n), editionQuestions(n), picks, players);
}
