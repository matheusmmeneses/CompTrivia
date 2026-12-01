# The question bank

> The question files live in the private data repository, checked out as `data/`. This guide
> describes the tools; it is only useful with that repository in place.

2027 has **365 editions** (one a day) × 7 questions = **2,555 questions**, none repeated.
They come from two places:

| | Hand-written | Generated |
| --- | --- | --- |
| File you edit | `data/questions.source.json` | `scripts/question_catalogs.py` |
| Built into | `data/questions.json` | `data/generated/<domain>.json` |
| Command | `npm run rarity` | `npm run questions` |
| Answers | curated aliases in 3 languages, rejects, "did you mean" terms | Wikidata labels (en/pt/es), aliases, file extensions, surnames |
| Rarity | Wikipedia pageviews (+ manual pins) | Wikidata sitelinks |

## Generate the 2027 bank (one command)

```bash
npm run questions:check   # optional: dry run, prints counts and sample prompts, writes nothing
npm run questions         # generate → build the 2027 calendar → run every test
```

`npm run questions` does three things and stops at the first failure:

1. `scripts/generate_questions.py` queries Wikidata through [QLever](https://qlever.cs.uni-freiburg.de)
   (seconds per query; the official Wikidata service is the fallback), applies the templates and
   quality gates, and writes `data/generated/*.json` plus `data/generated-extra-answers.json`.
   Responses are cached for 30 days in `scripts/.cache/`, so re-runs are fast.
2. `scripts/build_schedule.py --year 2027 --no-repeats` fills `data/schedule.json` with all 365
   editions — and refuses (writing nothing) if any question would repeat.
3. `npm test` validates every question in the bank against the matcher's rules.

Then review a few prompts (`npm run dev` → *Test edition #1*) and commit `data/`.

## Templates

A **catalog** is a set of Wikidata items with the attributes templates need (all programming
languages with paradigm, year, influences…). A **template** groups items into questions:

| Kind | Example |
| --- | --- |
| `attr` | *Name a programming language influenced by APL* |
| `decade` / `year` | *Name a pinball machine released in 1977* |
| `letter` | *Name a computer scientist whose surname starts with K* |
| `cross` | *Name a smartphone made by Nokia* |

Domains today: programming languages, software, video games, people, companies, hardware,
operating systems, file formats, websites, algorithms. Add one by appending to `CATALOGS`.

## Quality gates

A generated question is only kept if:

- it has at least `min` answers (per template) after cleaning — at most 250, most famous first;
- at least 3 answers are **well known** (`obvious_sitelinks`), so casual players have a way in;
- labels are clean (no Wikidata ids, disambiguation parentheses, lists or categories);
- no two answers share a key after normalization — the less famous one (or alias) is dropped;
- it does not overlap another question of the same domain by more than 75% of answers;
- every hard-coded Wikidata id still has the expected label (otherwise the domain is skipped
  with a warning instead of producing nonsense).

## Hand-written questions

Edit `data/questions.source.json`:

```jsonc
{
  "id": "demo-instruments",
  "category": "demo",
  "prompt": { "en": "Name a musical instrument", "pt-BR": "Cite um instrumento musical", "es": "Nombra un instrumento musical" },
  "answers": [
    {
      "id": "saxophone",
      "display": { "en": "Saxophone", "pt-BR": "Saxofone" },
      "aliases": ["Saxophone", "Sax", "Saxofone"],
      "suggest": ["Saxofon"],              // not accepted, but proposed as "did you mean"
      "sources": { "wikipedia": "Saxophone" },
      "manual_rarity": 0.1,                // fallback when no signal
      "rarity_override": null              // pins the rarity when the signal is misleading
    }
  ],
  "reject": ["Microphone"]              // plausible wrong answers, never "corrected" into right ones
}
```

Then `npm run rarity` and `npm run schedule`. Days already scheduled never change.
