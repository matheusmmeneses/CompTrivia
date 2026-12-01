import "server-only";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { editionDate, resolveEdition, type EditionPayload, type ScheduledEdition, type ScheduleFile } from "@/lib/editions";
import { normalize } from "@/lib/normalize";
import type { Question, QuestionsFile } from "@/lib/types";

/**
 * The question bank: hand-written questions (data/questions.json and data/handwritten/*.json)
 * plus the ones generated from Wikidata (data/generated/*.json). Read from disk once per process, never bundled
 * into the browser.
 */
/**
 * The real questions live in a private repository checked out as data/ (locally and on the
 * server). The public code only ships data-sample/ (demo questions), used when data/ is missing.
 */
const DATA_DIR = resolve(process.env.COMPTRIVIA_DATA ?? (existsSync(join("data", "schedule.json")) ? "data" : "data-sample"));

interface Bank {
  all: Question[];
  byId: Map<string, Question>;
  schedule: ScheduleFile;
  scheduleMap: Map<number, ScheduledEdition>;
}

let bank: Bank | null = null;

function readQuestions(file: string): Question[] {
  return (JSON.parse(readFileSync(file, "utf8")) as QuestionsFile).questions;
}

/** Keys a question already uses (answers, aliases, suggest terms, rejects). */
function keysOf(q: Question): Set<string> {
  const keys = new Set(q.reject.map(normalize));
  for (const a of q.answers) {
    for (const s of [...Object.values(a.display), ...a.aliases, ...(a.suggest ?? [])]) if (s) keys.add(normalize(s));
  }
  return keys;
}

/**
 * Extra accepted answers for hand-written questions (data/generated-extra-answers.json,
 * from scripts/generate_questions.py). An extra answer is skipped when any of its spellings
 * would collide with the question's existing answers or rejects, so hand-made matching rules
 * always win.
 */
function withExtraAnswers(questions: Question[], file: string): Question[] {
  if (!existsSync(file)) return questions;
  const extra = (JSON.parse(readFileSync(file, "utf8")) as { answers: Record<string, Question["answers"]> }).answers;
  return questions.map((q) => {
    const more = extra[q.id];
    if (!more?.length) return q;
    const keys = keysOf(q);
    const added = more.filter((a) => {
      const own = [...Object.values(a.display), ...a.aliases].filter(Boolean).map(normalize);
      if (own.some((k) => keys.has(k))) return false;
      own.forEach((k) => keys.add(k));
      return true;
    });
    return { ...q, answers: [...q.answers, ...added] };
  });
}

export function loadBank(dir = DATA_DIR): Bank {
  const all = withExtraAnswers(readQuestions(join(dir, "questions.json")), join(dir, "generated-extra-answers.json"));
  // Hand-written extra banks (scripts/build_handwritten.py) and Wikidata-generated ones.
  for (const sub of ["handwritten", "generated"]) {
    const folder = join(dir, sub);
    if (!existsSync(folder)) continue;
    for (const f of readdirSync(folder).filter((f) => f.endsWith(".json")).sort()) {
      all.push(...readQuestions(join(folder, f)));
    }
  }
  const byId = new Map<string, Question>();
  for (const q of all) {
    if (byId.has(q.id)) throw new Error(`duplicate question id ${q.id}`);
    byId.set(q.id, q);
  }
  const schedule = JSON.parse(readFileSync(join(dir, "schedule.json"), "utf8")) as ScheduleFile;
  return { all, byId, schedule, scheduleMap: new Map(schedule.editions.map((e) => [e.n, e])) };
}

export function getBank(): Bank {
  bank ??= loadBank();
  return bank;
}

export function editionQuestions(n: number): Question[] {
  const b = getBank();
  return resolveEdition(n, b.scheduleMap, b.byId, b.all);
}

/** What the browser needs to play edition n (signals are dropped: they are only for the build). */
export function editionPayload(n: number): EditionPayload {
  return {
    n,
    date: editionDate(n),
    questions: editionQuestions(n).map((q) => ({
      ...q,
      answers: q.answers.map(({ signals: _signals, ...a }) => a),
    })),
  };
}
