import { describe, expect, it } from "vitest";
import { validateQuestion } from "@/lib/matcher";
import { getBank } from "@/lib/server/bank";

// The real bank (data/, private) when it is checked out; the demo questions (data-sample/) otherwise.
const file = { questions: getBank().all };

describe("question bank", () => {
  it("has unique question ids", () => {
    const ids = file.questions.map((q) => q.id);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it("every question passes validation and has an English prompt", () => {
    const problems = file.questions.flatMap((q) => [...validateQuestion(q), ...(q.prompt.en ? [] : [`${q.id}: no English prompt`])]);
    expect(problems.slice(0, 20)).toEqual([]);
  });
});
