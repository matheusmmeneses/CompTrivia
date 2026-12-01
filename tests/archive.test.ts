/** Playing previous editions (practice) and the 8-bit sound switch. */
import { describe, expect, it } from "vitest";
import { emptyRecord, streak, type EditionRecord } from "@/lib/storage";
import { DEFAULT_SETTINGS } from "@/lib/settings";
import { play, setSoundEnabled } from "@/lib/sound";

const done = (edition: number, extra: Partial<EditionRecord> = {}): EditionRecord => ({
  ...emptyRecord(edition),
  answers: Array.from({ length: 7 }, (_, i) => ({ questionId: `q${i}`, input: "x", answerId: "a", points: 10 })),
  finished: true,
  ...extra,
});

describe("archive games", () => {
  it("practice games from the archive never build a streak", () => {
    // Played on their day: 8, 9, 10. Played later from the archive: 5, 6, 7.
    const records = new Map<number, EditionRecord>([
      [5, done(5, { archive: true })],
      [6, done(6, { archive: true })],
      [7, done(7, { archive: true })],
      [8, done(8)],
      [9, done(9)],
      [10, done(10)],
    ]);
    const load = (e: number) => records.get(e) ?? emptyRecord(e);
    expect(streak(10, load)).toBe(3);

    // Filling a gap later doesn't reconnect the streak either.
    records.set(9, done(9, { archive: true }));
    expect(streak(10, load)).toBe(1);
  });

  it("a finished practice game still counts as played for its row, just not for the streak", () => {
    const load = (e: number) => (e === 3 ? done(3, { archive: true }) : emptyRecord(e));
    expect(load(3).finished).toBe(true);
    expect(streak(3, load)).toBe(0);
  });
});

describe("sound", () => {
  it("is on by default and can be switched off", () => {
    expect(DEFAULT_SETTINGS.sound).toBe(true);
  });

  it("is a silent no-op where there is no audio (server, tests, old browsers)", () => {
    setSoundEnabled(true);
    for (const sfx of ["boot", "start", "correct", "invalid", "suggest", "fault", "tick", "results", "click"] as const) {
      expect(() => play(sfx, 6)).not.toThrow();
    }
    setSoundEnabled(false);
    expect(() => play("results")).not.toThrow();
  });
});
