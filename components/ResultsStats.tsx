"use client";

import { useState } from "react";
import { MAX_POINTS, MISS_EMOJI, pointsFor, TIERS, tierForPoints, tierForTotal, type TierId } from "@/lib/scoring";
import { betterThan, smoothCurve, type EditionStats } from "@/lib/results";
import { tierRanges } from "@/lib/stats";
import { localized, STRINGS, TIER_BLURBS, TIER_LABELS } from "@/lib/i18n";
import type { AnswerRecord } from "@/lib/storage";
import type { Locale, Question } from "@/lib/types";

const DANGER = "#ff4d6a";
const PHOSPHOR = "#5ef2c8";
const DIM = "#5f7f88";
const LINE = "#1f3340";

const fill = (template: string, values: Record<string, string | number>) =>
  template.replace(/\{(\w+)\}/g, (_, k: string) => String(values[k] ?? ""));

interface Props {
  questions: Question[];
  answers: AnswerRecord[];
  locale: Locale;
}

export type StatsState = { kind: "loading" } | { kind: "error" } | { kind: "test" } | { kind: "ok"; stats: EditionStats };

export default function ResultsStats({ questions, answers, locale, stats }: Props & { stats: StatsState }) {
  const total = answers.reduce((s, a) => s + a.points, 0);
  return (
    <>
      <ScoreCurve stats={stats} total={total} max={MAX_POINTS * questions.length} locale={locale} />
      <DiveLog points={answers.map((a) => a.points)} locale={locale} />
      <MemoryMap total={total} questions={questions.length} locale={locale} />
      <AnswerLog questions={questions} answers={answers} locale={locale} />
    </>
  );
}

function SectionTitle({ title, hint }: { title: string; hint?: string }) {
  return (
    <h3 className="stats-title">
      {title}
      {hint && <span className="stats-hint">{hint}</span>}
    </h3>
  );
}

// ---------------------------------------------------------------- score curve

function ScoreCurve({ stats, total, max, locale }: { stats: StatsState; total: number; max: number; locale: Locale }) {
  const t = STRINGS[locale];
  if (stats.kind !== "ok") {
    return (
      <section className="stats-block">
        <SectionTitle title={t.statsDistribution} />
        <p className="stats-note">
          {stats.kind === "loading" ? t.statsLoading : stats.kind === "test" ? t.testBanner : t.statsOffline}
        </p>
      </section>
    );
  }
  const { histogram, count } = stats.stats;
  const W = 320;
  const H = 120;
  const PAD = { l: 8, r: 8, t: 14, b: 22 };
  // Wider bins while few people have played, so the curve shows a shape instead of spikes.
  const BIN = count < 100 ? 25 : count < 1000 ? 20 : 10;
  const bins = smoothCurve(histogram, BIN);
  const peak = Math.max(...bins, 1e-9);
  const x = (score: number) => PAD.l + (score / max) * (W - PAD.l - PAD.r);
  const y = (p: number) => H - PAD.b - (p / peak) * (H - PAD.t - PAD.b);
  const pts = bins.map((p, i) => [x(Math.min(max, i * BIN + BIN / 2)), y(p)] as const);
  const line = pts.map(([px, py], i) => `${i ? "L" : "M"}${px.toFixed(1)} ${py.toFixed(1)}`).join(" ");
  const area = `${line} L${x(max)} ${H - PAD.b} L${x(0)} ${H - PAD.b} Z`;
  const youY = y(bins[Math.min(bins.length - 1, Math.floor(total / BIN))] ?? 0);
  const pct = Math.round(betterThan(histogram, total) * 100);
  const n = count.toLocaleString(locale);
  const caption = count > 1 ? fill(t.statsBetterThan, { p: pct, n }) : t.statsFirst;

  return (
    <section className="stats-block">
      <SectionTitle title={t.statsDistribution} hint={fill(t.statsPlayers, { n })} />
      <svg className="curve" viewBox={`0 0 ${W} ${H}`} role="img" aria-label={caption}>
        <path d={area} fill={PHOSPHOR} opacity={0.12} />
        <path d={line} fill="none" stroke={PHOSPHOR} strokeWidth={1.5} />
        <line x1={x(0)} x2={x(max)} y1={H - PAD.b} y2={H - PAD.b} stroke={LINE} />
        {Array.from({ length: max / 100 + 1 }, (_, i) => (
          <g key={i}>
            <line x1={x(i * 100)} x2={x(i * 100)} y1={H - PAD.b} y2={H - PAD.b + 3} stroke={DIM} />
            <text x={x(i * 100)} y={H - 6} className="curve-tick" textAnchor="middle">
              {i * 100}
            </text>
          </g>
        ))}
        <line x1={x(total)} x2={x(total)} y1={youY} y2={H - PAD.b} stroke={DANGER} strokeWidth={1.5} />
        <rect x={x(total) - 3} y={youY - 3} width={6} height={6} fill={DANGER} />
        <text x={x(total)} y={youY - 7} className="curve-you" textAnchor="middle">
          {t.statsYou}
        </text>
      </svg>
      <p className="stats-better">{caption}</p>
    </section>
  );
}

// ---------------------------------------------------------------- dive log

function DiveLog({ points, locale }: { points: number[]; locale: Locale }) {
  const t = STRINGS[locale];
  const labels = TIER_LABELS[locale];
  const W = 320;
  const H = 150;
  const PAD = { l: 26, r: 8, t: 8, b: 18 };
  const n = Math.max(points.length, 1);
  const x = (i: number) => PAD.l + ((i + 0.5) / n) * (W - PAD.l - PAD.r);
  const y = (p: number) => PAD.t + (p / MAX_POINTS) * (H - PAD.t - PAD.b);
  const shallowFirst = [...TIERS].reverse();

  return (
    <section className="stats-block">
      <SectionTitle title={t.statsDiveLog} hint={t.statsDiveHint} />
      <svg className="divelog" viewBox={`0 0 ${W} ${H}`} shapeRendering="crispEdges" role="img" aria-label={t.statsDiveLog}>
        {shallowFirst.map((tier, i) => {
          const next = shallowFirst[i + 1];
          const top = y(tier.min);
          const bottom = y(next ? next.min : MAX_POINTS);
          return (
            <g key={tier.id}>
              <rect x={PAD.l} y={top} width={W - PAD.l - PAD.r} height={bottom - top} fill={tier.color} opacity={0.1} />
              <line x1={PAD.l} x2={W - PAD.r} y1={top} y2={top} stroke={tier.color} opacity={0.35} strokeDasharray="2 2" />
              {tier.min >= 10 && (
                <text x={PAD.l - 3} y={top + 3} className="divelog-axis" textAnchor="end">
                  {tier.min}
                </text>
              )}
            </g>
          );
        })}
        <text x={PAD.l - 3} y={PAD.t + 3} className="divelog-axis" textAnchor="end">
          0
        </text>
        {points.map((p, i) => {
          const tier = tierForPoints(p);
          const color = tier?.color ?? DANGER;
          return (
            <g key={i}>
              <line x1={x(i)} x2={x(i)} y1={PAD.t} y2={y(Math.max(p, 1))} stroke={color} opacity={0.55} />
              <rect x={x(i) - 4} y={y(Math.max(p, 1)) - 4} width={8} height={8} fill={color}>
                <title>{`${i + 1}: ${p} · ${tier ? labels[tier.id] : t.pageFault}`}</title>
              </rect>
              <text x={x(i)} y={H - 5} className="divelog-axis" textAnchor="middle">
                {i + 1}
              </text>
            </g>
          );
        })}
      </svg>
    </section>
  );
}

// ---------------------------------------------------------------- memory map (tiers legend)

function MemoryMap({ total, questions, locale }: { total: number; questions: number; locale: Locale }) {
  const t = STRINGS[locale];
  const labels = TIER_LABELS[locale];
  const blurbs = TIER_BLURBS[locale];
  const mine = tierForTotal(total, questions)?.id ?? null;
  return (
    <section className="stats-block">
      <SectionTitle title={t.statsMemoryMap} />
      <ul className="memmap">
        {[...tierRanges(questions)].reverse().map((r) => {
          const id: TierId | null = r.tier?.id ?? null;
          return (
            <li key={id ?? "fault"} className={id === mine ? "on" : undefined}>
              <span className="memmap-sq">{r.tier?.emoji ?? MISS_EMOJI}</span>
              <span className="memmap-range" style={{ color: r.tier?.color ?? DANGER }}>
                {r.from}–{r.to}
              </span>
              <span className="memmap-name">{id ? labels[id] : t.pageFault}</span>
              <span className="memmap-blurb">{blurbs[id ?? "fault"]}</span>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

// ---------------------------------------------------------------- answer log

function AnswerLog({ questions, answers, locale }: Props) {
  const t = STRINGS[locale];
  const [open, setOpen] = useState<string | null>(null);

  return (
    <section className="stats-block">
      <SectionTitle title={t.statsAnswers} hint={t.statsAnswersHint} />
      <ol className="catch">
        {answers.map((rec, i) => {
          const q = questions.find((x) => x.id === rec.questionId);
          if (!q) return null;
          const mine = q.answers.find((a) => a.id === rec.answerId);
          const tier = tierForPoints(rec.points);
          const isOpen = open === q.id;
          const all = [...q.answers].sort((a, b) => b.rarity - a.rarity);
          return (
            <li key={q.id} className={isOpen ? "open" : undefined}>
              <button className="catch-row" onClick={() => setOpen(isOpen ? null : q.id)} aria-expanded={isOpen}>
                <span className="catch-n">{i + 1}</span>
                <span className="catch-body">
                  <span className="catch-q no-copy">{localized(q.prompt, locale)}</span>
                  <span className="catch-a" style={{ color: tier?.color ?? DANGER }}>
                    {mine ? localized(mine.display, locale) : rec.input ? <s>{rec.input}</s> : "—"}
                  </span>
                </span>
                <span className="catch-p" style={{ color: tier?.color ?? DANGER }}>
                  {rec.points}
                </span>
                <span className="catch-caret" aria-hidden>
                  {isOpen ? "▾" : "▸"}
                </span>
              </button>
              {isOpen && (
                <ul className="catch-all">
                  {all.map((a) => {
                    const pts = pointsFor(a.rarity);
                    const at = tierForPoints(pts);
                    return (
                      <li key={a.id} className={a.id === mine?.id ? "mine" : undefined}>
                        <span>{at?.emoji}</span>
                        <span className="catch-all-name">{localized(a.display, locale)}</span>
                        <span style={{ color: at?.color }}>+{pts}</span>
                      </li>
                    );
                  })}
                </ul>
              )}
            </li>
          );
        })}
      </ol>
    </section>
  );
}
