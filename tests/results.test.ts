import { describe, expect, it } from "vitest";
import { questionsForEdition } from "@/lib/daily";
import { betterThan, MAX_TOTAL, scoreSubmission, smoothCurve } from "@/lib/results";
import { pointsFor } from "@/lib/scoring";
import { SqliteScoreStore } from "@/lib/server/scoreStore";
import { openDatabase } from "@/lib/server/db";
import { getBank } from "@/lib/server/bank";

const pool = getBank().all;
const of = (n: number) => questionsForEdition(n, pool);
const PLAYER = "0f8fad5b-d9cb-469f-a165-70867728950e";

function validBody(edition = 3) {
  const qs = questionsForEdition(edition, pool);
  return { edition, playerId: PLAYER, answers: qs.map((q, i) => (i === 2 ? null : q.answers[0]!.id)) };
}

describe("scoreSubmission", () => {
  it("scores from the data, not from the client", () => {
    const body = validBody();
    const qs = questionsForEdition(3, pool);
    const r = scoreSubmission(body, of, 3);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.points[2]).toBe(0);
    expect(r.points[0]).toBe(pointsFor(qs[0]!.answers[0]!.rarity));
    expect(r.total).toBe(r.points.reduce((s, p) => s + p, 0));
  });

  it("accepts today and yesterday only", () => {
    expect(scoreSubmission(validBody(3), of, 4).ok).toBe(true);
    expect(scoreSubmission(validBody(2), of, 4).ok).toBe(false);
    expect(scoreSubmission(validBody(5), of, 4).ok).toBe(false);
  });

  it("rejects answers from another question, wrong length and bad ids", () => {
    const body = validBody();
    const other = questionsForEdition(3, pool)[1]!.answers[0]!.id;
    expect(scoreSubmission({ ...body, answers: [other, ...body.answers.slice(1)] }, of, 3).ok).toBe(false);
    expect(scoreSubmission({ ...body, answers: body.answers.slice(1) }, of, 3).ok).toBe(false);
    expect(scoreSubmission({ ...body, playerId: "x" }, of, 3).ok).toBe(false);
    expect(scoreSubmission({ ...body, answers: [7, ...body.answers.slice(1)] }, of, 3).ok).toBe(false);
    expect(scoreSubmission(null, of, 3).ok).toBe(false);
  });
});

describe("betterThan / smoothCurve", () => {
  const h = new Array<number>(MAX_TOTAL + 1).fill(0);
  h[100] = 2;
  h[200] = 1;
  h[300] = 1;

  it("counts strictly lower totals", () => {
    expect(betterThan(h, 100)).toBe(0);
    expect(betterThan(h, 250)).toBe(0.75);
    expect(betterThan(h, 700)).toBe(1);
    expect(betterThan(new Array(701).fill(0), 300)).toBe(0);
  });

  it("smoothCurve is normalized with 71 bins", () => {
    const c = smoothCurve(h);
    expect(c).toHaveLength(71);
    expect(c.reduce((s, v) => s + v, 0)).toBeCloseTo(1, 10);
    expect(c[10]!).toBeGreaterThan(c[30]!);
  });
});

describe("SqliteScoreStore", () => {
  it("keeps the first result per player and edition", () => {
    const store = new SqliteScoreStore(openDatabase(":memory:"));
    expect(store.submit(1, "a".repeat(16), [10], 120)).toBe(true);
    expect(store.submit(1, "a".repeat(16), [99], 600)).toBe(false);
    expect(store.submit(1, "b".repeat(16), [10], 120)).toBe(true);
    expect(store.submit(2, "a".repeat(16), [10], 300)).toBe(true);
    const h = store.histogram(1);
    expect(h).toHaveLength(MAX_TOTAL + 1);
    expect(h[120]).toBe(2);
    expect(h[600]).toBe(0);
    expect(store.histogram(2)[300]).toBe(1);
  });
});
