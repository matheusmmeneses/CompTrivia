import { editionDate, questionsForEdition } from "./daily";
import type { Question } from "./types";

/**
 * The fixed calendar of the game, like a list of "dives": each edition has a date and its
 * questions, written once by scripts/build_schedule.py and never changed afterwards, so
 * adding or editing questions can never reshuffle a day that was already played.
 *
 * The question bank itself is large and lives on the server (lib/server/bank.ts); the
 * browser only receives the 7 questions of the edition it plays (GET /api/edition).
 */
export interface ScheduledEdition {
  n: number;
  date: string;
  questions: string[];
}
export interface ScheduleFile {
  schema_version: 1;
  editions: ScheduledEdition[];
}

/** Response of GET /api/edition?n=N. */
export interface EditionPayload {
  n: number;
  date: string;
  questions: Question[];
}

export { editionDate };

/**
 * Questions of edition n: from the schedule when it has the edition and every id exists,
 * otherwise a deterministic shuffle of the whole bank so the game never stops.
 */
export function resolveEdition(
  n: number,
  schedule: ReadonlyMap<number, ScheduledEdition>,
  byId: ReadonlyMap<string, Question>,
  all: readonly Question[],
): Question[] {
  const entry = schedule.get(n);
  if (entry) {
    const qs = entry.questions.map((id) => byId.get(id));
    if (qs.every((q): q is Question => q !== undefined)) return qs;
  }
  return questionsForEdition(n, all);
}

/** Problems in the schedule (unknown ids, wrong dates, gaps, repeats). */
export function validateSchedule(schedule: ScheduleFile, ids: ReadonlySet<string>, perDay: number): string[] {
  const problems: string[] = [];
  const seen = new Map<string, number>();
  schedule.editions.forEach((e, i) => {
    if (e.n !== i + 1) problems.push(`edition at position ${i + 1} has n=${e.n}`);
    if (e.date !== editionDate(e.n)) problems.push(`edition ${e.n}: date ${e.date}, expected ${editionDate(e.n)}`);
    if (e.questions.length !== perDay) problems.push(`edition ${e.n}: ${e.questions.length} questions`);
    if (new Set(e.questions).size !== e.questions.length) problems.push(`edition ${e.n}: repeated question`);
    for (const id of e.questions) {
      if (!ids.has(id)) problems.push(`edition ${e.n}: unknown question ${id}`);
      seen.set(id, (seen.get(id) ?? 0) + 1);
    }
  });
  return problems;
}

/** Ids scheduled more than once (the 2027 calendar must have none). */
export function repeatedQuestions(schedule: ScheduleFile): string[] {
  const count = new Map<string, number>();
  for (const e of schedule.editions) for (const id of e.questions) count.set(id, (count.get(id) ?? 0) + 1);
  return [...count].filter(([, c]) => c > 1).map(([id]) => id);
}
