import { currentUserId } from "@/lib/server/auth";
import { fail, json, readJson } from "@/lib/server/http";
import { Social } from "@/lib/server/social";

export const runtime = "nodejs";

/** POST {userId, accept} -> accept or decline a request that userId sent. */
export async function POST(request: Request) {
  const parsed = await readJson(request);
  if ("error" in parsed) return parsed.error;
  const me = currentUserId(request);
  if (!me) return fail("not_signed_in", 401);
  const { userId, accept } = parsed.body;
  if (typeof userId !== "string" || userId.length > 64 || typeof accept !== "boolean") return fail("invalid body");
  return json({ ok: new Social().respond(me, userId, accept) });
}
