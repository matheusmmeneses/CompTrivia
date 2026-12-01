import "server-only";
import { mkdirSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, resolve } from "node:path";

export interface Statement {
  run(...params: unknown[]): { changes: number | bigint };
  get(...params: unknown[]): unknown;
  all(...params: unknown[]): unknown[];
}
export interface Database {
  exec(sql: string): void;
  prepare(sql: string): Statement;
}

/** Opens SQLite (Node's built-in `node:sqlite`, Node 22.13+) and brings the schema up to date. */
export function openDatabase(path: string): Database {
  if (path !== ":memory:") mkdirSync(dirname(path), { recursive: true });
  // Loaded at runtime so the bundler does not try to resolve the built-in.
  const { DatabaseSync } = createRequire(import.meta.url)("node:sqlite") as { DatabaseSync: new (p: string) => Database };
  const db = new DatabaseSync(path);
  migrate(db);
  return db;
}

function columns(db: Database, table: string): string[] {
  return (db.prepare(`PRAGMA table_info(${table})`).all() as { name: string }[]).map((c) => c.name);
}

function migrate(db: Database): void {
  db.exec(`
    PRAGMA journal_mode = WAL;
    PRAGMA foreign_keys = ON;

    CREATE TABLE IF NOT EXISTS results (
      edition    INTEGER NOT NULL,
      player_id  TEXT    NOT NULL,
      total      INTEGER NOT NULL,
      points     TEXT    NOT NULL,
      created_at TEXT    NOT NULL DEFAULT (datetime('now')),
      PRIMARY KEY (edition, player_id)
    );
    CREATE INDEX IF NOT EXISTS results_by_edition ON results (edition, total);

    CREATE TABLE IF NOT EXISTS users (
      id            TEXT PRIMARY KEY,
      username      TEXT NOT NULL UNIQUE COLLATE NOCASE,
      display_name  TEXT NOT NULL,
      password_hash TEXT,
      google_sub    TEXT UNIQUE,
      created_at    TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS sessions (
      token_hash TEXT PRIMARY KEY,
      user_id    TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      expires_at INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS sessions_by_user ON sessions (user_id);
    CREATE INDEX IF NOT EXISTS sessions_by_expiry ON sessions (expires_at);

    -- One row per pair, requester -> addressee. status: 'pending' | 'accepted'.
    CREATE TABLE IF NOT EXISTS friendships (
      requester  TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      addressee  TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      status     TEXT NOT NULL CHECK (status IN ('pending', 'accepted')),
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      PRIMARY KEY (requester, addressee),
      CHECK (requester <> addressee)
    );
  `);
  // What each player chose: {"questionId": "answerId" | null}. Feeds the editions archive and,
  // through scripts/build_rarity.py, the rarity of answers from real picks.
  if (!columns(db, "results").includes("picks")) {
    db.exec("ALTER TABLE results ADD COLUMN picks TEXT");
  }
  if (!columns(db, "results").includes("user_id")) {
    db.exec("ALTER TABLE results ADD COLUMN user_id TEXT REFERENCES users(id) ON DELETE SET NULL");
  }
  // When the username was last changed by its owner (ms); null = never (the first change is free).
  if (!columns(db, "users").includes("username_changed_at")) {
    db.exec("ALTER TABLE users ADD COLUMN username_changed_at INTEGER");
  }
  // Suggestions sent from the in-game "Suggestions" tab (read with `npm run db -- feedback`).
  db.exec(`
    CREATE TABLE IF NOT EXISTS feedback (
      id         INTEGER PRIMARY KEY AUTOINCREMENT,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      category   TEXT NOT NULL CHECK (category IN ('idea', 'bug', 'question', 'other')),
      message    TEXT NOT NULL,
      user_id    TEXT REFERENCES users(id) ON DELETE SET NULL,
      locale     TEXT,
      status     TEXT NOT NULL DEFAULT 'new'
    );
  `);
  db.exec(`
    CREATE INDEX IF NOT EXISTS results_by_user ON results (user_id, edition);
    -- A signed-in player has at most one counted result per edition, even across devices.
    CREATE UNIQUE INDEX IF NOT EXISTS results_one_per_user ON results (edition, user_id) WHERE user_id IS NOT NULL;
  `);
}

let db: Database | null = null;

/** Process-wide database. Path from COMPTRIVIA_DB (default .data/comptrivia.db). */
export function getDb(): Database {
  const path = process.env.COMPTRIVIA_DB ?? ".data/comptrivia.db";
  db ??= openDatabase(path === ":memory:" ? path : resolve(path));
  return db;
}
