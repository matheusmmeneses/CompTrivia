"use client";

import { useCallback, useEffect, useMemo, useRef, useState, type ClipboardEvent, type SyntheticEvent } from "react";
import DepthScene from "./DepthScene";
import ResultsStats, { type StatsState } from "./ResultsStats";
import Panel, { PixelIcon, type PanelTab } from "./Panel";
import { badgeFor, type MeResponse } from "@/lib/account";
import { PANEL_STRINGS } from "@/lib/i18nPanel";
import { DEFAULT_SETTINGS, loadSettings, saveSettings, type Settings } from "@/lib/settings";
import { matchAnswer, suggestAnswer, type MatchResult } from "@/lib/matcher";
import { editionDate, editionFor, msUntilLaunch, msUntilNextEdition } from "@/lib/daily";
import type { EditionPayload } from "@/lib/editions";
import { pointsFor, tierForPoints, tierForTotal, SECONDS_PER_QUESTION, MAX_POINTS, TIERS } from "@/lib/scoring";
import { installAudioUnlock, play, setSoundEnabled } from "@/lib/sound";
import { emptyRecord, loadRecord, playerId, saveRecord, settlePending, streak, type EditionRecord } from "@/lib/storage";
import type { EditionStats, ResultSubmission } from "@/lib/results";
import { detectLocale, isLocale, localized, STRINGS, TIER_LABELS } from "@/lib/i18n";
import { shareLink, shareText, GAME_NAME, type ShareTarget } from "@/lib/share";
import { renderShareImage } from "@/lib/shareImage";
import type { Locale, Question } from "@/lib/types";

const LOCALE_KEY = "comptrivia:v1:locale";

/** prelaunch: before LAUNCH_DATE; offline: the edition could not be loaded. */
/** archive: the list of previous editions. */
type Phase = "loading" | "prelaunch" | "offline" | "boot" | "question" | "feedback" | "results" | "archive";

/**
 * Test run before launch (never saved). Off for everyone unless the site is built/started
 * with NEXT_PUBLIC_COMPTRIVIA_TEST_MODE=1 (e.g. in your own .env.local), so players can never
 * reach it, not even on a `next dev` server.
 */
const TEST_MODE = process.env.NEXT_PUBLIC_COMPTRIVIA_TEST_MODE === "1";

/** 1 (magnetic tape) ... 6 (register): how high the "correct" jingle climbs. */
function tierLevel(points: number): number {
  const tier = tierForPoints(points);
  return tier ? TIERS.length - TIERS.findIndex((t) => t.id === tier.id) : 0;
}

interface Feedback {
  result: MatchResult | { kind: "timeout" };
  points: number;
}

const blockEvent = (e: SyntheticEvent) => e.preventDefault();

/** Ctrl+C / Ctrl+X / Ctrl+A+C: refuse the copy when the selection touches a question. */
function guardCopy(e: ClipboardEvent) {
  const selection = window.getSelection();
  if (!selection || selection.isCollapsed) return;
  const protectedNodes = document.querySelectorAll(".no-copy");
  for (const node of protectedNodes) {
    if (selection.containsNode(node, true)) {
      e.preventDefault();
      e.clipboardData.setData("text/plain", "");
      return;
    }
  }
}

function formatCountdown(ms: number): string {
  const s = Math.floor(ms / 1000);
  const pad = (n: number) => String(n).padStart(2, "0");
  const days = Math.floor(s / 86400);
  const clock = `${pad(Math.floor((s % 86400) / 3600))}:${pad(Math.floor((s % 3600) / 60))}:${pad(s % 60)}`;
  return days > 0 ? `${days}d ${clock}` : clock;
}

function readLocale(): Locale {
  try {
    const saved = localStorage.getItem(LOCALE_KEY);
    if (isLocale(saved)) return saved;
  } catch {}
  return detectLocale(typeof navigator === "undefined" ? [] : navigator.languages ?? [navigator.language]);
}

export default function Game() {
  const [locale, setLocale] = useState<Locale>("en");
  const [settings, setSettings] = useState<Settings>(DEFAULT_SETTINGS);
  const [panel, setPanel] = useState<PanelTab | null>(null);
  const [me, setMe] = useState<MeResponse | null>(null);
  const [accountNotice, setAccountNotice] = useState<string | null>(null);
  const [phase, setPhase] = useState<Phase>("loading");
  const [edition, setEdition] = useState(1);
  const [record, setRecord] = useState<EditionRecord>(emptyRecord(1));
  const [deadline, setDeadline] = useState(0);
  const [now, setNow] = useState(0);
  const [input, setInput] = useState("");
  const [hint, setHint] = useState<string | null>(null);
  // "Did you mean": shown once per question, the player confirms by submitting again.
  const [suggestion, setSuggestion] = useState<{ from: string; to: string } | null>(null);
  const [suggestionUsed, setSuggestionUsed] = useState(false);
  const [feedback, setFeedback] = useState<Feedback | null>(null);
  const [faultKey, setFaultKey] = useState(0);
  const [showHelp, setShowHelp] = useState(false);
  const [bootLines, setBootLines] = useState(0);
  const [shareState, setShareState] = useState<"idle" | "copied" | "fallback">("idle");
  const [imageNote, setImageNote] = useState<string | null>(null);
  const [stats, setStats] = useState<StatsState>({ kind: "loading" });
  const inputRef = useRef<HTMLInputElement>(null);

  const t = STRINGS[locale];
  const tierLabels = TIER_LABELS[locale];
  const [questions, setQuestions] = useState<Question[]>([]);
  /** Test run before launch (dev only): nothing goes to localStorage or the server. */
  const [testMode, setTestMode] = useState(false);
  const index = record.answers.length;
  const current = questions[index];
  const total = record.answers.reduce((s, a) => s + a.points, 0);

  // ---------- account ----------
  /** Loads the session; when signed in, links this device's anonymous results to the account. */
  const refreshMe = useCallback(async () => {
    try {
      const res = await fetch("/api/me", { cache: "no-store" });
      if (!res.ok) throw new Error();
      const data = (await res.json()) as MeResponse;
      if (data.user) {
        const claim = await fetch("/api/me/claim", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ playerId: playerId() }),
        });
        // Claimed results change the records: read them again.
        if (claim.ok && ((await claim.json()) as { claimed: number }).claimed > 0) {
          const again = await fetch("/api/me", { cache: "no-store" });
          if (again.ok) return setMe((await again.json()) as MeResponse);
        }
      }
      setMe(data);
    } catch {
      setMe({ user: null, records: null, googleEnabled: false });
    }
  }, []);

  // ---------- startup ----------
  useEffect(() => {
    setLocale(readLocale());
    setSettings(loadSettings());
    installAudioUnlock();
    refreshMe();
    // Back from Google sign-in: /?account=signed_in | google_failed | google_unavailable
    const params = new URLSearchParams(window.location.search);
    const status = params.get("account");
    if (status) {
      setPanel("account");
      if (status !== "signed_in") setAccountNotice(status);
      window.history.replaceState(null, "", window.location.pathname);
    }
    setNow(Date.now());
    const ed = editionFor(new Date());
    if (ed < 1) setPhase("prelaunch");
    else loadEdition(ed, false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  /** Fetches the edition's questions from the server, then restores this device's progress. */
  const loadEdition = async (ed: number, test: boolean) => {
    setPhase("loading");
    let payload: EditionPayload;
    try {
      const res = await fetch(`/api/edition?n=${ed}`, { cache: "no-store" });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      payload = (await res.json()) as EditionPayload;
    } catch {
      setPhase("offline");
      return;
    }
    let rec = test ? emptyRecord(ed) : settlePending(loadRecord(ed));
    if (rec.answers.length >= payload.questions.length) rec = { ...rec, finished: true };
    // Older than yesterday: the server no longer takes results, so it is a practice game.
    if (!test && !rec.finished && ed < editionFor(new Date()) - 1) rec = { ...rec, archive: true };
    if (!test) saveRecord(rec);
    setQuestions(payload.questions);
    setEdition(ed);
    setTestMode(test);
    setRecord(rec);
    setStats({ kind: "loading" });
    setNow(Date.now());
    setPhase(rec.finished ? "results" : "boot");
  };

  const changeLocale = (l: Locale) => {
    setLocale(l);
    try {
      localStorage.setItem(LOCALE_KEY, l);
    } catch {}
  };

  useEffect(() => {
    document.documentElement.lang = locale;
  }, [locale]);

  const changeSettings = (next: Settings) => {
    setSettings(next);
    saveSettings(next);
  };

  useEffect(() => {
    document.documentElement.classList.toggle("less-motion", settings.lessMotion);
  }, [settings.lessMotion]);

  useEffect(() => {
    setSoundEnabled(settings.sound);
  }, [settings.sound]);

  // clock for timer and countdown
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), phase === "question" ? 100 : 1000);
    return () => clearInterval(id);
  }, [phase]);

  // BIOS lines appear one by one
  useEffect(() => {
    if (phase !== "boot") return;
    setBootLines(0);
    const id = setInterval(
      () =>
        setBootLines((n) => {
          if (n >= 6) return n;
          play("boot");
          return n + 1;
        }),
      280,
    );
    return () => clearInterval(id);
  }, [phase]);

  // ---------- game flow ----------
  const persist = useCallback(
    (rec: EditionRecord) => {
      setRecord(rec);
      if (!testMode) saveRecord(rec);
    },
    [testMode],
  );

  const startQuestion = useCallback(() => {
    const q = questions[record.answers.length];
    if (!q) return;
    persist({ ...record, pendingQuestionId: q.id });
    setInput("");
    setHint(null);
    setSuggestion(null);
    setSuggestionUsed(false);
    setFeedback(null);
    setDeadline(Date.now() + SECONDS_PER_QUESTION * 1000);
    setNow(Date.now());
    play("start");
    setPhase("question");
  }, [questions, record, persist]);

  const finishAnswer = useCallback(
    (result: Feedback["result"], typed: string) => {
      if (!current) return;
      const points = result.kind === "correct" ? pointsFor(current.answers.find((a) => a.id === result.answerId)?.rarity ?? 0) : 0;
      const answers = [
        ...record.answers,
        { questionId: current.id, input: typed, answerId: result.kind === "correct" ? result.answerId : null, points },
      ];
      persist({ ...record, answers, pendingQuestionId: null, finished: answers.length >= questions.length });
      setFeedback({ result, points });
      if (points === 0) {
        setFaultKey((k) => k + 1);
        play("fault");
      } else play("correct", tierLevel(points));
      setPhase("feedback");
    },
    [current, record, questions.length, persist],
  );

  const submit = () => {
    if (phase !== "question" || !current) return;
    const result = matchAnswer(input, current);
    // Blank or ambiguous input does not spend the question: the timer keeps running.
    if (result.kind === "empty") return;
    if (result.kind === "ambiguous") {
      setHint(t.ambiguous);
      play("invalid");
      return;
    }
    if (result.kind === "none" && !suggestionUsed && settings.corrections) {
      const id = suggestAnswer(input, current);
      const answer = id ? current.answers.find((a) => a.id === id) : undefined;
      if (answer) {
        const to = localized(answer.display, locale);
        setSuggestion({ from: input.trim(), to });
        setSuggestionUsed(true);
        play("suggest");
        setInput(to);
        inputRef.current?.focus();
        return;
      }
    }
    setSuggestion(null);
    // A wrong answer does not end the round: say so, clear the field and let the clock run.
    // The question is lost only when time runs out (it then counts as blank).
    if (result.kind === "none" || result.kind === "rejected") {
      setHint(t.invalidAnswer);
      play("invalid");
      setInput("");
      inputRef.current?.focus();
      return;
    }
    finishAnswer(result, input);
  };

  const next = useCallback(() => {
    if (record.answers.length >= questions.length) {
      play("results");
      setPhase("results");
    } else startQuestion();
  }, [record.answers.length, questions.length, startQuestion]);

  // timeout
  const remaining = Math.max(0, deadline - now);
  useEffect(() => {
    if (phase === "question" && now >= deadline) finishAnswer({ kind: "timeout" }, "");
  }, [phase, now, deadline, finishAnswer, input]);

  useEffect(() => {
    if (phase === "question") inputRef.current?.focus();
  }, [phase, index]);

  // Countdown bleep in the last 5 seconds.
  const secondsLeft = Math.ceil(remaining / 1000);
  useEffect(() => {
    if (phase === "question" && secondsLeft > 0 && secondsLeft <= 5) play("tick");
  }, [phase, secondsLeft]);

  // ENTER drives boot and "next"
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Enter" || e.repeat || panel) return;
      if (phase === "boot") startQuestion();
      else if (phase === "feedback") next();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [phase, startQuestion, next, panel]);

  // ---------- results server ----------
  // Sends the finished day once (the server scores it from the answer ids), then shows the
  // real distribution. Already sent: just fetch it.
  useEffect(() => {
    if (phase !== "results" || !record.finished) return;
    if (testMode) {
      setStats({ kind: "test" });
      return;
    }
    // Closed edition (practice, or a result never sent in time): compare, don't send.
    const closed = record.archive || record.edition < editionFor(new Date()) - 1;
    let cancelled = false;
    const load = async () => {
      try {
        let res: Response;
        if (record.submitted || closed) {
          res = await fetch(`/api/results?edition=${record.edition}`, { cache: "no-store" });
        } else {
          const body: ResultSubmission = {
            edition: record.edition,
            playerId: playerId(),
            answers: record.answers.map((a) => a.answerId),
          };
          res = await fetch("/api/results", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(body),
          });
          if (res.ok && !cancelled) persist({ ...record, submitted: true });
        }
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const data = (await res.json()) as EditionStats;
        if (!cancelled) setStats({ kind: "ok", stats: data });
      } catch {
        if (!cancelled) setStats({ kind: "error" });
      }
    };
    load();
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [phase, record.finished, record.edition, testMode]);

  // ---------- share ----------
  const fullShareText = () =>
    shareText(
      edition,
      record.answers.map((a) => a.points),
      (id) => tierLabels[id as keyof typeof tierLabels] ?? id,
      typeof window === "undefined" ? undefined : window.location.origin,
    );

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(fullShareText());
      setShareState("copied");
    } catch {
      setShareState("fallback");
    }
  };

  const resultImage = async (): Promise<File> => {
    const blob = await renderShareImage({
      edition,
      points: record.answers.map((a) => a.points),
      tierLabels,
      pageFault: t.pageFault,
      footer: window.location.host || GAME_NAME,
    });
    return new File([blob], `comptrivia-${edition}.png`, { type: "image/png" });
  };

  const isAbort = (e: unknown) => e instanceof DOMException && e.name === "AbortError";

  /** System share sheet (phones: Instagram, WhatsApp, ...). Desktop without it: copy. */
  const shareNative = async () => {
    if (!navigator.share) return copy();
    try {
      const file = await resultImage();
      const withImage = { files: [file], text: fullShareText() };
      await navigator.share(navigator.canShare?.(withImage) ? withImage : { text: fullShareText() });
    } catch (e) {
      if (!isAbort(e)) copy();
    }
  };

  /** Instagram has no web share link: share the image file, or save it to post as a story. */
  const shareInstagram = async () => {
    setImageNote(null);
    try {
      const file = await resultImage();
      if (navigator.canShare?.({ files: [file] })) {
        await navigator.share({ files: [file] });
        return;
      }
      const href = URL.createObjectURL(file);
      const a = document.createElement("a");
      a.href = href;
      a.download = file.name;
      a.click();
      setTimeout(() => URL.revokeObjectURL(href), 1000);
      setImageNote(t.imageSaved);
    } catch (e) {
      if (!isAbort(e)) setImageNote(t.imageFailed);
    }
  };

  const LINK_TARGETS: { id: ShareTarget; label: string }[] = [
    { id: "whatsapp", label: "WhatsApp" },
    { id: "x", label: "X" },
    { id: "telegram", label: "Telegram" },
  ];

  // ---------- render ----------
  const finalTier = tierForTotal(total);
  // `now` is 0 until the page has loaded, so the server render and the first browser render
  // agree (no hydration mismatch when the player's clock differs from the server's).
  const todayEdition = now ? editionFor(new Date(now)) : 0;
  const isPractice = !testMode && record.archive === true;
  const openArchive = () => {
    setPanel(null);
    setPhase("archive");
  };
  const currentStreak = phase === "loading" ? 0 : streak(edition);

  return (
    <div className="monitor">
      <div className="screen">
        <div className="scanlines" aria-hidden />
        <header className="topbar">
          <span className="logo">
            Comp<span className="logo-accent">Trivia</span>
          </span>
          <span className="meta">
            {phase === "prelaunch"
              ? t.prelaunchShort
              : `${t.edition} #${edition}${testMode ? " (test)" : isPractice ? ` (${t.archiveTag})` : ""} · ${t.streak} ${currentStreak}`}
          </span>
          <span className="top-actions">
            {todayEdition >= 2 && phase !== "prelaunch" && phase !== "question" && (
              <button className="top-btn" onClick={openArchive} title={t.archiveTitle}>
                {t.archive}
              </button>
            )}
            <button className="top-btn account-btn" onClick={() => setPanel("account")}>
              {me?.user ? (
                <>
                  <PixelIcon badge={badgeFor(me.records?.xp ?? 0)} size={14} />
                  <span>@{me.user.username}</span>
                </>
              ) : (
                <span>{PANEL_STRINGS[locale].signIn}</span>
              )}
            </button>
            <button
              className="top-btn gear"
              onClick={() => setPanel("settings")}
              aria-label={PANEL_STRINGS[locale].openSettings}
              title={PANEL_STRINGS[locale].openSettings}
            >
              <svg width="16" height="16" viewBox="0 0 8 8" shapeRendering="crispEdges" aria-hidden>
                <path d="M3 0h2v1h1v1h1v1h1v2H7v1H6v1H5v1H3V7H2V6H1V5H0V3h1V2h1V1h1zM3 3v2h2V3z" fill="currentColor" fillRule="evenodd" />
              </svg>
            </button>
          </span>
        </header>

        <main className="layout">
          <section className="terminal" aria-live="polite" onCopy={guardCopy} onCut={guardCopy}>
            {phase === "prelaunch" && (
              <div className="boot prelaunch">
                <p className="boot-title">{t.bootBios}</p>
                <p>{t.prelaunchTitle}</p>
                <p className="launch-count">{formatCountdown(msUntilLaunch(new Date(now || Date.now())))}</p>
                <p className="help">{t.prelaunchText}</p>
                {TEST_MODE && (
                  <button className="btn" onClick={() => loadEdition(1, true)}>
                    ▶ {t.testEdition}
                  </button>
                )}
              </div>
            )}

            {phase === "offline" && (
              <div className="boot">
                <p className="fault">{t.serverDown}</p>
                <button className="btn" onClick={() => loadEdition(editionFor(new Date()), false)}>
                  ↻ {t.retry}
                </button>
              </div>
            )}

            {testMode && phase !== "prelaunch" && <p className="test-banner">{t.testBanner}</p>}
            {isPractice && phase !== "archive" && <p className="test-banner">{t.archivePractice}</p>}

            {phase === "archive" && (
              <ArchiveList
                today={todayEdition}
                locale={locale}
                onPlay={(n) => {
                  play("click");
                  loadEdition(n, false);
                }}
                onBack={() => loadEdition(todayEdition, false)}
              />
            )}

            {phase === "boot" && (
              <div className="boot">
                {[
                  t.bootBios,
                  `${t.bootMemory}: ${Math.min(640, bootLines * 128)}K OK`,
                  "CPU: L1 ......... OK",
                  "CPU: L2 ......... OK",
                  `${t.bootEdition} #${edition} ... OK`,
                  t.bootQuestions,
                ]
                  .slice(0, bootLines)
                  .map((line, i) => (
                    <p key={i} className={i === 0 ? "boot-title" : undefined}>
                      {line}
                    </p>
                  ))}
                {bootLines >= 6 && (
                  <>
                    <button className="btn primary" onClick={startQuestion}>
                      ▶ {t.bootButton} <kbd>ENTER</kbd>
                    </button>
                    <p className="blink">{t.bootPress}_</p>
                    <button className="link" onClick={() => setShowHelp((v) => !v)}>
                      {showHelp ? "▼" : "▶"} {t.howTo}
                    </button>
                    {showHelp && <p className="help">{t.howToText}</p>}
                  </>
                )}
              </div>
            )}

            {phase === "question" && current && (
              <div className="round">
                <p className="round-head">
                  {t.question} {index + 1}/{questions.length}
                  <span className="cat">[{current.category}]</span>
                </p>
                <h2 className="prompt no-copy" onContextMenu={blockEvent} onDragStart={blockEvent}>&gt; {localized(current.prompt, locale)}</h2>
              </div>
            )}

            {phase === "feedback" && feedback && questions[index - 1] && (
              <div className="round">
                <p className="round-head">
                  {t.question} {index}/{questions.length}
                  <span className="cat">[{questions[index - 1]!.category}]</span>
                </p>
                <h2 className="prompt no-copy" onContextMenu={blockEvent} onDragStart={blockEvent}>&gt; {localized(questions[index - 1]!.prompt, locale)}</h2>
                <FeedbackView feedback={feedback} question={questions[index - 1]!} locale={locale} />
                <button className="btn primary" onClick={next} autoFocus>
                  {index >= questions.length ? t.results : t.next} <kbd>ENTER</kbd>
                </button>
              </div>
            )}

            {phase === "question" && current && (
              <form
                className="answer"
                onSubmit={(e) => {
                  e.preventDefault();
                  submit();
                }}
              >
                <div className="timer" aria-label={`${Math.ceil(remaining / 1000)}s`}>
                  {Array.from({ length: SECONDS_PER_QUESTION }, (_, i) => (
                    <span key={i} className={i < Math.ceil(remaining / 1000) ? (remaining < 6000 ? "tick low" : "tick") : "tick off"} />
                  ))}
                  <span className="secs">{Math.ceil(remaining / 1000)}s</span>
                </div>
                <label className="prompt-line">
                  <span aria-hidden>$</span>
                  <input
                    ref={inputRef}
                    value={input}
                    onChange={(e) => {
                      setInput(e.target.value);
                      setHint(null);
                      setSuggestion(null);
                    }}
                    placeholder={t.typeAnswer}
                    autoComplete="off"
                    autoCorrect="off"
                    autoCapitalize="off"
                    spellCheck={false}
                    maxLength={80}
                    aria-label={t.typeAnswer}
                  />
                  <button className="btn" type="submit">
                    {t.submit}
                  </button>
                </label>
                {hint && <p className="hint">{hint}</p>}
                {suggestion && (
                  <div className="suggest" role="status">
                    <p className="suggest-line">
                      <span className="suggest-from">“{suggestion.from}”</span>
                      <span className="suggest-arrow" aria-hidden>
                        {" "}→{" "}
                      </span>
                      <span className="suggest-to">“{suggestion.to}”</span>
                    </p>
                    <p className="suggest-help">{t.suggestConfirm}</p>
                  </div>
                )}
              </form>
            )}

            {phase === "results" && (
              <div className="results">
                <h2 className="results-title">&gt; {t.results}</h2>
                <p className="final">
                  {t.finalLevel}{" "}
                  <strong style={{ color: finalTier?.color ?? "#ff4d6a" }}>
                    {finalTier ? tierLabels[finalTier.id] : t.pageFault}
                  </strong>
                </p>
                <p className="total">
                  {t.total}: {total}/{MAX_POINTS * questions.length}
                </p>
                <div className="share-row">
                  <button className="btn primary" onClick={shareNative}>
                    {t.share}
                  </button>
                  <button className="btn" onClick={copy}>
                    {shareState === "copied" ? t.copied : t.copyText}
                  </button>
                </div>
                <div className="share-row">
                  <button className="btn social" onClick={shareInstagram}>
                    Instagram
                  </button>
                  {LINK_TARGETS.map(({ id, label }) => (
                    <a
                      key={id}
                      className="btn social"
                      href={shareLink(id, fullShareText(), typeof window === "undefined" ? undefined : window.location.origin)}
                      target="_blank"
                      rel="noopener noreferrer"
                    >
                      {label}
                    </a>
                  ))}
                </div>
                {imageNote && <p className="hint">{imageNote}</p>}
                {shareState === "fallback" && (
                  <label className="fallback">
                    {t.copyFallback}
                    <textarea
                      readOnly
                      rows={3}
                      value={fullShareText()}
                      onFocus={(e) => e.currentTarget.select()}
                    />
                  </label>
                )}
                <p className="countdown">
                  {t.nextIn} {formatCountdown(msUntilNextEdition(new Date(now || Date.now())))}
                </p>
                <div className="share-row">
                  {edition !== todayEdition && (
                    <button className="btn" onClick={() => loadEdition(todayEdition, false)}>
                      ◀ {t.backToday}
                    </button>
                  )}
                  {todayEdition >= 2 && !testMode && (
                    <button className="btn" onClick={openArchive}>
                      {t.playPrevious}
                    </button>
                  )}
                </div>
                <ResultsStats questions={questions} answers={record.answers} locale={locale} stats={stats} />
              </div>
            )}
          </section>

          <aside className="scene" aria-label={t.depth}>
            <DepthScene total={total} faultKey={faultKey} labels={tierLabels} surfaceLabel={t.surface} lessMotion={settings.lessMotion} />
          </aside>
        </main>
        {panel && (
          <Panel
            tab={panel}
            onTab={setPanel}
            onClose={() => {
              setPanel(null);
              setAccountNotice(null);
            }}
            locale={locale}
            onLocale={changeLocale}
            settings={settings}
            onSettings={changeSettings}
            me={me}
            refreshMe={refreshMe}
            notice={accountNotice ? PANEL_STRINGS[locale][`err_${accountNotice}` as "err_generic"] ?? null : null}
          />
        )}
      </div>
      <div className="bezel-bottom">
        <span className="plate">{GAME_NAME}</span>
        <span className="power" aria-hidden />
      </div>
    </div>
  );
}

/** Previous editions, newest first, with this device's result for each. */
function ArchiveList({ today, locale, onPlay, onBack }: { today: number; locale: Locale; onPlay: (n: number) => void; onBack: () => void }) {
  const t = STRINGS[locale];
  const rows = useMemo(() => {
    const out: { n: number; date: string; record: EditionRecord }[] = [];
    for (let n = today - 1; n >= 1; n--) out.push({ n, date: editionDate(n), record: loadRecord(n) });
    return out;
  }, [today]);

  return (
    <div className="archive">
      <h2 className="results-title">&gt; {t.archiveTitle}</h2>
      <p className="help">{t.archiveIntro}</p>
      <button className="btn" onClick={onBack}>
        ◀ {t.backToday}
      </button>
      {rows.length === 0 ? (
        <p className="help">{t.archiveEmpty}</p>
      ) : (
        <ul className="archive-list">
          {rows.map(({ n, date, record }) => {
            const score = record.answers.reduce((sum, a) => sum + a.points, 0);
            const tier = tierForTotal(score);
            const action = record.finished ? t.archiveSee : record.answers.length > 0 ? t.archiveContinue : t.archivePlay;
            return (
              <li key={n} className={n === today - 1 ? "archive-row live" : "archive-row"}>
                <span className="archive-n">#{n}</span>
                <span className="archive-date">
                  {new Date(`${date}T12:00:00Z`).toLocaleDateString(locale, { day: "2-digit", month: "short", year: "numeric", timeZone: "UTC" })}
                  {n === today - 1 && <small className="archive-live"> · {t.archiveYesterday}</small>}
                </span>
                <span className="archive-score">
                  {record.finished ? (
                    <>
                      <strong style={{ color: tier?.color }}>{score}</strong>/{MAX_POINTS * 7}
                      {record.archive && <small> · {t.archiveTag}</small>}
                    </>
                  ) : (
                    ""
                  )}
                </span>
                <button className={record.finished ? "btn" : "btn primary"} onClick={() => onPlay(n)}>
                  {action}
                </button>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}

function FeedbackView({ feedback, question, locale }: { feedback: Feedback; question: Question; locale: Locale }) {
  const t = STRINGS[locale];
  const { result, points } = feedback;
  const tier = tierForPoints(points);
  const matched = result.kind === "correct" ? question.answers.find((a) => a.id === result.answerId) : undefined;
  const reason =
    result.kind === "timeout" ? t.timeout : result.kind === "rejected" ? t.rejected : result.kind === "none" ? t.notAccepted : "";

  return (
    <div className="feedback">
      {matched && tier ? (
        <p className="ok">
          ✔ {t.correct}: <strong>{localized(matched.display, locale)}</strong> · {points} {t.points} ·{" "}
          <span style={{ color: tier.color }}>{TIER_LABELS[locale][tier.id]}</span>
        </p>
      ) : (
        <p className="fault">
          <strong className="glitch">{t.pageFault}</strong> {reason}
        </p>
      )}
    </div>
  );
}
