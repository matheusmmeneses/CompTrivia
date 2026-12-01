import { describe, expect, it } from "vitest";
import { editDistance } from "@/lib/distance";

describe("editDistance", () => {
  it("is 0 for equal strings", () => {
    expect(editDistance("haskell", "haskell")).toBe(0);
  });

  it("counts insertions, deletions and substitutions", () => {
    expect(editDistance("kitten", "sitting")).toBe(3);
    expect(editDistance("", "abc")).toBe(3);
    expect(editDistance("abc", "")).toBe(3);
  });

  it("counts an adjacent transposition as one edit", () => {
    expect(editDistance("python", "pyhton")).toBe(1);
  });

  it("is symmetric", () => {
    expect(editDistance("java", "javascript")).toBe(editDistance("javascript", "java"));
  });

  it("puts Java and JavaScript far apart", () => {
    expect(editDistance("java", "javascript")).toBe(6);
  });
});
