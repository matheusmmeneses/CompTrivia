/** One played edition, kept in localStorage. */
export interface AnswerRecord {
  questionId: string;
  input: string;
  answerId: string | null;
  points: number;
}

export interface EditionRecord {
  edition: number;
  answers: AnswerRecord[];
  /** Set when a question is shown; if the page reloads before answering, that question counts as a miss. */
  pendingQuestionId: string | null;
  finished: boolean;
  /** True once the server stored this result (sent once per edition). */
  submitted?: boolean;
  /**
   * Played from the archive after the edition closed (older than yesterday): practice only.
   * Never sent to the server and never counted in the streak.
   */
  archive?: boolean;
}

/**
 * v2: editions are numbered from the 2027-01-01 launch. Records saved under v1 belong to the
 * pre-launch numbering (edition 1 = 2026-11-30) and must not be read as launch-day games.
 */
const PREFIX = "comptrivia:v2:";
const key = (edition: number) => `${PREFIX}edition:${edition}`;

function safeStorage(): Storage | null {
  try {
    return typeof window === "undefined" ? null : window.localStorage;
  } catch {
    return null;
  }
}

export function emptyRecord(edition: number): EditionRecord {
  return { edition, answers: [], pendingQuestionId: null, finished: false };
}

export function loadRecord(edition: number): EditionRecord {
  const store = safeStorage();
  try {
    const raw = store?.getItem(key(edition));
    if (!raw) return emptyRecord(edition);
    const parsed = JSON.parse(raw) as EditionRecord;
    if (parsed.edition !== edition || !Array.isArray(parsed.answers)) return emptyRecord(edition);
    return parsed;
  } catch {
    return emptyRecord(edition);
  }
}

export function saveRecord(record: EditionRecord): void {
  try {
    safeStorage()?.setItem(key(record.edition), JSON.stringify(record));
  } catch {
    // Private mode or full storage: the game still works, it just won't remember.
  }
}

/**
 * If the page was reloaded while a question was on screen, record it as a miss
 * so reloading never buys extra time.
 */
export function settlePending(record: EditionRecord): EditionRecord {
  if (!record.pendingQuestionId) return record;
  if (record.answers.some((a) => a.questionId === record.pendingQuestionId)) {
    return { ...record, pendingQuestionId: null };
  }
  return {
    ...record,
    pendingQuestionId: null,
    answers: [...record.answers, { questionId: record.pendingQuestionId, input: "", answerId: null, points: 0 }],
  };
}

/**
 * Consecutive finished editions ending at `edition` (or at edition - 1 if today is not finished yet).
 * Archive (practice) games don't count: playing old days later can't build a streak.
 */
export function streak(edition: number, load: (e: number) => EditionRecord = loadRecord): number {
  const counts = (r: EditionRecord) => r.finished && !r.archive;
  let e = counts(load(edition)) ? edition : edition - 1;
  let count = 0;
  while (e >= 1 && counts(load(e))) {
    count++;
    e--;
  }
  return count;
}

const PLAYER_KEY = "comptrivia:v1:player";

/** Anonymous random id, so the server keeps one result per player and edition. */
export function playerId(): string {
  const storage = safeStorage();
  const saved = storage?.getItem(PLAYER_KEY);
  if (saved && /^[A-Za-z0-9-]{16,64}$/.test(saved)) return saved;
  const id =
    typeof crypto !== "undefined" && "randomUUID" in crypto
      ? crypto.randomUUID()
      : Array.from({ length: 32 }, () => Math.floor(Math.random() * 16).toString(16)).join("");
  try {
    storage?.setItem(PLAYER_KEY, id);
  } catch {}
  return id;
}
