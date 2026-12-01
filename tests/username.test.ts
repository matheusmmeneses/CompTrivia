/** Username policy (reserved / offensive) and changing the username from the Username tab. */
import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import { usernameProblem } from "@/lib/server/usernamePolicy";

process.env.COMPTRIVIA_DB = ":memory:";

describe("username policy", () => {
  it.each([
    "ada_lovelace", "linus99", "grace_hopper", "computador", "computation", "analyst", "class_master",
    "assembly_fan", "cockpit", "dickens", "sexta_feira", "therapist", "swanky", "vergara", "best_player",
    "dev_ana", "pinto_silva", "rolando", "bitcoin_bob", "concha_lopez",
  ])("allows %s", (name) => {
    expect(usernameProblem(name)).toBeNull();
  });

  it.each([
    "fuck", "fuuuuck_this", "f_u_c_k", "sh1t_head", "b1tch", "porra", "p0rr4", "caralho", "filho_da_puta", "puta",
    "puta_99", "cu_123", "viado", "arrombado", "buceta", "vagabunda", "mierda", "pendejo", "hijodeputa", "cabron",
    "nigger", "n1gga", "faggot", "retard", "hitler_fan", "nazi", "the_rapist",
  ])("blocks offensive %s", (name) => {
    expect(usernameProblem(name)).toBe("username_offensive");
  });

  it.each([
    "admin", "4dm1n", "the_admin", "administrator", "root", "system", "moderator", "mod", "staff_bob",
    "support", "support_team", "official_x", "comptrivia", "c0mptr1v14", "creator", "matheus_mendonca",
    "matheus_mendonca2", "m4theus_mendonca", "matheusmendonca",
  ])("blocks reserved %s", (name) => {
    expect(usernameProblem(name)).toBe("username_reserved");
  });

  it("keeps the creator's own username for the creator only", () => {
    expect(usernameProblem("matheus_mendonca", { isCreator: true })).toBeNull();
    expect(usernameProblem("matheus_mendonca2", { isCreator: true })).toBe("username_reserved");
  });

  it("rejects bad formats", () => {
    for (const name of ["ab", "a".repeat(21), "with space", "émile", "a-b", "", null, 42]) {
      expect(usernameProblem(name)).toBe("invalid_username");
    }
  });
});

describe("changing the username", () => {
  const ORIGIN = "http://localhost:3000";
  type Handler = (req: Request) => Promise<Response>;
  let register: Handler, rename: Handler, me: (req: Request) => Response | Promise<Response>;
  let resetRateLimits: () => void;
  let getDb: () => { prepare(sql: string): { run(...a: unknown[]): unknown } };

  beforeAll(async () => {
    register = (await import("@/app/api/auth/register/route")).POST;
    rename = (await import("@/app/api/me/username/route")).POST;
    me = (await import("@/app/api/me/route")).GET;
    ({ resetRateLimits } = await import("@/lib/server/rateLimit"));
    ({ getDb } = (await import("@/lib/server/db")) as unknown as { getDb: typeof getDb });
  });
  beforeEach(() => resetRateLimits());

  const post = (path: string, body: unknown, cookie?: string, origin = ORIGIN) =>
    new Request(`${ORIGIN}${path}`, {
      method: "POST",
      headers: { "content-type": "application/json", origin, ...(cookie ? { cookie } : {}) },
      body: JSON.stringify(body),
    });
  const signUp = async (username: string) => {
    const res = await register(post("/api/auth/register", { username, password: "correct horse battery" }));
    expect(res.status).toBe(200);
    return (res.headers.get("set-cookie") ?? "").split(";")[0]!;
  };
  const errorOf = async (res: Response) => ((await res.json()) as { error: string }).error;

  it("changes the name; the old one is free again and the new one shows in /api/me", async () => {
    const cookie = await signUp("first_name");
    const res = await rename(post("/api/me/username", { username: "Second_Name" }, cookie));
    expect(res.status).toBe(200);
    expect(((await res.json()) as { user: { username: string } }).user.username).toBe("second_name");
    const mine = (await (await me(new Request(`${ORIGIN}/api/me`, { headers: { cookie } }))).json()) as { user: { username: string } };
    expect(mine.user.username).toBe("second_name");
    await signUp("first_name");
  });

  it("refuses offensive, reserved, taken and unchanged names", async () => {
    await signUp("taken_name");
    const cookie = await signUp("renamer_one");
    expect(await errorOf(await rename(post("/api/me/username", { username: "p0rra_total" }, cookie)))).toBe("username_offensive");
    expect(await errorOf(await rename(post("/api/me/username", { username: "admin_real" }, cookie)))).toBe("username_reserved");
    expect(await errorOf(await rename(post("/api/me/username", { username: "matheus_mendonca" }, cookie)))).toBe("username_reserved");
    const taken = await rename(post("/api/me/username", { username: "TAKEN_NAME" }, cookie));
    expect(taken.status).toBe(409);
    expect(await errorOf(await rename(post("/api/me/username", { username: "renamer_one" }, cookie)))).toBe("same_username");
  });

  it("allows one change, then waits 7 days", async () => {
    const cookie = await signUp("cooldown_one");
    expect((await rename(post("/api/me/username", { username: "cooldown_two" }, cookie))).status).toBe(200);
    const again = await rename(post("/api/me/username", { username: "cooldown_three" }, cookie));
    expect(again.status).toBe(429);
    expect(await errorOf(again)).toBe("rename_cooldown");
    getDb().prepare("UPDATE users SET username_changed_at = ? WHERE username = ?").run(Date.now() - 8 * 86400_000, "cooldown_two");
    expect((await rename(post("/api/me/username", { username: "cooldown_three" }, cookie))).status).toBe(200);
  });

  it("needs a session and a same-origin request", async () => {
    expect((await rename(post("/api/me/username", { username: "nobody_here" }))).status).toBe(401);
    const cookie = await signUp("csrf_target");
    expect((await rename(post("/api/me/username", { username: "hacked_name" }, cookie, "https://evil.example"))).status).toBe(403);
  });
});
