import { describe, expect, it } from "vitest";
import { BADGES, badgeFor, computeRecords, nextBadge, normalizeUsername } from "@/lib/account";
import { hashPassword, Sessions, toPublic, Users, verifyPassword } from "@/lib/server/auth";
import { openDatabase } from "@/lib/server/db";
import { SqliteScoreStore } from "@/lib/server/scoreStore";
import { Social } from "@/lib/server/social";

describe("computeRecords", () => {
  it("handles no games", () => {
    expect(computeRecords([], 10)).toEqual({ currentStreak: 0, bestStreak: 0, bestTotal: 0, bestEdition: null, played: 0, xp: 0 });
  });

  it("counts current and best streaks", () => {
    const r = computeRecords(
      [1, 2, 3, 4, 7, 8, 9].map((edition) => ({ edition, total: edition * 10 })),
      9,
    );
    expect(r.bestStreak).toBe(4);
    expect(r.currentStreak).toBe(3);
    expect(r.bestTotal).toBe(90);
    expect(r.bestEdition).toBe(9);
    expect(r.played).toBe(7);
    expect(r.xp).toBe(340);
  });

  it("keeps the streak alive until today is played", () => {
    expect(computeRecords([{ edition: 8, total: 1 }, { edition: 9, total: 1 }], 10).currentStreak).toBe(2);
    expect(computeRecords([{ edition: 8, total: 1 }], 10).currentStreak).toBe(0);
  });
});

describe("badges", () => {
  it("are sorted by threshold and start at 0", () => {
    expect(BADGES[0]!.min).toBe(0);
    for (let i = 1; i < BADGES.length; i++) expect(BADGES[i]!.min).toBeGreaterThan(BADGES[i - 1]!.min);
    for (const b of BADGES) expect(b.icon).toHaveLength(8);
  });

  it("get harder at every step: each gap is bigger than the one before", () => {
    const gaps = BADGES.slice(1).map((b, i) => b.min - BADGES[i]!.min);
    for (let i = 1; i < gaps.length; i++) expect(gaps[i]!).toBeGreaterThan(gaps[i - 1]!);
  });

  it("picks the highest reached and the next one", () => {
    expect(badgeFor(0).id).toBe("intern");
    expect(badgeFor(999).id).toBe("intern");
    expect(badgeFor(1000).id).toBe("junior");
    expect(nextBadge(1000)?.id).toBe("mid");
    expect(badgeFor(159_999).id).toBe("cto");
    expect(badgeFor(160_000).id).toBe("master");
    expect(badgeFor(10 ** 9).id).toBe("master");
    expect(nextBadge(10 ** 9)).toBeNull();
  });
});

describe("normalizeUsername", () => {
  it("lowercases and validates", () => {
    expect(normalizeUsername(" Ada_99 ")).toBe("ada_99");
    expect(normalizeUsername("ab")).toBeNull();
    expect(normalizeUsername("has space")).toBeNull();
    expect(normalizeUsername(5)).toBeNull();
  });
});

describe("passwords", () => {
  it("verifies the right password only", async () => {
    const h = await hashPassword("correct horse");
    expect(h.startsWith("scrypt$")).toBe(true);
    expect(await verifyPassword("correct horse", h)).toBe(true);
    expect(await verifyPassword("wrong horse", h)).toBe(false);
    expect(await verifyPassword("x", null)).toBe(false);
    expect(await hashPassword("correct horse")).not.toBe(h);
  });
});

describe("users and sessions", () => {
  it("usernames are unique regardless of case", () => {
    const users = new Users(openDatabase(":memory:"));
    expect(users.create({ username: "ada", displayName: "Ada" })).not.toBeNull();
    expect(users.create({ username: "ADA", displayName: "Other" })).toBeNull();
    expect(users.freeUsername("Ada")).toBe("ada2");
    expect(users.freeUsername("Édsger W. Dijkstra")).toBe("edsger_w_dijkstra");
  });

  it("the creator's username and badge belong to the creator's Google account only", () => {
    const users = new Users(openDatabase(":memory:"));
    const saved = process.env.CREATOR_GOOGLE_SUB;
    process.env.CREATOR_GOOGLE_SUB = "creator-sub";
    try {
      // A namesake signing in with Google does not get the reserved username or the badge.
      expect(users.freeUsername("Matheus Mendonça", "someone-else")).toMatch(/^player_[0-9a-f]{8}$/);
      const other = users.create({ username: "player_namesake", displayName: "Matheus Mendonça", googleSub: "someone-else" })!;
      expect(toPublic(other).creator).toBe(false);
      // The creator's Google account does.
      expect(users.freeUsername("Matheus Mendonça", "creator-sub")).toBe("matheus_mendonca");
      const creator = users.create({ username: "matheus_mendonca", displayName: "Matheus Mendonça", googleSub: "creator-sub" })!;
      expect(toPublic(creator).creator).toBe(true);
      // Without the setting, nobody is the creator.
      delete process.env.CREATOR_GOOGLE_SUB;
      expect(toPublic(creator).creator).toBe(false);
      expect(users.freeUsername("Admin")).toMatch(/^player_[0-9a-f]{8}$/);
    } finally {
      if (saved === undefined) delete process.env.CREATOR_GOOGLE_SUB;
      else process.env.CREATOR_GOOGLE_SUB = saved;
    }
  });

  it("sessions resolve to their user and can be destroyed", () => {
    const db = openDatabase(":memory:");
    const user = new Users(db).create({ username: "ada", displayName: "Ada" })!;
    const sessions = new Sessions(db);
    const token = sessions.create(user.id);
    expect(sessions.userId(token)).toBe(user.id);
    expect(sessions.userId("forged")).toBeNull();
    sessions.destroy(token);
    expect(sessions.userId(token)).toBeNull();
  });
});

describe("friends and leaderboard", () => {
  function setup() {
    const db = openDatabase(":memory:");
    const users = new Users(db);
    const [a, b, c] = ["ada", "bob", "cy"].map((u) => users.create({ username: u, displayName: u.toUpperCase() })!);
    return { db, social: new Social(db), store: new SqliteScoreStore(db), a: a!, b: b!, c: c! };
  }

  it("request -> accept makes both friends", () => {
    const { social, a, b } = setup();
    expect(social.request(a.id, b.id)).toBe("requested");
    expect(social.request(a.id, b.id)).toBe("already");
    expect(social.friends(b.id, 1).incoming.map((p) => p.username)).toEqual(["ada"]);
    expect(social.friends(a.id, 1).outgoing.map((p) => p.username)).toEqual(["bob"]);
    expect(social.respond(b.id, a.id, true)).toBe(true);
    expect(social.friends(a.id, 1).leaderboard.map((p) => p.username).sort()).toEqual(["ada", "bob"]);
    expect(social.friends(b.id, 1).incoming).toEqual([]);
  });

  it("asking back accepts, self and unknown are refused", () => {
    const { social, a, b } = setup();
    social.request(a.id, b.id);
    expect(social.request(b.id, a.id)).toBe("accepted");
    expect(social.request(a.id, a.id)).toBe("self");
    expect(social.request(a.id, null)).toBe("not_found");
  });

  it("declining and removing", () => {
    const { social, a, b, c } = setup();
    social.request(a.id, b.id);
    expect(social.respond(b.id, a.id, false)).toBe(true);
    expect(social.friends(a.id, 1).outgoing).toEqual([]);
    social.request(a.id, c.id);
    social.respond(c.id, a.id, true);
    expect(social.remove(a.id, c.id)).toBe(true);
    expect(social.friends(a.id, 1).leaderboard).toHaveLength(1);
  });

  it("leaderboard ranks today's totals, unplayed last; records use only signed-in results", () => {
    const { social, store, a, b, c } = setup();
    social.request(a.id, b.id);
    social.respond(b.id, a.id, true);
    social.request(c.id, a.id);
    social.respond(a.id, c.id, true);
    store.submit(5, "device-a-000000001", [], 300, a.id);
    store.submit(5, "device-b-000000001", [], 420, b.id);
    store.submit(4, "device-c-000000001", [], 600, c.id);
    store.submit(5, "anon-000000000001", [], 700, null);
    const board = social.friends(a.id, 5).leaderboard;
    expect(board.map((e) => [e.username, e.today])).toEqual([
      ["bob", 420],
      ["ada", 300],
      ["cy", null],
    ]);
    expect(board.find((e) => e.isMe)?.username).toBe("ada");
    expect(board.find((e) => e.username === "cy")?.bestTotal).toBe(600);
  });

  it("one counted result per user and edition; claiming skips editions already counted", () => {
    const { store, social, a } = setup();
    expect(store.submit(3, "phone-0000000000001", [], 100, a.id)).toBe(true);
    expect(store.submit(3, "laptop-000000000001", [], 500, a.id)).toBe(false);
    store.submit(1, "laptop-000000000001", [], 50, null);
    store.submit(3, "laptop-000000000001", [], 400, null);
    expect(store.claim("laptop-000000000001", a.id)).toBe(1);
    const r = social.records(a.id, 3);
    expect(r.played).toBe(2);
    expect(r.bestTotal).toBe(100);
  });
});
