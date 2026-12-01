/**
 * Security tests: real attack payloads against the API route handlers, on an in-memory database.
 * Each block names the attack it simulates.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

process.env.COMPTRIVIA_DB = ":memory:";
delete process.env.NEXT_PUBLIC_COMPTRIVIA_TEST_MODE;
delete process.env.PUBLIC_URL;

const ORIGIN = "http://localhost:3000";
type Handler = (req: Request, ctx?: unknown) => Promise<Response> | Response;
const routes: Record<string, Record<string, Handler>> = {};
let resetRateLimits: () => void;
let getDb: () => { prepare(sql: string): { get(...a: unknown[]): unknown; run(...a: unknown[]): unknown; all(...a: unknown[]): unknown[] } };
let notifyOwner: typeof import("@/lib/server/feedback").notifyOwner;
let securityHeaders: { key: string; value: string }[];
let editionQuestions: (n: number) => { id: string; answers: { id: string }[] }[];

beforeAll(async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2027-01-05T12:00:00Z")); // edition 5 is open
  for (const [name, path] of [
    ["register", "@/app/api/auth/register/route"],
    ["login", "@/app/api/auth/login/route"],
    ["logout", "@/app/api/auth/logout/route"],
    ["me", "@/app/api/me/route"],
    ["claim", "@/app/api/me/claim/route"],
    ["friends", "@/app/api/friends/route"],
    ["respond", "@/app/api/friends/respond/route"],
    ["results", "@/app/api/results/route"],
    ["edition", "@/app/api/edition/route"],
    ["feedback", "@/app/api/feedback/route"],
  ] as const) {
    routes[name] = (await import(/* @vite-ignore */ path)) as Record<string, Handler>;
  }
  ({ resetRateLimits } = await import("@/lib/server/rateLimit"));
  ({ getDb } = (await import("@/lib/server/db")) as unknown as { getDb: typeof getDb });
  ({ notifyOwner } = await import("@/lib/server/feedback"));
  ({ editionQuestions } = await import("@/lib/server/bank"));
  ({ securityHeaders } = await import("@/next.config"));
});
afterAll(() => vi.useRealTimers());
beforeEach(() => resetRateLimits());

function post(path: string, body: unknown, opts: { origin?: string | null; cookie?: string; ip?: string; type?: string; method?: string } = {}) {
  const headers: Record<string, string> = { "content-type": opts.type ?? "application/json" };
  if (opts.origin !== null) headers.origin = opts.origin ?? ORIGIN;
  if (opts.cookie) headers.cookie = opts.cookie;
  if (opts.ip) headers["x-forwarded-for"] = opts.ip;
  return new Request(`${ORIGIN}${path}`, { method: opts.method ?? "POST", headers, body: typeof body === "string" ? body : JSON.stringify(body) });
}
function get(path: string, opts: { cookie?: string; ip?: string } = {}) {
  const headers: Record<string, string> = {};
  if (opts.cookie) headers.cookie = opts.cookie;
  if (opts.ip) headers["x-forwarded-for"] = opts.ip;
  return new Request(`${ORIGIN}${path}`, { headers });
}
const sessionOf = (res: Response) => (res.headers.get("set-cookie") ?? "").split(";")[0]!;
const PASSWORD = "correct horse battery";

async function register(username: string, extra: Record<string, unknown> = {}, ip = "10.0.0.1") {
  return routes.register!.POST!(post("/api/auth/register", { username, password: PASSWORD, ...extra }, { ip }));
}

describe("security headers", () => {
  const header = (k: string) => securityHeaders.find((h) => h.key === k)?.value ?? "";

  it("block framing (clickjacking), MIME sniffing and third-party code", () => {
    expect(header("X-Frame-Options")).toBe("DENY");
    expect(header("X-Content-Type-Options")).toBe("nosniff");
    const csp = header("Content-Security-Policy");
    for (const rule of ["default-src 'self'", "frame-ancestors 'none'", "object-src 'none'", "base-uri 'self'", "form-action 'self'"]) {
      expect(csp).toContain(rule);
    }
    expect(header("Referrer-Policy")).toBe("strict-origin-when-cross-origin");
    expect(header("Permissions-Policy")).toContain("camera=()");
  });
});

describe("CSRF: requests from another site or from plain HTML forms are refused", () => {
  const evil = { origin: "https://evil.example" };
  const cases: [string, string, unknown][] = [
    ["register", "/api/auth/register", { username: "victim", password: PASSWORD }],
    ["login", "/api/auth/login", { username: "victim", password: PASSWORD }],
    ["logout", "/api/auth/logout", {}],
    ["claim", "/api/me/claim", { playerId: "a".repeat(20) }],
    ["friends", "/api/friends", { username: "victim" }],
    ["respond", "/api/friends/respond", { userId: "x", accept: true }],
    ["results", "/api/results", { edition: 5, playerId: "a".repeat(20), answers: [] }],
    ["feedback", "/api/feedback", { category: "idea", message: "spam spam spam" }],
  ];
  it.each(cases)("%s: cross-origin -> 403", async (name, path, body) => {
    const res = await routes[name]!.POST!(post(path, body, evil));
    expect(res.status).toBe(403);
  });
  it.each(cases)("%s: form-encoded body -> 403", async (name, path) => {
    const res = await routes[name]!.POST!(post(path, "username=victim&password=x", { type: "application/x-www-form-urlencoded" }));
    expect(res.status).toBe(403);
  });
});

describe("oversized or malformed bodies", () => {
  it("a 1 MB body is rejected before parsing (413)", async () => {
    const res = await routes.feedback!.POST!(post("/api/feedback", { category: "idea", message: "x".repeat(1_000_000) }));
    expect(res.status).toBe(413);
  });
  it("broken JSON and non-objects are rejected (400)", async () => {
    expect((await routes.login!.POST!(post("/api/auth/login", "{not json"))).status).toBe(400);
    expect((await routes.login!.POST!(post("/api/auth/login", "[1,2,3]"))).status).toBe(400);
    expect((await routes.login!.POST!(post("/api/auth/login", "null"))).status).toBe(400);
  });
});

describe("SQL injection", () => {
  it("payloads in usernames are refused, and the users table survives", async () => {
    await register("alice_sqli");
    for (const payload of ["admin'--", "' OR '1'='1", "x'; DROP TABLE users;--", "a\" OR 1=1"]) {
      expect((await register(payload, {}, "10.0.1.1")).status).toBe(400);
      const login = await routes.login!.POST!(post("/api/auth/login", { username: payload, password: "' OR '1'='1" }, { ip: "10.0.1.2" }));
      expect(login.status).toBe(401);
      expect(login.headers.get("set-cookie")).toBeNull();
    }
    const count = getDb().prepare("SELECT COUNT(*) AS n FROM users WHERE username = ?").get("alice_sqli") as { n: number };
    expect(Number(count.n)).toBe(1);
  });

  it("payloads in free text are stored as plain text", async () => {
    const payload = "Robert'); DROP TABLE users;-- please fix";
    const res = await routes.feedback!.POST!(post("/api/feedback", { category: "bug", message: payload }, { ip: "10.0.2.1" }));
    expect(res.status).toBe(200);
    const { id } = (await res.json()) as { id: number };
    const row = getDb().prepare("SELECT message FROM feedback WHERE id = ?").get(id) as { message: string };
    expect(row.message).toBe(payload);
    expect(getDb().prepare("SELECT COUNT(*) AS n FROM users").get()).toBeTruthy();
  });
});

describe("XSS and name spoofing", () => {
  it("display names keep HTML as inert text but lose control and bidi-override characters", async () => {
    const res = await register("mallory", { displayName: "<img src=x onerror=alert(1)>‮evil\u0000​" }, "10.0.3.1");
    const { user } = (await res.json()) as { user: { displayName: string } };
    expect(user.displayName).toBe("<img src=x onerror=alert(1)>evil"); // React renders this as text, never as HTML
    expect(user.displayName).not.toMatch(/[‮\u0000​]/);
  });
});

describe("impersonation", () => {
  it("reserved usernames (the creator's, admin...) can't be registered with a password", async () => {
    for (const name of ["matheus_mendonca", "MATHEUS_MENDONCA", "matheus_mendonca2", "admin", "4dm1n", "comptrivia", "support_team"]) {
      const res = await register(name, {}, "10.0.9.1");
      expect(res.status).toBe(400);
      expect(((await res.json()) as { error: string }).error).toBe("username_reserved");
    }
  });

  it("offensive usernames can't be registered", async () => {
    resetRateLimits();
    for (const name of ["fuck_you", "p0rr4", "caralhooo", "hijo_de_puta"]) {
      const res = await register(name, {}, "10.0.9.2");
      expect(((await res.json()) as { error: string }).error).toBe("username_offensive");
    }
  });
});

describe("sessions and account data", () => {
  it("forged or garbage session cookies are anonymous", async () => {
    for (const cookie of ["ct_session=forged", "ct_session=' OR 1=1 --", "ct_session=" + "A".repeat(4000)]) {
      const me = (await (await routes.me!.GET!(get("/api/me", { cookie }))).json()) as { user: unknown };
      expect(me.user).toBeNull();
    }
  });

  it("session cookies are HttpOnly + SameSite=Lax, and password hashes never leave the server", async () => {
    const res = await register("bob_session", {}, "10.0.4.1");
    const setCookie = res.headers.get("set-cookie") ?? "";
    expect(setCookie).toMatch(/HttpOnly/i);
    expect(setCookie).toMatch(/SameSite=Lax/i);
    const cookie = sessionOf(res);
    const me = await (await routes.me!.GET!(get("/api/me", { cookie }))).text();
    const friends = await (await routes.friends!.GET!(get("/api/friends", { cookie }))).text();
    for (const body of [await res.clone().text(), me, friends]) {
      expect(body).not.toMatch(/scrypt\$|password_hash|token_hash|google_sub/);
    }
  });

  it("expired sessions stop working", async () => {
    const cookie = sessionOf(await register("carol_expiry", {}, "10.0.4.2"));
    getDb().prepare("UPDATE sessions SET expires_at = 0").run();
    const me = (await (await routes.me!.GET!(get("/api/me", { cookie }))).json()) as { user: unknown };
    expect(me.user).toBeNull();
  });

  it("logout really ends the session server-side", async () => {
    const cookie = sessionOf(await register("dave_logout", {}, "10.0.4.3"));
    await routes.logout!.POST!(post("/api/auth/logout", {}, { cookie }));
    const me = (await (await routes.me!.GET!(get("/api/me", { cookie }))).json()) as { user: unknown };
    expect(me.user).toBeNull();
  });

  it("friend actions need a session", async () => {
    expect((await routes.friends!.GET!(get("/api/friends"))).status).toBe(401);
    expect((await routes.friends!.POST!(post("/api/friends", { username: "bob_session" }))).status).toBe(401);
    expect((await routes.claim!.POST!(post("/api/me/claim", { playerId: "b".repeat(20) }))).status).toBe(401);
  });
});

describe("brute force and rate limits", () => {
  it("password guessing is cut off after 8 tries per account", async () => {
    await register("erin_bf", {}, "10.0.5.1");
    const codes = [];
    for (let i = 0; i < 10; i++) {
      const res = await routes.login!.POST!(post("/api/auth/login", { username: "erin_bf", password: `guess-${i}` }, { ip: "10.0.5.2" }));
      codes.push(res.status);
    }
    expect(codes.slice(0, 8).every((c) => c === 401)).toBe(true);
    expect(codes.slice(8)).toEqual([429, 429]);
  });

  it("a spoofed first X-Forwarded-For entry does not dodge the limit", async () => {
    await register("frank_bf", {}, "10.0.5.3");
    const codes = [];
    for (let i = 0; i < 10; i++) {
      const fake = `${i}.${i}.${i}.${i}, 203.0.113.9`; // attacker-chosen first entry, proxy-added last entry
      codes.push((await routes.login!.POST!(post("/api/auth/login", { username: "frank_bf", password: `g${i}` }, { ip: fake }))).status);
    }
    expect(codes.at(-1)).toBe(429);
  });

  it("suggestion spam is limited per IP", async () => {
    const codes = [];
    for (let i = 0; i < 7; i++) {
      codes.push((await routes.feedback!.POST!(post("/api/feedback", { category: "other", message: `message number ${i}` }, { ip: "10.0.6.1" }))).status);
    }
    expect(codes.slice(0, 5).every((c) => c === 200)).toBe(true);
    expect(codes.slice(5)).toEqual([429, 429]);
  });
});

describe("score tampering and statistics poisoning", () => {
  const valid = () => editionQuestions(5).map((q) => q.answers[0]!.id);

  it("points sent by the client are ignored; the server scores from answer ids", async () => {
    const res = await routes.results!.POST!(post("/api/results", {
      edition: 5, playerId: "tamper-player-000001", answers: valid(), points: [100, 100, 100, 100, 100, 100, 100], total: 700,
    }, { ip: "10.0.7.1" }));
    expect(res.status).toBe(200);
    const { histogram } = (await res.json()) as { histogram: number[] };
    expect(histogram[700]).toBe(0);
  });

  it("made-up answer ids, future editions and garbage are refused", async () => {
    const ip = { ip: "10.0.7.2" };
    const bad = valid();
    bad[0] = "not-a-real-answer";
    expect((await routes.results!.POST!(post("/api/results", { edition: 5, playerId: "tamper-player-000002", answers: bad }, ip))).status).toBe(400);
    expect((await routes.results!.POST!(post("/api/results", { edition: 99, playerId: "tamper-player-000003", answers: valid() }, ip))).status).toBe(400);
    expect((await routes.results!.POST!(post("/api/results", { edition: 5, playerId: "<script>", answers: valid() }, ip))).status).toBe(400);
  });

  it("one device counts once, and a flood of invented players from one IP is cut off", async () => {
    const ip = { ip: "10.0.7.3" };
    const first = await routes.results!.POST!(post("/api/results", { edition: 5, playerId: "repeat-player-00001", answers: valid() }, ip));
    const again = await routes.results!.POST!(post("/api/results", { edition: 5, playerId: "repeat-player-00001", answers: valid() }, ip));
    const n1 = ((await first.json()) as { count: number }).count;
    const n2 = ((await again.json()) as { count: number }).count;
    expect(n2).toBe(n1);
    const codes = [];
    for (let i = 0; i < 25; i++) {
      codes.push((await routes.results!.POST!(post("/api/results", { edition: 5, playerId: `flood-player-${String(i).padStart(6, "0")}`, answers: valid() }, ip))).status);
    }
    expect(codes).toContain(429);
    expect(codes.filter((c) => c === 200).length).toBeLessThanOrEqual(18);
  });

  it("future editions cannot be read before their day (no spoilers)", async () => {
    expect((await routes.edition!.GET!(get("/api/edition?n=6"))).status).toBe(404);
    expect((await routes.edition!.GET!(get("/api/edition?n=5"))).status).toBe(200);
    expect((await routes.edition!.GET!(get("/api/edition?n=-1"))).status).toBe(400);
  });
});

describe("suggestion notifications", () => {
  const row = { id: 1, created_at: "now", category: "idea" as const, message: "@everyone free nitro http://x", username: null, locale: "en" };

  it("only Discord/Slack webhooks are called, with mentions disabled", async () => {
    const calls: { url: string; body: string }[] = [];
    const fake = (async (url: string, init: RequestInit) => {
      calls.push({ url, body: String(init.body) });
      return new Response("ok");
    }) as unknown as typeof fetch;

    process.env.FEEDBACK_WEBHOOK_URL = "https://evil.example/collect";
    expect(await notifyOwner(row, fake)).toBe(false);
    process.env.FEEDBACK_WEBHOOK_URL = "https://discord.com/api/webhooks/123/abc";
    expect(await notifyOwner(row, fake)).toBe(true);
    delete process.env.FEEDBACK_WEBHOOK_URL;

    expect(calls).toHaveLength(1);
    expect(JSON.parse(calls[0]!.body).allowed_mentions).toEqual({ parse: [] });
  });

  it("signed-in players are named, unless they choose to send anonymously", async () => {
    const cookie = sessionOf(await register("fb_author", {}, "10.0.8.2"));
    const send = async (anonymous: boolean) => {
      const res = await routes.feedback!.POST!(post("/api/feedback", { category: "idea", message: "a signed-in idea here", anonymous }, { cookie, ip: "10.0.8.3" }));
      const { id } = (await res.json()) as { id: number };
      return getDb().prepare("SELECT user_id FROM feedback WHERE id = ?").get(id) as { user_id: string | null };
    };
    expect((await send(false)).user_id).toBeTruthy();
    expect((await send(true)).user_id).toBeNull();
  });

  it("invalid categories and empty messages are refused", async () => {
    const ip = { ip: "10.0.8.1" };
    expect((await routes.feedback!.POST!(post("/api/feedback", { category: "admin", message: "hello there friend" }, ip))).status).toBe(400);
    expect((await routes.feedback!.POST!(post("/api/feedback", { category: "idea", message: "   ‮\u0000 " }, ip))).status).toBe(400);
  });
});
