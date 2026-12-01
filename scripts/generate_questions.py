#!/usr/bin/env python3
"""Generate the question bank from Wikidata (catalogs and templates in data/question_catalogs.py,
which lives in the private data repository).

    python scripts/generate_questions.py             # fetch (cached 30 days), write data/generated/
    python scripts/generate_questions.py --dry-run   # report only: counts, samples, rejections
    python scripts/generate_questions.py --only languages,people

Writes:
    data/generated/<catalog>.json            questions (same schema as data/questions.json)
    data/generated-extra-answers.json        extra accepted answers for hand-written questions

Quality gates every generated question must pass:
    - at least `min` accepted answers (per template), at most MAX_ANSWERS (most famous kept);
    - at least OBVIOUS_COUNT answers that are well known (sitelinks >= obvious_sitelinks),
      so every prompt has answers a casual player can find;
    - clean labels (no Wikidata ids, no "(disambiguation)", no lists or categories);
    - no two answers share a matching key after normalization (same rule as lib/normalize.ts):
      an answer whose main name collides is dropped, a colliding alias is dropped;
    - no near-duplicate questions: across everything generated, a question whose answer set
      is more than MAX_OVERLAP similar (Jaccard) to a better one is dropped. A subset is fine:
      "Name a Mario game" and "Name a Nintendo game" are different questions to a player.

Rarity of generated answers: Wikidata sitelinks (number of Wikipedias with an article),
scaled per question with the same log + rank blend as build_rarity.py.
"""

from __future__ import annotations

import argparse
import datetime as dt
import json
import math
import random
import re
import sys
from collections import defaultdict
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any

sys.path.insert(0, str(Path(__file__).resolve().parent))

import build_rarity as br  # noqa: E402
import build_schedule as bs  # noqa: E402
import wikidata as wd  # noqa: E402
ROOT = Path(__file__).resolve().parent.parent

# The catalogs (which questions to build and how) are private: they live in data/, the private
# data repository. Without it the generator can't run, but its tests still can.
sys.path.insert(0, str(ROOT / "data"))
try:
    from question_catalogs import CATALOGS, CURATED_EXTRA  # noqa: E402
except ImportError:
    CATALOGS, CURATED_EXTRA = [], {}
OUT_DIR = ROOT / "data" / "generated"
EXTRA_OUT = ROOT / "data" / "generated-extra-answers.json"
CURATED = ROOT / "data" / "questions.json"

MAX_ANSWERS = 250
OBVIOUS_COUNT = 3
MAX_OVERLAP = 0.7  # Jaccard similarity of answer sets above which two questions count as the same
MAX_ALIASES = 4
EXTRA_RARITY = (0.55, 0.98)
YEAR_ATTRS = {"year", "born", "founded"}
LETTERS = "abcdefghijklmnopqrstuvwxyz"
LANGS = ("en", "pt", "es")
CACHE_TTL_DAYS = 30


# ---------------------------------------------------------------- data model

@dataclass
class Item:
    qid: str
    sl: int
    labels: dict[str, str]
    aliases: list[str] = field(default_factory=list)
    attrs: dict[str, list[str]] = field(default_factory=lambda: defaultdict(list))


def clean_label(text: str | None) -> str | None:
    if not text:
        return None
    s = " ".join(text.split())
    low = s.lower()
    if (
        not s
        or wd.QID.match(s)
        or len(s) > 70
        or "(" in s
        or low.startswith(("category:", "template:", "list of", "wikipedia"))
        or not wd.normalize(s)
    ):
        return None
    return s


def article(word: str) -> str:
    return "an" if word[:1].lower() in "aeiou" else "a"


def first_letter(item: Item, by: str = "label") -> str | None:
    text = item.labels.get("en", "")
    if by == "surname":
        parts = [p for p in text.replace(",", " ").split() if p.lower().strip(".") not in {"jr", "sr", "ii", "iii", "iv"}]
        text = parts[-1] if parts else ""
    key = wd.normalize(text)
    return key[0] if key and key[0] in LETTERS else None


# ---------------------------------------------------------------- fetching

def base_query(member: str, min_sl: int) -> str:
    return f"""
        SELECT ?item ?sl (SAMPLE(?en0) AS ?en) (SAMPLE(?pt0) AS ?pt) (SAMPLE(?es0) AS ?es)
               (GROUP_CONCAT(DISTINCT ?al; separator="|") AS ?aliases)
        WHERE {{
          {member}
          ?item wikibase:sitelinks ?sl . FILTER(?sl >= {min_sl})
          ?item rdfs:label ?en0 . FILTER(LANG(?en0) = "en")
          OPTIONAL {{ ?item rdfs:label ?pt0 . FILTER(LANG(?pt0) = "pt") }}
          OPTIONAL {{ ?item rdfs:label ?es0 . FILTER(LANG(?es0) = "es") }}
          OPTIONAL {{ ?item skos:altLabel ?al . FILTER(LANG(?al) = "en") }}
        }} GROUP BY ?item ?sl"""


def attr_query(member: str, min_sl: int, pattern: str) -> str:
    if pattern.startswith("P") and pattern[1:].isdigit():
        pattern = f"?item wdt:{pattern} ?v ."
    return f"""
        SELECT DISTINCT ?item ?v WHERE {{
          {member}
          ?item wikibase:sitelinks ?sl . FILTER(?sl >= {min_sl})
          {pattern}
        }}"""


def year_of(value: str) -> int | None:
    if len(value) >= 4 and value[:4].isdigit():
        return int(value[:4])
    return None


def fetch_items(fetch: br.Fetcher, member: str, min_sl: int) -> dict[str, Item]:
    items: dict[str, Item] = {}
    for r in wd.sparql(fetch, base_query(member, min_sl)):
        en = clean_label(r.get("en"))
        if not en or not wd.QID.match(r["item"]):
            continue
        labels = {"en": en}
        for lang in ("pt", "es"):
            lab = clean_label(r.get(lang))
            if lab:
                labels[lang] = lab
        aliases = [a for a in (clean_label(x) for x in wd.split(r.get("aliases"))) if a and 2 <= len(a) <= 40]
        items[r["item"]] = Item(r["item"], int(float(r["sl"])), labels, aliases[:MAX_ALIASES])
    return items


def fetch_catalog(fetch: br.Fetcher, cat: dict[str, Any]) -> dict[str, Item]:
    items = fetch_items(fetch, cat["member"], cat["min_sitelinks"])
    for name, pattern in cat["attrs"].items():
        for r in wd.sparql(fetch, attr_query(cat["member"], cat["min_sitelinks"], pattern)):
            item = items.get(r["item"])
            if item is None:
                continue
            value = r["v"]
            if name in YEAR_ATTRS:
                y = year_of(value)
                if y is None:
                    continue
                value = str(y)
            if value not in item.attrs[name]:
                item.attrs[name].append(value)
    return items


def check_ids(fetch: br.Fetcher, expected: dict[str, str]) -> list[str]:
    """Hard-coded Wikidata ids whose English label is not what the catalog expects."""
    got = wd.labels(fetch, list(expected), ("en",))
    return [f"{q} is {got.get(q, {}).get('en')!r}, expected {label!r}"
            for q, label in expected.items() if got.get(q, {}).get("en", "").lower() != label.lower()]


# ---------------------------------------------------------------- answers

def build_answers(items: list[Item], *, surname_aliases: bool = False, extension_aliases: bool = False,
                  taken: set[str] | None = None) -> list[dict[str, Any]]:
    """Answers for a group of items, most famous first, with collision-free keys."""
    owned: set[str] = set(taken or ())
    chosen: list[tuple[Item, dict[str, Any]]] = []
    for item in sorted(items, key=lambda i: (-i.sl, i.labels["en"])):
        if len(chosen) >= MAX_ANSWERS:
            break
        main_key = wd.normalize(item.labels["en"])
        if main_key in owned:
            continue
        spellings = [item.labels["en"], *(item.labels.get(l) for l in ("pt", "es")), *item.aliases]
        if surname_aliases:
            parts = item.labels["en"].split()
            if len(parts) >= 2 and len(parts[-1]) >= 4:
                spellings.append(parts[-1])
        if extension_aliases:
            for ext in item.attrs.get("extension", []):
                ext = ext.strip().lstrip(".")
                if 2 <= len(ext) <= 8:
                    spellings += [ext.upper(), f".{ext.lower()}"]
        aliases: list[str] = []
        keys: set[str] = set()
        for s in spellings:
            if not s:
                continue
            k = wd.normalize(s)
            if not k or k in owned or k in keys:
                continue
            keys.add(k)
            aliases.append(s)
        owned |= keys
        display = {"en": item.labels["en"]}
        for lang in ("pt", "es"):
            # The matcher accepts display names too: show a translation only if it is one of
            # this answer's own (collision-free) spellings.
            label = item.labels.get(lang)
            if label and label != item.labels["en"] and wd.normalize(label) in keys:
                display["pt-BR" if lang == "pt" else lang] = label  # the game's locale ids
        chosen.append((item, {"id": item.qid.lower(), "display": display, "aliases": aliases}))

    scaled = br.scale_rarities({it.qid: float(it.sl) for it, _ in chosen}) if len(chosen) >= 2 else {}
    out = []
    for it, answer in chosen:
        answer["rarity"] = br.squeeze(scaled.get(it.qid, 0.5))
        answer["signals"] = {"wikidata": {"qid": it.qid, "sitelinks": it.sl}}
        out.append(answer)
    return out


# English names that read with "the": "based in the United States".
THE_NAMES = ("United States", "United Kingdom", "Netherlands", "Philippines", "Czech Republic", "United Arab Emirates",
             "Soviet Union", "Republic of Ireland", "People's Republic of China", "Bahamas", "Republic of China")


def with_the(text: str, lang: str) -> str:
    return f"the {text}" if lang == "en" and text in THE_NAMES else text


def fill(template: str, lang: str, values: dict[str, Any]) -> str:
    v = values.get("v", {})
    w = values.get("w", {})
    v_text = with_the(v.get(lang) or v.get("en", ""), lang)
    w_text = with_the(w.get(lang) or w.get("en", ""), lang)
    text = (template.replace("{a}", article(v.get("en", "x")))
            .replace("{v}", v_text).replace("{w}", w_text)
            .replace("{L}", values.get("L", "")).replace("{D}", str(values.get("D", "")))
            .replace("{Y}", str(values.get("Y", ""))))
    return text[0].upper() + text[1:] if text else text


# ---------------------------------------------------------------- templates

@dataclass
class Candidate:
    id: str
    template: str
    items: list[Item]
    values: dict[str, Any]


def groups_for(tpl: dict[str, Any], cat: dict[str, Any], items: dict[str, Item], vlabels: dict[str, dict[str, str]]) -> list[Candidate]:
    kind, attr = tpl["kind"], tpl.get("attr")
    skip = set(cat.get("skip_values", []))
    min_fame = tpl.get("value_min_sitelinks", 0)
    skip_label = re.compile(tpl["skip_label"], re.I) if tpl.get("skip_label") else None
    out: list[Candidate] = []

    def label_of(q: str) -> dict[str, str] | None:
        lab = vlabels.get(q, {})
        en = clean_label(lab.get("en"))
        if not en or int(lab.get("_sl", 0) or 0) < min_fame or (skip_label and skip_label.search(en)):
            return None
        return {"en": en, **{l: lab[l] for l in ("pt", "es") if clean_label(lab.get(l))}}

    if kind == "all":
        out.append(Candidate(tpl["id"], tpl["id"], list(items.values()), {}))
    elif kind == "attr":
        by_value: dict[str, list[Item]] = defaultdict(list)
        for it in items.values():
            for v in it.attrs.get(attr, []):
                if v not in skip:
                    by_value[v].append(it)
        for v, members in sorted(by_value.items(), key=lambda kv: -len(kv[1])):
            lab = label_of(v)
            if lab and len(members) >= tpl["min"]:
                out.append(Candidate(f"{tpl['id']}-{v.lower()}", tpl["id"], members, {"v": lab}))
    elif kind in ("decade", "year"):
        step = 10 if kind == "decade" else 1
        buckets: dict[int, list[Item]] = defaultdict(list)
        for it in items.values():
            years = [int(y) for y in it.attrs.get(attr, [])]
            if years:
                y = min(years)
                buckets[y - y % step].append(it)
        for start in range(tpl["from"] - tpl["from"] % step, tpl["to"] + 1, step):
            members = buckets.get(start, [])
            if len(members) >= tpl["min"]:
                key = "D" if kind == "decade" else "Y"
                out.append(Candidate(f"{tpl['id']}-{start}", tpl["id"], members, {key: start}))
    elif kind == "letter":
        buckets = defaultdict(list)
        for it in items.values():
            letter = first_letter(it, tpl.get("by", "label"))
            if letter:
                buckets[letter].append(it)
        for letter in LETTERS:
            if len(buckets.get(letter, [])) >= tpl["min"]:
                out.append(Candidate(f"{tpl['id']}-{letter}", tpl["id"], buckets[letter], {"L": letter.upper()}))
    elif kind == "cross-letter":
        buckets = defaultdict(list)
        for it in items.values():
            letter = first_letter(it, tpl.get("by", "label"))
            if letter:
                for v in it.attrs.get(attr, []):
                    if v not in skip:
                        buckets[(v, letter)].append(it)
        for (v, letter), members in sorted(buckets.items(), key=lambda kv: -len(kv[1])):
            lab_v = label_of(v) if len(members) >= tpl["min"] else None
            if lab_v:
                out.append(Candidate(f"{tpl['id']}-{v.lower()}-{letter}", tpl["id"], members, {"v": lab_v, "L": letter.upper()}))
    elif kind in ("cross", "cross-decade"):
        buckets = defaultdict(list)
        for it in items.values():
            for v in it.attrs.get(attr, []):
                if kind == "cross":
                    for w2 in it.attrs.get(tpl["attr2"], []):
                        buckets[(v, w2)].append(it)
                else:
                    years = [int(y) for y in it.attrs.get(tpl["attr2"], [])]
                    if years and tpl["from"] <= min(years) <= tpl["to"] + 9:
                        buckets[(v, str(min(years) - min(years) % 10))].append(it)
        for (v, w2), members in sorted(buckets.items(), key=lambda kv: -len(kv[1])):
            if len(members) < tpl["min"]:
                continue
            lab_v = label_of(v)
            if not lab_v:
                continue
            if kind == "cross":
                lab_w = label_of(w2)
                if lab_w:
                    out.append(Candidate(f"{tpl['id']}-{v.lower()}-{w2.lower()}", tpl["id"], members, {"v": lab_v, "w": lab_w}))
            else:
                out.append(Candidate(f"{tpl['id']}-{v.lower()}-{w2}", tpl["id"], members, {"v": lab_v, "D": int(w2)}))
    return out


def make_question(c: Candidate, tpl: dict[str, Any], cat: dict[str, Any]) -> tuple[dict[str, Any] | None, str]:
    answers = build_answers(c.items, surname_aliases=cat.get("surname_aliases", False),
                            extension_aliases=cat.get("extension_aliases", False))
    if len(answers) < tpl["min"]:
        return None, "too few answers after cleaning"
    obvious = sum(1 for a in answers if a["signals"]["wikidata"]["sitelinks"] >= cat["obvious_sitelinks"])
    if obvious < OBVIOUS_COUNT:
        return None, "no well-known answers"
    prompt = {lang if lang == "en" else ("pt-BR" if lang == "pt" else lang): fill(tpl["prompt"][lang], lang, c.values) for lang in LANGS}
    return {
        "id": c.id,
        "category": cat["category"],
        "prompt": prompt,
        "answers": answers,
        "reject": [],
    }, "ok"


def quality_score(q: dict[str, Any]) -> float:
    return sum(math.log1p(a["signals"]["wikidata"]["sitelinks"]) for a in q["answers"][:30])


def drop_near_duplicates(questions: list[dict[str, Any]]) -> tuple[list[dict[str, Any]], int]:
    kept: list[tuple[dict[str, Any], set[str]]] = []
    dropped = 0
    for q in sorted(questions, key=quality_score, reverse=True):
        ids = {a["id"] for a in q["answers"]}
        if any(len(ids & other) / max(1, len(ids | other)) > MAX_OVERLAP for _, other in kept):
            dropped += 1
            continue
        kept.append((q, ids))
    return [q for q, _ in kept], dropped


# ---------------------------------------------------------------- catalogs

def generate_catalog(fetch: br.Fetcher, cat: dict[str, Any], log) -> list[dict[str, Any]]:
    bad = check_ids(fetch, cat.get("check", {}))
    if bad:
        log(f"  ! {cat['id']}: skipped, unexpected Wikidata ids: {'; '.join(bad)}")
        return []
    items = fetch_catalog(fetch, cat)
    value_ids = {v for it in items.values() for name, vals in it.attrs.items() if name not in YEAR_ATTRS and name != "extension"
                 for v in vals}
    vlabels = wd.labels(fetch, sorted(value_ids))
    # Fame of each grouping value: "Name a game published by <obscure label>" is dropped by
    # templates that set value_min_sitelinks.
    vfame = wd.sitelinks(fetch, sorted(value_ids))
    for q, sl in vfame.items():
        vlabels.setdefault(q, {})["_sl"] = sl  # type: ignore[assignment]
    log(f"  {cat['id']}: {len(items)} items, {len(value_ids)} attribute values")

    questions: list[dict[str, Any]] = []
    for tpl in cat["templates"]:
        made, reasons = 0, defaultdict(int)
        for c in groups_for(tpl, cat, items, vlabels):
            if made >= tpl.get("max_questions", 10**9):
                break
            q, why = make_question(c, tpl, cat)
            if q:
                questions.append(q)
                made += 1
            else:
                reasons[why] += 1
        extra = ", ".join(f"{n} {why}" for why, n in reasons.items())
        log(f"    {tpl['id']:<18} {made:>4} questions" + (f"  (rejected: {extra})" if extra else ""))
    questions, dropped = drop_near_duplicates(questions)
    if dropped:
        log(f"    near-duplicates dropped: {dropped}")
    return questions


def curated_keys(question: dict[str, Any]) -> set[str]:
    keys = {wd.normalize(r) for r in question.get("reject", [])}
    for a in question["answers"]:
        for s in [*a["display"].values(), *a["aliases"], *a.get("suggest", [])]:
            keys.add(wd.normalize(s))
    return {k for k in keys if k}


def generate_extra(fetch: br.Fetcher, curated: list[dict[str, Any]], log) -> dict[str, list[dict[str, Any]]]:
    by_id = {q["id"]: q for q in curated}
    out: dict[str, list[dict[str, Any]]] = {}
    for qid, spec in CURATED_EXTRA.items():
        if qid not in by_id:
            continue
        bad = check_ids(fetch, {spec["check_qid"]: spec["check_label"]})
        if bad:
            log(f"  ! extra answers for {qid} skipped: {bad[0]}")
            continue
        items = fetch_items(fetch, spec["member"], 3)
        answers = build_answers(list(items.values()), taken=curated_keys(by_id[qid]))
        lo, hi = EXTRA_RARITY
        for a in answers:
            a["rarity"] = round(lo + (hi - lo) * a["rarity"], 3)
        out[qid] = answers
        log(f"  extra answers  {qid:<24} +{len(answers)}")
    return out


# ---------------------------------------------------------------- main

def write_json(path: Path, data: Any) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(data, ensure_ascii=False, separators=(",", ":")) + "\n", encoding="utf-8", newline="\n")


def main(argv: list[str] | None = None) -> int:
    p = argparse.ArgumentParser(description=__doc__.split("\n\n")[0])
    p.add_argument("--dry-run", action="store_true", help="report only, write nothing")
    p.add_argument("--only", help="comma-separated catalog ids")
    p.add_argument("--refresh", action="store_true", help="ignore cached Wikidata answers")
    p.add_argument("--year", type=int, default=2027, help="year the bank must cover (default 2027)")
    p.add_argument("--samples", type=int, default=2, help="sample prompts shown per catalog")
    args = p.parse_args(argv)
    sys.stdout.reconfigure(encoding="utf-8")
    if not CATALOGS:
        print("no catalogs: data/question_catalogs.py is in the private data repository", file=sys.stderr)
        return 1

    fetch = br.Fetcher(br.CACHE_DIR, CACHE_TTL_DAYS, args.refresh, False)
    only = set(args.only.split(",")) if args.only else None
    curated = json.loads(CURATED.read_text(encoding="utf-8"))["questions"]
    curated_ids = {q["id"] for q in curated}
    log = print

    total = 0
    rng = random.Random(7)
    by_catalog: dict[str, list[dict[str, Any]]] = {}
    for cat in CATALOGS:
        if only and cat["id"] not in only:
            continue
        print(f"\n[{cat['id']}]")
        try:
            questions = [q for q in generate_catalog(fetch, cat, log) if q["id"] not in curated_ids]
        except RuntimeError as e:
            print(f"  ! {cat['id']}: failed ({e}); nothing written for it")
            continue
        by_catalog[cat["id"]] = questions
        total += len(questions)
        for q in rng.sample(questions, min(args.samples, len(questions))):
            top = ", ".join(a["display"]["en"] for a in q["answers"][:4])
            print(f"    e.g. {q['prompt']['en']}  ->  {len(q['answers'])} answers ({top}, ...)")

    everything = [q for qs in by_catalog.values() for q in qs]
    kept, dropped = drop_near_duplicates(everything)
    if dropped:
        keep_ids = {q["id"] for q in kept}
        for cat_id in by_catalog:
            by_catalog[cat_id] = [q for q in by_catalog[cat_id] if q["id"] in keep_ids]
        total = len(kept)
        print(f"\nnear-duplicates across catalogs dropped: {dropped}")

    extra = {} if only else generate_extra(fetch, curated, log)

    needed = bs.editions_in_year(args.year) * bs.PER_DAY
    have = total + len(curated)
    print(f"\n{total} generated + {len(curated)} hand-written = {have} questions; "
          f"{args.year} needs {needed} ({'OK' if have >= needed else f'SHORT by {needed - have}'})")

    if args.dry_run:
        print("dry run: nothing written")
        return 0
    stamp = dt.datetime.now(dt.timezone.utc).replace(microsecond=0).isoformat().replace("+00:00", "Z")
    for cat_id, questions in by_catalog.items():
        write_json(OUT_DIR / f"{cat_id}.json", {
            "schema_version": 1,
            "generated_at": stamp,
            "rarity_method": "wikidata_sitelinks_log_rank_v1",
            "source": "Wikidata (CC0) via QLever",
            "questions": questions,
        })
    if extra:
        write_json(EXTRA_OUT, {"schema_version": 1, "generated_at": stamp, "answers": extra})
    print(f"wrote {len(by_catalog)} files to {OUT_DIR.relative_to(ROOT)}" + (f" and {EXTRA_OUT.relative_to(ROOT)}" if extra else ""))
    return 0 if have >= needed else 2


if __name__ == "__main__":
    sys.exit(main())
