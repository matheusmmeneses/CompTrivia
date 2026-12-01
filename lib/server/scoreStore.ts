import "server-only";
import { MAX_TOTAL } from "@/lib/results";
import { getDb, type Database, type Statement } from "./db";

/** Where players' results are kept. One row per (edition, player). */
export interface ScoreStore {
  /**
   * Saves a result. Returns false if this device already has one for the edition, or if the
   * signed-in user already has one from another device (the first one counts).
   */
  submit(
    edition: number,
    playerId: string,
    points: readonly number[],
    total: number,
    userId?: string | null,
    picks?: Record<string, string | null>,
  ): boolean;
  /** histogram[t] = number of players with total t. */
  histogram(edition: number): number[];
  /** How many players picked each answer of each question in an edition (null = miss). */
  pickCounts(edition: number): Map<string, Map<string | null, number>>;
  /** Number of players who sent a result for an edition. */
  countFor(edition: number): number;
  /** Links this device's earlier anonymous results to a user (skipping editions the user already has). */
  claim(playerId: string, userId: string): number;
}

type Row = { total: number; n: number };

export class SqliteScoreStore implements ScoreStore {
  private insert: Statement;
  private select: Statement;
  private claimStmt: Statement;
  private picksStmt: Statement;
  private countsStmt: Statement;

  constructor(db: Database) {
    this.insert = db.prepare(
      "INSERT OR IGNORE INTO results (edition, player_id, total, points, user_id, picks) VALUES (?, ?, ?, ?, ?, ?)",
    );
    this.select = db.prepare("SELECT total, COUNT(*) AS n FROM results WHERE edition = ? GROUP BY total");
    this.picksStmt = db.prepare("SELECT picks FROM results WHERE edition = ? AND picks IS NOT NULL");
    this.countsStmt = db.prepare("SELECT COUNT(*) AS n FROM results WHERE edition = ?");
    this.claimStmt = db.prepare(`
      UPDATE results SET user_id = ?
      WHERE player_id = ? AND user_id IS NULL
        AND edition NOT IN (SELECT edition FROM results WHERE user_id = ?)
    `);
  }

  submit(
    edition: number,
    playerId: string,
    points: readonly number[],
    total: number,
    userId: string | null = null,
    picks: Record<string, string | null> | null = null,
  ): boolean {
    const row = [edition, playerId, total, JSON.stringify(points), userId, picks ? JSON.stringify(picks) : null];
    return Number(this.insert.run(...row).changes) > 0;
  }

  pickCounts(edition: number): Map<string, Map<string | null, number>> {
    const out = new Map<string, Map<string | null, number>>();
    for (const { picks } of this.picksStmt.all(edition) as { picks: string }[]) {
      let parsed: Record<string, string | null>;
      try {
        parsed = JSON.parse(picks) as Record<string, string | null>;
      } catch {
        continue;
      }
      for (const [questionId, answerId] of Object.entries(parsed)) {
        const counts = out.get(questionId) ?? new Map<string | null, number>();
        counts.set(answerId, (counts.get(answerId) ?? 0) + 1);
        out.set(questionId, counts);
      }
    }
    return out;
  }

  countFor(edition: number): number {
    return Number((this.countsStmt.get(edition) as { n: number }).n);
  }

  histogram(edition: number): number[] {
    const out = new Array<number>(MAX_TOTAL + 1).fill(0);
    for (const row of this.select.all(edition) as Row[]) {
      if (row.total >= 0 && row.total <= MAX_TOTAL) out[row.total] = Number(row.n);
    }
    return out;
  }

  claim(playerId: string, userId: string): number {
    return Number(this.claimStmt.run(userId, playerId, userId).changes);
  }
}

let store: ScoreStore | null = null;

export function getStore(): ScoreStore {
  store ??= new SqliteScoreStore(getDb());
  return store;
}
