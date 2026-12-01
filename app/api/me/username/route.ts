import { normalizeUsername } from "@/lib/account";
import { currentUserId, isCreatorSub, toPublic, Users } from "@/lib/server/auth";
import { fail, json, readJson } from "@/lib/server/http";
import { allow } from "@/lib/server/rateLimit";
import { usernameProblem } from "@/lib/server/usernamePolicy";

export const runtime = "nodejs";

/** After a change, the next one waits this long (the first change is free), so names stay recognizable to friends. */
const RENAME_COOLDOWN_MS = 7 * 86400_000;

/** POST {username} -> changes the signed-in player's username (Google accounts included). */
export async function POST(request: Request) {
  const parsed = await readJson(request);
  if ("error" in parsed) return parsed.error;
  const userId = currentUserId(request);
  if (!userId) return fail("not_signed_in", 401);
  if (!allow(`rename:${userId}`, 10, 3600_000)) return fail("too_many_attempts", 429);

  const users = new Users();
  const user = users.byId(userId);
  if (!user) return fail("not_signed_in", 401);

  const username = normalizeUsername(parsed.body.username);
  if (!username) return fail("invalid_username");
  if (username === user.username) return fail("same_username");
  const problem = usernameProblem(username, { isCreator: isCreatorSub(user.google_sub) });
  if (problem) return fail(problem);

  const last = user.username_changed_at ?? null;
  if (last !== null && Date.now() - last < RENAME_COOLDOWN_MS) {
    return json({ error: "rename_cooldown", nextChangeAt: last + RENAME_COOLDOWN_MS }, 429);
  }
  if (users.rename(userId, username) === "taken") return fail("username_taken", 409);
  return json({ user: toPublic(users.byId(userId)!) });
}
