import "server-only";
import { computeRecords, type FriendEntry, type FriendsResponse, type Records } from "@/lib/account";
import { getDb, type Database } from "./db";
import { isCreatorSub } from "./auth";

type Person = { id: string; username: string; displayName: string; creator: boolean };

export type FriendRequestResult = "requested" | "accepted" | "already" | "self" | "not_found";

export class Social {
  constructor(private db: Database = getDb()) {}

  records(userId: string, currentEdition: number): Records {
    const rows = this.db.prepare("SELECT edition, total FROM results WHERE user_id = ?").all(userId) as { edition: number; total: number }[];
    return computeRecords(rows, currentEdition);
  }

  /** Sends a request; if the other person had already asked, this accepts it instead. */
  request(fromId: string, toId: string | null): FriendRequestResult {
    if (!toId) return "not_found";
    if (fromId === toId) return "self";
    const existing = this.db
      .prepare("SELECT requester, status FROM friendships WHERE (requester = ? AND addressee = ?) OR (requester = ? AND addressee = ?)")
      .get(fromId, toId, toId, fromId) as { requester: string; status: string } | undefined;
    if (existing?.status === "accepted") return "already";
    if (existing && existing.requester === fromId) return "already";
    if (existing) {
      this.db.prepare("UPDATE friendships SET status = 'accepted' WHERE requester = ? AND addressee = ?").run(toId, fromId);
      return "accepted";
    }
    this.db.prepare("INSERT INTO friendships (requester, addressee, status) VALUES (?, ?, 'pending')").run(fromId, toId);
    return "requested";
  }

  /** Accept or decline a request someone sent to `userId`. */
  respond(userId: string, requesterId: string, accept: boolean): boolean {
    const stmt = accept
      ? "UPDATE friendships SET status = 'accepted' WHERE requester = ? AND addressee = ? AND status = 'pending'"
      : "DELETE FROM friendships WHERE requester = ? AND addressee = ? AND status = 'pending'";
    return Number(this.db.prepare(stmt).run(requesterId, userId).changes) > 0;
  }

  /** Removes a friend, or cancels a request in either direction. */
  remove(userId: string, otherId: string): boolean {
    return (
      Number(
        this.db
          .prepare("DELETE FROM friendships WHERE (requester = ? AND addressee = ?) OR (requester = ? AND addressee = ?)")
          .run(userId, otherId, otherId, userId).changes,
      ) > 0
    );
  }

  private people(sql: string, ...params: unknown[]): Person[] {
    const rows = this.db.prepare(sql).all(...params) as { id: string; username: string; display_name: string; google_sub: string | null }[];
    return rows.map((r) => ({ id: r.id, username: r.username, displayName: r.display_name, creator: isCreatorSub(r.google_sub) }));
  }

  friends(userId: string, currentEdition: number): FriendsResponse {
    const accepted = this.people(
      `SELECT u.id, u.username, u.display_name, u.google_sub FROM friendships f
       JOIN users u ON u.id = CASE WHEN f.requester = ? THEN f.addressee ELSE f.requester END
       WHERE (f.requester = ? OR f.addressee = ?) AND f.status = 'accepted'`,
      userId,
      userId,
      userId,
    );
    const incoming = this.people(
      `SELECT u.id, u.username, u.display_name, u.google_sub FROM friendships f JOIN users u ON u.id = f.requester
       WHERE f.addressee = ? AND f.status = 'pending' ORDER BY f.created_at`,
      userId,
    );
    const outgoing = this.people(
      `SELECT u.id, u.username, u.display_name, u.google_sub FROM friendships f JOIN users u ON u.id = f.addressee
       WHERE f.requester = ? AND f.status = 'pending' ORDER BY f.created_at`,
      userId,
    );
    const me = this.people("SELECT id, username, display_name, google_sub FROM users WHERE id = ?", userId);
    const todayStmt = this.db.prepare("SELECT total FROM results WHERE user_id = ? AND edition = ?");

    const leaderboard: FriendEntry[] = [...me, ...accepted].map((p) => {
      const r = this.records(p.id, currentEdition);
      const today = todayStmt.get(p.id, currentEdition) as { total: number } | undefined;
      return {
        ...p,
        today: today ? today.total : null,
        bestTotal: r.bestTotal,
        currentStreak: r.currentStreak,
        xp: r.xp,
        isMe: p.id === userId,
      };
    });
    // Played today first (by score), then the rest by account score.
    leaderboard.sort((a, b) => (b.today ?? -1) - (a.today ?? -1) || b.xp - a.xp || a.username.localeCompare(b.username));
    return { leaderboard, incoming, outgoing };
  }
}
