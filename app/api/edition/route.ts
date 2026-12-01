import { editionFor } from "@/lib/daily";
import { editionPayload } from "@/lib/server/bank";
import { fail, json } from "@/lib/server/http";
import { allow, clientIp } from "@/lib/server/rateLimit";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * GET /api/edition?n=N -> the 7 questions (with accepted answers) of edition N.
 * Only today's and past editions are served; future ones stay secret. A future
 * edition opens only when NEXT_PUBLIC_COMPTRIVIA_TEST_MODE=1 (off by default, even in dev).
 */
export function GET(request: Request) {
  if (!allow(`edition:${clientIp(request)}`, 120, 60_000)) return fail("too_many_attempts", 429);
  const n = Number(new URL(request.url).searchParams.get("n"));
  if (!Number.isInteger(n) || n < 1) return fail("invalid edition");
  // Future editions only with the explicit test switch (see .env.example), never by default.
  const testMode = process.env.NEXT_PUBLIC_COMPTRIVIA_TEST_MODE === "1";
  if (n > editionFor(new Date()) && !testMode) return fail("edition not open", 404);
  return json(editionPayload(n));
}
