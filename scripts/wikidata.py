"""Wikidata SPARQL client (QLever first, Wikidata Query Service as fallback), cached like build_rarity.py.

QLever (University of Freiburg) answers the same SPARQL over the same Wikidata data in seconds
and has no 60-second timeout, which is what makes generating thousands of questions practical.
"""

from __future__ import annotations

import re
import unicodedata
import urllib.parse

import build_rarity as br

QLEVER = "https://qlever.cs.uni-freiburg.de/api/wikidata"
# Big catalog queries (every video game, every software...) can take minutes on a busy day.
QUERY_TIMEOUT = 300
WDQS = "https://query.wikidata.org/sparql"

PREFIXES = """
PREFIX wd: <http://www.wikidata.org/entity/>
PREFIX wdt: <http://www.wikidata.org/prop/direct/>
PREFIX wikibase: <http://wikiba.se/ontology#>
PREFIX rdfs: <http://www.w3.org/2000/01/rdf-schema#>
PREFIX skos: <http://www.w3.org/2004/02/skos/core#>
PREFIX schema: <http://schema.org/>
"""


def _rows(data: dict | None) -> list[dict[str, str]]:
    rows = []
    for b in (data or {}).get("results", {}).get("bindings", []):
        row = {}
        for k, v in b.items():
            val = v["value"]
            if val.startswith("http://www.wikidata.org/entity/"):
                val = val.rsplit("/", 1)[1]
            row[k] = val
        rows.append(row)
    return rows


def sparql(fetch: br.Fetcher, query: str, endpoint: str = QLEVER) -> list[dict[str, str]]:
    """Runs a query; rows are {var: value} with entity URIs shortened to "Q123"."""
    text = " ".join((PREFIXES + query).split())
    url = f"{endpoint}?{urllib.parse.urlencode({'query': text})}"
    try:
        return _rows(fetch.get_json(url, {"Accept": "application/sparql-results+json"}, timeout=QUERY_TIMEOUT))
    except RuntimeError as e:
        # A rejected query (HTTP 400) is a bug in the query: fail fast instead of retrying it
        # on the much slower Wikidata Query Service.
        if endpoint == QLEVER and "HTTP 400" not in str(e):
            return _rows(fetch.get_json(f"{WDQS}?{urllib.parse.urlencode({'query': text, 'format': 'json'})}",
                                        {"Accept": "application/sparql-results+json"}, timeout=QUERY_TIMEOUT))
        raise


def labels(fetch: br.Fetcher, qids: list[str], langs: tuple[str, ...] = ("en", "pt", "es")) -> dict[str, dict[str, str]]:
    """{qid: {lang: label}} for any entities (batched)."""
    out: dict[str, dict[str, str]] = {}
    unique = sorted({q for q in qids if QID.match(q)})
    for i in range(0, len(unique), 150):
        batch = unique[i : i + 150]
        for lang in langs:  # one query per language keeps every row unambiguous
            rows = sparql(fetch, f"""
                SELECT ?v ?l WHERE {{
                  VALUES ?v {{ {' '.join('wd:' + q for q in batch)} }}
                  ?v rdfs:label ?l . FILTER(LANG(?l) = "{lang}")
                }}""")
            for r in rows:
                out.setdefault(r["v"], {})[lang] = r["l"]
    return out


def sitelinks(fetch: br.Fetcher, qids: list[str]) -> dict[str, int]:
    """{qid: number of Wikipedias with an article} (batched)."""
    out: dict[str, int] = {}
    unique = sorted({q for q in qids if QID.match(q)})
    for i in range(0, len(unique), 150):
        batch = unique[i : i + 150]
        for r in sparql(fetch, f"""
            SELECT ?v ?sl WHERE {{
              VALUES ?v {{ {' '.join('wd:' + q for q in batch)} }}
              ?v wikibase:sitelinks ?sl .
            }}"""):
            out[r["v"]] = int(float(r["sl"]))
    return out


def normalize(text: str) -> str:
    """Same key as lib/normalize.ts: NFKD, no marks, lowercase, only letters/digits/#/+."""
    text = text.replace("♯", "#")
    text = unicodedata.normalize("NFKD", text)
    text = "".join(ch for ch in text if not unicodedata.category(ch).startswith("M"))
    text = text.lower()
    return "".join(ch for ch in text if ch in "#+" or unicodedata.category(ch)[0] in "LN")


QID = re.compile(r"^Q\d+$")


def split(value: str | None) -> list[str]:
    return [v for v in (value or "").split("|") if v]
