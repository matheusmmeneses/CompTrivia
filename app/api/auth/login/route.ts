import { normalizeUsername } from "@/lib/account";
import { Sessions, sessionCookie, toPublic, Users, verifyPassword } from "@/lib/server/auth";
import { fail, json, readJson } from "@/lib/server/http";
import { allow, clientIp } from "@/lib/server/rateLimit";

export const runtime = "nodejs";

/** POST {username, password} -> session cookie. */
export async function POST(request: Request) {
  const parsed = await readJson(request);
  if ("error" in parsed) return parsed.error;
  const { body } = parsed;
  const username = normalizeUsername(body.username) ?? "";
  // Per account (slows guessing one password) and per IP (slows trying many accounts).
  if (!allow(`login:${clientIp(request)}:${username}`, 8, 15 * 60_000)) return fail("too_many_attempts", 429);
  if (!allow(`login-ip:${clientIp(request)}`, 30, 15 * 60_000)) return fail("too_many_attempts", 429);

  const user = username ? new Users().byUsername(username) : null;
  const ok = await verifyPassword(typeof body.password === "string" ? body.password : "", user?.password_hash ?? null);
  if (!user || !ok) return fail("wrong_credentials", 401);

  const token = new Sessions().create(user.id);
  return json({ user: toPublic(user) }, 200, { "Set-Cookie": sessionCookie(token, request) });
}
