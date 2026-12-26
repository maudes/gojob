"use client";

import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from "react";
import type { AnalysisRecord, Audit, AuditResult, CoachData, Evidence, Gate, HealthRecord, Label, PanelScore, Profile, QuoteCheck, ScoutData, Thresholds, TrackerRow } from "@/lib/schemas";
import { splitLabel, fill } from "@/lib/text";
import { ZH } from "./zh";

/* ---------- App state shared by the three screens ---------- */

export type Lang = "en" | "zh";
export type Config = { live: boolean; thresholds: Thresholds; mainModel: string; reviewerModel: string; tests: { name: string; pass: boolean }[]; appVersion?: string; promptHash?: string };
export type AppState = { profile: Profile; health: HealthRecord | null; analyses: AnalysisRecord[]; tracker: TrackerRow[]; coach: CoachData; scout: ScoutData; config: Config };

export type App = {
  state: AppState;
  patch: (p: Partial<AppState>) => void;
  putRecord: (r: AnalysisRecord) => void;
  lang: Lang;
  t: (en: string) => string;
  toast: (msg: string) => void;
  /** Run a server call with a busy flag and error toast. Returns undefined on failure. */
  run: <T>(key: string, fn: () => Promise<T>) => Promise<T | undefined>;
  busy: string | null;
  go: (tab: "profile" | "scout" | "jd" | "tracker" | "coach") => void;
  /** A job link handed from the wish list to the Target JD screen. */
  jdLink: string;
  openJD: (url: string) => void;
};

export const AppCtx = createContext<App | null>(null);
export const useApp = () => useContext(AppCtx)!;
export const translate = (lang: Lang, en: string) => (lang === "zh" && ZH[en]) || en;

/** A tab choice kept in the URL, so a reload or a copied link lands on the same view. */
export function useUrlState<T extends string>(key: string, initial: T, allowed: readonly T[]) {
  const [value, setValue] = useState<T>(initial);
  useEffect(() => {
    const saved = new URLSearchParams(window.location.search).get(key) as T;
    if (allowed.includes(saved)) setValue(saved);
  }, []);
  const set = useCallback(
    (next: T) => {
      setValue(next);
      const url = new URL(window.location.href);
      url.searchParams.set(key, next);
      window.history.replaceState(null, "", url);
    },
    [key],
  );
  return [value, set] as const;
}

export async function api<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(path, init);
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `Request failed (${res.status})`);
  return data as T;
}
export const send = <T,>(method: string, path: string, body: unknown) =>
  api<T>(path, { method, headers: { "content-type": "application/json" }, body: JSON.stringify(body) });

/** Fetch a file and save it, so a server-side problem shows as a message instead of a broken page. */
export async function download(url: string, toast: (m: string) => void) {
  const res = await fetch(url);
  if (!res.ok) {
    const data = await res.json().catch(() => ({}));
    toast(data.error || "Download failed.");
    return;
  }
  const name = /filename="([^"]+)"/.exec(res.headers.get("content-disposition") ?? "")?.[1] ?? "download";
  saveBlob(await res.blob(), name);
}
export function saveBlob(blob: Blob, name: string) {
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 5000);
}

export async function copy(text: string) {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    return false;
  }
}

/* ---------- Small pieces ---------- */

export function Btn(props: { busyKey?: string; primary?: boolean; small?: boolean; disabled?: boolean; onClick: () => void; children: ReactNode }) {
  const { busy } = useApp();
  const mine = props.busyKey != null && busy === props.busyKey;
  return (
    <button
      type="button"
      className={`btn${props.primary ? " p" : ""}${props.small ? " s" : ""}`}
      disabled={props.disabled || busy != null}
      onClick={props.onClick}
    >
      {mine && <span className="spin" aria-hidden />}
      {props.children}
    </button>
  );
}

/** Shows the first `max` of a long list, with a button for the rest. */
export function useCapped<T>(items: T[], max: number) {
  const { t } = useApp();
  const [all, setAll] = useState(false);
  const more =
    !all && items.length > max ? (
      <div><button type="button" className="btn s" onClick={() => setAll(true)}>{fill(t("Show {count} more"), { count: items.length - max })}</button></div>
    ) : null;
  return [all ? items : items.slice(0, max), more] as const;
}

export function Working({ busyKey }: { busyKey: string }) {
  const { busy, t } = useApp();
  if (busy !== busyKey) return null;
  return <p className="note info">{t("The agents are working. This usually takes one to three minutes; keep this tab open.")}</p>;
}

export function Chips(props: { id: string; items: string[]; max: number; onChange: (items: string[]) => void }) {
  const { t } = useApp();
  const [value, setValue] = useState("");
  const add = () => {
    const v = value.trim();
    if (v && props.items.length < props.max && !props.items.includes(v)) props.onChange([...props.items, v]);
    setValue("");
  };
  return (
    <div className="chips">
      {props.items.map((it, i) => (
        <span className="chip" key={it}>
          {it}
          <button type="button" aria-label={`Remove ${it}`} onClick={() => props.onChange(props.items.filter((_, j) => j !== i))}>
            ×
          </button>
        </span>
      ))}
      {props.items.length >= props.max ? (
        <small className="sub">{t("Limit reached")}</small>
      ) : (
        <input
          id={props.id}
          type="text"
          value={value}
          placeholder={t("Type and press Enter")}
          onChange={(e) => setValue(e.target.value)}
          onBlur={add}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              e.preventDefault();
              add();
            }
          }}
        />
      )}
    </div>
  );
}

const LABELS: Record<Label, string> = { confirmed: "Confirmed", inference: "Inference", needs_confirmation: "Needs confirmation" };

/** A note about how sure a statement is. Quiet on purpose: coloured pills are for status. */
export function LabelBadge({ label, bare }: { label: Label; bare?: boolean }) {
  const { t, lang } = useApp();
  const text = t(LABELS[label]);
  // Bracketed when it follows a sentence, so it does not read as part of it.
  return <span className="lbl">{bare ? text : lang === "en" ? `(${text})` : `（${text}）`}</span>;
}

/** A verbatim source quote. Turns red when the code-level check could not find it in the source. */
export function Quote({ e, failed, bare }: { e: Evidence; failed?: QuoteCheck["failed"]; bare?: boolean }) {
  const { t } = useApp();
  if (!e.quote.trim()) return <span className="sub">{t("No evidence in resume. Not added.")}</span>;
  const bad = failed?.some((f) => f.quote === e.quote);
  return (
    <span className={`q${bad ? " fail" : ""}`}>
      {!bare && <i>{e.source === "jd" ? "JD" : e.source === "resume" ? t("Resume") : t("Profile")}</i>}
      {e.quote}
      {bad && <span className="badge bad" style={{ marginLeft: 6 }}>{t("Not found word for word")}</span>}
    </span>
  );
}

/** A reviewer's sentence, with any internal label worded after it. "Confirmed" is the normal case and says nothing. */
function Said({ sentence }: { sentence: string }) {
  const { label, text } = splitLabel(sentence);
  return <>{text}{label && label !== "confirmed" && <> <LabelBadge label={label} /></>}</>;
}

/** Three score cards. The whole card opens that reviewer's verdict and points below, at full width. */
export function Reviewers({ panel }: { panel: (PanelScore & { reviewer: string })[] }) {
  const { t } = useApp();
  const [open, setOpen] = useState<string | null>(null);
  const shown = panel.find((p) => p.reviewer === open);
  const points = (title: string, list: PanelScore["strengths"]) => list.length > 0 && (
    <div className="points">
      <b>{t(title)}</b>
      <ul>
        {list.map((x, i) => (
          <li key={i}>
            <Said sentence={x.point} />
            <details><summary className="sub">{t("Source text")}</summary><Quote e={x.proof} /></details>
          </li>
        ))}
      </ul>
    </div>
  );
  return (
    <div className="plain">
      <div className="revs">
        {panel.map((p) => (
          <button type="button" className="score" key={p.reviewer} aria-expanded={open === p.reviewer} onClick={() => setOpen(open === p.reviewer ? null : p.reviewer)}>
            <span className="grow">{p.reviewer}</span>
            <b className="n">{p.score}</b>
            <span aria-hidden="true">{open === p.reviewer ? "▴" : "▾"}</span>
          </button>
        ))}
      </div>
      {shown && (
        <div className="proofs">
          <p><b>{shown.reviewer}</b>: <Said sentence={shown.verdict} /></p>
          <div className="g2">
            {points("Strengths", shown.strengths)}
            {points("Gaps", shown.gaps)}
          </div>
        </div>
      )}
    </div>
  );
}

/** Says beside a score that its review failed, so the number is not read on its own. */
export function ReviewFlag({ reviews }: { reviews: (AuditResult | null | undefined)[] }) {
  const { t } = useApp();
  if (!reviews.some((r) => r && !r.demo && !r.approved)) return null;
  return <div><span className="badge bad">{t("Failed the fidelity review. Check the flagged items before relying on this score.")}</span></div>;
}

export function HealthGate({ gate, reviews, children }: { gate: Gate; reviews: (AuditResult | null | undefined)[]; children?: ReactNode }) {
  const { t } = useApp();
  return (
    <div className="gate">
      <div className="big">{gate.average.toFixed(1)}</div>
      <div className="grow">
        <div className="light" title={fill(t("Green needs average ≥ {average} and no reviewer below {min}."), { average: gate.needAverage, min: gate.needMin })}>
          <span className={`dot${gate.green ? " on" : ""}`} />
          {t(gate.green ? "Green light" : "Not green yet")}
        </div>
        <ReviewFlag reviews={reviews} />
        {children}
      </div>
    </div>
  );
}

const CHECKS: [keyof Audit["checks"], string][] = [
  ["resumeQuotesVerbatim", "Resume quotes"],
  ["jdQuotesVerbatim", "JD quotes"],
  ["noInventedFacts", "No invented facts"],
  ["labelsCorrect", "Labels"],
  ["alignedWithProfile", "Profile"],
];

/** The fidelity gate: five auditors above 95, every box ticked, every quote found in its source. */
export function AuditBox({ r, title = "Fidelity review" }: { r: AuditResult; title?: string }) {
  const { t } = useApp();
  const issues = [...new Set(r.audits.flatMap((a) => a.issues))];
  const failed = r.quoteCheck.failed;
  const [shown, more] = useCapped(issues, 3);
  // A sample run reviews nothing, so it shows no scores or ticks.
  if (r.demo) {
    return (
      <div className="audit">
        <div><b>{t(title)}</b> <span className="badge warn">{t("Sample output, nothing was reviewed")}</span></div>
      </div>
    );
  }
  const head = (
    <>
      <b>{t(title)}</b> <span className={`badge ${r.approved ? "good" : "bad"}`}>{r.approved ? "✓" : "✕"} {t(r.approved ? "Approved" : "Not approved")}</span>
    </>
  );
  const body = (
    <>
      <div className="row">
        {CHECKS.map(([key, label]) => {
          const ok = r.audits.filter((a) => a.checks[key]).length;
          const all = ok === r.audits.length;
          return <span key={key} className={`badge ${all ? "good" : "bad"}`} title={`${ok}/${r.audits.length}`}>{all ? "✓" : "✕"} {t(label)}</span>;
        })}
        {failed.length > 0 && <span className="badge bad">✕ {r.quoteCheck.verified}/{r.quoteCheck.total} {t("quotes found in source")}</span>}
      </div>
      <details>
        <summary>{t("Items to check")} ({issues.length + failed.length})</summary>
        <div className="sub">
          {r.audits.length} {t("auditors")}: {r.audits.map((a) => a.score).join(", ")} ({t("needs all 5 above 95 and every box ticked")})
        </div>
        {issues.length > 0 && <ul>{shown.map((x) => <li key={x}>{x}</li>)}</ul>}
        {more}
        {failed.length > 0 && (
          <>
            <div className="sub">{t("Quotes not found word for word")}</div>
            <ul>{failed.map((f, i) => <li key={i}>{f.source}: {f.quote}</li>)}</ul>
          </>
        )}
      </details>
    </>
  );
  return r.approved ? (
    <details className="audit">
      <summary>{head}</summary>
      {body}
    </details>
  ) : (
    <div className="audit">
      <div>{head}</div>
      {body}
    </div>
  );
}

/**
 * Retry with the same inputs. After more than 5 retries it first asks whether
 * something is wrong and stores the feedback (eval rule 3).
 */
export function RetryButton(props: { runs: number; feature: string; busyKey: string; onRetry: () => void; label?: string; disabled?: boolean; quiet?: boolean; demo?: boolean }) {
  const { t, toast, state } = useApp();
  // Without a key a new run only makes sample text, which must not replace a real result (demo === false).
  const keep = props.demo === false && !state.config.live;
  const disabled = props.disabled || keep;
  const [open, setOpen] = useState(false);
  const [text, setText] = useState("");
  const retries = Math.max(0, props.runs - 1);
  return (
    <>
      <Btn small={!props.label} primary={!!props.label && !disabled && !props.quiet} busyKey={props.busyKey} disabled={disabled} onClick={() => (retries >= 5 ? setOpen(true) : props.onRetry())}>
        {t(props.label ?? "Retry")}
      </Btn>
      {keep && <span className="sub">{t("No API key, so this result is kept.")}</span>}
      {open && (
        <div className="dlg">
          <div role="dialog" aria-label={t("Is something going wrong?")}>
            <h2>{t("Is something going wrong?")}</h2>
            <p>{t("You have retried this more than 5 times. Tell us what looks off so it can be fixed.")}</p>
            <textarea value={text} onChange={(e) => setText(e.target.value)} placeholder={t("What did you expect to see?")} />
            <div className="row">
              <button
                type="button"
                className="btn p"
                onClick={async () => {
                  if (text.trim()) {
                    await send("POST", "/api/feedback", { feature: props.feature, message: text }).catch(() => undefined);
                    toast(t("Feedback saved. Thank you."));
                  }
                  setText("");
                  setOpen(false);
                }}
              >
                {t("Send feedback")}
              </button>
              <button type="button" className="btn" onClick={() => { setOpen(false); props.onRetry(); }}>
                {t("Retry anyway")}
              </button>
              <button type="button" className="btn" onClick={() => setOpen(false)}>
                {t("Cancel")}
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}

/**
 * Sidebar tabs: one block of a step is visible at a time. Every pane stays
 * mounted (just hidden), so unsaved typing and running requests are kept.
 */
export function SideTabs<T extends string>(props: { items: { id: T; label: string; hint?: string }[]; value: T; onChange: (id: T) => void; panes: Record<T, ReactNode> }) {
  return (
    <div className="layout">
      <div className="side" role="tablist" aria-orientation="vertical">
        {props.items.map((it) => (
          <button type="button" role="tab" key={it.id} className="entry" aria-selected={props.value === it.id} aria-current={props.value === it.id} onClick={() => props.onChange(it.id)}>
            <span className="t1">{it.label}</span>
            {it.hint && <span className="sub">{it.hint}</span>}
          </button>
        ))}
      </div>
      <div className="plain">
        {props.items.map((it) => <div className="plain" key={it.id} hidden={props.value !== it.id}>{props.panes[it.id]}</div>)}
      </div>
    </div>
  );
}
