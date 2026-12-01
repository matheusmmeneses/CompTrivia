import { currentUserId } from "@/lib/server/auth";
import { fail, json, readJson } from "@/lib/server/http";
import { allow } from "@/lib/server/rateLimit";
import { getStore } from "@/lib/server/scoreStore";

export const runtime = "nodejs";

/** POST {playerId} -> attaches this device's earlier anonymous results to the signed-in account. */
export async function POST(request: Request) {
  const parsed = await readJson(request);
  if ("error" in parsed) return parsed.error;
  const userId = currentUserId(request);
  if (!userId) return fail("not_signed_in", 401);
  if (!allow(`claim:${userId}`, 20, 3600_000)) return fail("too_many_attempts", 429);
  const playerId = parsed.body.playerId;
  if (typeof playerId !== "string" || !/^[A-Za-z0-9-]{16,64}$/.test(playerId)) return fail("invalid playerId");
  return json({ claimed: getStore().claim(playerId, userId) });
}
