"""Unit tests for build_schedule.py. Run: python -m unittest discover -s scripts"""

import datetime as dt
import unittest

import build_schedule as bs


def pool(n, categories=4):
    return [{"id": f"q{i:02d}", "category": f"c{i % categories}"} for i in range(n)]


class Shares(unittest.TestCase):
    def test_capped_category_and_rescaled_rest(self):
        shares = bs.capped_shares({"gaming": 50, "people": 30, "software": 20}, {"gaming": 0.3})
        self.assertAlmostEqual(shares["gaming"], 0.3)
        self.assertAlmostEqual(shares["people"], 0.42)
        self.assertAlmostEqual(shares["software"], 0.28)
        self.assertAlmostEqual(sum(shares.values()), 1)

    def test_gaming_capped_in_the_calendar_without_repeats(self):
        questions = [{"id": f"g{i:03d}", "category": "gaming"} for i in range(60)]
        questions += [{"id": f"o{i:03d}", "category": f"c{i % 4}"} for i in range(60)]
        schedule = {"schema_version": 1, "editions": []}
        bs.extend(schedule, questions, 10)  # 70 slots: 30% gaming = 21
        ids = [q for e in schedule["editions"] for q in e["questions"]]
        self.assertLessEqual(sum(q.startswith("g") for q in ids), 22)
        self.assertEqual(bs.repeated(schedule), [])

    def test_unreachable_cap_never_piles_the_category_at_the_end(self):
        # 80 games + 20 others for 98 slots: a 30% cap cannot hold. Games must still be spread
        # evenly instead of filling the last days alone.
        questions = [{"id": f"g{i:03d}", "category": "gaming"} for i in range(80)]
        questions += [{"id": f"o{i:03d}", "category": f"c{i % 4}"} for i in range(20)]
        schedule = {"schema_version": 1, "editions": []}
        bs.extend(schedule, questions, 14)
        self.assertEqual(bs.repeated(schedule), [])
        for e in schedule["editions"]:
            self.assertLessEqual(sum(q.startswith("g") for q in e["questions"]), 6)

    def test_weakest_questions_are_left_out(self):
        def q(qid, known):
            return {"id": qid, "category": "c", "answers": [{"signals": {"wikidata": {"sitelinks": 50 if i < known else 1}}} for i in range(12)]}
        questions = [q(f"good{i}", 8) for i in range(7)] + [q(f"weak{i}", 3) for i in range(7)]
        schedule = {"schema_version": 1, "editions": []}
        bs.extend(schedule, questions, 1)
        self.assertTrue(all(x.startswith("good") for x in schedule["editions"][0]["questions"]))


class Schedule(unittest.TestCase):
    def test_dates_and_today(self):
        self.assertEqual(bs.edition_date(1), "2027-01-01")  # Friday
        self.assertEqual(bs.edition_date(2), "2027-01-02")  # Saturday: every day has an edition
        self.assertEqual(bs.edition_date(365), "2027-12-31")
        self.assertEqual(bs.editions_in_year(2027), 365)
        # The day turns at 00:00 GMT (UTC-3 21:00 on Dec 31 is already launch day).
        brt = dt.timezone(dt.timedelta(hours=-3))
        self.assertEqual(bs.today_edition(dt.datetime(2026, 12, 31, 21, 0, tzinfo=brt)), 1)
        self.assertEqual(bs.today_edition(dt.datetime(2027, 1, 3, 12, 0, tzinfo=dt.timezone.utc)), 3)
        self.assertEqual(bs.today_edition(dt.datetime(2027, 1, 4, 0, 0, tzinfo=dt.timezone.utc)), 4)

    def test_existing_editions_are_never_changed(self):
        first = {"n": 1, "date": "2027-01-01", "questions": [f"q{i:02d}" for i in range(7)]}
        schedule = {"schema_version": 1, "editions": [dict(first)]}
        bs.extend(schedule, pool(20), 10)
        self.assertEqual(schedule["editions"][0], first)
        self.assertEqual(len(schedule["editions"]), 10)
        self.assertEqual(bs.validate(schedule, {q["id"] for q in pool(20)}), [])

    def test_unused_questions_come_first_and_no_recent_repeats(self):
        questions = pool(28)
        schedule = {"schema_version": 1, "editions": []}
        bs.extend(schedule, questions, 4)
        seen = [qid for e in schedule["editions"] for qid in e["questions"]]
        self.assertEqual(len(set(seen)), 28)  # 4 days x 7 = whole pool, no repeat

    def test_balanced_categories(self):
        schedule = {"schema_version": 1, "editions": []}
        bs.extend(schedule, pool(40, categories=8), 5)
        for e in schedule["editions"]:
            cats = [int(q[1:]) % 8 for q in e["questions"]]
            self.assertLessEqual(max(cats.count(c) for c in set(cats)), 2)

    def test_big_category_never_forces_repeats(self):
        # 40% of the bank in one category (more than 2 per day): still no repeat while
        # unused questions exist. This is what broke the 2027 calendar.
        questions = [{"id": f"g{i:03d}", "category": "big"} for i in range(40)]  # uncapped big category
        questions += [{"id": f"o{i:03d}", "category": f"c{i % 6}"} for i in range(60)]
        schedule = {"schema_version": 1, "editions": []}
        bs.extend(schedule, questions, 14)  # 98 slots for 100 questions
        self.assertEqual(bs.repeated(schedule), [])
        for e in schedule["editions"]:
            self.assertLessEqual(sum(q.startswith("g") for q in e["questions"]), 4)

    def test_small_category_is_spread_over_the_range(self):
        questions = [{"id": f"b{i:03d}", "category": "big"} for i in range(90)]
        questions += [{"id": f"s{i:03d}", "category": "small"} for i in range(10)]
        schedule = {"schema_version": 1, "editions": []}
        bs.extend(schedule, questions, 14)
        days_with_small = [i for i, e in enumerate(schedule["editions"]) if any(q.startswith("s") for q in e["questions"])]
        self.assertLess(days_with_small[0], 3)  # starts early...
        self.assertGreater(days_with_small[-1], 9)  # ...and lasts until the end

    def test_small_pool_still_fills_every_day(self):
        schedule = {"schema_version": 1, "editions": []}
        bs.extend(schedule, pool(8, categories=1), 6)
        for e in schedule["editions"]:
            self.assertEqual(len(set(e["questions"])), 7)

    def test_validate_catches_problems(self):
        bad = {"editions": [{"n": 2, "date": "2026-11-30", "questions": ["q00", "q00", "zz"]}]}
        problems = bs.validate(bad, {"q00"})
        self.assertTrue(any("n=2" in p for p in problems))
        self.assertTrue(any("repeated" in p for p in problems))
        self.assertTrue(any("unknown" in p for p in problems))


if __name__ == "__main__":
    unittest.main()
