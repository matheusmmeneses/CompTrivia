import { pointsFor, TIERS, tierForPoints, type TierId } from "./scoring";
import type { LocalizedText, Question } from "./types";

/**
 * Archive of a finished edition, shaped like a "dive" record:
 *   edition -> 7 prompts -> answer tiers (deepest first) -> answers with how many players picked them.
 * Today's edition is never archived (it would spoil the answers).
 */
export interface ArchiveAnswer {
  id: string;
  answer: string;
  points: number;
  /** Players who gave this answer. */
  players: number;
}
export interface ArchiveTier {
  name: TierId;
  points: number;
  /** Number of distinct accepted answers in this tier. */
  count: number;
  picks: ArchiveAnswer[];
}
export interface ArchivePrompt {
  number: number;
  id: string;
  category: string;
  q: LocalizedText;
  /** Number of accepted answers. */
  accepted: number;
  /** Players who got an accepted answer / who missed. */
  answered: number;
  missed: number;
  tiers: ArchiveTier[];
}
export interface ArchiveEdition {
  n: number;
  date: string;
  players: number;
  prompts: ArchivePrompt[];
}
export interface ArchiveIndexEntry {
  n: number;
  date: string;
  players: number;
}

/** Builds the archive of one edition from its questions and the players' pick counts. */
export function buildArchive(
  n: number,
  date: string,
  questions: readonly Question[],
  pickCounts: Map<string, Map<string | null, number>>,
  players: number,
): ArchiveEdition {
  return {
    n,
    date,
    players,
    prompts: questions.map((q, i) => {
      const counts = pickCounts.get(q.id) ?? new Map<string | null, number>();
      const tiers: ArchiveTier[] = TIERS.map((tier) => ({ name: tier.id, points: tier.min, count: 0, picks: [] as ArchiveAnswer[] }));
      for (const a of q.answers) {
        const points = pointsFor(a.rarity);
        const tierId = tierForPoints(points)?.id ?? "tape";
        const tier = tiers.find((t) => t.name === tierId)!;
        tier.count++;
        tier.picks.push({ id: a.id, answer: a.display.en, points, players: counts.get(a.id) ?? 0 });
      }
      for (const t of tiers) t.picks.sort((a, b) => b.players - a.players || b.points - a.points || a.answer.localeCompare(b.answer));
      const answered = [...counts].reduce((s, [id, c]) => (id === null ? s : s + c), 0);
      return {
        number: i + 1,
        id: q.id,
        category: q.category,
        q: q.prompt,
        accepted: q.answers.length,
        answered,
        missed: counts.get(null) ?? 0,
        tiers: tiers.filter((t) => t.count > 0),
      };
    }),
  };
}

const CSV_HEADER = ["edition", "date", "prompt_number", "prompt", "accepted_answers", "tier", "points", "answer", "players"];

function csvCell(value: string | number): string {
  const s = String(value);
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

/** Flat export: one row per accepted answer, like answers.csv. */
export function archiveCsv(editions: readonly ArchiveEdition[]): string {
  const rows = [CSV_HEADER.join(",")];
  for (const e of editions) {
    for (const p of e.prompts) {
      for (const t of p.tiers) {
        for (const a of t.picks) {
          rows.push([e.n, e.date, p.number, p.q.en, p.accepted, t.name, a.points, a.answer, a.players].map(csvCell).join(","));
        }
      }
    }
  }
  return rows.join("\n") + "\n";
}
