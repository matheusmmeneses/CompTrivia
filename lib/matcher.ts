import { editDistance } from "./distance";
import { normalize } from "./normalize";
import type { Question } from "./types";

export type MatchResult =
  | { kind: "correct"; answerId: string; distance: number }
  | { kind: "rejected"; rejected: string }
  | { kind: "ambiguous"; answerIds: string[] }
  | { kind: "none" }
  | { kind: "empty" };

/**
 * Typo budget for a comparison, based on the SHORTER of the two keys.
 * Short names (Go, Lua, C#, JS, Java) must be typed exactly.
 */
export function maxDistanceFor(length: number): number {
  if (length < 5) return 0;
  if (length < 9) return 1;
  return 2;
}

/** An accepted answer id, or a reject entry (kept with its original spelling). */
type Owner = { type: "answer"; id: string } | { type: "reject"; label: string };

interface Entry {
  key: string;
  owner: Owner;
}

function ownerKey(owner: Owner): string {
  return owner.type === "answer" ? `a:${owner.id}` : `r:${owner.label}`;
}

function entriesOf(question: Question): Entry[] {
  const entries: Entry[] = [];
  for (const answer of question.answers) {
    const spellings = [answer.display.en, ...Object.values(answer.display), ...answer.aliases];
    for (const spelling of new Set(spellings)) {
      if (typeof spelling !== "string") continue;
      const key = normalize(spelling);
      if (key) entries.push({ key, owner: { type: "answer", id: answer.id } });
    }
  }
  for (const label of question.reject) {
    const key = normalize(label);
    if (key) entries.push({ key, owner: { type: "reject", label } });
  }
  return entries;
}

function resolve(owners: Owner[], distance: number): MatchResult {
  const unique = new Map(owners.map((o) => [ownerKey(o), o]));
  if (unique.size === 1) {
    const only = [...unique.values()][0]!;
    return only.type === "answer"
      ? { kind: "correct", answerId: only.id, distance }
      : { kind: "rejected", rejected: only.label };
  }
  const answerIds = [...unique.values()].flatMap((o) => (o.type === "answer" ? [o.id] : []));
  // A tie that involves a wrong answer is treated as wrong: never give the benefit of the doubt.
  if (answerIds.length < unique.size) {
    const reject = [...unique.values()].find((o) => o.type === "reject") as { label: string };
    return { kind: "rejected", rejected: reject.label };
  }
  return { kind: "ambiguous", answerIds };
}

/**
 * Matches free-text input against a question.
 *
 * 1. Exact key match (after normalization) wins outright.
 * 2. Otherwise, fuzzy match within maxDistanceFor(min length) edits.
 * 3. The closest owner must be unique. Ties between answers are "ambiguous";
 *    if the closest is a reject entry, the input is "rejected".
 */
export function matchAnswer(input: string, question: Question): MatchResult {
  const key = normalize(input);
  if (!key) return { kind: "empty" };

  const entries = entriesOf(question);

  const exact = entries.filter((e) => e.key === key).map((e) => e.owner);
  if (exact.length > 0) return resolve(exact, 0);

  const keyLength = Array.from(key).length;
  let best = Infinity;
  let bestOwners: Owner[] = [];
  for (const entry of entries) {
    const budget = maxDistanceFor(Math.min(keyLength, Array.from(entry.key).length));
    if (budget === 0) continue;
    const d = editDistance(key, entry.key);
    if (d > budget) continue;
    if (d < best) {
      best = d;
      bestOwners = [entry.owner];
    } else if (d === best) {
      bestOwners.push(entry.owner);
    }
  }
  if (bestOwners.length === 0) return { kind: "none" };
  return resolve(bestOwners, best);
}

/**
 * Looser budget used only to SUGGEST an answer (the player must confirm it).
 * Still nothing for 1-2 character inputs.
 */
export function suggestDistanceFor(length: number): number {
  if (length < 3) return 0;
  if (length < 5) return 1;
  if (length < 9) return 2;
  return 3;
}

/** Cost given to a prefix hit ("quick" -> "quicksort"): worse than 1 edit, better than 2. */
const PREFIX_COST = 1.5;

/**
 * For an input that matchAnswer did not accept, the answer the player probably meant:
 *  - a `suggest` term of an answer (exact or within the typo budget), or
 *  - an accepted spelling within suggestDistanceFor edits, or
 *  - an accepted spelling that starts with the input, when the input has 4+ characters
 *    and covers at least half of it.
 * Returns null when nothing is close, when the closest candidates belong to different
 * answers, or when a reject entry is among the closest (never nudge toward a wrong answer).
 */
export function suggestAnswer(input: string, question: Question): string | null {
  const key = normalize(input);
  const keyLength = Array.from(key).length;
  if (keyLength < 3) return null;

  const candidates: Entry[] = [...entriesOf(question)];
  for (const answer of question.answers) {
    for (const term of answer.suggest ?? []) {
      const k = normalize(term);
      if (k) candidates.push({ key: k, owner: { type: "answer", id: answer.id } });
    }
  }

  let best = Infinity;
  let bestOwners: Owner[] = [];
  for (const entry of candidates) {
    const entryLength = Array.from(entry.key).length;
    let cost = Infinity;
    const d = editDistance(key, entry.key);
    if (d <= suggestDistanceFor(Math.min(keyLength, entryLength))) cost = d;
    else if (keyLength >= 4 && entry.key.startsWith(key) && keyLength * 2 >= entryLength) cost = PREFIX_COST;
    if (cost < best) {
      best = cost;
      bestOwners = [entry.owner];
    } else if (cost === best && cost !== Infinity) {
      bestOwners.push(entry.owner);
    }
  }

  const unique = new Map(bestOwners.map((o) => [ownerKey(o), o]));
  if (unique.size !== 1) return null;
  const only = [...unique.values()][0]!;
  return only.type === "answer" ? only.id : null;
}

/** Data checks for questions.json. Returns human-readable problems; empty means OK. */
export function validateQuestion(question: Question): string[] {
  const problems: string[] = [];
  const seen = new Map<string, string>();
  for (const entry of entriesOf(question)) {
    const label = entry.owner.type === "answer" ? `answer "${entry.owner.id}"` : `reject "${entry.owner.label}"`;
    const previous = seen.get(entry.key);
    if (previous && previous !== label) {
      problems.push(`${question.id}: key "${entry.key}" is used by both ${previous} and ${label}`);
    } else {
      seen.set(entry.key, label);
    }
  }
  for (const answer of question.answers) {
    for (const term of answer.suggest ?? []) {
      const owner = seen.get(normalize(term));
      if (owner && owner !== `answer "${answer.id}"`) {
        problems.push(`${question.id}: suggest term "${term}" of "${answer.id}" is an accepted key of ${owner}`);
      }
    }
  }
  const ids = new Set<string>();
  for (const answer of question.answers) {
    if (ids.has(answer.id)) problems.push(`${question.id}: duplicate answer id "${answer.id}"`);
    ids.add(answer.id);
    if (!(answer.rarity >= 0 && answer.rarity <= 1)) {
      problems.push(`${question.id}: answer "${answer.id}" has rarity ${answer.rarity} outside [0, 1]`);
    }
  }
  return problems;
}
