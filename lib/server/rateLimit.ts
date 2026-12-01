import "server-only";

/** Small in-memory sliding window (per process). Slows down guessing, spam and scraping. */
const hits = new Map<string, number[]>();

export function allow(key: string, limit: number, windowMs: number): boolean {
  const now = Date.now();
  const recent = (hits.get(key) ?? []).filter((t) => now - t < windowMs);
  if (recent.length >= limit) {
    hits.set(key, recent);
    return false;
  }
  recent.push(now);
  hits.set(key, recent);
  if (hits.size > 10_000) for (const [k, v] of hits) if (!v.some((t) => now - t < windowMs)) hits.delete(k);
  return true;
}

/** Forget every counter (tests). */
export function resetRateLimits(): void {
  hits.clear();
}

/**
 * The client's IP for rate limiting.
 *
 * Behind a proxy (every common host), the proxy APPENDS the address it saw to
 * X-Forwarded-For, so the LAST entry is the trustworthy one; earlier entries can be typed by
 * the client to dodge limits. Set TRUST_PROXY=0 when the app is reached directly (no proxy):
 * then the header is ignored and all clients share one bucket.
 */
export function clientIp(request: Request): string {
  if (process.env.TRUST_PROXY === "0") return "direct";
  const forwarded = request.headers.get("x-forwarded-for");
  const last = forwarded?.split(",").map((s) => s.trim()).filter(Boolean).pop();
  return last || request.headers.get("x-real-ip")?.trim() || "local";
}
