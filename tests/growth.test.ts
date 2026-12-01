/** What keeps the server light as players pile up: archive caching and session cleanup. */
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

process.env.COMPTRIVIA_DB = ":memory:";

type Store = typeof import("@/lib/server/scoreStore");
type Archive = typeof import("@/lib/server/archive");
let getStore: Store["getStore"];
let archive: Archive;
let editionQuestions: typeof import("@/lib/server/bank").editionQuestions;

beforeAll(async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2027-01-05T12:00:00Z")); // today = edition 5; 4 still takes late results
  ({ getStore } = await import("@/lib/server/scoreStore"));
  archive = await import("@/lib/server/archive");
  ({ editionQuestions } = await import("@/lib/server/bank"));
});
afterAll(() => vi.useRealTimers());

function play(edition: number, player: string) {
  const qs = editionQuestions(edition);
  const picks = Object.fromEntries(qs.map((q) => [q.id, q.answers[0]!.id]));
  getStore().submit(edition, player, qs.map(() => 10), 70, null, picks);
}

describe("archive cache", () => {
  it("knows which editions are final", () => {
    expect(archive.isFinalEdition(3)).toBe(true);
    expect(archive.isFinalEdition(4)).toBe(false); // yesterday still accepts results
    expect(archive.isFinalEdition(5)).toBe(false);
  });

  it("reads a final edition once, while yesterday stays live", () => {
    archive.clearArchiveCache();
    play(2, "player-aaaaaaaaaaaa1");
    play(4, "player-aaaaaaaaaaaa1");
    expect(archive.archiveEdition(2).players).toBe(1);
    expect(archive.archiveEdition(4).players).toBe(1);

    const spy = vi.spyOn(getStore(), "pickCounts");
    play(2, "player-bbbbbbbbbbbb2"); // only possible by hand: the API refuses edition 2 now
    play(4, "player-bbbbbbbbbbbb2");
    expect(archive.archiveEdition(2).players).toBe(1); // cached
    expect(archive.archiveEdition(4).players).toBe(2); // live
    expect(spy).toHaveBeenCalledTimes(1); // only edition 4 went to the database
    expect(archive.archiveIndex().find((e) => e.n === 2)?.players).toBe(1);

    archive.clearArchiveCache();
    expect(archive.archiveEdition(2).players).toBe(2);
    spy.mockRestore();
  });

  it("counts one edition at a time instead of scanning every result", () => {
    expect(getStore().countFor(4)).toBe(2);
    expect(getStore().countFor(99)).toBe(0);
  });

  it("serves final editions with a one-day cache header", async () => {
    const { GET } = await import("@/app/api/editions/[n]/route");
    const res = (n: number) => GET(new Request(`http://localhost:3000/api/editions/${n}`), { params: Promise.resolve({ n: String(n) }) });
    expect((await res(2)).headers.get("cache-control")).toBe("public, max-age=86400");
    expect((await res(4)).headers.get("cache-control")).toBe("no-store");
  });
});

describe("session cleanup", () => {
  it("deletes expired sessions and keeps live ones", async () => {
    const { Sessions, Users } = await import("@/lib/server/auth");
    const { getDb } = await import("@/lib/server/db");
    const user = new Users().create({ username: "sleepy_user", displayName: "Sleepy" })!;
    const sessions = new Sessions();
    const live = sessions.create(user.id);
    const old = sessions.create(user.id);
    const { createHash } = await import("node:crypto");
    const oldHash = createHash("sha256").update(old).digest("hex");
    getDb().prepare("UPDATE sessions SET expires_at = 0 WHERE token_hash = ?").run(oldHash);
    expect(sessions.purgeExpired()).toBe(1);
    expect(sessions.userId(live)).toBe(user.id);
  });
});
