import { MISS_EMOJI, QUESTIONS_PER_DAY, MAX_POINTS, tierForPoints, tierForTotal } from "./scoring";

export const GAME_NAME = "CompTrivia";

/** One line per day, e.g. "CompTrivia #12 · 512/700 · Cache L1" + "🟪🟦⬛🟩🟨🟧🟦". */
export function shareText(edition: number, points: readonly number[], tierLabel: (id: string) => string, url?: string): string {
  const total = points.reduce((s, p) => s + p, 0);
  const tier = tierForTotal(total, QUESTIONS_PER_DAY);
  const header = `${GAME_NAME} #${edition} · ${total}/${MAX_POINTS * QUESTIONS_PER_DAY} · ${tier ? tierLabel(tier.id) : "Page fault"}`;
  const squares = points.map((p) => tierForPoints(p)?.emoji ?? MISS_EMOJI).join("");
  return [header, squares, url].filter(Boolean).join("\n");
}

export type ShareTarget = "whatsapp" | "x" | "telegram";

/** Web intents that open the app (or site) with the text pre-filled. */
export function shareLink(target: ShareTarget, text: string, url?: string): string {
  const e = encodeURIComponent;
  switch (target) {
    case "whatsapp":
      return `https://wa.me/?text=${e(url && !text.includes(url) ? `${text}\n${url}` : text)}`;
    case "x":
      return `https://twitter.com/intent/tweet?text=${e(text)}`;
    case "telegram": {
      // Telegram shows `url` as the link and `text` below it, so keep the URL out of the text.
      const body = url ? text.replace(`\n${url}`, "") : text;
      return `https://t.me/share/url?url=${e(url ?? "")}&text=${e(body)}`;
    }
  }
}
