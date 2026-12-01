import { isLocale } from "@/lib/i18n";
import { currentUserId } from "@/lib/server/auth";
import { FEEDBACK_CATEGORIES, FEEDBACK_MAX, FEEDBACK_MIN, FeedbackStore, notifyOwner, type FeedbackCategory } from "@/lib/server/feedback";
import { fail, json, readJson } from "@/lib/server/http";
import { allow, clientIp } from "@/lib/server/rateLimit";
import { cleanText } from "@/lib/server/sanitize";

export const runtime = "nodejs";

/**
 * POST /api/feedback {category, message, locale?, anonymous?} -> stores a suggestion and notifies the owner.
 * Signed-in players are named unless they send it anonymously (then no account is linked at all).
 * Same-origin JSON only; a few per hour per IP.
 */
export async function POST(request: Request) {
  const parsed = await readJson(request);
  if ("error" in parsed) return parsed.error;
  const ip = clientIp(request);
  if (!allow(`feedback:${ip}`, 5, 3600_000) || !allow(`feedback-day:${ip}`, 20, 86_400_000)) {
    return fail("too_many_attempts", 429);
  }
  const { category, message, locale, anonymous } = parsed.body;
  if (typeof category !== "string" || !(FEEDBACK_CATEGORIES as readonly string[]).includes(category)) return fail("invalid_category");
  const text = cleanText(message, FEEDBACK_MAX, { multiline: true });
  if (Array.from(text).length < FEEDBACK_MIN) return fail("too_short");

  const store = new FeedbackStore();
  const id = store.add(category as FeedbackCategory, text, anonymous === true ? null : currentUserId(request), isLocale(locale) ? locale : null);
  const row = store.get(id);
  if (row) void notifyOwner(row);
  return json({ ok: true, id });
}
