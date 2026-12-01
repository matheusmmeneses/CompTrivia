import "server-only";
import { getDb, type Database } from "./db";

export const FEEDBACK_CATEGORIES = ["idea", "bug", "question", "other"] as const;
export type FeedbackCategory = (typeof FEEDBACK_CATEGORIES)[number];
export const FEEDBACK_MIN = 10;
export const FEEDBACK_MAX = 2000;

export interface FeedbackRow {
  id: number;
  created_at: string;
  category: FeedbackCategory;
  message: string;
  username: string | null;
  locale: string | null;
}

export class FeedbackStore {
  constructor(private db: Database = getDb()) {}

  add(category: FeedbackCategory, message: string, userId: string | null, locale: string | null): number {
    this.db
      .prepare("INSERT INTO feedback (category, message, user_id, locale) VALUES (?, ?, ?, ?)")
      .run(category, message, userId, locale);
    const row = this.db.prepare("SELECT last_insert_rowid() AS id").get() as { id: number };
    return Number(row.id);
  }

  get(id: number): FeedbackRow | null {
    return (
      (this.db
        .prepare(
          `SELECT f.id, f.created_at, f.category, f.message, u.username, f.locale
           FROM feedback f LEFT JOIN users u ON u.id = f.user_id WHERE f.id = ?`,
        )
        .get(id) as FeedbackRow | undefined) ?? null
    );
  }
}

const LABEL: Record<FeedbackCategory, string> = { idea: "💡 Idea", bug: "🐞 Bug", question: "❓ Question idea", other: "💬 Other" };

/**
 * Optional instant notification to the owner: FEEDBACK_WEBHOOK_URL may be a Discord or Slack
 * incoming webhook (both read the JSON below). Mentions are disabled, so a message containing
 * "@everyone" cannot ping a server. Failures are ignored: the suggestion is already saved.
 */
export async function notifyOwner(row: FeedbackRow, fetchImpl: typeof fetch = fetch): Promise<boolean> {
  const url = process.env.FEEDBACK_WEBHOOK_URL;
  if (!url || !/^https:\/\/(discord(app)?\.com\/api\/webhooks\/|hooks\.slack\.com\/)/.test(url)) return false;
  const who = row.username ? `@${row.username}` : "anonymous";
  const text = `**CompTrivia · ${LABEL[row.category]}** #${row.id} · ${who} · ${row.locale ?? "?"}\n${row.message}`.slice(0, 1900);
  try {
    const res = await fetchImpl(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ content: text, text, allowed_mentions: { parse: [] } }),
      signal: AbortSignal.timeout(5000),
    });
    return res.ok;
  } catch {
    return false;
  }
}
