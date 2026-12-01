import "server-only";
import { createHash, randomBytes, randomUUID, scrypt as scryptCb, timingSafeEqual } from "node:crypto";
import { promisify } from "node:util";
import type { PublicUser } from "@/lib/account";
import { getDb, type Database } from "./db";
import { isHttps, siteOrigin } from "./site";
import { usernameProblem } from "./usernamePolicy";

const scrypt = promisify(scryptCb) as (pw: string, salt: Buffer, len: number) => Promise<Buffer>;

export const SESSION_COOKIE = "ct_session";
export const SESSION_DAYS = 90;

// ---------------------------------------------------------------- passwords

/** "scrypt$<salt b64>$<hash b64>" with a random 16-byte salt. */
export async function hashPassword(password: string): Promise<string> {
  const salt = randomBytes(16);
  const hash = await scrypt(password, salt, 32);
  return `scrypt$${salt.toString("base64")}$${hash.toString("base64")}`;
}

export async function verifyPassword(password: string, stored: string | null): Promise<boolean> {
  const [scheme, saltB64, hashB64] = (stored ?? "").split("$");
  if (scheme !== "scrypt" || !saltB64 || !hashB64) {
    await scrypt(password, randomBytes(16), 32); // same cost when the user has no password
    return false;
  }
  const expected = Buffer.from(hashB64, "base64");
  const actual = await scrypt(password, Buffer.from(saltB64, "base64"), expected.length);
  return timingSafeEqual(actual, expected);
}

// ---------------------------------------------------------------- users

interface UserRow {
  id: string;
  username: string;
  display_name: string;
  password_hash: string | null;
  google_sub: string | null;
  username_changed_at?: number | null;
}

/** The creator is a Google account (CREATOR_GOOGLE_SUB), so the badge can't be claimed by picking a username. */
export function isCreatorSub(sub: string | null | undefined): boolean {
  const creator = process.env.CREATOR_GOOGLE_SUB?.trim();
  return !!creator && !!sub && sub === creator;
}

export function toPublic(u: UserRow): PublicUser {
  return {
    id: u.id,
    username: u.username,
    displayName: u.display_name,
    hasPassword: !!u.password_hash,
    hasGoogle: !!u.google_sub,
    creator: isCreatorSub(u.google_sub),
  };
}

export class Users {
  constructor(private db: Database = getDb()) {}

  byId(id: string): UserRow | null {
    return (this.db.prepare("SELECT * FROM users WHERE id = ?").get(id) as UserRow | undefined) ?? null;
  }

  byUsername(username: string): UserRow | null {
    return (this.db.prepare("SELECT * FROM users WHERE username = ?").get(username) as UserRow | undefined) ?? null;
  }

  byGoogle(sub: string): UserRow | null {
    return (this.db.prepare("SELECT * FROM users WHERE google_sub = ?").get(sub) as UserRow | undefined) ?? null;
  }

  /** Returns null if the username is taken. */
  create(fields: { username: string; displayName: string; passwordHash?: string | null; googleSub?: string | null }): UserRow | null {
    const id = randomUUID();
    const changes = this.db
      .prepare("INSERT OR IGNORE INTO users (id, username, display_name, password_hash, google_sub) VALUES (?, ?, ?, ?, ?)")
      .run(id, fields.username, fields.displayName, fields.passwordHash ?? null, fields.googleSub ?? null).changes;
    return Number(changes) > 0 ? this.byId(id) : null;
  }

  /** A free username derived from a display name ("Ada Lovelace" -> "ada_lovelace", "ada_lovelace2"...). */
  freeUsername(base: string, googleSub?: string): string {
    const stem =
      base
        .normalize("NFKD")
        .replace(/[̀-ͯ]/g, "")
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, "_")
        .replace(/^_+|_+$/g, "")
        .slice(0, 20) || "player";
    const padded = stem.length >= 3 ? stem : `${stem}_cs`;
    const isCreator = isCreatorSub(googleSub);
    const fallback = () => `player_${randomBytes(4).toString("hex")}`;
    // A reserved or offensive name is not fixed by adding a number: start from a neutral one.
    if (usernameProblem(padded, { isCreator })) return fallback();
    const free = (u: string) => !this.byUsername(u) && !usernameProblem(u, { isCreator });
    if (free(padded)) return padded;
    for (let i = 2; i < 10000; i++) {
      const candidate = `${padded.slice(0, 20 - String(i).length)}${i}`;
      if (free(candidate)) return candidate;
    }
    return fallback();
  }

  /** Changes the username; "taken" if another account has it (case-insensitive). */
  rename(id: string, username: string, now = Date.now()): "ok" | "taken" {
    const other = this.byUsername(username);
    if (other && other.id !== id) return "taken";
    try {
      this.db.prepare("UPDATE users SET username = ?, username_changed_at = ? WHERE id = ?").run(username, now, id);
      return "ok";
    } catch {
      return "taken";
    }
  }
}

// ---------------------------------------------------------------- sessions

const hashToken = (token: string) => createHash("sha256").update(token).digest("hex");

/** Expired sessions are deleted at most this often (on sign-in), so the table doesn't grow forever. */
const PURGE_EVERY_MS = 3600_000;
const lastPurge = new WeakMap<Database, number>();

export class Sessions {
  constructor(private db: Database = getDb()) {}

  /** Deletes every expired session; returns how many. */
  purgeExpired(now = Date.now()): number {
    lastPurge.set(this.db, now);
    return Number(this.db.prepare("DELETE FROM sessions WHERE expires_at < ?").run(now).changes);
  }

  /** Returns the raw token for the cookie; only its hash is stored. */
  create(userId: string): string {
    if (Date.now() - (lastPurge.get(this.db) ?? 0) > PURGE_EVERY_MS) this.purgeExpired();
    const token = randomBytes(32).toString("base64url");
    const expires = Date.now() + SESSION_DAYS * 86400_000;
    this.db.prepare("INSERT INTO sessions (token_hash, user_id, expires_at) VALUES (?, ?, ?)").run(hashToken(token), userId, expires);
    return token;
  }

  userId(token: string | undefined | null): string | null {
    if (!token) return null;
    const row = this.db.prepare("SELECT user_id, expires_at FROM sessions WHERE token_hash = ?").get(hashToken(token)) as
      | { user_id: string; expires_at: number }
      | undefined;
    if (!row) return null;
    if (row.expires_at < Date.now()) {
      this.destroy(token);
      return null;
    }
    return row.user_id;
  }

  destroy(token: string): void {
    this.db.prepare("DELETE FROM sessions WHERE token_hash = ?").run(hashToken(token));
  }
}

// ---------------------------------------------------------------- request helpers

function cookieFrom(request: Request, name: string): string | null {
  const header = request.headers.get("cookie") ?? "";
  for (const part of header.split(";")) {
    const [k, ...v] = part.trim().split("=");
    if (k === name) return decodeURIComponent(v.join("="));
  }
  return null;
}

export function sessionToken(request: Request): string | null {
  return cookieFrom(request, SESSION_COOKIE);
}

export function currentUserId(request: Request): string | null {
  return new Sessions().userId(sessionToken(request));
}

export function readCookie(request: Request, name: string): string | null {
  return cookieFrom(request, name);
}

/** Same attributes as sessionCookie(), for NextResponse.cookies.set(). */
export function sessionCookieOptions(request: Request) {
  return {
    path: "/",
    httpOnly: true,
    sameSite: "lax" as const,
    maxAge: SESSION_DAYS * 86400,
    secure: isHttps(request),
  };
}

export function sessionCookie(token: string, request: Request): string {
  const secure = isHttps(request) ? "; Secure" : "";
  return `${SESSION_COOKIE}=${token}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${SESSION_DAYS * 86400}${secure}`;
}

export function clearedSessionCookie(): string {
  return `${SESSION_COOKIE}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0`;
}

/** Same-origin JSON only: blocks cross-site form posts against cookie-authenticated routes. */
export function isSameOriginJson(request: Request): boolean {
  if (!(request.headers.get("content-type") ?? "").includes("application/json")) return false;
  const origin = request.headers.get("origin");
  return !origin || origin === siteOrigin(request) || origin === new URL(request.url).origin;
}
