import { editionFor } from "@/lib/daily";
import { scoreSubmission, type EditionStats } from "@/lib/results";
import { currentUserId } from "@/lib/server/auth";
import { editionQuestions } from "@/lib/server/bank";
import { fail, json, readJson } from "@/lib/server/http";
import { allow, clientIp } from "@/lib/server/rateLimit";
import { getStore } from "@/lib/server/scoreStore";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function stats(edition: number): EditionStats {
  const histogram = getStore().histogram(edition);
  return { edition, count: histogram.reduce((s, c) => s + c, 0), histogram };
}

/** GET /api/results?edition=N -> score distribution of that edition. */
export function GET(request: Request) {
  if (!allow(`results-get:${clientIp(request)}`, 120, 60_000)) return fail("too_many_attempts", 429);
  const edition = Number(new URL(request.url).searchParams.get("edition"));
  if (!Number.isInteger(edition) || edition < 1 || edition > editionFor(new Date())) return fail("invalid edition");
  return json(stats(edition));
}

/**
 * POST /api/results {edition, playerId, answers} -> saves once per player, returns the distribution.
 * Same-origin JSON only, and a few submissions per IP per hour: real players send one per day,
 * a script inventing thousands of player ids to skew the statistics gets 429.
 */
export async function POST(request: Request) {
  const parsed = await readJson(request);
  if ("error" in parsed) return parsed.error;
  if (!allow(`results:${clientIp(request)}`, 20, 3600_000)) return fail("too_many_attempts", 429);
  const scored = scoreSubmission(parsed.body, editionQuestions, editionFor(new Date()));
  if (!scored.ok) return fail(scored.error);
  const { edition, playerId } = parsed.body as { edition: number; playerId: string };
  getStore().submit(edition, playerId, scored.points, scored.total, currentUserId(request), scored.picks);
  return json(stats(edition));
}
