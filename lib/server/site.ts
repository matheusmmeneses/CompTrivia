import "server-only";

/**
 * The public address of the site, e.g. "https://comptrivia.com".
 *
 * Set PUBLIC_URL when the site runs behind a proxy or load balancer (most hosts): there the
 * request the server sees may say "http://localhost:3000" even though players use the real
 * domain. Without it, the address of the incoming request is used (fine for `npm run dev`).
 *
 * Everything that depends on the domain goes through here: Google sign-in redirects, the
 * Secure flag of cookies and the same-origin check of API calls.
 */
export function siteOrigin(request: Request): string {
  const configured = process.env.PUBLIC_URL?.trim().replace(/\/+$/, "");
  return configured || new URL(request.url).origin;
}

/** Absolute URL on the public site. */
export function siteUrl(request: Request, path: string): URL {
  return new URL(path, `${siteOrigin(request)}/`);
}

/** True when the public site is served over HTTPS (cookies then get the Secure flag). */
export function isHttps(request: Request): boolean {
  return siteOrigin(request).startsWith("https://");
}
