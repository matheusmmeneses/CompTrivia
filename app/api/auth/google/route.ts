import { randomBytes } from "node:crypto";
import { NextResponse } from "next/server";
import { authorizeUrl, googleConfig, STATE_COOKIE } from "@/lib/server/google";
import { isHttps, siteUrl } from "@/lib/server/site";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** GET -> redirect to Google's consent screen. */
export function GET(request: Request) {
  const cfg = googleConfig(request);
  if (!cfg) return NextResponse.redirect(siteUrl(request, "/?account=google_unavailable"));
  const state = randomBytes(16).toString("base64url");
  const res = NextResponse.redirect(authorizeUrl(cfg, state));
  const secure = isHttps(request);
  res.cookies.set(STATE_COOKIE, state, { httpOnly: true, sameSite: "lax", path: "/api/auth/google", maxAge: 600, secure });
  return res;
}
