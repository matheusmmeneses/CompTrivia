import { mkdtempSync, mkdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { validateQuestion } from "@/lib/matcher";
import { getBank, loadBank } from "@/lib/server/bank";
import type { Question } from "@/lib/types";

/**
 * The whole bank on disk: hand-written + generated questions. `npm run questions` ends with
 * `npm test`, so a generated question that breaks the matcher rules fails the pipeline here.
 */
describe("question bank on disk", () => {
  const bank = getBank();

  it("has unique ids and valid questions", () => {
    expect(bank.byId.size).toBe(bank.all.length);
    const problems = bank.all.flatMap((q) => validateQuestion(q));
    expect(problems.slice(0, 20)).toEqual([]);
  });

  it("every question has an English prompt and enough answers", () => {
    for (const q of bank.all) {
      expect(q.prompt.en.length, q.id).toBeGreaterThan(5);
      expect(q.answers.length, q.id).toBeGreaterThanOrEqual(7);
      for (const a of q.answers) expect(a.rarity >= 0 && a.rarity <= 1, `${q.id}/${a.id}`).toBe(true);
    }
  });
});

describe("extra answers for hand-written questions", () => {
  const q: Question = {
    id: "browsers",
    category: "web",
    prompt: { en: "Name a demo browser" },
    answers: [{ id: "firefox", display: { en: "Firefox" }, aliases: ["Firefox"], rarity: 0.1 }],
    reject: ["Google"],
  };

  function bankWith(extra: Question["answers"]) {
    const dir = mkdtempSync(join(tmpdir(), "bank-"));
    writeFileSync(join(dir, "questions.json"), JSON.stringify({ schema_version: 1, questions: [q] }));
    writeFileSync(join(dir, "schedule.json"), JSON.stringify({ schema_version: 1, editions: [] }));
    writeFileSync(join(dir, "generated-extra-answers.json"), JSON.stringify({ schema_version: 1, answers: { browsers: extra } }));
    mkdirSync(join(dir, "generated"));
    return loadBank(dir);
  }

  it("adds new answers and skips any that collide with existing answers or rejects", () => {
    const b = bankWith([
      { id: "q1", display: { en: "Lynx" }, aliases: ["Lynx"], rarity: 0.9 },
      { id: "q2", display: { en: "Mozilla Firefox" }, aliases: ["Mozilla Firefox", "Firefox"], rarity: 0.6 },
      { id: "q3", display: { en: "Google" }, aliases: ["Google"], rarity: 0.7 },
    ]);
    const ids = b.byId.get("browsers")!.answers.map((a) => a.id);
    expect(ids).toEqual(["firefox", "q1"]);
    expect(validateQuestion(b.byId.get("browsers")!)).toEqual([]);
  });
});
