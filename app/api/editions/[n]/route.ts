import { archiveCsv } from "@/lib/archive";
import { archiveEdition, isFinalEdition, lastClosedEdition } from "@/lib/server/archive";
import { fail, json } from "@/lib/server/http";
import { allow, clientIp } from "@/lib/server/rateLimit";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** GET /api/editions/N[?format=csv] -> archive of a finished edition. */
export async function GET(request: Request, { params }: { params: Promise<{ n: string }> }) {
  if (!allow(`editions:${clientIp(request)}`, 30, 60_000)) return fail("too_many_attempts", 429);
  const n = Number((await params).n);
  if (!Number.isInteger(n) || n < 1) return fail("invalid edition");
  if (n > lastClosedEdition()) return fail("edition not finished", 404);
  const edition = archiveEdition(n);
  // A final edition never changes: browsers and CDNs may keep it for a day.
  const cache = isFinalEdition(n) ? "public, max-age=86400" : "no-store";
  if (new URL(request.url).searchParams.get("format") === "csv") {
    return new Response(archiveCsv([edition]), {
      headers: {
        "Content-Type": "text/csv; charset=utf-8",
        "Content-Disposition": `attachment; filename="comptrivia_${n}.csv"`,
        "Cache-Control": cache,
      },
    });
  }
  return json(edition, 200, { "Cache-Control": cache });
}
