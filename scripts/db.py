#!/usr/bin/env python3
"""Read-only look at the game database (.data/comptrivia.db).

    python scripts/db.py                      # overview: players, accounts, friends, editions
    python scripts/db.py users                # accounts with records
    python scripts/db.py results [EDITION]    # latest results (default: all editions)
    python scripts/db.py friends              # friendships and pending requests
    python scripts/db.py feedback             # suggestions sent from the game (newest first)
    python scripts/db.py sql "SELECT ..."     # any read-only query

Opens the file read-only, so it is safe while the server runs. Password hashes and session
tokens are never printed.
"""

from __future__ import annotations

import json
import sqlite3
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
DB = Path(sys.argv[sys.argv.index("--db") + 1]) if "--db" in sys.argv else ROOT / ".data" / "comptrivia.db"
HIDDEN = {"password_hash", "token_hash"}


def connect() -> sqlite3.Connection:
    if not DB.exists():
        sys.exit(f"no database at {DB} (it is created when the server saves its first result)")
    con = sqlite3.connect(f"file:{DB}?mode=ro", uri=True)
    con.row_factory = sqlite3.Row
    return con


def table(rows: list[sqlite3.Row], title: str | None = None) -> None:
    if title:
        print(f"\n== {title} ==")
    if not rows:
        print("(empty)")
        return
    cols = [c for c in rows[0].keys() if c not in HIDDEN]
    data = [[("" if r[c] is None else str(r[c])) for c in cols] for r in rows]
    widths = [min(40, max(len(c), *(len(d[i]) for d in data))) for i, c in enumerate(cols)]
    print("  ".join(c.ljust(w) for c, w in zip(cols, widths)))
    print("  ".join("-" * w for w in widths))
    for d in data:
        print("  ".join(v[:w].ljust(w) for v, w in zip(d, widths)))


def overview(con: sqlite3.Connection) -> None:
    q = lambda sql: con.execute(sql).fetchone()[0]
    print(f"database: {DB}")
    print(f"results:      {q('SELECT COUNT(*) FROM results')} ({q('SELECT COUNT(DISTINCT player_id) FROM results')} devices)")
    print(f"accounts:     {q('SELECT COUNT(*) FROM users')} ({q('SELECT COUNT(*) FROM users WHERE google_sub IS NOT NULL')} with Google)")
    print(f"sessions:     {q('SELECT COUNT(*) FROM sessions')}")
    accepted = q("SELECT COUNT(*) FROM friendships WHERE status = 'accepted'")
    pending = q("SELECT COUNT(*) FROM friendships WHERE status = 'pending'")
    print(f"friendships:  {accepted} (+{pending} pending)")
    table(con.execute("""
        SELECT edition, COUNT(*) AS players, ROUND(AVG(total)) AS avg_total, MAX(total) AS best,
               SUM(user_id IS NOT NULL) AS signed_in
        FROM results GROUP BY edition ORDER BY edition DESC LIMIT 15
    """).fetchall(), "editions")


def users(con: sqlite3.Connection) -> None:
    table(con.execute("""
        SELECT u.username, u.display_name,
               CASE WHEN u.google_sub IS NOT NULL THEN 'google' ELSE '' END ||
               CASE WHEN u.password_hash IS NOT NULL THEN ' password' ELSE '' END AS login,
               COUNT(r.edition) AS days, COALESCE(SUM(r.total), 0) AS xp, COALESCE(MAX(r.total), 0) AS best,
               u.created_at
        FROM users u LEFT JOIN results r ON r.user_id = u.id
        GROUP BY u.id ORDER BY xp DESC, u.username
    """).fetchall(), "accounts")


def results(con: sqlite3.Connection, edition: str | None) -> None:
    where = "WHERE r.edition = ?" if edition else ""
    rows = con.execute(f"""
        SELECT r.edition, COALESCE(u.username, '(anonymous)') AS player, r.total, r.points, r.picks, r.created_at
        FROM results r LEFT JOIN users u ON u.id = r.user_id {where}
        ORDER BY r.created_at DESC LIMIT 50
    """, (int(edition),) if edition else ()).fetchall()
    table(rows, f"results{' of edition ' + edition if edition else ''} (latest 50)")


def friends(con: sqlite3.Connection) -> None:
    table(con.execute("""
        SELECT a.username AS requester, b.username AS addressee, f.status, f.created_at
        FROM friendships f JOIN users a ON a.id = f.requester JOIN users b ON b.id = f.addressee
        ORDER BY f.status, f.created_at
    """).fetchall(), "friendships")


def feedback(con: sqlite3.Connection) -> None:
    cols = [r[1] for r in con.execute("PRAGMA table_info(feedback)")]
    if not cols:
        print("no suggestions yet")
        return
    rows = con.execute("""
        SELECT f.id, f.created_at, f.category, COALESCE(u.username, '(anonymous)') AS player, f.locale, f.status, f.message
        FROM feedback f LEFT JOIN users u ON u.id = f.user_id ORDER BY f.id DESC LIMIT 100
    """).fetchall()
    if not rows:
        print("no suggestions yet")
    for r in rows:
        print()
        print(f"#{r['id']}  {r['created_at']}  [{r['category']}]  {r['player']}  {r['locale'] or ''}  {r['status']}")
        for line in r["message"].splitlines():
            print("  " + line)


def main() -> None:
    args = [a for i, a in enumerate(sys.argv[1:], 1) if a != "--db" and sys.argv[i - 1] != "--db"]
    con = connect()
    cmd = args[0] if args else "overview"
    if cmd == "overview":
        overview(con)
    elif cmd == "users":
        users(con)
    elif cmd == "results":
        results(con, args[1] if len(args) > 1 else None)
    elif cmd == "friends":
        friends(con)
    elif cmd == "feedback":
        feedback(con)
    elif cmd == "sql" and len(args) > 1:
        table(con.execute(args[1]).fetchall())
    else:
        print(__doc__)


if __name__ == "__main__":
    sys.stdout.reconfigure(encoding="utf-8")
    main()
