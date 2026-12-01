import { MAX_POINTS, pointsFor, QUESTIONS_PER_DAY } from "./scoring";
import type { Question } from "./types";

/** Body of POST /api/results. The server recomputes the points from the answer ids. */
export interface ResultSubmission {
  edition: number;
  playerId: string;
  /** Accepted answer id per question of the edition, null for a miss. */
  answers: (string | null)[];
}

/** Response of GET/POST /api/results. */
export interface EditionStats {
  edition: number;
  /** Number of players who sent a result for this edition. */
  count: number;
  /** histogram[t] = players whose total is t, for t in 0..MAX_POINTS*QUESTIONS_PER_DAY. */
  histogram: number[];
}

export const MAX_TOTAL = MAX_POINTS * QUESTIONS_PER_DAY;
const PLAYER_ID = /^[A-Za-z0-9-]{16,64}$/;

export type Scored =
  | { ok: true; points: number[]; total: number; picks: Record<string, string | null> }
  | { ok: false; error: string };

/**
 * Validates a submission and scores it from the question data, so a client cannot send
 * arbitrary points: only answer ids that exist in that edition's questions count.
 * `currentEdition` bounds which editions are accepted (today and yesterday, for players who
 * finish right after midnight).
 */
export function scoreSubmission(
  body: unknown,
  questionsOf: (edition: number) => readonly Question[],
  currentEdition: number,
): Scored {
  if (typeof body !== "object" || body === null) return { ok: false, error: "body must be an object" };
  const { edition, playerId, answers } = body as Partial<ResultSubmission>;
  if (!Number.isInteger(edition)) return { ok: false, error: "edition must be an integer" };
  if (edition! < Math.max(1, currentEdition - 1) || edition! > currentEdition) return { ok: false, error: "edition not open" };
  if (typeof playerId !== "string" || !PLAYER_ID.test(playerId)) return { ok: false, error: "invalid playerId" };
  const questions = questionsOf(edition!);
  if (!Array.isArray(answers) || answers.length !== questions.length) {
    return { ok: false, error: `answers must have ${questions.length} entries` };
  }
  const points: number[] = [];
  const picks: Record<string, string | null> = {};
  for (let i = 0; i < questions.length; i++) {
    const id = answers[i];
    if (id === null) {
      points.push(0);
      picks[questions[i]!.id] = null;
      continue;
    }
    const answer = typeof id === "string" ? questions[i]!.answers.find((a) => a.id === id) : undefined;
    if (!answer) return { ok: false, error: `unknown answer at position ${i + 1}` };
    points.push(pointsFor(answer.rarity));
    picks[questions[i]!.id] = answer.id;
  }
  return { ok: true, points, total: points.reduce((s, p) => s + p, 0), picks };
}

/** Share of players with a strictly lower total. */
export function betterThan(histogram: readonly number[], total: number): number {
  const count = histogram.reduce((s, c) => s + c, 0);
  if (count === 0) return 0;
  let below = 0;
  for (let t = 0; t < Math.min(total, histogram.length); t++) below += histogram[t]!;
  return below / count;
}

/**
 * Curve for drawing: counts summed into bins of `width` points, smoothed with a small
 * binomial kernel and normalized to sum 1. Smoothing keeps the shape readable when few
 * people have played; the percentile itself always uses the raw histogram.
 */
export function smoothCurve(histogram: readonly number[], width = 10): number[] {
  const bins: number[] = [];
  for (let i = 0; i < histogram.length; i += width) bins.push(histogram.slice(i, i + width).reduce((s, v) => s + v, 0));
  const kernel = [1, 4, 6, 4, 1];
  const smooth = bins.map((_, i) => {
    let acc = 0;
    let wsum = 0;
    kernel.forEach((w, k) => {
      const j = i + k - 2;
      if (j >= 0 && j < bins.length) {
        acc += w * bins[j]!;
        wsum += w;
      }
    });
    return acc / wsum;
  });
  const sum = smooth.reduce((s, v) => s + v, 0);
  return sum > 0 ? smooth.map((v) => v / sum) : smooth;
}
