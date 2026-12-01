import "server-only";
import { NextResponse } from "next/server";
import { isSameOriginJson } from "./auth";

/** Largest JSON body any API route accepts (results, logins, suggestions are all tiny). */
export const MAX_BODY_BYTES = 16 * 1024;

export const json = (body: unknown, status = 200, headers?: Record<string, string>) =>
  NextResponse.json(body, { status, headers: { "Cache-Control": "no-store", ...headers } });

export const fail = (error: string, status = 400) => json({ error }, status);

/**
 * Parses a same-origin JSON body, or returns an error response:
 * 403 cross-site or not JSON (blocks CSRF from forms and other sites), 413 too large,
 * 400 malformed. The size is checked on the bytes actually read, not only Content-Length.
 */
export async function readJson(request: Request): Promise<{ body: Record<string, unknown> } | { error: NextResponse }> {
  if (!isSameOriginJson(request)) return { error: fail("forbidden", 403) };
  const declared = Number(request.headers.get("content-length") ?? "0");
  if (declared > MAX_BODY_BYTES) return { error: fail("too_large", 413) };
  let text: string;
  try {
    const buf = await request.arrayBuffer();
    if (buf.byteLength > MAX_BODY_BYTES) return { error: fail("too_large", 413) };
    text = new TextDecoder().decode(buf);
  } catch {
    return { error: fail("invalid body") };
  }
  try {
    const body: unknown = JSON.parse(text);
    if (typeof body !== "object" || body === null || Array.isArray(body)) return { error: fail("invalid body") };
    return { body: body as Record<string, unknown> };
  } catch {
    return { error: fail("invalid JSON") };
  }
}
