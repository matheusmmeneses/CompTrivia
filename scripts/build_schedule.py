#!/usr/bin/env python3
"""Extend data/schedule.json so every day up to today + HORIZON has its 7 questions.

The schedule is append-only: editions already written are never changed, so adding or
editing questions can never reshuffle a day that was (or is being) played.

How new editions are filled:
  1. Questions never scheduled before always come first. A question is repeated only when
     every unused question is gone (and `--no-repeats` refuses even that).
  2. Categories are spread in proportion to the bank (gaming capped by MAX_SHARE) over the
     whole range being scheduled:
     each slot goes to the category furthest behind its share. With 37% gaming questions a
     day gets 2-3 of them, and a 5% category shows up about every third day instead of
     piling up at the end of the year.
  3. Inside a category, better questions (more well-known answers) are used first, so the
     spare questions left out of the year are the weakest ones.
  4. Inside a day, two questions of the same template family ("game-genre-...") are avoided
     when another question of that category is available.
  5. Repeats (only without unused questions): least recently used first, never one of the
     previous 3 editions when avoidable, never twice in a day.

Usage:
    python scripts/build_schedule.py              # extend to today + 30 days
    python scripts/build_schedule.py --days 60
    python scripts/build_schedule.py --check      # only validate, exit 1 on problems
"""

from __future__ import annotations

import argparse
import datetime as dt
import json
import random
import sys
from pathlib import Path
from typing import Any

ROOT = Path(__file__).resolve().parent.parent
QUESTIONS = ROOT / "data" / "questions.json"
GENERATED = ROOT / "data" / "generated"
HANDWRITTEN = ROOT / "data" / "handwritten"
SCHEDULE = ROOT / "data" / "schedule.json"

LAUNCH_DATE = dt.date(2027, 1, 1)  # must match LAUNCH_DATE in lib/daily.ts
GAME_UTC_OFFSET = dt.timezone.utc  # the game day turns at 00:00 GMT (lib/daily.ts)
PER_DAY = 7
COOLDOWN = 3
SEED = 0x5EED_C0DE
# Most a category may take of the slots being scheduled. Video games are the biggest part of
# Wikidata by far; without a cap they would fill half the year of a computer science game.
# If the other categories run out, the planner still prefers an unused game over a repeat.
MAX_SHARE = {"gaming": 0.30}


# Days of the week with a new edition, Python numbering (Monday=0 ... Sunday=6).
# Must match EDITION_WEEKDAYS in lib/daily.ts. Today: every day of the week.
EDITION_WEEKDAYS = {0, 1, 2, 3, 4, 5, 6}


def is_weekday(d: dt.date) -> bool:
    """Is d an edition day?"""
    return d.weekday() in EDITION_WEEKDAYS


def edition_date(n: int) -> str:
    """The n-th edition day from LAUNCH_DATE (same calendar as lib/daily.ts)."""
    d = LAUNCH_DATE
    while not is_weekday(d):
        d += dt.timedelta(days=1)
    for _ in range(n - 1):
        d += dt.timedelta(days=1)
        while not is_weekday(d):
            d += dt.timedelta(days=1)
    return d.isoformat()


def today_edition(now: dt.datetime | None = None) -> int:
    """Edition open now (the previous one on a day without an edition); at least 1."""
    today = (now or dt.datetime.now(GAME_UTC_OFFSET)).astimezone(GAME_UTC_OFFSET).date()
    if today < LAUNCH_DATE:
        return 1
    return sum(1 for k in range((today - LAUNCH_DATE).days + 1) if is_weekday(LAUNCH_DATE + dt.timedelta(days=k)))


def editions_in_year(year: int) -> int:
    """Number of editions dated in a calendar year."""
    return sum(1 for k in range(366) if (d := dt.date(year, 1, 1) + dt.timedelta(days=k)).year == year and is_weekday(d))


def validate(schedule: dict[str, Any], ids: set[str]) -> list[str]:
    problems = []
    for i, e in enumerate(schedule["editions"]):
        if e["n"] != i + 1:
            problems.append(f"position {i + 1} has n={e['n']}")
        if e["date"] != edition_date(e["n"]):
            problems.append(f"edition {e['n']}: date {e['date']}, expected {edition_date(e['n'])}")
        if len(e["questions"]) != PER_DAY:
            problems.append(f"edition {e['n']}: {len(e['questions'])} questions")
        if len(set(e["questions"])) != len(e["questions"]):
            problems.append(f"edition {e['n']}: repeated question")
        for qid in e["questions"]:
            if qid not in ids:
                problems.append(f"edition {e['n']}: unknown question {qid}")
    return problems


def family(qid: str) -> str:
    """Template family of a question id: "game-genre-decade-q860750-1990" -> "game-genre"."""
    return "-".join(qid.split("-")[:2])


def repeat_candidates(questions: list[dict[str, Any]], history: list[list[str]], exclude: set[str]) -> list[str]:
    """Already-used questions, least recently used first, outside the cooldown window first."""
    last_seen: dict[str, int] = {}
    for i, ids in enumerate(history):
        for qid in ids:
            last_seen[qid] = i + 1
    recent = {qid for ids in history[-COOLDOWN:] for qid in ids}
    used = sorted((q["id"] for q in questions if q["id"] in last_seen and q["id"] not in exclude),
                  key=lambda q: (q in recent, last_seen[q], q))
    return used


def quality(q: dict[str, Any]) -> int:
    """Well-known answers of a question (hand-written questions count as the best)."""
    if "answers" not in q:
        return 0
    known = 0
    for a in q["answers"]:
        wikidata = (a.get("signals") or {}).get("wikidata")
        if wikidata is None:
            return 99  # hand-written: curated on purpose
        known += wikidata.get("sitelinks", 0) >= 20
    return known


def capped_shares(counts: dict[str, int], caps: dict[str, float]) -> dict[str, float]:
    """Shares proportional to counts, with some categories capped and the rest rescaled."""
    total = sum(counts.values()) or 1
    share = {c: n / total for c, n in counts.items()}
    capped = {c: min(share[c], caps[c]) for c in share if c in caps}
    free = {c: v for c, v in share.items() if c not in capped}
    rest = 1 - sum(capped.values())
    scale = rest / (sum(free.values()) or 1)
    return {**capped, **{c: v * scale for c, v in free.items()}}


class Planner:
    """Fills editions with unused questions, spreading categories in proportion to the bank."""

    def __init__(self, questions: list[dict[str, Any]], history: list[list[str]], caps: dict[str, float] | None = None,
                 slots: int | None = None):
        self.questions = questions
        seen = {qid for ids in history for qid in ids}
        rng = random.Random(SEED)
        self.fresh: dict[str, list[str]] = {}
        score = {q["id"]: quality(q) for q in questions}
        for q in sorted(questions, key=lambda q: q["id"]):
            if q["id"] not in seen:
                self.fresh.setdefault(q["category"], []).append(q["id"])
        for ids in self.fresh.values():
            rng.shuffle(ids)  # variety among questions of similar quality...
            ids.sort(key=lambda qid: -min(score[qid], 12))  # ...but the weakest go last
        counts = {c: len(ids) for c, ids in self.fresh.items()}
        caps = dict(MAX_SHARE if caps is None else caps)
        if slots:
            # A cap the other categories cannot fill would push the capped category to the end
            # of the range (days made only of it). Raise it to what is actually possible.
            uncapped = sum(n for c, n in counts.items() if c not in caps)
            for c in caps:
                caps[c] = max(caps[c], 1 - uncapped / slots)
        self.share = capped_shares(counts, caps)
        self.assigned = {c: 0 for c in self.fresh}
        self.slots = 0

    def day(self, history: list[list[str]]) -> list[str]:
        picked: list[str] = []
        while len(picked) < PER_DAY:
            open_cats = [c for c, ids in self.fresh.items() if ids]
            if not open_cats:
                break
            # The category furthest behind its share of the slots filled so far.
            c = max(open_cats, key=lambda c: (self.share[c] * (self.slots + 1) - self.assigned[c], len(self.fresh[c]), c))
            ids = self.fresh[c]
            families = {family(p) for p in picked}
            idx = next((i for i, qid in enumerate(ids) if family(qid) not in families), 0)
            picked.append(ids.pop(idx))
            self.assigned[c] += 1
            self.slots += 1
        if len(picked) < PER_DAY:
            for qid in repeat_candidates(self.questions, history, set(picked)):
                if len(picked) == PER_DAY:
                    break
                picked.append(qid)
        return picked


def next_edition(n: int, questions: list[dict[str, Any]], history: list[list[str]]) -> list[str]:
    """Questions of edition n given every earlier edition (kept for callers that fill one day)."""
    return Planner(questions, history).day(history)


def extend(schedule: dict[str, Any], questions: list[dict[str, Any]], until: int) -> int:
    history = [e["questions"] for e in schedule["editions"]]
    planner = Planner(questions, history, slots=max(0, until - len(history)) * PER_DAY)
    added = 0
    for n in range(len(history) + 1, until + 1):
        ids = planner.day(history)
        schedule["editions"].append({"n": n, "date": edition_date(n), "questions": ids})
        history.append(ids)
        added += 1
    return added


def load_questions() -> list[dict[str, Any]]:
    """Hand-written questions plus everything build_handwritten.py and generate_questions.py wrote."""
    questions = json.loads(QUESTIONS.read_text(encoding="utf-8"))["questions"]
    for folder in (HANDWRITTEN, GENERATED):
        if folder.exists():
            for f in sorted(folder.glob("*.json")):
                questions += json.loads(f.read_text(encoding="utf-8"))["questions"]
    return questions


def repeated(schedule: dict[str, Any]) -> list[str]:
    seen: dict[str, int] = {}
    for e in schedule["editions"]:
        for qid in e["questions"]:
            seen[qid] = seen.get(qid, 0) + 1
    return sorted(q for q, n in seen.items() if n > 1)


def main(argv: list[str] | None = None) -> int:
    p = argparse.ArgumentParser(description=__doc__.split("\n\n")[0])
    p.add_argument("--days", type=int, default=30, help="how many editions past today to schedule (default 30)")
    p.add_argument("--year", type=int, help="schedule every edition of this year instead (e.g. 2027)")
    p.add_argument("--check", action="store_true", help="validate only")
    p.add_argument("--no-repeats", action="store_true", help="fail (and write nothing) if any question would repeat")
    args = p.parse_args(argv)

    questions = load_questions()
    if len(questions) < PER_DAY:
        print(f"error: need at least {PER_DAY} questions", file=sys.stderr)
        return 1
    schedule = json.loads(SCHEDULE.read_text(encoding="utf-8"))
    problems = validate(schedule, {q["id"] for q in questions})
    if problems:
        print("schedule problems:\n  " + "\n  ".join(problems), file=sys.stderr)
        return 1
    if args.check:
        last = schedule["editions"][-1]["date"] if schedule["editions"] else "none"
        print(f"ok: {len(schedule['editions'])} editions, last {last}, {len(questions)} questions in the bank")
        return 0

    if args.year:
        until = max(n for n in range(1, 2000) if edition_date(n)[:4] <= str(args.year))
    else:
        until = today_edition() + args.days
    needed = (until - len(schedule["editions"])) * PER_DAY
    unused = len({q["id"] for q in questions} - {qid for e in schedule["editions"] for qid in e["questions"]})
    added = extend(schedule, questions, until)
    if args.no_repeats and repeated(schedule):
        print(f"error: {needed} new slots but only {unused} unused questions; "
              f"{len(repeated(schedule))} would repeat. Generate more questions first. Nothing written.", file=sys.stderr)
        return 1
    SCHEDULE.write_text(json.dumps(schedule, ensure_ascii=False, indent=2) + "\n", encoding="utf-8", newline="\n")
    last = schedule["editions"][-1]
    print(f"added {added} editions; schedule now ends at #{last['n']} ({last['date']})")
    return 0


if __name__ == "__main__":
    sys.exit(main())
