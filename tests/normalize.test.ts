import { describe, expect, it } from "vitest";
import { normalize } from "@/lib/normalize";

describe("normalize", () => {
  it("lowercases and trims", () => {
    expect(normalize("  PyThOn  ")).toBe("python");
  });

  it("strips accents", () => {
    expect(normalize("Ordenação Rápida")).toBe("ordenacaorapida");
  });

  it("ignores spaces, dots, hyphens and underscores", () => {
    expect(normalize("Node.js")).toBe("nodejs");
    expect(normalize("node js")).toBe("nodejs");
    expect(normalize("node-js")).toBe("nodejs");
    expect(normalize("node_js")).toBe("nodejs");
  });

  it("keeps # and + so C, C# and C++ stay distinct", () => {
    expect(normalize("C")).toBe("c");
    expect(normalize("C#")).toBe("c#");
    expect(normalize("C++")).toBe("c++");
    expect(normalize("F#")).not.toBe(normalize("F"));
  });

  it("maps the musical sharp sign to #", () => {
    expect(normalize("C♯")).toBe("c#");
  });

  it("keeps letters from non-Latin scripts", () => {
    expect(normalize("Сортировка")).toBe("сортировка");
  });

  it("returns empty string for blank or punctuation-only input", () => {
    expect(normalize("   ")).toBe("");
    expect(normalize("...")).toBe("");
  });
});
