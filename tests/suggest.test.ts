import { describe, expect, it } from "vitest";
import { matchAnswer, suggestAnswer, suggestDistanceFor, validateQuestion } from "@/lib/matcher";
import type { Question } from "@/lib/types";
import { languagesWithGc, nearTwins, sortingAlgorithms } from "./fixtures";

describe("suggestDistanceFor", () => {
  it("is looser than the accept budget but still zero for 1-2 characters", () => {
    expect([1, 2, 3, 4, 5, 8, 9, 20].map(suggestDistanceFor)).toEqual([0, 0, 1, 1, 2, 2, 3, 3]);
  });
});

describe("suggestAnswer: near misses", () => {
  it("suggests for typos beyond the accept budget", () => {
    expect(matchAnswer("Haskel", languagesWithGc).kind).toBe("correct"); // 1 edit: accepted
    expect(matchAnswer("Hasckel", languagesWithGc).kind).not.toBe("correct"); // 2 edits on 7 chars
    expect(suggestAnswer("Hasckel", languagesWithGc)).toBe("haskell");
  });

  it("suggests short names one edit away (never accepted directly)", () => {
    expect(matchAnswer("Jav", languagesWithGc).kind).toBe("none");
    expect(suggestAnswer("Jav", languagesWithGc)).toBe("java");
  });

  it("suggests from a prefix covering half the name", () => {
    expect(suggestAnswer("quick", sortingAlgorithms)).toBe("quicksort");
    expect(suggestAnswer("bubble", sortingAlgorithms)).toBe("bubblesort");
    expect(suggestAnswer("heap", sortingAlgorithms)).toBe("heapsort");
  });

  it("does not suggest from tiny prefixes", () => {
    expect(suggestAnswer("qu", sortingAlgorithms)).toBeNull();
    expect(suggestAnswer("qui", sortingAlgorithms)).toBeNull();
  });

  it("does not suggest unrelated input", () => {
    expect(suggestAnswer("banana", sortingAlgorithms)).toBeNull();
    expect(suggestAnswer("", sortingAlgorithms)).toBeNull();
  });
});

describe("suggestAnswer: safety", () => {
  it("never nudges toward an answer when a reject entry is as close", () => {
    // "Rus" is one edit from the reject "Rust".
    expect(suggestAnswer("Rus", languagesWithGc)).toBeNull();
    expect(suggestAnswer("Radix", sortingAlgorithms)).toBeNull();
  });

  it("returns null when two different answers are equally close", () => {
    // "Abcdxx" is 2 edits from both "Abcdef" and "Abcdeg".
    expect(suggestAnswer("Abcdxx", nearTwins)).toBeNull();
    expect(suggestAnswer("Abcdxf", nearTwins)).toBe("a");
  });
});

describe("suggest terms", () => {
  const withTerms: Question = {
    id: "q",
    category: "c",
    prompt: { en: "?" },
    answers: [
      { id: "javascript", display: { en: "JavaScript" }, aliases: ["JavaScript", "JS"], rarity: 0.1, suggest: ["Node.js", "Deno"] },
      { id: "csharp", display: { en: "C#" }, aliases: ["C#"], rarity: 0.2, suggest: [".NET", "dotnet"] },
    ],
    reject: ["C"],
  };

  it("are not accepted as answers", () => {
    expect(matchAnswer("Node.js", withTerms).kind).toBe("none");
  });

  it("suggest their answer, with typos too", () => {
    expect(suggestAnswer("Node.js", withTerms)).toBe("javascript");
    expect(suggestAnswer("nodejs", withTerms)).toBe("javascript");
    expect(suggestAnswer("dotnett", withTerms)).toBe("csharp");
  });

  it("must not collide with another answer's accepted spelling", () => {
    const bad: Question = {
      ...withTerms,
      answers: [withTerms.answers[0]!, { ...withTerms.answers[1]!, suggest: ["JS"] }],
    };
    expect(validateQuestion(withTerms)).toEqual([]);
    expect(validateQuestion(bad).join()).toMatch(/suggest term "JS"/);
  });
});
