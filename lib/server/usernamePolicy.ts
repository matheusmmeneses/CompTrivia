import "server-only";
import { CREATOR_USERNAME, normalizeUsername } from "@/lib/account";

/**
 * Which usernames are allowed. Used by password sign-up, Google sign-up (derived usernames) and
 * the username change in the Account panel.
 *
 * - reserved: names that could pass for staff, the system or the creator ("admin", "support_team",
 *   "4dm1n", "matheus_mendonca2"...), so nobody can impersonate them in friend requests;
 * - offensive: slurs and profanity in English, Portuguese and Spanish, also written in leetspeak
 *   or with stretched letters ("fuuuck", "p0rra").
 *
 * Matching is done on a "skeleton": digits read as letters (0→o, 1→i/l, 3→e, 4→a, 5→s, 7→t,
 * 8→b, 9→g), underscores removed, and every letter of a listed word may repeat. Words that are
 * also parts of normal words ("puta" in "computador", "anal" in "analysis") only match a whole
 * underscore-separated part of the name.
 */

export type UsernameProblem = "invalid_username" | "username_reserved" | "username_offensive";

/** Exact usernames, or whole parts of one ("admin_2", "the_staff"), taken by the system. */
const RESERVED_EXACT = [
  "admin", "administrator", "root", "system", "sys", "mod", "mods", "moderator", "staff", "support",
  "official", "security", "creator", "developer", "dev", "owner", "comptrivia", "null", "undefined",
  "anonymous", "everyone", "here", "api", "login", "logout", "signup", "register", "settings", "player",
  "google", "help", "info", "contact", "team", "bot", "server", "webmaster", "postmaster", "abuse",
];

/** Anywhere in the name: impersonating staff or the game. */
const RESERVED_ANYWHERE = [
  "admin", "moderator", "comptrivia", "official", "sysadmin", "superuser", "support", "helpdesk",
  "staff", "security", "webmaster",
];

/** Anywhere in the name: offensive in any context. */
const OFFENSIVE_ANYWHERE = [
  // English
  "fuck", "shit", "cunt", "bitch", "whore", "slut", "pussy", "asshole", "bastard", "nigger", "nigga",
  "faggot", "retard", "porn", "penis", "vagina", "wanker", "twat", "kike", "tranny", "pedophile", "paedo",
  "hitler", "nazi", "motherf", "blowjob", "dildo", "jizz", "cocksucker", "milf",
  // Português
  "porra", "caralho", "buceta", "boceta", "piroca", "merda", "foder", "fodase", "fodido", "vagabunda",
  "arrombad", "viado", "veado", "baitola", "cuzao", "cuzinho", "punheta", "xoxota", "xereca", "prostituta",
  "retardad", "macaco", "putaria", "filhodaputa", "fdp", "babaca", "otario",
  // Español
  "pendejo", "cabron", "maricon", "joder", "mierda", "culero", "chingad", "chingar", "gilipollas",
  "hijodeputa", "malparido", "mamaguevo",
];

/** Only as a whole part of the name (they hide inside ordinary words). */
const OFFENSIVE_WHOLE = [
  "ass", "anal", "sex", "cum", "tits", "dick", "cock", "fag", "rape", "pedo", "kkk", "spic", "chink",
  "dyke", "puta", "puto", "putas", "putos", "cu", "pau", "pica", "rola", "bosta", "corno",
  "cono", "zorra", "mamada", "nazis", "sexy", "xxx", "hoe", "hoes", "rapist", "wank", "verga", "pinche",
];

const LEET_I: Record<string, string> = { "0": "o", "1": "i", "3": "e", "4": "a", "5": "s", "7": "t", "8": "b", "9": "g" };
const LEET_L: Record<string, string> = { ...LEET_I, "1": "l" };

/** Readings of a name part: digits as letters (two ways for "1") and without trailing digits. */
function readings(part: string): string[] {
  const out = new Set<string>();
  for (const p of [part, part.replace(/\d+$/, "")]) {
    if (!p) continue;
    out.add(p.replace(/\d/g, (d) => LEET_I[d] ?? ""));
    out.add(p.replace(/\d/g, (d) => LEET_L[d] ?? ""));
  }
  return [...out];
}

/** "fuck" -> /f+u+c+k+/ so stretched spellings match too. */
const stretchy = (word: string) => word.split("").map((c) => `${c}+`).join("");
const anywhere = (words: string[]) => new RegExp(words.map(stretchy).join("|"));
const whole = (words: string[]) => new RegExp(`^(?:${words.map(stretchy).join("|")})$`);

const RESERVED_RE = anywhere(RESERVED_ANYWHERE);
const CREATOR_RE = anywhere([CREATOR_USERNAME.replace(/_/g, "")]);
const OFFENSIVE_RE = anywhere(OFFENSIVE_ANYWHERE);
const OFFENSIVE_WHOLE_RE = whole(OFFENSIVE_WHOLE);
const RESERVED_SET = new Set(RESERVED_EXACT);
/** Parts that make a name look official ("admin_2", "mod_team"); not "player" or "dev" ("best_player"). */
const RESERVED_PARTS = new Set(["admin", "root", "system", "mod", "mods", "moderator", "staff", "support", "official", "owner", "comptrivia", "creator"]);

/**
 * Why a username can't be used, or null if it is fine. `isCreator` lets the creator's own
 * account keep the creator's username.
 */
export function usernameProblem(raw: unknown, { isCreator = false } = {}): UsernameProblem | null {
  const username = normalizeUsername(raw);
  if (!username) return "invalid_username";

  const parts = username.split("_").filter(Boolean);
  const skeletons = readings(username.replace(/_/g, ""));
  const partReadings = parts.flatMap(readings);

  if (skeletons.some((s) => OFFENSIVE_RE.test(s)) || partReadings.some((p) => OFFENSIVE_WHOLE_RE.test(p))) {
    return "username_offensive";
  }
  if (username === CREATOR_USERNAME || skeletons.some((s) => CREATOR_RE.test(s))) {
    return isCreator && username === CREATOR_USERNAME ? null : "username_reserved";
  }
  if (RESERVED_SET.has(username) || partReadings.some((p) => RESERVED_PARTS.has(p)) || skeletons.some((s) => RESERVED_RE.test(s))) {
    return "username_reserved";
  }
  return null;
}
