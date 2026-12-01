import { describe, expect, it } from "vitest";
import { tierRanges } from "@/lib/stats";
import { tierForTotal } from "@/lib/scoring";

describe("tierRanges", () => {
  it("tiles 0..700 without gaps and agrees with tierForTotal", () => {
    const ranges = tierRanges(7);
    expect(ranges[0]!.from).toBe(0);
    expect(ranges.at(-1)!.to).toBe(700);
    for (let i = 1; i < ranges.length; i++) expect(ranges[i]!.from).toBe(ranges[i - 1]!.to + 1);
    for (const r of ranges) {
      expect(tierForTotal(r.from)?.id ?? null).toBe(r.tier?.id ?? null);
      expect(tierForTotal(r.to)?.id ?? null).toBe(r.tier?.id ?? null);
    }
  });
});
