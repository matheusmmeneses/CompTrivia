import type { Answer, Question } from "@/lib/types";

function answer(id: string, aliases: string[], rarity = 0.5): Answer {
  return { id, display: { en: aliases[0] ?? id }, aliases, rarity };
}

export const languagesWithGc: Question = {
  id: "languages-gc",
  category: "languages",
  prompt: { en: "Name a programming language with garbage collection" },
  answers: [
    answer("java", ["Java"]),
    answer("javascript", ["JavaScript", "JS", "ECMAScript"]),
    answer("typescript", ["TypeScript", "TS"]),
    answer("python", ["Python", "CPython"]),
    answer("csharp", ["C#", "C sharp", "CSharp"]),
    answer("go", ["Go", "Golang"]),
    answer("haskell", ["Haskell"]),
    answer("kotlin", ["Kotlin"]),
    answer("lua", ["Lua"]),
    answer("nodejs-runtime", ["Node.js"]),
  ],
  reject: ["C", "C++", "Rust", "Assembly", "Zig"],
};

export const sortingAlgorithms: Question = {
  id: "sorting",
  category: "algorithms",
  prompt: { en: "Name a comparison sorting algorithm", "pt-BR": "Cite um algoritmo que ordena por comparação" },
  answers: [
    answer("quicksort", ["Quicksort", "Quick sort", "Ordenação rápida"]),
    answer("bubblesort", ["Bubble sort", "Ordenação por bolha"]),
    answer("mergesort", ["Merge sort", "Ordenação por mistura"]),
    answer("heapsort", ["Heapsort"]),
  ],
  reject: ["Bucket sort", "Radix sort", "Counting sort"],
};

/** Two answers one edit apart from each other: a typo between them must not be guessed. */
export const nearTwins: Question = {
  id: "twins",
  category: "test",
  prompt: { en: "Synthetic question" },
  answers: [answer("a", ["Abcdef"]), answer("b", ["Abcdeg"])],
  reject: [],
};
