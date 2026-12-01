import { MAX_POINTS, TIERS, type Tier } from "./scoring";

/** Total-score ranges of each final tier (shallow first), plus "page fault" below tape. */
export interface TierRange {
  tier: Tier | null;
  from: number;
  to: number;
}
export function tierRanges(questions: number): TierRange[] {
  const shallowFirst = [...TIERS].reverse();
  const max = MAX_POINTS * questions;
  const ranges: TierRange[] = [{ tier: null, from: 0, to: shallowFirst[0]!.min * questions - 1 }];
  shallowFirst.forEach((tier, i) => {
    const next = shallowFirst[i + 1];
    ranges.push({ tier, from: tier.min * questions, to: next ? next.min * questions - 1 : max });
  });
  return ranges;
}
