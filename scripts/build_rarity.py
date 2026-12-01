#!/usr/bin/env python3
"""Build data/questions.json from data/questions.source.json.

Each answer in the source file may name popularity sources:

    "sources": {"wikipedia": "Article title", "pypi": "package", "github": "owner/repo"}
    "manual_rarity": 0.4      # fallback (required when no source gives a value)
    "suggest": ["Node.js"]    # optional: not accepted, but the game suggests this answer
    "rarity_override": 0.3    # optional: always wins; for answers the signal gets wrong
                              # (e.g. an article inflated by news or bots)

For every question the script fetches the signals, turns them into a rarity in [0, 1]
*relative to the other answers of the same question* (0 = most obvious, 1 = most obscure)
and writes the game file.

How a rarity is computed (per question, per signal kind):
  1. values = 90-day Wikipedia pageviews (or PyPI downloads, or GitHub stars).
  2. log_r  = 1 - (ln v - ln v_min) / (ln v_max - ln v_min)
     rank_r = position in descending order / (n - 1)          (ties share the average rank)
     r      = (log_r + rank_r) / 2       log keeps the gaps, rank stops one giant outlier
                                         from squashing everyone else to the same value.
  3. Several kinds are averaged with WEIGHTS, but a kind only counts for a question when it
     covers every answer that has a computed value (otherwise the scales would not match).
  4. Final value squeezed into [0.02, 0.98]. Answers without values keep manual_rarity.
  5. With --players, what real players picked (from the game's SQLite database) is blended in:
     pick counts get the same log+rank scaling, and their weight grows with the number of
     players who answered that question (none below PLAYERS_MIN, full at PLAYERS_FULL).
     Over time the game's own players decide what is rare, as in a crowd-scored trivia game.

Only the Python standard library is used. Responses are cached in scripts/.cache.

Usage:
    python scripts/build_rarity.py                 # fetch (cached 7 days) and write
    python scripts/build_rarity.py --dry-run       # print the table, write nothing
    python scripts/build_rarity.py --refresh       # ignore the cache
    python scripts/build_rarity.py --offline       # cache only, no network
Set GITHUB_TOKEN to raise the GitHub API rate limit.
"""

from __future__ import annotations

import argparse
import datetime as dt
import hashlib
import json
import math
import sqlite3
import os
import sys
import time
import http.client
import urllib.error
import urllib.parse
import urllib.request
from pathlib import Path
from typing import Any, Callable

ROOT = Path(__file__).resolve().parent.parent
DEFAULT_SOURCE = ROOT / "data" / "questions.source.json"
DEFAULT_OUT = ROOT / "data" / "questions.json"
CACHE_DIR = Path(__file__).resolve().parent / ".cache"

USER_AGENT = "CompTrivia-rarity-builder/1.0 (offline build script; python-urllib)"
SOURCE_KINDS = ("wikipedia", "pypi", "github")
WEIGHTS = {"wikipedia": 1.0, "pypi": 0.5, "github": 0.5}
RARITY_MIN, RARITY_MAX = 0.02, 0.98
MIN_INTERVAL = 0.5  # seconds between network requests
DEFAULT_DB = ROOT / ".data" / "comptrivia.db"
PLAYERS_MIN = 30
PLAYERS_FULL = 300
PLAYERS_MAX_WEIGHT = 2.0
METHOD = "log_rank_blend_v1: wikipedia pageviews {days}d (+pypi/github where they cover the question); manual fallback"


# ---------------------------------------------------------------- pure math

def _average_ranks(values: list[float]) -> list[float]:
    """0-based rank in descending order; tied values share their average rank."""
    order = sorted(range(len(values)), key=lambda i: -values[i])
    ranks = [0.0] * len(values)
    i = 0
    while i < len(order):
        j = i
        while j + 1 < len(order) and values[order[j + 1]] == values[order[i]]:
            j += 1
        avg = (i + j) / 2
        for k in range(i, j + 1):
            ranks[order[k]] = avg
        i = j + 1
    return ranks


def scale_rarities(values: dict[str, float]) -> dict[str, float]:
    """Map popularity values (> 0) of one question to rarity in [0, 1]: more popular = lower."""
    ids = [k for k, v in values.items() if v > 0]
    if len(ids) < 2:
        return {}
    vals = [values[k] for k in ids]
    logs = [math.log(v) for v in vals]
    lo, hi = min(logs), max(logs)
    if hi == lo:
        return {k: 0.5 for k in ids}
    ranks = _average_ranks(vals)
    n = len(ids)
    out = {}
    for k, lg, rk in zip(ids, logs, ranks):
        log_r = 1 - (lg - lo) / (hi - lo)
        rank_r = rk / (n - 1)
        out[k] = (log_r + rank_r) / 2
    return out


def squeeze(r: float) -> float:
    return round(RARITY_MIN + (RARITY_MAX - RARITY_MIN) * min(1.0, max(0.0, r)), 3)


def combine(per_kind: dict[str, dict[str, float]], weights: dict[str, float] = WEIGHTS) -> tuple[dict[str, float], list[str]]:
    """Weighted mean of per-kind rarities. Returns (rarity by answer id, kinds used).

    A kind is used only if it covers every answer covered by any kind. If none does, the kind
    with the largest coverage is used alone (priority: order of SOURCE_KINDS)."""
    per_kind = {k: v for k, v in per_kind.items() if v}
    if not per_kind:
        return {}, []
    covered = set().union(*(set(v) for v in per_kind.values()))
    used = [k for k in SOURCE_KINDS if k in per_kind and set(per_kind[k]) == covered]
    if not used:
        best = max((k for k in SOURCE_KINDS if k in per_kind), key=lambda k: len(per_kind[k]))
        used = [best]
        covered = set(per_kind[best])
    total = sum(weights[k] for k in used)
    return {a: sum(weights[k] * per_kind[k][a] for k in used) / total for a in covered}, used


def players_weight(answered: int) -> float:
    """Weight of real picks against the prior (1.0): 0 below PLAYERS_MIN, PLAYERS_MAX_WEIGHT at PLAYERS_FULL."""
    if answered < PLAYERS_MIN:
        return 0.0
    return PLAYERS_MAX_WEIGHT * min(1.0, answered / PLAYERS_FULL)


def blend_players(prior: dict[str, float], picks: dict[str | None, int]) -> tuple[dict[str, float], float, int]:
    """Blends prior rarities with real pick counts. Returns (rarity by id, weight used, players who answered)."""
    answered = sum(n for aid, n in picks.items() if aid is not None)
    w = players_weight(answered)
    if w == 0 or len(prior) < 2:
        return dict(prior), 0.0, answered
    # +0.5 so answers nobody picked still get a value (the rarest).
    scaled = scale_rarities({aid: picks.get(aid, 0) + 0.5 for aid in prior})
    return {aid: round((r + w * squeeze(scaled[aid])) / (1 + w), 3) for aid, r in prior.items()}, w, answered


def load_player_picks(db_path: Path) -> dict[str, dict[str | None, int]]:
    """{question id: {answer id or None (miss): players}} from every stored result."""
    out: dict[str, dict[str | None, int]] = {}
    con = sqlite3.connect(f"file:{db_path}?mode=ro", uri=True)
    try:
        cols = [r[1] for r in con.execute("PRAGMA table_info(results)")]
        if "picks" not in cols:
            return out
        for (raw,) in con.execute("SELECT picks FROM results WHERE picks IS NOT NULL"):
            try:
                picks = json.loads(raw)
            except ValueError:
                continue
            for qid, aid in picks.items():
                bucket = out.setdefault(qid, {})
                bucket[aid] = bucket.get(aid, 0) + 1
    finally:
        con.close()
    return out


# ---------------------------------------------------------------- source validation

def validate_source(data: dict[str, Any]) -> list[str]:
    errors: list[str] = []
    if data.get("schema_version") != 1:
        errors.append("schema_version must be 1")
    seen_q: set[str] = set()
    for q in data.get("questions", []):
        qid = q.get("id", "?")
        if qid in seen_q:
            errors.append(f"duplicate question id {qid}")
        seen_q.add(qid)
        if not q.get("prompt", {}).get("en"):
            errors.append(f"{qid}: prompt.en missing")
        seen_a: set[str] = set()
        for a in q.get("answers", []):
            aid = a.get("id", "?")
            if aid in seen_a:
                errors.append(f"{qid}/{aid}: duplicate answer id")
            seen_a.add(aid)
            if not a.get("aliases"):
                errors.append(f"{qid}/{aid}: no aliases")
            unknown = set(a.get("sources", {})) - set(SOURCE_KINDS)
            if unknown:
                errors.append(f"{qid}/{aid}: unknown sources {sorted(unknown)}")
            for field in ("manual_rarity", "rarity_override"):
                v = a.get(field)
                if v is not None and not (0 <= v <= 1):
                    errors.append(f"{qid}/{aid}: {field} out of [0, 1]")
            if a.get("manual_rarity") is None and a.get("rarity_override") is None and not a.get("sources"):
                errors.append(f"{qid}/{aid}: needs sources, manual_rarity or rarity_override")
    return errors


# ---------------------------------------------------------------- HTTP with cache

class Fetcher:
    def __init__(self, cache_dir: Path, ttl_days: float, refresh: bool, offline: bool):
        self.cache_dir = cache_dir
        self.ttl = ttl_days * 86400
        self.refresh = refresh
        self.offline = offline
        self.network_calls = 0
        self._last_call = 0.0

    def get_json(self, url: str, headers: dict[str, str] | None = None, timeout: float = 30) -> Any:
        """GET url as JSON. Returns None on 404. Cached by URL (404s too).

        Network failures (connection errors, read timeouts, dropped connections, 429/5xx) are
        retried with backoff; after the last attempt they raise RuntimeError, so callers can
        skip one source instead of crashing the whole run."""
        key = hashlib.sha1(url.encode()).hexdigest()
        path = self.cache_dir / f"{key}.json"
        if path.exists() and not self.refresh:
            entry = json.loads(path.read_text(encoding="utf-8"))
            if self.offline or time.time() - entry["fetched_at"] < self.ttl:
                return entry["body"]
        if self.offline:
            raise RuntimeError(f"--offline and not cached: {url}")

        req = urllib.request.Request(url, headers={"User-Agent": USER_AGENT, "Accept": "application/json", **(headers or {})})
        body: Any = None
        for attempt in range(6):
            # Be polite: Wikimedia answers 429 to bursts from anonymous clients.
            wait = MIN_INTERVAL - (time.monotonic() - self._last_call)
            if wait > 0:
                time.sleep(wait)
            self._last_call = time.monotonic()
            try:
                self.network_calls += 1
                with urllib.request.urlopen(req, timeout=timeout) as resp:
                    body = json.loads(resp.read().decode("utf-8"))
                break
            except urllib.error.HTTPError as e:
                if e.code == 404:
                    body = None
                    break
                if e.code in (429, 500, 502, 503, 504) and attempt < 5:
                    retry_after = e.headers.get("Retry-After", "")
                    time.sleep(float(retry_after) if retry_after.isdigit() else 2 ** (attempt + 1))
                    continue
                raise RuntimeError(f"HTTP {e.code} for {url}") from e
            except (urllib.error.URLError, TimeoutError, ConnectionError, http.client.HTTPException) as e:
                if attempt < 5:
                    time.sleep(2 ** attempt)
                    continue
                raise RuntimeError(f"network error for {url}: {getattr(e, 'reason', e)}") from e
        self.cache_dir.mkdir(parents=True, exist_ok=True)
        path.write_text(json.dumps({"url": url, "fetched_at": time.time(), "body": body}), encoding="utf-8")
        return body


# ---------------------------------------------------------------- sources

def resolve_wikipedia_titles(fetch: Fetcher, titles: list[str]) -> dict[str, str | None]:
    """Follow normalization and redirects. Returns {asked title: canonical title or None if missing}.

    Pageviews are counted per exact title, so this matters: views of a redirect are not
    counted on its target."""
    out: dict[str, str | None] = {}
    unique = sorted(set(titles))
    for i in range(0, len(unique), 50):
        batch = unique[i : i + 50]
        qs = urllib.parse.urlencode({
            "action": "query", "format": "json", "formatversion": "2",
            "redirects": "1", "titles": "|".join(batch),
        })
        data = fetch.get_json(f"https://en.wikipedia.org/w/api.php?{qs}") or {}
        query = data.get("query", {})
        step: dict[str, str] = {}
        for item in query.get("normalized", []) + query.get("redirects", []):
            step[item["from"]] = item["to"]
        present = {p["title"] for p in query.get("pages", []) if not p.get("missing") and not p.get("invalid")}
        for t in batch:
            cur, hops = t, 0
            while cur in step and hops < 5:
                cur, hops = step[cur], hops + 1
            out[t] = cur if cur in present else None
    return out


def wikipedia_views(fetch: Fetcher, title: str, start: dt.date, end: dt.date) -> int | None:
    article = urllib.parse.quote(title.replace(" ", "_"), safe="")
    url = (
        "https://wikimedia.org/api/rest_v1/metrics/pageviews/per-article/en.wikipedia/all-access/user/"
        f"{article}/daily/{start:%Y%m%d}00/{end:%Y%m%d}00"
    )
    data = fetch.get_json(url)
    if not data:
        return None
    return sum(int(item.get("views", 0)) for item in data.get("items", []))


def pypi_downloads(fetch: Fetcher, package: str, start: dt.date, end: dt.date) -> int | None:
    data = fetch.get_json(f"https://pypistats.org/api/packages/{urllib.parse.quote(package.lower())}/overall?mirrors=false")
    if not data:
        return None
    total = 0
    for row in data.get("data", []):
        day = dt.date.fromisoformat(row["date"])
        if start <= day <= end:
            total += int(row.get("downloads", 0))
    return total


def github_stars(fetch: Fetcher, repo: str) -> int | None:
    headers = {"Accept": "application/vnd.github+json"}
    token = os.environ.get("GITHUB_TOKEN")
    if token:
        headers["Authorization"] = f"Bearer {token}"
    data = fetch.get_json(f"https://api.github.com/repos/{repo}", headers)
    if not data:
        return None
    return int(data.get("stargazers_count", 0))


# ---------------------------------------------------------------- build

def build(
    source: dict[str, Any],
    fetch: Fetcher,
    days: int,
    end: dt.date,
    log: Callable[[str], None],
    player_picks: dict[str, dict[str | None, int]] | None = None,
) -> dict[str, Any]:
    start = end - dt.timedelta(days=days - 1)

    wiki_titles = [a["sources"]["wikipedia"] for q in source["questions"] for a in q["answers"] if "wikipedia" in a.get("sources", {})]
    resolved = resolve_wikipedia_titles(fetch, wiki_titles) if wiki_titles else {}

    questions_out = []
    for q in source["questions"]:
        values: dict[str, dict[str, float]] = {k: {} for k in SOURCE_KINDS}
        signals: dict[str, dict[str, Any]] = {a["id"]: {} for a in q["answers"]}
        used_titles: dict[str, str] = {}

        for a in q["answers"]:
            aid, src = a["id"], a.get("sources", {})
            if a.get("rarity_override") is not None:
                continue  # pinned by hand: kept out of the scale of the others
            if "wikipedia" in src:
                title = resolved.get(src["wikipedia"])
                if title is None:
                    log(f"  ! {q['id']}/{aid}: Wikipedia article not found: {src['wikipedia']!r}")
                elif title in used_titles:
                    log(f"  ! {q['id']}/{aid}: same article as {used_titles[title]} ({title!r}), ignored")
                else:
                    used_titles[title] = aid
                    views = wikipedia_views(fetch, title, start, end)
                    if views:
                        values["wikipedia"][aid] = views
                        signals[aid]["wikipedia"] = {"title": title, "views_90d": views}
                    else:
                        log(f"  ! {q['id']}/{aid}: no pageviews for {title!r}")
            if "pypi" in src:
                n = pypi_downloads(fetch, src["pypi"], start, end)
                if n:
                    values["pypi"][aid] = n
                    signals[aid]["pypi"] = {"package": src["pypi"], "downloads_90d": n}
                else:
                    log(f"  ! {q['id']}/{aid}: no PyPI data for {src['pypi']!r}")
            if "github" in src:
                n = github_stars(fetch, src["github"])
                if n:
                    values["github"][aid] = n
                    signals[aid]["github"] = {"repo": src["github"], "stars": n}
                else:
                    log(f"  ! {q['id']}/{aid}: no GitHub data for {src['github']!r}")

        per_kind = {k: scale_rarities(v) for k, v in values.items()}
        computed, used = combine(per_kind)
        if any(values[k] for k in SOURCE_KINDS if k not in used):
            ignored = [k for k in SOURCE_KINDS if values[k] and k not in used]
            log(f"  ! {q['id']}: {', '.join(ignored)} ignored (does not cover the same answers)")

        answers_out = []
        for a in q["answers"]:
            aid = a["id"]
            if a.get("rarity_override") is not None:
                rarity, how, sig = round(float(a["rarity_override"]), 3), "override", {}
            elif aid in computed:
                rarity, how = squeeze(computed[aid]), "+".join(used)
                sig = {k: v for k, v in signals[aid].items() if k in used}
            elif a.get("manual_rarity") is not None:
                rarity, how, sig = round(float(a["manual_rarity"]), 3), "manual", {}
            else:
                raise RuntimeError(f"{q['id']}/{aid}: no signal value and no manual_rarity")
            out_a = {"id": aid, "display": a["display"], "aliases": a["aliases"]}
            if a.get("suggest"):
                out_a["suggest"] = a["suggest"]
            answers_out.append({**out_a, "rarity": rarity, "signals": sig})
            a["_how"] = how  # for the report only

        picks = (player_picks or {}).get(q["id"])
        if picks:
            prior = {x["id"]: x["rarity"] for x, src in zip(answers_out, q["answers"]) if src.get("rarity_override") is None}
            blended, w, answered = blend_players(prior, picks)
            if w > 0:
                for x, src in zip(answers_out, q["answers"]):
                    if x["id"] in blended:
                        x["rarity"] = blended[x["id"]]
                        x["signals"]["players"] = {"picks": picks.get(x["id"], 0), "of": answered}
                        src["_how"] += "+players"
            else:
                log(f"  . {q['id']}: {answered} players so far, real picks not used yet (need {PLAYERS_MIN})")

        questions_out.append({
            "id": q["id"], "category": q["category"], "prompt": q["prompt"],
            "answers": answers_out, "reject": q.get("reject", []),
        })

    return {
        "schema_version": 1,
        "generated_at": dt.datetime.now(dt.timezone.utc).replace(microsecond=0).isoformat().replace("+00:00", "Z"),
        "rarity_method": METHOD.format(days=days) + f" ({start.isoformat()}..{end.isoformat()})",
        "questions": questions_out,
    }


def report(source: dict[str, Any], built: dict[str, Any]) -> str:
    lines = []
    for q_src, q in zip(source["questions"], built["questions"]):
        lines.append(f"\n{q['id']}")
        hows = {a["id"]: a.get("_how", "") for a in q_src["answers"]}
        for a in sorted(q["answers"], key=lambda a: a["rarity"]):
            pop = ""
            if "wikipedia" in a["signals"]:
                pop = f"{a['signals']['wikipedia']['views_90d']:>10,} views"
            pts = round(10 + 90 * a["rarity"])
            lines.append(f"  {a['rarity']:.3f} {pts:>4} pts  {a['display']['en']:<26} {pop:<18} [{hows[a['id']]}]")
    return "\n".join(lines)


def main(argv: list[str] | None = None) -> int:
    p = argparse.ArgumentParser(description=__doc__.split("\n\n")[0])
    p.add_argument("--source", type=Path, default=DEFAULT_SOURCE)
    p.add_argument("--out", type=Path, default=DEFAULT_OUT)
    p.add_argument("--days", type=int, default=90, help="window of pageviews/downloads (default 90)")
    p.add_argument("--end-date", type=dt.date.fromisoformat, help="last day of the window (default: 2 days ago, UTC)")
    p.add_argument("--cache-ttl-days", type=float, default=7)
    p.add_argument("--refresh", action="store_true", help="ignore cached responses")
    p.add_argument("--offline", action="store_true", help="use cached responses only")
    p.add_argument("--dry-run", action="store_true", help="print the table without writing")
    p.add_argument("--players", action="store_true", help="blend in real picks from the game database")
    p.add_argument("--db", type=Path, default=DEFAULT_DB, help=f"game database for --players (default {DEFAULT_DB.relative_to(ROOT)})")
    args = p.parse_args(argv)

    source = json.loads(args.source.read_text(encoding="utf-8"))
    errors = validate_source(source)
    if errors:
        print("source file errors:\n  " + "\n  ".join(errors), file=sys.stderr)
        return 2

    # Pageview data for "yesterday" may still be incomplete, so the default window ends 2 days ago.
    end = args.end_date or (dt.datetime.now(dt.timezone.utc).date() - dt.timedelta(days=2))
    fetch = Fetcher(CACHE_DIR, args.cache_ttl_days, args.refresh, args.offline)
    warnings: list[str] = []
    try:
        player_picks = None
        if args.players:
            if not args.db.exists():
                print(f"error: --players but no database at {args.db}", file=sys.stderr)
                return 1
            player_picks = load_player_picks(args.db)
        built = build(source, fetch, args.days, end, warnings.append, player_picks)
    except RuntimeError as e:
        print(f"error: {e}", file=sys.stderr)
        return 1

    print(report(source, built))
    if warnings:
        print("\nwarnings:\n" + "\n".join(warnings))
    print(f"\n{len(built['questions'])} questions, {fetch.network_calls} network requests, method: {built['rarity_method']}")

    if args.dry_run:
        print("dry run: nothing written")
        return 0
    args.out.write_text(json.dumps(built, ensure_ascii=False, indent=2) + "\n", encoding="utf-8", newline="\n")
    print(f"wrote {args.out.relative_to(ROOT) if args.out.is_relative_to(ROOT) else args.out}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
