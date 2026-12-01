import gzip
import sqlite3
import sys
import tempfile
import unittest
from datetime import datetime, timezone
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import backup  # noqa: E402


class BackupTest(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.dir = Path(self.tmp.name)
        self.db = self.dir / "game.db"
        con = sqlite3.connect(self.db)
        con.execute("PRAGMA journal_mode = WAL")
        con.execute("CREATE TABLE users (id TEXT PRIMARY KEY, username TEXT)")
        con.execute("INSERT INTO users VALUES ('1', 'ada')")
        con.commit()
        self.writer = con  # stays open: the snapshot must work while the game writes

    def tearDown(self):
        self.writer.close()
        self.tmp.cleanup()

    def test_snapshot_is_a_complete_gzipped_copy_taken_while_open(self):
        self.writer.execute("INSERT INTO users VALUES ('2', 'grace')")
        self.writer.commit()
        out = backup.snapshot(self.db, self.dir / "backups")
        self.assertTrue(out.name.startswith("comptrivia-") and out.name.endswith(".db.gz"))
        restored = self.dir / "restored.db"
        restored.write_bytes(gzip.decompress(out.read_bytes()))
        con = sqlite3.connect(restored)
        self.assertEqual(con.execute("SELECT username FROM users ORDER BY id").fetchall(), [("ada",), ("grace",)])
        con.close()
        self.assertEqual(list((self.dir / "backups").glob("*.db")), [], "no uncompressed leftovers")

    def test_prune_keeps_the_newest(self):
        dest = self.dir / "backups"
        for day in range(1, 6):
            backup.snapshot(self.db, dest, datetime(2027, 1, day, tzinfo=timezone.utc))
        removed = backup.prune(dest, keep=2)
        self.assertEqual(len(removed), 3)
        self.assertEqual(sorted(p.name for p in dest.iterdir()), ["comptrivia-20270104-000000.db.gz", "comptrivia-20270105-000000.db.gz"])

    def test_missing_database_fails_cleanly(self):
        self.assertEqual(backup.main(["--db", str(self.dir / "nope.db"), "--dest", str(self.dir / "b")]), 1)


if __name__ == "__main__":
    unittest.main()
