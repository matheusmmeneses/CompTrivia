import { timingSafeEqual } from "node:crypto";
import { NextResponse } from "next/server";
import { readCookie, SESSION_COOKIE, sessionCookieOptions, Sessions, Users } from "@/lib/server/auth";
import { fetchGoogleProfile, googleConfig, STATE_COOKIE } from "@/lib/server/google";
import { cleanText } from "@/lib/server/sanitize";
import { siteUrl } from "@/lib/server/site";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const back = (request: Request, status: string) => NextResponse.redirect(siteUrl(request, `/?account=${status}`));

/** Google redirects here with ?code&state. Signs in (creating the account the first time). */
export async function GET(request: Request) {
  const cfg = googleConfig(request);
  if (!cfg) return back(request, "google_unavailable");
  const url = new URL(request.url);
  const code = url.searchParams.get("code");
  const state = url.searchParams.get("state") ?? "";
  const expected = readCookie(request, STATE_COOKIE) ?? "";
  const stateOk =
    state.length > 0 && state.length === expected.length && timingSafeEqual(Buffer.from(state), Buffer.from(expected));
  if (!code || !stateOk) return back(request, "google_failed");

  let profile: { sub: string; name: string };
  try {
    profile = await fetchGoogleProfile(cfg, code);
  } catch {
    return back(request, "google_failed");
  }

  const users = new Users();
  let user = users.byGoogle(profile.sub);
  if (!user) {
    const displayName = cleanText(profile.name, 40) || "Player";
    user = users.create({ username: users.freeUsername(displayName, profile.sub), displayName, googleSub: profile.sub });
    if (!user) return back(request, "google_failed");
  }

  // Both cookies go through res.cookies: it rewrites the whole Set-Cookie header, so a cookie
  // appended to the headers by hand would be dropped (that broke Google sign-in before).
  const res = back(request, "signed_in");
  res.cookies.set(SESSION_COOKIE, new Sessions().create(user.id), sessionCookieOptions(request));
  res.cookies.set(STATE_COOKIE, "", { path: "/api/auth/google", maxAge: 0 });
  return res;
}
