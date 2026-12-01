import { normalizeUsername } from "@/lib/account";
import { editionFor } from "@/lib/daily";
import { currentUserId, Users } from "@/lib/server/auth";
import { fail, json, readJson } from "@/lib/server/http";
import { allow } from "@/lib/server/rateLimit";
import { Social } from "@/lib/server/social";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** GET -> friends leaderboard and pending requests. */
export function GET(request: Request) {
  const userId = currentUserId(request);
  if (!userId) return fail("not_signed_in", 401);
  return json(new Social().friends(userId, editionFor(new Date())));
}

/** POST {username} -> friend request (or accepts theirs if they already asked). */
export async function POST(request: Request) {
  const parsed = await readJson(request);
  if ("error" in parsed) return parsed.error;
  const userId = currentUserId(request);
  if (!userId) return fail("not_signed_in", 401);
  if (!allow(`friend:${userId}`, 30, 3600_000)) return fail("too_many_attempts", 429);
  const username = normalizeUsername(parsed.body.username);
  const target = username ? new Users().byUsername(username) : null;
  const result = new Social().request(userId, target?.id ?? null);
  if (result === "not_found") return fail("user_not_found", 404);
  if (result === "self") return fail("self");
  return json({ result });
}

/** DELETE {userId} -> remove a friend or cancel a request. */
export async function DELETE(request: Request) {
  const parsed = await readJson(request);
  if ("error" in parsed) return parsed.error;
  const userId = currentUserId(request);
  if (!userId) return fail("not_signed_in", 401);
  const other = parsed.body.userId;
  if (typeof other !== "string" || other.length > 64) return fail("invalid userId");
  return json({ removed: new Social().remove(userId, other) });
}
