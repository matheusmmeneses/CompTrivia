import { describe, expect, it } from "vitest";
import { archiveCsv, buildArchive } from "@/lib/archive";
import { questionsForEdition } from "@/lib/daily";
import { editionDate, repeatedQuestions, resolveEdition, validateSchedule, type ScheduledEdition } from "@/lib/editions";
import { QUESTIONS_PER_DAY } from "@/lib/scoring";
import { editionPayload, getBank } from "@/lib/server/bank";
import { languagesWithGc, nearTwins, sortingAlgorithms } from "./fixtures";

describe("schedule", () => {
  it("the schedule on disk is valid against the question bank", () => {
    const bank = getBank();
    expect(validateSchedule(bank.schedule, new Set(bank.byId.keys()), QUESTIONS_PER_DAY)).toEqual([]);
  });

  it("dates editions every day of 2027 from the launch", () => {
    expect(editionDate(1)).toBe("2027-01-01");
    expect(editionDate(2)).toBe("2027-01-02");
    expect(editionDate(365)).toBe("2027-12-31");
  });

  it("uses the scheduled questions, or falls back to the seeded shuffle", () => {
    const all = [languagesWithGc, sortingAlgorithms, nearTwins];
    const byId = new Map(all.map((q) => [q.id, q]));
    const schedule = new Map<number, ScheduledEdition>([
      [1, { n: 1, date: editionDate(1), questions: [nearTwins.id, languagesWithGc.id] }],
      [2, { n: 2, date: editionDate(2), questions: ["missing"] }],
    ]);
    expect(resolveEdition(1, schedule, byId, all).map((q) => q.id)).toEqual([nearTwins.id, languagesWithGc.id]);
    expect(resolveEdition(2, schedule, byId, all)).toEqual(questionsForEdition(2, all));
    expect(resolveEdition(9, schedule, byId, all)).toEqual(questionsForEdition(9, all));
  });

  it("validateSchedule and repeatedQuestions report problems", () => {
    const bad = { schema_version: 1 as const, editions: [{ n: 2, date: "2027-01-01", questions: ["nope"] }] };
    const problems = validateSchedule(bad, new Set(["a"]), QUESTIONS_PER_DAY).join("\n");
    expect(problems).toMatch(/n=2/);
    expect(problems).toMatch(/unknown question nope/);
    expect(problems).toMatch(/1 questions/);
    const twice = {
      schema_version: 1 as const,
      editions: [
        { n: 1, date: editionDate(1), questions: ["a", "b"] },
        { n: 2, date: editionDate(2), questions: ["b", "c"] },
      ],
    };
    expect(repeatedQuestions(twice)).toEqual(["b"]);
  });

  it("the payload for the browser has 7 questions and no build signals", () => {
    const p = editionPayload(1);
    expect(p).toMatchObject({ n: 1, date: "2027-01-01" });
    expect(p.questions).toHaveLength(QUESTIONS_PER_DAY);
    for (const q of p.questions) for (const a of q.answers) expect(a).not.toHaveProperty("signals");
  });
});

describe("archive", () => {
  const picks = new Map([["languages-gc", new Map<string | null, number>([["java", 5], ["haskell", 1], [null, 2]])]]);
  const edition = buildArchive(4, "2027-01-04", [languagesWithGc, sortingAlgorithms], picks, 8);

  it("has the dive shape: prompts -> tiers -> picks", () => {
    expect(edition).toMatchObject({ n: 4, date: "2027-01-04", players: 8 });
    const p = edition.prompts[0]!;
    expect(p).toMatchObject({ number: 1, id: "languages-gc", accepted: languagesWithGc.answers.length, answered: 6, missed: 2 });
    expect(p.tiers.reduce((s, t) => s + t.count, 0)).toBe(languagesWithGc.answers.length);
    for (const t of p.tiers) expect(t.picks).toHaveLength(t.count);
    expect(p.tiers.flatMap((t) => t.picks).find((a) => a.id === "java")?.players).toBe(5);
  });

  it("lists tiers deepest first and drops empty ones", () => {
    const order = ["register", "l1", "l2", "ram", "ssd", "tape"];
    const names = edition.prompts[0]!.tiers.map((t) => t.name as string);
    expect(names).toEqual(order.filter((n) => names.includes(n)));
    expect(edition.prompts[0]!.tiers.every((t) => t.count > 0)).toBe(true);
  });

  it("flattens to CSV with one row per answer and quoted cells", () => {
    const csv = archiveCsv([edition]).trim().split("\n");
    expect(csv[0]).toBe("edition,date,prompt_number,prompt,accepted_answers,tier,points,answer,players");
    expect(csv).toHaveLength(1 + languagesWithGc.answers.length + sortingAlgorithms.answers.length);
    const quoted = archiveCsv([{ ...edition, prompts: [{ ...edition.prompts[0]!, q: { en: 'Say "hi", world' } }] }]).split("\n")[1]!;
    expect(quoted).toContain('"Say ""hi"", world"');
  });
});
