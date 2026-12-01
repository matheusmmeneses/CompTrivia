#!/usr/bin/env python3
"""Build data/handwritten/cs.json from the hand-written computer science questions in
data/handwritten-src/*.py (private: data/ is its own repository, not part of the public code).

Each part file defines QUESTIONS = [Q(...), ...] with a compact syntax:

    Q("demo-planets", "demo",
      "Name a planet of the Solar System", "Cite um planeta do Sistema Solar", "Nombra un planeta del sistema solar",
      ["Earth|pt:Terra|es:Tierra", "Mars|pt:Marte", ..., "Neptune|pt:Netuno|es:Neptuno"],
      reject=["Moon", "Sun"])

- Answers are written from the most common to the rarest; rarity follows that order (the
  first is the most obvious, the last the rarest). Real player picks refine it later
  (scripts/build_rarity.py --players works on these too once they are in questions.json).
- In an answer, the first spelling is the English display; "pt:" / "es:" spellings become the
  Portuguese / Spanish display; every spelling is an accepted alias.

    python scripts/build_handwritten.py          # write data/handwritten/cs.json
    python scripts/build_handwritten.py --check  # only validate
"""

from __future__ import annotations

import argparse
import importlib.util
import json
import re
import sys
from pathlib import Path
from typing import Any

sys.path.insert(0, str(Path(__file__).resolve().parent))

import wikidata as wd  # noqa: E402  (same normalization as lib/normalize.ts)

ROOT = Path(__file__).resolve().parent.parent
PARTS = ROOT / "data" / "handwritten-src"
OUT = ROOT / "data" / "handwritten" / "cs.json"
MIN_ANSWERS = 7


def Q(qid: str, category: str, en: str, pt: str, es: str, answers: list[str], reject: list[str] | None = None) -> dict[str, Any]:
    return {"id": qid, "category": category, "prompt": {"en": en, "pt-BR": pt, "es": es}, "answers": answers, "reject": reject or []}


def slug(text: str) -> str:
    s = wd.normalize(text)
    return s[:40] or "x"


def rarity_for(rank: int, n: int) -> float:
    if n <= 1:
        return 0.5
    return round(0.03 + 0.93 * (rank / (n - 1)) ** 0.85, 3)


def build_answer(spec: str, rank: int, n: int) -> dict[str, Any]:
    parts = [p.strip() for p in spec.split("|") if p.strip()]
    display: dict[str, str] = {}
    aliases: list[str] = []
    for p in parts:
        lang = None
        if p.startswith("pt:"):
            lang, p = "pt-BR", p[3:].strip()
        elif p.startswith("es:"):
            lang, p = "es", p[3:].strip()
        if not display:
            display["en"] = p
        elif lang and lang not in display:
            display[lang] = p
        if p not in aliases:
            aliases.append(p)
    return {"id": slug(display["en"]), "display": display, "aliases": aliases, "rarity": rarity_for(rank, n)}


def load_parts() -> list[dict[str, Any]]:
    questions: list[dict[str, Any]] = []
    for f in sorted(PARTS.glob("*.py")):
        spec = importlib.util.spec_from_file_location(f.stem, f)
        mod = importlib.util.module_from_spec(spec)  # type: ignore[arg-type]
        mod.Q = Q  # type: ignore[attr-defined]
        spec.loader.exec_module(mod)  # type: ignore[union-attr]
        questions += mod.QUESTIONS
    return questions


def compile_question(raw: dict[str, Any]) -> tuple[dict[str, Any], list[str]]:
    n = len(raw["answers"])
    answers = [build_answer(a, i, n) for i, a in enumerate(raw["answers"])]
    problems = []
    if n < MIN_ANSWERS:
        problems.append(f"only {n} answers")
    seen_ids: dict[str, int] = {}
    for a in answers:  # unique ids inside the question
        if a["id"] in seen_ids:
            seen_ids[a["id"]] += 1
            a["id"] = f"{a['id']}{seen_ids[a['id']]}"
        else:
            seen_ids[a["id"]] = 1
    owner: dict[str, str] = {}
    for a in answers:
        for s in [*a["display"].values(), *a["aliases"]]:
            k = wd.normalize(s)
            if not k:
                problems.append(f"{a['display']['en']}: spelling {s!r} has an empty key")
            elif owner.get(k, a["id"]) != a["id"]:
                problems.append(f"key {k!r} used by {owner[k]} and {a['id']}")
            owner.setdefault(k, a["id"])
    for r in raw["reject"]:
        k = wd.normalize(r)
        if k in owner:
            problems.append(f"reject {r!r} is also an answer ({owner[k]})")
    return {**raw, "answers": answers}, problems


def main(argv: list[str] | None = None) -> int:
    p = argparse.ArgumentParser(description=__doc__.split("\n\n")[0])
    p.add_argument("--check", action="store_true")
    args = p.parse_args(argv)
    sys.stdout.reconfigure(encoding="utf-8")

    out, errors, ids = [], [], set()
    for raw in load_parts():
        q, problems = compile_question(raw)
        if q["id"] in ids:
            problems.append("duplicate question id")
        ids.add(q["id"])
        if not re.match(r"^[a-z0-9-]+$", q["id"]):
            problems.append("id must be lowercase-with-dashes")
        errors += [f"{q['id']}: {m}" for m in problems]
        out.append(q)
    if errors:
        print("problems:\n  " + "\n  ".join(errors), file=sys.stderr)
        return 1
    total = sum(len(q["answers"]) for q in out)
    print(f"{len(out)} hand-written CS questions, {total} answers (avg {total / max(1, len(out)):.0f})")
    if args.check:
        return 0
    OUT.parent.mkdir(parents=True, exist_ok=True)
    OUT.write_text(json.dumps({"schema_version": 1, "generated_at": "hand-written", "rarity_method": "author_rank_v1",
                               "questions": out}, ensure_ascii=False, indent=1) + "\n", encoding="utf-8", newline="\n")
    print(f"wrote {OUT.relative_to(ROOT)}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
