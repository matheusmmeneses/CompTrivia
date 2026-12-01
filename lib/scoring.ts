export const QUESTIONS_PER_DAY = 7;
export const SECONDS_PER_QUESTION = 25;
export const MAX_POINTS = 100;

export type TierId = "register" | "l1" | "l2" | "ram" | "ssd" | "tape";

export interface Tier {
  id: TierId;
  /** Minimum points for one answer (or the day's average) to reach this tier. */
  min: number;
  emoji: string;
  /** Accent color of the tier's layer in the scene; matches the emoji. */
  color: string;
}

/** Deepest first. Layers in the scene are drawn in reverse order (tape is the shallowest). */
export const TIERS: readonly Tier[] = [
  { id: "register", min: 85, emoji: "🟪", color: "#b06cff" },
  { id: "l1", min: 70, emoji: "🟦", color: "#4fa3ff" },
  { id: "l2", min: 55, emoji: "🟩", color: "#4fd27a" },
  { id: "ram", min: 40, emoji: "🟨", color: "#ffd24a" },
  { id: "ssd", min: 25, emoji: "🟧", color: "#ff8c42" },
  { id: "tape", min: 1, emoji: "🟫", color: "#a8764a" },
];

export const MISS_EMOJI = "⬛";

/** Points for a correct answer: 10 for the most obvious, 100 for the rarest. */
export function pointsFor(rarity: number): number {
  const r = Math.min(1, Math.max(0, rarity));
  return Math.round(10 + 90 * r);
}

export function tierForPoints(points: number): Tier | null {
  return TIERS.find((t) => points >= t.min) ?? null;
}

/** Final tier of the day: tier of the average over all 7 questions (misses count as 0). */
export function tierForTotal(total: number, questions = QUESTIONS_PER_DAY): Tier | null {
  return tierForPoints(total / questions);
}

/**
 * Depth in the scene for a running total, as a layer position.
 * layer -1 = surface (no points yet); 0 = tape ... 5 = register.
 * fraction = how far into that layer (0..1).
 * Layer boundaries are tier minimums × 7, so the final depth always sits in the final tier's layer.
 */
export function depthOf(total: number, questions = QUESTIONS_PER_DAY): { layer: number; fraction: number } {
  if (total <= 0) return { layer: -1, fraction: 1 };
  const shallowFirst = [...TIERS].reverse();
  const bounds = shallowFirst.map((t) => t.min * questions);
  const maxTotal = MAX_POINTS * questions;
  for (let i = shallowFirst.length - 1; i >= 0; i--) {
    const start = bounds[i]!;
    if (total >= start) {
      const end = i + 1 < bounds.length ? bounds[i + 1]! : maxTotal;
      return { layer: i, fraction: Math.min(1, (total - start) / (end - start)) };
    }
  }
  // 0 < total < tape minimum (only possible with fewer questions); treat as top of tape.
  return { layer: 0, fraction: 0 };
}
