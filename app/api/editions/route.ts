import { archiveCsv } from "@/lib/archive";
import { archiveEdition, archiveIndex } from "@/lib/server/archive";
import { fail, json } from "@/lib/server/http";
import { allow, clientIp } from "@/lib/server/rateLimit";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * GET /api/editions             -> [{n, date, players}] of finished editions, newest first
 * GET /api/editions?format=json -> every finished edition in full (like dives.json)
 * GET /api/editions?format=csv  -> one row per answer of every finished edition (like answers.csv)
 */
export function GET(request: Request) {
  // Full exports rebuild every finished edition: keep them rare per client.
  if (!allow(`editions:${clientIp(request)}`, 30, 60_000)) return fail("too_many_attempts", 429);
  const format = new URL(request.url).searchParams.get("format");
  const index = archiveIndex();
  if (format === "json") return json(index.map((e) => archiveEdition(e.n)));
  if (format === "csv") {
    return new Response(archiveCsv(index.map((e) => archiveEdition(e.n))), {
      headers: {
        "Content-Type": "text/csv; charset=utf-8",
        "Content-Disposition": 'attachment; filename="comptrivia_answers.csv"',
        "Cache-Control": "no-store",
      },
    });
  }
  return json(index);
}
