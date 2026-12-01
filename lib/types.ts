export const LOCALES = ["en", "pt-BR", "es"] as const;
export type Locale = (typeof LOCALES)[number];

/** English is mandatory; other locales fall back to English when missing. */
export type LocalizedText = { en: string } & Partial<Record<Exclude<Locale, "en">, string>>;

export interface WikipediaSignal {
  title: string;
  views_90d: number;
}
export interface PypiSignal {
  package: string;
  downloads_90d: number;
}
export interface GithubSignal {
  repo: string;
  stars: number;
}

export interface AnswerSignals {
  wikipedia?: WikipediaSignal | null;
  pypi?: PypiSignal | null;
  github?: GithubSignal | null;
  /** Real picks from the game's players (scripts/build_rarity.py --players). */
  players?: { picks: number; of: number } | null;
}

export interface Answer {
  id: string;
  display: LocalizedText;
  /** Accepted spellings in any language. Normalized at match time. */
  aliases: string[];
  /**
   * Related terms that are NOT accepted as-is but make the game suggest this answer
   * ("Node.js" -> JavaScript). The player confirms by submitting again.
   */
  suggest?: string[];
  /** 0 = most obvious answer of this question, 1 = most obscure. */
  rarity: number;
  signals?: AnswerSignals;
}

export interface Question {
  id: string;
  category: string;
  prompt: LocalizedText;
  answers: Answer[];
  /** Plausible wrong answers. Inputs closest to one of these never get "corrected" into a right answer. */
  reject: string[];
}

export interface QuestionsFile {
  schema_version: 1;
  generated_at: string;
  rarity_method: string;
  questions: Question[];
}
