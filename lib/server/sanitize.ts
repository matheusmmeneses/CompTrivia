import "server-only";

/**
 * Text typed by users (display names, suggestions) before it is stored or shown to others.
 * React already escapes it in the page, so this is about spoofing and junk, not HTML:
 * control characters, bidirectional overrides (which can make "evil" display as "live")
 * and zero-width characters are removed; whitespace is collapsed; length is capped.
 */
const CONTROL = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F-\u009F]/g;
const BIDI_AND_INVISIBLE = /[​-‏‪-‮⁠-⁤⁦-⁩﻿]/g;

export function cleanText(input: unknown, maxLength: number, { multiline = false } = {}): string {
  if (typeof input !== "string") return "";
  let s = input.normalize("NFC").replace(CONTROL, "").replace(BIDI_AND_INVISIBLE, "");
  s = multiline ? s.replace(/\r\n?/g, "\n").replace(/[ \t]+/g, " ").replace(/\n{3,}/g, "\n\n") : s.replace(/\s+/g, " ");
  s = s.trim();
  return Array.from(s).slice(0, maxLength).join("");
}
