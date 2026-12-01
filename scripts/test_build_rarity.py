"""Unit tests for build_rarity.py (stdlib unittest, no network).

Run: python -m unittest discover -s scripts
"""

import datetime as dt
import unittest

import build_rarity as br


class ScaleRarities(unittest.TestCase):
    def test_most_popular_is_zero_least_popular_is_one(self):
        r = br.scale_rarities({"a": 1_000_000, "b": 10_000, "c": 100})
        self.assertEqual(r["a"], 0.0)
        self.assertEqual(r["c"], 1.0)
        self.assertTrue(0 < r["b"] < 1)

    def test_order_follows_popularity(self):
        r = br.scale_rarities({"a": 500, "b": 50_000, "c": 5_000, "d": 5})
        self.assertEqual(sorted(r, key=r.get), ["b", "c", "a", "d"])

    def test_rank_softens_a_giant_outlier(self):
        # On log scale alone b and c would be 0.04 apart; rank keeps them clearly apart.
        r = br.scale_rarities({"a": 10**9, "b": 200, "c": 100})
        self.assertGreater(r["c"] - r["b"], 0.25)

    def test_ties_share_rarity(self):
        r = br.scale_rarities({"a": 10, "b": 10, "c": 1000})
        self.assertEqual(r["a"], r["b"])

    def test_all_equal_is_half(self):
        self.assertEqual(br.scale_rarities({"a": 7, "b": 7}), {"a": 0.5, "b": 0.5})

    def test_needs_two_positive_values(self):
        self.assertEqual(br.scale_rarities({"a": 100}), {})
        self.assertEqual(br.scale_rarities({"a": 100, "b": 0}), {})


class Combine(unittest.TestCase):
    def test_weighted_mean_when_kinds_cover_same_answers(self):
        out, used = br.combine({"wikipedia": {"a": 0.0, "b": 1.0}, "github": {"a": 1.0, "b": 0.0}})
        self.assertEqual(used, ["wikipedia", "github"])
        self.assertAlmostEqual(out["a"], 0.5 / 1.5)
        self.assertAlmostEqual(out["b"], 1.0 / 1.5)

    def test_partial_kind_is_ignored(self):
        out, used = br.combine({"wikipedia": {"a": 0.0, "b": 1.0, "c": 0.5}, "pypi": {"a": 1.0, "b": 0.0}})
        self.assertEqual(used, ["wikipedia"])
        self.assertEqual(out, {"a": 0.0, "b": 1.0, "c": 0.5})

    def test_empty(self):
        self.assertEqual(br.combine({"wikipedia": {}}), ({}, []))


class Squeeze(unittest.TestCase):
    def test_bounds(self):
        self.assertEqual(br.squeeze(0), br.RARITY_MIN)
        self.assertEqual(br.squeeze(1), br.RARITY_MAX)
        self.assertEqual(br.squeeze(5), br.RARITY_MAX)
        self.assertEqual(br.squeeze(-1), br.RARITY_MIN)


class ValidateSource(unittest.TestCase):
    def base(self):
        return {
            "schema_version": 1,
            "questions": [{
                "id": "q", "category": "c", "prompt": {"en": "?"}, "reject": [],
                "answers": [{"id": "a", "display": {"en": "A"}, "aliases": ["A"], "sources": {"wikipedia": "A"}}],
            }],
        }

    def test_valid(self):
        self.assertEqual(br.validate_source(self.base()), [])

    def test_needs_source_or_manual(self):
        d = self.base()
        d["questions"][0]["answers"][0]["sources"] = {}
        self.assertTrue(any("needs sources" in e for e in br.validate_source(d)))

    def test_unknown_source_kind(self):
        d = self.base()
        d["questions"][0]["answers"][0]["sources"] = {"npm": "x"}
        self.assertTrue(any("unknown sources" in e for e in br.validate_source(d)))

    def test_manual_range(self):
        d = self.base()
        d["questions"][0]["answers"][0]["manual_rarity"] = 1.5
        self.assertTrue(any("out of" in e for e in br.validate_source(d)))


class FakeFetcher:
    """Answers the Wikipedia API calls from a dict of {title: views}."""

    def __init__(self, views, redirects=None):
        self.views = views
        self.redirects = redirects or {}
        self.network_calls = 0

    def get_json(self, url, headers=None):
        from urllib.parse import parse_qs, unquote, urlparse

        if "api.php" in url:
            titles = parse_qs(urlparse(url).query)["titles"][0].split("|")
            redirects = [{"from": t, "to": self.redirects[t]} for t in titles if t in self.redirects]
            pages = []
            for t in titles:
                final = self.redirects.get(t, t)
                pages.append({"title": final} if final in self.views else {"title": final, "missing": True})
            return {"query": {"redirects": redirects, "pages": pages}}
        if "pageviews" in url:
            title = unquote(url.split("/user/")[1].split("/daily/")[0]).replace("_", " ")
            return {"items": [{"views": self.views[title]}]} if title in self.views else None
        raise AssertionError(url)


def source_with(answers):
    return {"schema_version": 1, "questions": [{"id": "q", "category": "c", "prompt": {"en": "?"}, "reject": ["x"], "answers": answers}]}


def ans(aid, wiki=None, manual=None):
    a = {"id": aid, "display": {"en": aid}, "aliases": [aid], "sources": {"wikipedia": wiki} if wiki else {}}
    if manual is not None:
        a["manual_rarity"] = manual
    return a


class Build(unittest.TestCase):
    END = dt.date(2026, 11, 28)

    def run_build(self, source, fetcher):
        log = []
        out = br.build(source, fetcher, 90, self.END, log.append)
        return {a["id"]: a for a in out["questions"][0]["answers"]}, log, out

    def test_computes_and_keeps_manual(self):
        src = source_with([ans("git", "Git"), ans("svn", "Apache Subversion"), ans("pijul", "Pijul"), ans("p4", manual=0.6)])
        answers, log, out = self.run_build(src, FakeFetcher({"Git": 90000, "Apache Subversion": 9000, "Pijul": 90}))
        self.assertEqual(answers["git"]["rarity"], br.RARITY_MIN)
        self.assertEqual(answers["pijul"]["rarity"], br.RARITY_MAX)
        self.assertEqual(answers["p4"]["rarity"], 0.6)
        self.assertEqual(answers["p4"]["signals"], {})
        self.assertEqual(answers["svn"]["signals"]["wikipedia"], {"title": "Apache Subversion", "views_90d": 9000})
        self.assertEqual(out["questions"][0]["reject"], ["x"])
        self.assertEqual(log, [])

    def test_follows_redirects(self):
        src = source_with([ans("a", "Red-black tree"), ans("b", "AVL tree")])
        answers, _, _ = self.run_build(src, FakeFetcher({"Red–black tree": 50, "AVL tree": 500}, {"Red-black tree": "Red–black tree"}))
        self.assertEqual(answers["a"]["signals"]["wikipedia"]["title"], "Red–black tree")
        self.assertGreater(answers["a"]["rarity"], answers["b"]["rarity"])

    def test_missing_article_falls_back_to_manual(self):
        src = source_with([ans("a", "A"), ans("b", "B"), ans("c", "Nope", manual=0.42)])
        answers, log, _ = self.run_build(src, FakeFetcher({"A": 10, "B": 1000}))
        self.assertEqual(answers["c"]["rarity"], 0.42)
        self.assertTrue(any("not found" in m for m in log))

    def test_same_article_twice_uses_manual_for_the_second(self):
        src = source_with([ans("sha256", "SHA-2"), ans("sha512", "SHA-2", manual=0.35), ans("md5", "MD5")])
        answers, log, _ = self.run_build(src, FakeFetcher({"SHA-2": 100, "MD5": 1000}))
        self.assertEqual(answers["sha512"]["rarity"], 0.35)
        self.assertTrue(any("same article" in m for m in log))

    def test_override_wins_and_stays_out_of_the_scale(self):
        a = ans("ntp", "NTP")
        a["rarity_override"] = 0.65
        src = source_with([ans("http", "HTTP"), ans("ssh", "Secure Shell"), a])
        answers, _, _ = self.run_build(src, FakeFetcher({"HTTP": 1000, "Secure Shell": 100, "NTP": 10**6}))
        self.assertEqual(answers["ntp"]["rarity"], 0.65)
        self.assertEqual(answers["http"]["rarity"], br.RARITY_MIN)
        self.assertEqual(answers["ssh"]["rarity"], br.RARITY_MAX)

    def test_suggest_terms_pass_through(self):
        a = ans("js", "JavaScript")
        a["suggest"] = ["Node.js"]
        answers, _, _ = self.run_build(source_with([a, ans("py", "Python")]), FakeFetcher({"JavaScript": 10, "Python": 100}))
        self.assertEqual(answers["js"]["suggest"], ["Node.js"])
        self.assertNotIn("suggest", answers["py"])

    def test_missing_without_manual_is_an_error(self):
        src = source_with([ans("a", "A"), ans("b", "B"), ans("c", "Nope")])
        with self.assertRaises(RuntimeError):
            self.run_build(src, FakeFetcher({"A": 10, "B": 1000}))


class Players(unittest.TestCase):
    def test_no_weight_below_minimum(self):
        self.assertEqual(br.players_weight(br.PLAYERS_MIN - 1), 0)
        self.assertGreater(br.players_weight(br.PLAYERS_MIN), 0)
        self.assertEqual(br.players_weight(10 * br.PLAYERS_FULL), br.PLAYERS_MAX_WEIGHT)

    def test_real_picks_pull_rarity(self):
        prior = {"a": 0.02, "b": 0.5, "c": 0.98}
        # Everybody says "c", nobody says "a": real players disagree with the prior.
        picks = {"c": 280, "b": 15, None: 5}
        out, w, answered = br.blend_players(prior, picks)
        self.assertEqual(answered, 295)
        self.assertGreater(w, 1)
        self.assertLess(out["c"], prior["c"])
        self.assertGreater(out["a"], prior["a"])
        self.assertLess(out["c"], out["a"])

    def test_too_few_players_keeps_prior(self):
        prior = {"a": 0.1, "b": 0.9}
        out, w, _ = br.blend_players(prior, {"a": 3, "b": 1})
        self.assertEqual(w, 0)
        self.assertEqual(out, prior)

    def test_build_uses_players_and_keeps_overrides(self):
        pinned = ans("p", "Pinned", manual=0.5)
        pinned["rarity_override"] = 0.4
        src = source_with([ans("a", "A"), ans("b", "B"), pinned])
        log = []
        out = br.build(src, FakeFetcher({"A": 1000, "B": 10}), 90, dt.date(2026, 11, 28), log.append,
                       {"q": {"a": 1, "b": 200, "p": 50}})
        got = {x["id"]: x for x in out["questions"][0]["answers"]}
        self.assertEqual(got["p"]["rarity"], 0.4)
        self.assertGreater(got["a"]["rarity"], br.RARITY_MIN)
        self.assertLess(got["b"]["rarity"], br.RARITY_MAX)
        self.assertEqual(got["b"]["signals"]["players"], {"picks": 200, "of": 251})


if __name__ == "__main__":
    unittest.main()
