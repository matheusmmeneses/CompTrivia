"""Unit tests for generate_questions.py (offline). Run: python -m unittest discover -s scripts"""

import unittest

import generate_questions as gq
import wikidata as wd

# The catalogs live in the private data repository (data/); without it, their checks are skipped.
CATALOGS = gq.CATALOGS


def item(qid, en, sl, pt=None, aliases=(), **attrs):
    labels = {"en": en}
    if pt:
        labels["pt"] = pt
    it = gq.Item(qid, sl, labels, list(aliases))
    for k, v in attrs.items():
        it.attrs[k] = list(v)
    return it


TPL = {"id": "t", "kind": "attr", "attr": "dev", "min": 3,
       "prompt": {"en": "Name {a} {v} product", "pt": "Cite algo de {v}", "es": "Nombra algo de {v}"}}
CAT = {"id": "c", "category": "cat", "obvious_sitelinks": 20}


class Labels(unittest.TestCase):
    def test_clean_label(self):
        self.assertEqual(gq.clean_label("  Python  "), "Python")
        for bad in (None, "", "Q123", "Go (programming language)", "List of things", "Category:Foo", "x" * 80, "!!!"):
            self.assertIsNone(gq.clean_label(bad), bad)

    def test_article_and_fill(self):
        self.assertEqual(gq.article("operating system"), "an")
        self.assertEqual(gq.article("web browser"), "a")
        text = gq.fill("name {a} {v} from the {D}s", "en", {"v": {"en": "arcade cabinet"}, "D": 1990})
        self.assertEqual(text, "Name an arcade cabinet from the 1990s")
        self.assertEqual(gq.fill("Cite {v}", "pt", {"v": {"en": "Linux"}}), "Cite Linux")  # falls back to English

    def test_first_letter(self):
        self.assertEqual(gq.first_letter(item("Q1", "Ada Lovelace", 5)), "a")
        self.assertEqual(gq.first_letter(item("Q1", "Ada Lovelace", 5), "surname"), "l")
        self.assertEqual(gq.first_letter(item("Q1", "Martin Luther King Jr.", 5), "surname"), "k")
        self.assertIsNone(gq.first_letter(item("Q1", "3DO", 5)))

    def test_normalize_matches_typescript_rules(self):
        self.assertEqual(wd.normalize("C++"), "c++")
        self.assertEqual(wd.normalize("Node.js"), "nodejs")
        self.assertEqual(wd.normalize("Ordenação Rápida"), "ordenacaorapida")
        self.assertEqual(wd.normalize("C♯"), "c#")


class Answers(unittest.TestCase):
    def test_most_famous_first_rarity_and_ids(self):
        ans = gq.build_answers([item("Q2", "Rare", 3), item("Q1", "Famous", 300), item("Q3", "Mid", 30)])
        self.assertEqual([a["display"]["en"] for a in ans], ["Famous", "Mid", "Rare"])
        self.assertEqual(ans[0]["id"], "q1")
        self.assertLess(ans[0]["rarity"], ans[1]["rarity"])
        self.assertLess(ans[1]["rarity"], ans[2]["rarity"])
        self.assertEqual(ans[0]["signals"], {"wikidata": {"qid": "Q1", "sitelinks": 300}})

    def test_collisions_drop_the_less_famous(self):
        ans = gq.build_answers([
            item("Q1", "Mercury", 100, aliases=["Hg"]),
            item("Q2", "MERCURY", 50),  # same key as Q1: dropped entirely
            item("Q3", "Other", 40, aliases=["hg", "Oth"]),  # alias "hg" collides: alias dropped
        ])
        self.assertEqual([a["id"] for a in ans], ["q1", "q3"])
        self.assertEqual(ans[1]["aliases"], ["Other", "Oth"])

    def test_translated_display_never_collides(self):
        # Q2's Portuguese name is Q1's English name: it must not be shown (the matcher uses displays).
        ans = gq.build_answers([item("Q1", "MKV", 90), item("Q2", "Matroska Audio", 50, pt="MKV")])
        per_answer = [{wd.normalize(s) for s in [*a["display"].values(), *a["aliases"]]} for a in ans]
        self.assertEqual(per_answer[0] & per_answer[1], set())
        self.assertNotIn("pt-BR", ans[1]["display"])
        self.assertNotIn("pt", ans[1]["display"])

    def test_translations_surnames_and_extensions(self):
        ans = gq.build_answers([item("Q1", "Grace Hopper", 90, pt="Grace Hopper")], surname_aliases=True)
        self.assertIn("Hopper", ans[0]["aliases"])
        translated = gq.build_answers([item("Q9", "Bubble sort", 90, pt="Ordenação por bolha")])[0]["display"]
        self.assertEqual(translated, {"en": "Bubble sort", "pt-BR": "Ordenação por bolha"})
        self.assertNotIn("pt-BR", ans[0]["display"])  # same as English: not repeated
        fmt = item("Q2", "Portable Network Graphics", 80, extension=["png"])
        aliases = gq.build_answers([fmt], extension_aliases=True)[0]["aliases"]
        self.assertIn("PNG", aliases)
        self.assertNotIn(".png", aliases)  # same key as "PNG"

    def test_taken_keys_and_cap(self):
        self.assertEqual(gq.build_answers([item("Q1", "Linux", 99)], taken={"linux"}), [])
        many = [item(f"Q{i}", f"Thing {i}", i) for i in range(1, gq.MAX_ANSWERS + 50)]
        self.assertEqual(len(gq.build_answers(many)), gq.MAX_ANSWERS)


class Templates(unittest.TestCase):
    def items(self):
        return {f"Q{i}": item(f"Q{i}", f"Game {chr(65 + i % 3)}{i}", 100 - i, dev=["Q900"], year=[str(1990 + i % 2)])
                for i in range(10)}

    def test_attr_groups_and_gates(self):
        items = self.items()
        cands = gq.groups_for(TPL, CAT, items, {"Q900": {"en": "Acme", "pt": "Acme"}})
        self.assertEqual([c.id for c in cands], ["t-q900"])
        q, why = gq.make_question(cands[0], TPL, CAT)
        self.assertEqual(why, "ok")
        self.assertEqual(q["prompt"]["en"], "Name an Acme product")
        self.assertEqual(q["prompt"]["pt-BR"], "Cite algo de Acme")
        self.assertEqual(q["category"], "cat")

    def test_unknown_value_label_is_skipped(self):
        self.assertEqual(gq.groups_for(TPL, CAT, self.items(), {}), [])

    def test_no_well_known_answers_rejected(self):
        dull = {f"Q{i}": item(f"Q{i}", f"G{i}", 2, dev=["Q900"]) for i in range(10)}
        c = gq.groups_for(TPL, CAT, dull, {"Q900": {"en": "Acme"}})[0]
        self.assertEqual(gq.make_question(c, TPL, CAT), (None, "no well-known answers"))

    def test_decade_and_letter(self):
        items = self.items()
        dec = gq.groups_for({"id": "d", "kind": "decade", "attr": "year", "from": 1980, "to": 2000, "min": 5,
                             "prompt": TPL["prompt"]}, CAT, items, {})
        self.assertEqual([(c.id, len(c.items)) for c in dec], [("d-1990", 10)])
        let = gq.groups_for({"id": "l", "kind": "letter", "min": 3, "prompt": TPL["prompt"]}, CAT, items, {})
        self.assertEqual([c.values["L"] for c in let], ["G"])

    def test_near_duplicates_keep_the_better_question(self):
        def q(qid, ids, sl):
            return {"id": qid, "answers": [{"id": i, "signals": {"wikidata": {"sitelinks": sl}}} for i in ids]}
        kept, dropped = gq.drop_near_duplicates([q("small", "abcd", 5), q("big", "abcde", 50), q("other", "wxyz", 5)])
        self.assertEqual(sorted(x["id"] for x in kept), ["big", "other"])
        self.assertEqual(dropped, 1)


class NewRules(unittest.TestCase):
    def test_subset_questions_are_not_duplicates(self):
        def q(qid, ids):
            return {"id": qid, "answers": [{"id": i, "signals": {"wikidata": {"sitelinks": 10}}} for i in ids]}
        # "Mario games" (4) inside "Nintendo games" (12): Jaccard 0.33, both stay.
        kept, dropped = gq.drop_near_duplicates([q("nintendo", "abcdefghijkl"), q("mario", "abcd")])
        self.assertEqual(dropped, 0)
        self.assertEqual(len(kept), 2)

    def test_all_template_makes_one_question(self):
        items = {f"Q{i}": item(f"Q{i}", f"Lib {i}", 100 - i) for i in range(15)}
        tpl = {"id": "libs", "kind": "all", "min": 12, "prompt": {"en": "Name a library", "pt": "Cite uma biblioteca", "es": "Nombra una biblioteca"}}
        cands = gq.groups_for(tpl, CAT, items, {})
        self.assertEqual([c.id for c in cands], ["libs"])
        q, why = gq.make_question(cands[0], tpl, CAT)
        self.assertEqual((why, len(q["answers"]), q["prompt"]["en"]), ("ok", 15, "Name a library"))


class CrossLetter(unittest.TestCase):
    def test_kind_by_first_letter(self):
        items = {f"Q{i}": item(f"Q{i}", ("Vim" if i % 2 else "Nano") + f" {i}", 50, kind=["Q7"]) for i in range(20)}
        tpl = {"id": "kl", "kind": "cross-letter", "attr": "kind", "min": 5,
               "prompt": {"en": "Name {a} {v} starting with {L}", "pt": "x", "es": "x"}}
        cands = gq.groups_for(tpl, CAT, items, {"Q7": {"en": "board game", "_sl": 50}})
        self.assertEqual(sorted(c.id for c in cands), ["kl-q7-n", "kl-q7-v"])
        self.assertEqual(gq.fill(tpl["prompt"]["en"], "en", cands[0].values)[:20], "Name a board game st")


@unittest.skipUnless(CATALOGS, "catalogs are in the private data repository (data/)")
class Catalogs(unittest.TestCase):
    def test_every_template_is_well_formed(self):
        ids = set()
        for cat in CATALOGS:
            for key in ("id", "category", "member", "min_sitelinks", "obvious_sitelinks", "attrs", "templates"):
                self.assertIn(key, cat, cat.get("id"))
            for tpl in cat["templates"]:
                self.assertNotIn(tpl["id"], ids)
                ids.add(tpl["id"])
                self.assertEqual(set(tpl["prompt"]), {"en", "pt", "es"}, tpl["id"])
                if tpl.get("attr"):
                    self.assertIn(tpl["attr"], cat["attrs"], tpl["id"])


if __name__ == "__main__":
    unittest.main()
