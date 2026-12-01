import { clearedSessionCookie, Sessions, sessionToken } from "@/lib/server/auth";
import { json, readJson } from "@/lib/server/http";

export const runtime = "nodejs";

export async function POST(request: Request) {
  const parsed = await readJson(request);
  if ("error" in parsed) return parsed.error;
  const token = sessionToken(request);
  if (token) new Sessions().destroy(token);
  return json({ ok: true }, 200, { "Set-Cookie": clearedSessionCookie() });
}
