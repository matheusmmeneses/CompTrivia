import { describe, expect, it } from "vitest";
import { depthOf, pointsFor, tierForPoints, tierForTotal } from "@/lib/scoring";
import { editionDate, editionFor, gameDate, isEditionDay, isLaunched, msUntilLaunch, msUntilNextEdition, questionsForEdition, seededOrder } from "@/lib/daily";
import { shareLink, shareText } from "@/lib/share";
import { emptyRecord, settlePending, streak, type EditionRecord } from "@/lib/storage";
import type { Question } from "@/lib/types";

describe("scoring", () => {
  it("maps rarity 0..1 to 10..100 points", () => {
    expect(pointsFor(0)).toBe(10);
    expect(pointsFor(1)).toBe(100);
    expect(pointsFor(0.5)).toBe(55);
    expect(pointsFor(-3)).toBe(10);
    expect(pointsFor(7)).toBe(100);
  });

  it("assigns tiers by points", () => {
    expect(tierForPoints(100)?.id).toBe("register");
    expect(tierForPoints(85)?.id).toBe("register");
    expect(tierForPoints(84)?.id).toBe("l1");
    expect(tierForPoints(55)?.id).toBe("l2");
    expect(tierForPoints(40)?.id).toBe("ram");
    expect(tierForPoints(25)?.id).toBe("ssd");
    expect(tierForPoints(10)?.id).toBe("tape");
    expect(tierForPoints(0)).toBeNull();
  });

  it("uses the average over 7 questions for the final tier", () => {
    expect(tierForTotal(595)?.id).toBe("register");
    expect(tierForTotal(594)?.id).toBe("l1");
    expect(tierForTotal(10)?.id).toBe("tape");
    expect(tierForTotal(0)).toBeNull();
  });

  it("puts the final depth inside the final tier's layer", () => {
    const layers = ["tape", "ssd", "ram", "l2", "l1", "register"];
    for (const total of [10, 174, 175, 300, 384, 385, 489, 490, 594, 595, 700]) {
      expect(layers[depthOf(total).layer]).toBe(tierForTotal(total)?.id);
    }
    expect(depthOf(0).layer).toBe(-1);
    expect(depthOf(700)).toEqual({ layer: 5, fraction: 1 });
  });
});

describe("daily", () => {
  it("turns the day at midnight GMT, whatever the local time zone", () => {
    expect(gameDate(new Date("2027-01-01T23:59:59Z"))).toBe("2027-01-01");
    expect(gameDate(new Date("2027-01-02T00:00:00Z"))).toBe("2027-01-02");
    // 21:00 in Brasília (UTC-3) on Dec 31 is already Jan 1 in the game.
    expect(gameDate(new Date("2026-12-31T21:00:00-03:00"))).toBe("2027-01-01");
  });

  it("numbers editions every day from the 2027-01-01 launch", () => {
    expect(editionFor(new Date("2027-01-01T00:00:00Z"))).toBe(1);
    expect(editionFor(new Date("2027-01-02T12:00:00Z"))).toBe(2); // Saturday
    expect(editionFor(new Date("2027-01-03T23:59:59Z"))).toBe(3); // Sunday
    expect(isEditionDay(new Date("2027-01-02T12:00:00Z"))).toBe(true);
    // 2027: 365 editions, 2,555 questions.
    expect(editionFor(new Date("2027-12-31T23:59:59Z"))).toBe(365);
    expect(editionFor(new Date("2026-12-31T23:59:59Z"))).toBe(0);
    expect(isLaunched(new Date("2026-12-31T23:59:59Z"))).toBe(false);
    expect(isLaunched(new Date("2027-01-01T00:00:00Z"))).toBe(true);
  });

  it("dates edition n on launch day + n - 1", () => {
    expect(editionDate(1)).toBe("2027-01-01");
    expect(editionDate(2)).toBe("2027-01-02");
    expect(editionDate(365)).toBe("2027-12-31");
    for (let n = 1; n <= 365; n++) expect(editionFor(new Date(`${editionDate(n)}T12:00:00Z`))).toBe(n);
  });

  it("counts down to the next midnight GMT and to launch", () => {
    expect(msUntilNextEdition(new Date("2027-03-10T23:00:00Z"))).toBe(3_600_000);
    expect(msUntilNextEdition(new Date("2027-01-01T23:00:00Z"))).toBe(3_600_000); // Friday -> Saturday
    expect(msUntilLaunch(new Date("2026-12-31T22:00:00Z"))).toBe(2 * 3_600_000);
    expect(msUntilLaunch(new Date("2027-02-01T00:00:00Z"))).toBe(0);
  });

  const pool: Question[] = Array.from({ length: 20 }, (_, i) => ({
    id: `q${String(i).padStart(2, "0")}`,
    category: "x",
    prompt: { en: `Question ${i}` },
    answers: [],
    reject: [],
  }));

  it("is deterministic and independent of pool order", () => {
    const a = seededOrder(pool).map((q) => q.id);
    const b = seededOrder([...pool].reverse()).map((q) => q.id);
    expect(a).toEqual(b);
  });

  it("gives 7 distinct questions per day and no repeats until the pool runs out", () => {
    const day1 = questionsForEdition(1, pool).map((q) => q.id);
    const day2 = questionsForEdition(2, pool).map((q) => q.id);
    expect(day1).toHaveLength(7);
    expect(new Set([...day1, ...day2]).size).toBe(14);
  });

  it("handles pools smaller than 7", () => {
    expect(questionsForEdition(1, pool.slice(0, 3))).toHaveLength(3);
    expect(questionsForEdition(1, [])).toEqual([]);
  });
});

describe("share", () => {
  it("prints header and one square per question", () => {
    const text = shareText(12, [100, 75, 0, 60, 45, 30, 72], (id) => id.toUpperCase());
    const [header, squares] = text.split("\n");
    expect(header).toBe("CompTrivia #12 · 382/700 · RAM");
    expect(squares).toBe("🟪🟦⬛🟩🟨🟧🟦");
  });
});

describe("storage", () => {
  it("turns a question left on screen during a reload into a miss", () => {
    const rec: EditionRecord = { ...emptyRecord(3), pendingQuestionId: "q1" };
    const settled = settlePending(rec);
    expect(settled.pendingQuestionId).toBeNull();
    expect(settled.answers).toEqual([{ questionId: "q1", input: "", answerId: null, points: 0 }]);
  });

  it("counts consecutive finished editions", () => {
    const finished = new Set([2, 3, 4]);
    const load = (e: number) => ({ ...emptyRecord(e), finished: finished.has(e) });
    expect(streak(4, load)).toBe(3);
    expect(streak(5, load)).toBe(3); // today not played yet: streak still alive
    expect(streak(6, load)).toBe(0);
  });
});

describe("shareLink", () => {
  const text = "CompTrivia #3 · 400/700 · RAM\n🟪⬛🟨🟩🟧🟦🟫\nhttps://comptrivia.example";
  const url = "https://comptrivia.example";

  it("WhatsApp gets the whole text once", () => {
    const link = shareLink("whatsapp", text, url);
    expect(link.startsWith("https://wa.me/?text=")).toBe(true);
    expect(decodeURIComponent(link.split("text=")[1]!)).toBe(text);
  });

  it("X gets the text with emoji encoded", () => {
    const link = shareLink("x", text, url);
    expect(decodeURIComponent(new URL(link).searchParams.get("text")!)).toBe(text);
  });

  it("Telegram separates the URL from the text", () => {
    const params = new URL(shareLink("telegram", text, url)).searchParams;
    expect(params.get("url")).toBe(url);
    expect(params.get("text")).toBe("CompTrivia #3 · 400/700 · RAM\n🟪⬛🟨🟩🟧🟦🟫");
  });
});
