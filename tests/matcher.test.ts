import { describe, expect, it } from "vitest";
import { matchAnswer, maxDistanceFor, validateQuestion } from "@/lib/matcher";
import { languagesWithGc, nearTwins, sortingAlgorithms } from "./fixtures";

const lang = (input: string) => matchAnswer(input, languagesWithGc);
const sort = (input: string) => matchAnswer(input, sortingAlgorithms);

function correctId(result: ReturnType<typeof matchAnswer>): string | null {
  return result.kind === "correct" ? result.answerId : null;
}

describe("maxDistanceFor", () => {
  it("allows no typos below 5 characters", () => {
    expect(maxDistanceFor(1)).toBe(0);
    expect(maxDistanceFor(4)).toBe(0);
  });
  it("allows 1 typo from 5 to 8 characters", () => {
    expect(maxDistanceFor(5)).toBe(1);
    expect(maxDistanceFor(8)).toBe(1);
  });
  it("allows 2 typos from 9 characters", () => {
    expect(maxDistanceFor(9)).toBe(2);
    expect(maxDistanceFor(30)).toBe(2);
  });
});

describe("matchAnswer: exact matches", () => {
  it("accepts the display name and aliases regardless of case and spacing", () => {
    expect(correctId(lang("Java"))).toBe("java");
    expect(correctId(lang("  JAVA "))).toBe("java");
    expect(correctId(lang("golang"))).toBe("go");
    expect(correctId(lang("c sharp"))).toBe("csharp");
    expect(correctId(lang("node js"))).toBe("nodejs-runtime");
  });

  it("reports distance 0 for exact matches", () => {
    expect(lang("Kotlin")).toEqual({ kind: "correct", answerId: "kotlin", distance: 0 });
  });

  it("accepts localized aliases with or without accents", () => {
    expect(correctId(sort("Ordenação Rápida"))).toBe("quicksort");
    expect(correctId(sort("ordenacao rapida"))).toBe("quicksort");
  });
});

describe("matchAnswer: Java vs JavaScript", () => {
  it("never confuses the two", () => {
    expect(correctId(lang("JavaScript"))).toBe("javascript");
    expect(correctId(lang("Java"))).toBe("java");
  });

  it("corrects typos to the right one", () => {
    expect(correctId(lang("javscript"))).toBe("javascript");
    expect(correctId(lang("javasript"))).toBe("javascript");
    expect(correctId(lang("javascirpt"))).toBe("javascript");
  });

  it("does not accept a truncated Java as Java", () => {
    expect(lang("jav").kind).toBe("none");
    expect(lang("jva").kind).toBe("none");
  });

  it("does not stretch Java into JavaScript or TypeScript", () => {
    expect(correctId(lang("javas"))).toBeNull();
    expect(correctId(lang("javascrip"))).toBe("javascript");
    expect(correctId(lang("typescrpt"))).toBe("typescript");
  });
});

describe("matchAnswer: short names are exact only", () => {
  it("accepts Go, Lua, JS exactly", () => {
    expect(correctId(lang("Go"))).toBe("go");
    expect(correctId(lang("lua"))).toBe("lua");
    expect(correctId(lang("js"))).toBe("javascript");
  });

  it("rejects one-letter typos on short names", () => {
    expect(lang("goo").kind).toBe("none");
    expect(lang("lau").kind).toBe("none");
    expect(lang("ja").kind).toBe("none");
  });
});

describe("matchAnswer: C family and the reject list", () => {
  it("keeps C, C# and C++ apart", () => {
    expect(correctId(lang("C#"))).toBe("csharp");
    expect(lang("C").kind).toBe("rejected");
    expect(lang("C++").kind).toBe("rejected");
  });

  it("marks listed wrong answers as rejected", () => {
    expect(lang("Rust")).toEqual({ kind: "rejected", rejected: "Rust" });
    expect(sort("Bucket sort").kind).toBe("rejected");
  });

  it("rejects typos that are closest to a wrong answer", () => {
    expect(lang("assembli").kind).toBe("rejected");
    expect(sort("radix srot").kind).toBe("rejected");
  });

  it("does not turn Bucket sort into Bubble sort", () => {
    expect(correctId(sort("bucket sort"))).toBeNull();
    expect(correctId(sort("bubble srot"))).toBe("bubblesort");
  });
});

describe("matchAnswer: typo tolerance", () => {
  it("accepts one transposition or missing letter on medium names", () => {
    expect(correctId(lang("Pyhton"))).toBe("python");
    expect(correctId(lang("Haskel"))).toBe("haskell");
    expect(correctId(lang("Kotiln"))).toBe("kotlin");
    expect(correctId(sort("heapsrot"))).toBe("heapsort");
  });

  it("reports the edit distance used", () => {
    expect(lang("Haskel")).toEqual({ kind: "correct", answerId: "haskell", distance: 1 });
  });

  it("refuses two typos on medium names", () => {
    expect(lang("Pthyon").kind).not.toBe("correct");
    expect(lang("Hskel").kind).toBe("none");
  });

  it("refuses unrelated words", () => {
    expect(lang("Banana").kind).toBe("none");
    expect(lang("Pascal").kind).toBe("none");
  });
});

describe("matchAnswer: ambiguity and empty input", () => {
  it("does not guess between two equally close answers", () => {
    const result = matchAnswer("Abcdex", nearTwins);
    expect(result.kind).toBe("ambiguous");
    if (result.kind === "ambiguous") expect(result.answerIds.sort()).toEqual(["a", "b"]);
  });

  it("still accepts exact matches on near twins", () => {
    expect(correctId(matchAnswer("Abcdef", nearTwins))).toBe("a");
    expect(correctId(matchAnswer("Abcdeg", nearTwins))).toBe("b");
  });

  it("returns empty for blank input", () => {
    expect(lang("").kind).toBe("empty");
    expect(lang("   ").kind).toBe("empty");
    expect(lang("!!!").kind).toBe("empty");
  });
});

describe("validateQuestion", () => {
  it("accepts well-formed fixtures", () => {
    expect(validateQuestion(languagesWithGc)).toEqual([]);
    expect(validateQuestion(sortingAlgorithms)).toEqual([]);
  });

  it("reports aliases that normalize to the same key in different answers", () => {
    const broken = {
      ...languagesWithGc,
      answers: [...languagesWithGc.answers, { id: "dup", display: { en: "Node JS" }, aliases: ["NodeJS"], rarity: 0.5 }],
    };
    expect(validateQuestion(broken)).toContainEqual(expect.stringContaining("nodejs"));
  });

  it("reports a reject entry that equals an accepted alias", () => {
    const broken = { ...languagesWithGc, reject: [...languagesWithGc.reject, "Kotlin"] };
    expect(validateQuestion(broken)).toContainEqual(expect.stringContaining("kotlin"));
  });

  it("reports rarity outside [0, 1]", () => {
    const broken = {
      ...sortingAlgorithms,
      answers: [{ ...sortingAlgorithms.answers[0]!, rarity: 1.2 }],
    };
    expect(validateQuestion(broken)).toContainEqual(expect.stringContaining("rarity"));
  });
});
