#!/usr/bin/env python3
"""Snapshot of the game database (accounts, sessions, results, friends, suggestions).

    python scripts/backup.py                       # -> .data/backups/comptrivia-YYYYmmdd-HHMMSS.db.gz
    python scripts/backup.py --dest /mnt/backups   # somewhere else (another disk is better)
    python scripts/backup.py --keep 30             # how many snapshots to keep (default 14)
    python scripts/backup.py --db path/to/file.db  # a database that is not .data/comptrivia.db

Uses SQLite's online backup API, so it is safe while the server runs and writes. Each snapshot is
checked with PRAGMA integrity_check before it is kept, then gzipped. Restore: stop the server,
gunzip a snapshot over the database file (and delete its -wal and -shm files), start the server.

For a server, run it from cron (e.g. every 6 hours) or use Litestream for continuous backups
(see docs/DEPLOY.md). A backup on the same disk does not survive the disk: copy it elsewhere.
"""

from __future__ import annotations

import argparse
import gzip
import os
import shutil
import sqlite3
import sys
from datetime import datetime, timezone
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
PREFIX = "comptrivia-"
SUFFIX = ".db.gz"


def default_db() -> Path:
    return Path(os.environ.get("COMPTRIVIA_DB") or ROOT / ".data" / "comptrivia.db")


def snapshot(db: Path, dest: Path, now: datetime | None = None) -> Path:
    """Copies `db` into `dest` as a gzipped, integrity-checked snapshot and returns its path."""
    if not db.exists():
        raise FileNotFoundError(f"no database at {db}")
    dest.mkdir(parents=True, exist_ok=True)
    stamp = (now or datetime.now(timezone.utc)).strftime("%Y%m%d-%H%M%S")
    raw = dest / f"{PREFIX}{stamp}.db"
    out = dest / f"{PREFIX}{stamp}{SUFFIX}"

    src = sqlite3.connect(f"file:{db}?mode=ro", uri=True)
    copy = sqlite3.connect(raw)
    try:
        src.backup(copy)
        status = copy.execute("PRAGMA integrity_check").fetchone()[0]
    finally:
        copy.close()
        src.close()
    if status != "ok":
        raw.unlink(missing_ok=True)
        raise RuntimeError(f"snapshot failed the integrity check: {status}")

    with raw.open("rb") as f_in, gzip.open(out, "wb", compresslevel=6) as f_out:
        shutil.copyfileobj(f_in, f_out)
    raw.unlink()
    return out


def prune(dest: Path, keep: int) -> list[Path]:
    """Deletes the oldest snapshots so that `keep` remain; returns what was deleted."""
    snaps = sorted(p for p in dest.glob(f"{PREFIX}*{SUFFIX}") if p.is_file())
    old = snaps[: max(0, len(snaps) - keep)]
    for p in old:
        p.unlink()
    return old


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--db", type=Path, default=None, help="database file (default: COMPTRIVIA_DB or .data/comptrivia.db)")
    parser.add_argument("--dest", type=Path, default=None, help="folder for snapshots (default: .data/backups)")
    parser.add_argument("--keep", type=int, default=14, help="snapshots to keep (default: 14)")
    args = parser.parse_args(argv)

    db = args.db or default_db()
    dest = args.dest or ROOT / ".data" / "backups"
    if args.keep < 1:
        parser.error("--keep must be at least 1")
    try:
        out = snapshot(db, dest)
    except (FileNotFoundError, RuntimeError, sqlite3.Error) as e:
        print(f"backup failed: {e}", file=sys.stderr)
        return 1
    removed = prune(dest, args.keep)
    print(f"backup: {out} ({out.stat().st_size / 1024:.0f} KB)")
    if removed:
        print(f"removed {len(removed)} old snapshot(s)")
    return 0


if __name__ == "__main__":
    sys.exit(main())
