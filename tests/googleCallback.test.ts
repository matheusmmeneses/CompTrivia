import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";

// The route uses the process-wide database: keep it in memory for this file.
process.env.COMPTRIVIA_DB = ":memory:";
process.env.GOOGLE_CLIENT_ID = "test-client";
process.env.GOOGLE_CLIENT_SECRET = "test-secret";

let GET: (request: Request) => Promise<Response>;
let Sessions: typeof import("@/lib/server/auth").Sessions;
let SESSION_COOKIE: string;

beforeAll(async () => {
  ({ GET } = await import("@/app/api/auth/google/callback/route"));
  ({ Sessions, SESSION_COOKIE } = await import("@/lib/server/auth"));
});

afterEach(() => vi.unstubAllGlobals());

function fakeGoogle(sub = "google-sub-1", name = "Grace Hopper") {
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string) => {
      if (url.startsWith("https://oauth2.googleapis.com/token")) return Response.json({ access_token: "at" });
      if (url.startsWith("https://openidconnect.googleapis.com/v1/userinfo")) return Response.json({ sub, name });
      throw new Error(`unexpected fetch ${url}`);
    }),
  );
}

function callback(state: string, cookieState: string) {
  return new Request(`http://localhost:3000/api/auth/google/callback?code=abc&state=${state}`, {
    headers: { cookie: `ct_oauth_state=${cookieState}` },
  });
}

/** Set-Cookie values of a response, one per cookie. */
const setCookies = (res: Response) => res.headers.getSetCookie();

describe("Google callback", () => {
  it("signs in: the session cookie reaches the browser and resolves to the user", async () => {
    fakeGoogle();
    const res = await GET(callback("s1", "s1"));
    expect(res.status).toBe(307);
    expect(res.headers.get("location")).toBe("http://localhost:3000/?account=signed_in");

    const cookies = setCookies(res);
    const session = cookies.find((c) => c.startsWith(`${SESSION_COOKIE}=`));
    expect(session, cookies.join(" | ")).toBeDefined();
    expect(session).toMatch(/HttpOnly/i);
    expect(session).toMatch(/SameSite=lax/i);
    expect(cookies.some((c) => c.startsWith("ct_oauth_state=;") || /^ct_oauth_state=.*Max-Age=0/i.test(c))).toBe(true);

    const token = session!.split(";")[0]!.split("=")[1]!;
    expect(new Sessions().userId(token)).not.toBeNull();
  });

  it("the same Google account signs into the same user", async () => {
    fakeGoogle("google-sub-2", "Ada");
    const a = await GET(callback("x", "x"));
    const b = await GET(callback("y", "y"));
    const user = (res: Response) =>
      new Sessions().userId(setCookies(res).find((c) => c.startsWith(`${SESSION_COOKIE}=`))!.split(";")[0]!.split("=")[1]!);
    expect(user(a)).toBe(user(b));
  });

  it("rejects a state that does not match the cookie", async () => {
    fakeGoogle();
    const res = await GET(callback("forged", "other"));
    expect(res.headers.get("location")).toBe("http://localhost:3000/?account=google_failed");
    expect(setCookies(res).some((c) => c.startsWith(`${SESSION_COOKIE}=`))).toBe(false);
  });
});
