import { normalizeUsername, PASSWORD_MIN } from "@/lib/account";
import { hashPassword, Sessions, sessionCookie, toPublic, Users } from "@/lib/server/auth";
import { fail, json, readJson } from "@/lib/server/http";
import { allow, clientIp } from "@/lib/server/rateLimit";
import { cleanText } from "@/lib/server/sanitize";
import { usernameProblem } from "@/lib/server/usernamePolicy";

export const runtime = "nodejs";

/** POST {username, password, displayName?} -> creates an account and signs in. */
export async function POST(request: Request) {
  const parsed = await readJson(request);
  if ("error" in parsed) return parsed.error;
  const { body } = parsed;
  if (!allow(`register:${clientIp(request)}`, 10, 3600_000)) return fail("too_many_attempts", 429);

  const username = normalizeUsername(body.username);
  if (!username) return fail("invalid_username");
  const problem = usernameProblem(username);
  if (problem) return fail(problem);
  if (typeof body.password !== "string" || body.password.length < PASSWORD_MIN || body.password.length > 200) {
    return fail("weak_password");
  }
  const rawName = cleanText(body.displayName, 40);
  const user = new Users().create({ username, displayName: rawName || username, passwordHash: await hashPassword(body.password) });
  if (!user) return fail("username_taken", 409);

  const token = new Sessions().create(user.id);
  return json({ user: toPublic(user) }, 200, { "Set-Cookie": sessionCookie(token, request) });
}
