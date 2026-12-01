"use client";

import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import { BADGES, badgeFor, CREATOR_BADGE, nextBadge, type Badge, type FriendsResponse, type MeResponse } from "@/lib/account";
import { errorText, PANEL_STRINGS } from "@/lib/i18nPanel";
import { LOCALE_NAMES } from "@/lib/i18n";
import type { Settings } from "@/lib/settings";
import { LOCALES, type Locale } from "@/lib/types";

export type PanelTab = "settings" | "account" | "friends" | "badges" | "feedback";

interface Props {
  tab: PanelTab;
  onTab: (tab: PanelTab) => void;
  onClose: () => void;
  locale: Locale;
  onLocale: (l: Locale) => void;
  settings: Settings;
  onSettings: (s: Settings) => void;
  me: MeResponse | null;
  /** Re-fetch /api/me (after login, logout...). */
  refreshMe: () => Promise<void>;
  /** Message to show on the account tab (e.g. Google sign-in failed). */
  notice: string | null;
}

async function api<T>(url: string, method = "GET", body?: unknown): Promise<{ ok: true; data: T } | { ok: false; error: string }> {
  try {
    const res = await fetch(url, {
      method,
      headers: body === undefined ? undefined : { "Content-Type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
      cache: "no-store",
    });
    const data = (await res.json().catch(() => ({}))) as T & { error?: string };
    return res.ok ? { ok: true, data } : { ok: false, error: data.error ?? "generic" };
  } catch {
    return { ok: false, error: "generic" };
  }
}

export function PixelIcon({ badge, size = 32, dim = false }: { badge: Badge; size?: number; dim?: boolean }) {
  return (
    <svg width={size} height={size} viewBox="0 0 8 8" shapeRendering="crispEdges" aria-hidden className="pixel-icon">
      {badge.icon.flatMap((row, y) =>
        [...row].map((c, x) => (c === "#" ? <rect key={`${x}-${y}`} x={x} y={y} width={1} height={1} fill={dim ? "#2a3a44" : badge.color} /> : null)),
      )}
    </svg>
  );
}

export default function Panel(props: Props) {
  const { tab, onTab, onClose, locale } = props;
  const s = PANEL_STRINGS[locale];
  const dialogRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    dialogRef.current?.focus();
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  const tabs: { id: PanelTab; label: string }[] = [
    { id: "settings", label: s.tabSettings },
    { id: "account", label: s.tabAccount },
    { id: "friends", label: s.tabFriends },
    { id: "badges", label: s.tabBadges },
    { id: "feedback", label: s.tabFeedback },
  ];

  return (
    <div className="panel-backdrop" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="panel" role="dialog" aria-modal="true" aria-label={s.openSettings} tabIndex={-1} ref={dialogRef}>
        <div className="panel-head">
          <div className="panel-tabs" role="tablist">
            {tabs.map((t) => (
              <button key={t.id} role="tab" aria-selected={tab === t.id} className={tab === t.id ? "ptab on" : "ptab"} onClick={() => onTab(t.id)}>
                {t.label}
              </button>
            ))}
          </div>
          <button className="panel-close" onClick={onClose} aria-label={s.close}>
            ✕
          </button>
        </div>
        <div className="panel-body">
          {tab === "settings" && <SettingsTab {...props} />}
          {tab === "account" && <AccountTab {...props} />}
          {tab === "friends" && <FriendsTab {...props} />}
          {tab === "badges" && <BadgesTab {...props} />}
          {tab === "feedback" && <FeedbackTab {...props} />}
        </div>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------- settings

function Toggle({ label, help, checked, onChange }: { label: string; help: string; checked: boolean; onChange: (v: boolean) => void }) {
  return (
    <label className="toggle">
      <input type="checkbox" checked={checked} onChange={(e) => onChange(e.target.checked)} />
      <span className="toggle-box" aria-hidden>
        {checked ? "■" : ""}
      </span>
      <span className="toggle-text">
        <strong>{label}</strong>
        <span>{help}</span>
      </span>
    </label>
  );
}

function SettingsTab({ locale, onLocale, settings, onSettings, me, onTab }: Props) {
  const s = PANEL_STRINGS[locale];
  return (
    <div className="panel-section">
      <Toggle label={s.lessMotion} help={s.lessMotionHelp} checked={settings.lessMotion} onChange={(v) => onSettings({ ...settings, lessMotion: v })} />
      <Toggle label={s.corrections} help={s.correctionsHelp} checked={settings.corrections} onChange={(v) => onSettings({ ...settings, corrections: v })} />
      <Toggle label={s.sound} help={s.soundHelp} checked={settings.sound} onChange={(v) => onSettings({ ...settings, sound: v })} />
      <div className="setting-row">
        <strong>{s.language}</strong>
        <span className="langs">
          {LOCALES.map((l) => (
            <button key={l} className={l === locale ? "lang on" : "lang"} onClick={() => onLocale(l)}>
              {LOCALE_NAMES[l]}
            </button>
          ))}
        </span>
      </div>
      {!me?.user && (
        <div className="setting-cta">
          <p>{s.accountPitch}</p>
          <button className="btn primary" onClick={() => onTab("account")}>
            {s.createAccount}
          </button>
        </div>
      )}
    </div>
  );
}

// ---------------------------------------------------------------- account

function AccountTab({ locale, me, refreshMe, notice }: Props) {
  const s = PANEL_STRINGS[locale];
  const [mode, setMode] = useState<"login" | "register">("register");
  const [editName, setEditName] = useState(false);
  const [username, setUsername] = useState("");
  const [displayName, setDisplayName] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  if (!me) return <p className="panel-note">{s.loading}</p>;

  if (me.user && me.records) {
    const r = me.records;
    const badge = badgeFor(r.xp);
    return (
      <div className="panel-section">
        <div className="profile">
          <PixelIcon badge={me.user.creator ? CREATOR_BADGE : badge} size={48} />
          <div>
            <p className="profile-name">{me.user.displayName}</p>
            <p className="profile-user">@{me.user.username}</p>
            {me.user.creator && (
              <p className="profile-badge creator-tag" style={{ color: CREATOR_BADGE.color }}>
                ★ {CREATOR_BADGE.label[locale]}
              </p>
            )}
            <p className="profile-badge" style={{ color: badge.color }}>
              {badge.label[locale]}
            </p>
          </div>
        </div>
        <button className={editName ? "btn edit-name on" : "btn edit-name"} onClick={() => setEditName((v) => !v)} aria-expanded={editName}>
          {editName ? s.unCancel : s.unEdit}
        </button>
        {editName && <UsernameForm locale={locale} refreshMe={refreshMe} />}
        <h3 className="stats-title">{s.records}</h3>
        <dl className="records">
          <div>
            <dt>{s.currentStreak}</dt>
            <dd>
              {r.currentStreak} <small>{s.days}</small>
            </dd>
          </div>
          <div>
            <dt>{s.bestStreak}</dt>
            <dd>
              {r.bestStreak} <small>{s.days}</small>
            </dd>
          </div>
          <div>
            <dt>{s.bestResult}</dt>
            <dd>
              {r.bestTotal}
              <small>/700{r.bestEdition ? ` · ${s.edition} #${r.bestEdition}` : ""}</small>
            </dd>
          </div>
          <div>
            <dt>{s.played}</dt>
            <dd>{r.played}</dd>
          </div>
          <div>
            <dt>{s.accountScore}</dt>
            <dd>{r.xp.toLocaleString(locale)}</dd>
          </div>
        </dl>
        <button
          className="btn"
          onClick={async () => {
            await api("/api/auth/logout", "POST", {});
            await refreshMe();
          }}
        >
          {s.logout}
        </button>
      </div>
    );
  }

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    const res =
      mode === "login"
        ? await api("/api/auth/login", "POST", { username, password })
        : await api("/api/auth/register", "POST", { username, password, displayName });
    setBusy(false);
    if (!res.ok) return setError(errorText(s, res.error));
    setPassword("");
    await refreshMe();
  };

  return (
    <div className="panel-section">
      {notice && <p className="hint">{notice}</p>}
      {me.googleEnabled ? (
        <a className="btn google" href="/api/auth/google">
          <span className="g-mark" aria-hidden>
            G
          </span>{" "}
          {s.google}
        </a>
      ) : (
        <p className="panel-note">{s.googleOff}</p>
      )}
      <p className="or">— {s.or} —</p>
      <div className="mode-switch">
        <button className={mode === "register" ? "ptab on" : "ptab"} onClick={() => setMode("register")}>
          {s.register}
        </button>
        <button className={mode === "login" ? "ptab on" : "ptab"} onClick={() => setMode("login")}>
          {s.login}
        </button>
      </div>
      <form className="auth-form" onSubmit={submit}>
        <label>
          {s.username}
          <input
            value={username}
            onChange={(e) => setUsername(e.target.value.toLowerCase())}
            autoComplete="username"
            maxLength={20}
            required
            pattern="[a-z0-9_]{3,20}"
            title={s.usernameHelp}
          />
          {mode === "register" && <small>{s.usernameHelp}</small>}
        </label>
        {mode === "register" && (
          <label>
            {s.displayName}
            <input value={displayName} onChange={(e) => setDisplayName(e.target.value)} maxLength={40} autoComplete="nickname" />
          </label>
        )}
        <label>
          {s.password}
          <input
            type="password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            autoComplete={mode === "login" ? "current-password" : "new-password"}
            minLength={mode === "register" ? 8 : undefined}
            required
          />
          {mode === "register" && <small>{s.passwordHelp}</small>}
        </label>
        {error && <p className="form-error">{error}</p>}
        <button className="btn primary" type="submit" disabled={busy}>
          {mode === "login" ? s.submitLogin : s.submitRegister}
        </button>
      </form>
    </div>
  );
}

// ---------------------------------------------------------------- friends

function FriendsTab({ locale, me, onTab }: Props) {
  const s = PANEL_STRINGS[locale];
  const [data, setData] = useState<FriendsResponse | null>(null);
  const [failed, setFailed] = useState(false);
  const [name, setName] = useState("");
  const [msg, setMsg] = useState<string | null>(null);
  const signedIn = !!me?.user;

  const load = useCallback(async () => {
    const res = await api<FriendsResponse>("/api/friends");
    if (res.ok) {
      setData(res.data);
      setFailed(false);
    } else setFailed(true);
  }, []);

  useEffect(() => {
    if (signedIn) load();
  }, [signedIn, load]);

  if (!me) return <p className="panel-note">{s.loading}</p>;
  if (!signedIn) {
    return (
      <div className="panel-section">
        <p className="panel-note">{s.needAccount}</p>
        <button className="btn primary" onClick={() => onTab("account")}>
          {s.signIn}
        </button>
      </div>
    );
  }

  const add = async (e: FormEvent) => {
    e.preventDefault();
    setMsg(null);
    const res = await api<{ result: string }>("/api/friends", "POST", { username: name });
    if (!res.ok) return setMsg(errorText(s, res.error));
    setMsg(res.data.result === "accepted" ? s.friendAccepted : res.data.result === "already" ? s.friendAlready : s.friendRequested);
    setName("");
    load();
  };
  const act = async (url: string, method: string, body: unknown) => {
    await api(url, method, body);
    load();
  };

  return (
    <div className="panel-section">
      <form className="add-friend" onSubmit={add}>
        <label>
          {s.addFriend}
          <span className="add-row">
            <span aria-hidden>@</span>
            <input value={name} onChange={(e) => setName(e.target.value.toLowerCase())} maxLength={20} pattern="[a-z0-9_]{3,20}" required />
            <button className="btn" type="submit">
              {s.add}
            </button>
          </span>
        </label>
        {msg && <p className="hint">{msg}</p>}
      </form>

      {failed && <p className="panel-note">{s.offline}</p>}
      {!data && !failed && <p className="panel-note">{s.loading}</p>}

      {data && data.incoming.length > 0 && (
        <>
          <h3 className="stats-title">{s.incoming}</h3>
          <ul className="people">
            {data.incoming.map((p) => (
              <li key={p.id}>
                <span>
                  {p.displayName} <small>@{p.username}</small>
                </span>
                <span>
                  <button className="btn small" onClick={() => act("/api/friends/respond", "POST", { userId: p.id, accept: true })}>
                    {s.accept}
                  </button>
                  <button className="btn small ghost" onClick={() => act("/api/friends/respond", "POST", { userId: p.id, accept: false })}>
                    {s.decline}
                  </button>
                </span>
              </li>
            ))}
          </ul>
        </>
      )}

      {data && (
        <>
          <h3 className="stats-title">{s.leaderboard}</h3>
          {data.leaderboard.length <= 1 && (
            <p className="panel-note">
              {s.noFriends}
              <strong>@{me.user!.username}</strong>
            </p>
          )}
          <table className="board">
            <thead>
              <tr>
                <th>#</th>
                <th />
                <th>{s.today}</th>
                <th>{s.best}</th>
                <th>{s.streak}</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {data.leaderboard.map((f, i) => {
                const badge = badgeFor(f.xp);
                return (
                  <tr key={f.id} className={f.isMe ? "me" : undefined}>
                    <td>{f.today === null ? "" : i + 1}</td>
                    <td className="board-name">
                      <PixelIcon badge={f.creator ? CREATOR_BADGE : badge} size={16} />
                      <span>
                        {f.displayName}
                        {f.creator && (
                          <small className="creator-tag" style={{ color: CREATOR_BADGE.color }} title={CREATOR_BADGE.label[locale]}>
                            {" "}★
                          </small>
                        )}
                        {f.isMe && <small> ({s.you})</small>}
                        <small className="board-user">@{f.username}</small>
                      </span>
                    </td>
                    <td className="num">{f.today ?? s.notPlayed}</td>
                    <td className="num">{f.bestTotal}</td>
                    <td className="num">{f.currentStreak}</td>
                    <td>
                      {!f.isMe && (
                        <button className="link-btn" onClick={() => act("/api/friends", "DELETE", { userId: f.id })} title={s.remove}>
                          ✕
                        </button>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </>
      )}

      {data && data.outgoing.length > 0 && (
        <>
          <h3 className="stats-title">{s.outgoing}</h3>
          <ul className="people">
            {data.outgoing.map((p) => (
              <li key={p.id}>
                <span>
                  {p.displayName} <small>@{p.username}</small>
                </span>
                <button className="btn small ghost" onClick={() => act("/api/friends", "DELETE", { userId: p.id })}>
                  {s.cancel}
                </button>
              </li>
            ))}
          </ul>
        </>
      )}
    </div>
  );
}

// ---------------------------------------------------------------- username

function UsernameForm({ locale, refreshMe }: Pick<Props, "locale" | "refreshMe">) {
  const s = PANEL_STRINGS[locale];
  const [value, setValue] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const save = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    setSaved(null);
    setBusy(true);
    const res = await api<{ user: { username: string } }>("/api/me/username", "POST", { username: value });
    setBusy(false);
    if (!res.ok) return setError(errorText(s, res.error));
    setSaved(res.data.user.username);
    setValue("");
    await refreshMe();
  };

  return (
    <form className="auth-form username-form" onSubmit={save}>
      <label>
        {s.unNew}
        <input
          value={value}
          onChange={(e) => setValue(e.target.value.toLowerCase())}
          autoComplete="off"
          spellCheck={false}
          autoFocus
          required
          minLength={3}
          maxLength={20}
          pattern="[a-z0-9_]{3,20}"
          title={s.usernameHelp}
        />
        <small>{s.usernameHelp}</small>
      </label>
      <ul className="un-rules">
        <li>{s.unRuleOffensive}</li>
        <li>{s.unRuleReserved}</li>
        <li>{s.unRuleCooldown}</li>
      </ul>
      {error && <p className="form-error">{error}</p>}
      {saved && <p className="ok">✔ {s.unSaved.replace("{name}", saved)}</p>}
      <button className="btn primary" type="submit" disabled={busy}>
        {s.unSave}
      </button>
    </form>
  );
}

// ---------------------------------------------------------------- suggestions

const FEEDBACK_KINDS = ["idea", "bug", "question", "other"] as const;

function FeedbackTab({ locale, me }: Props) {
  const s = PANEL_STRINGS[locale];
  const [kind, setKind] = useState<(typeof FEEDBACK_KINDS)[number]>("idea");
  const [message, setMessage] = useState("");
  const [state, setState] = useState<"idle" | "sending" | "sent">("idle");
  const [error, setError] = useState<string | null>(null);
  const [anonymous, setAnonymous] = useState(false);
  const labels = { idea: s.fbIdea, bug: s.fbBug, question: s.fbQuestion, other: s.fbOther };

  const send = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    if (message.trim().length < 10) return setError(s.fbTooShort);
    setState("sending");
    const res = await api<{ ok: boolean }>("/api/feedback", "POST", { category: kind, message, locale, anonymous });
    if (!res.ok) {
      setState("idle");
      return setError(res.error === "too_short" ? s.fbTooShort : errorText(s, res.error));
    }
    setMessage("");
    setState("sent");
  };

  if (state === "sent") {
    return (
      <div className="panel-section">
        <p className="ok">✔ {s.fbThanks}</p>
        <button className="btn" onClick={() => setState("idle")}>
          {s.fbAnother}
        </button>
      </div>
    );
  }

  return (
    <form className="panel-section auth-form" onSubmit={send}>
      <p className="panel-note">{s.fbIntro}</p>
      <div className="mode-switch" role="radiogroup" aria-label={s.fbKind}>
        {FEEDBACK_KINDS.map((k) => (
          <button type="button" key={k} role="radio" aria-checked={kind === k} className={kind === k ? "ptab on" : "ptab"} onClick={() => setKind(k)}>
            {labels[k]}
          </button>
        ))}
      </div>
      <label>
        {s.fbMessage}
        <textarea
          className="fb-text"
          value={message}
          onChange={(e) => setMessage(e.target.value)}
          maxLength={2000}
          rows={6}
          required
          placeholder={kind === "bug" ? s.fbBugHint : s.fbIdeaHint}
        />
        <small>
          {message.length}/2000 · {me?.user && !anonymous ? `${s.fbAs} @${me.user.username}` : s.fbAnonymous}
        </small>
      </label>
      {me?.user && <Toggle label={s.fbAnonToggle} help={s.fbAnonHelp} checked={anonymous} onChange={setAnonymous} />}
      {error && <p className="form-error">{error}</p>}
      <button className="btn primary" type="submit" disabled={state === "sending"}>
        {s.fbSend}
      </button>
    </form>
  );
}

// ---------------------------------------------------------------- badges

function BadgesTab({ locale, me, onTab }: Props) {
  const s = PANEL_STRINGS[locale];
  const xp = me?.records?.xp ?? 0;
  const current = badgeFor(xp);
  const next = nextBadge(xp);
  const progress = next ? (xp - current.min) / (next.min - current.min) : 1;

  return (
    <div className="panel-section">
      <p className="panel-note">{s.badgesIntro}</p>
      {me?.user ? (
        <div className="badge-progress">
          <span>
            {s.accountScore}: <strong>{xp.toLocaleString(locale)}</strong>
          </span>
          <div className="bar" aria-hidden>
            <div style={{ width: `${Math.round(progress * 100)}%`, background: next?.color ?? current.color }} />
          </div>
          <small>
            {next
              ? s.nextBadge.replace("{name}", next.label[locale]).replace("{n}", (next.min - xp).toLocaleString(locale))
              : s.maxBadge}
          </small>
        </div>
      ) : (
        <button className="btn primary" onClick={() => onTab("account")}>
          {s.signIn}
        </button>
      )}
      <ul className="badges">
        {me?.user?.creator && (
          <li className="unlocked creator">
            <PixelIcon badge={CREATOR_BADGE} size={40} />
            <span className="badge-name" style={{ color: CREATOR_BADGE.color }}>
              {CREATOR_BADGE.label[locale]}
            </span>
            <small>★ {s.creatorNote}</small>
          </li>
        )}
        {BADGES.map((b) => {
          const unlocked = !!me?.user && xp >= b.min;
          return (
            <li key={b.id} className={unlocked ? (b.id === current.id ? "unlocked current" : "unlocked") : "locked"}>
              <PixelIcon badge={b} size={40} dim={!unlocked} />
              <span className="badge-name" style={unlocked ? { color: b.color } : undefined}>
                {b.label[locale]}
              </span>
              <small>{unlocked ? `${b.min.toLocaleString(locale)}+` : `${b.min.toLocaleString(locale)} pts · ${s.locked}`}</small>
            </li>
          );
        })}
      </ul>
    </div>
  );
}
