"use client";

import { useEffect, useRef, useState } from "react";
import type { ActionKind, AnalysisRecord, TrackerRow } from "@/lib/schemas";
import { fill, tier, today, trackerTSV, isProductLead } from "@/lib/text";
import { PeopleList } from "./People";
import { ResumeReview, type Accepted } from "./ResumeReview";
import { api, AuditBox, Btn, copy, download, LabelBadge, Quote, RetryButton, Reviewers, ReviewFlag, saveBlob, send, useApp, useUrlState, Working } from "./ui";

const TABS: [ActionKind, string][] = [
  ["fineTune", "Fine tune"],
  ["coverLetter", "Cover letter"],
  ["interview", "Interview"],
  ["onePager", "One-pager"],
  ["networking", "Networking"],
];
const TIER = { apply: ["dot on", "Apply now"], tune: ["dot mid", "Fine-tune first, then re-assess"], risky: ["dot", "Risky. Suggest not applying"] } as const;
const FIT = { ok: "good", risk: "bad", unknown: "warn" } as const;
const FIT_ITEM = { region: "Region", sponsorship: "Sponsorship", work_mode: "Work type", full_time: "Full time", role: "Role", domain: "Domain" } as const;
const words = (s: string) => s.trim().split(/\s+/).filter(Boolean).length;

export function JDTab() {
  const { state, t, jdLink } = useApp();
  const [selected, setSelected] = useState<string | null>(state.analyses[0]?.id ?? null);
  // A link sent from the wish list opens the empty form with that link filled in.
  useEffect(() => {
    if (jdLink) setSelected(null);
  }, [jdLink]);
  const record = state.analyses.find((a) => a.id === selected) ?? null;

  return (
    <div className="layout jobs">
      <select className="pick" aria-label={t("Target JD")} value={record?.id ?? ""} onChange={(e) => setSelected(e.target.value || null)}>
        <option value="">+ {t("New JD")}</option>
        {state.analyses.map((a) => <option key={a.id} value={a.id}>{a.analysis.output.meta.company || t("Untitled")} · {a.analysis.output.meta.title} · {a.gate.average.toFixed(1)}</option>)}
      </select>
      <div className="side">
        <button type="button" className="entry" aria-current={record == null} onClick={() => setSelected(null)}>
          <span className="t1">+ {t("New JD")}</span>
        </button>
        {state.analyses.map((a) => (
          <button type="button" key={a.id} className="entry" aria-current={a.id === selected} onClick={() => setSelected(a.id)}>
            <span className="t1">{a.analysis.output.meta.company || t("Untitled")}</span>
            <span className="sub">{a.analysis.output.meta.title}</span>
            <span className="sub">{a.gate.average.toFixed(1)}</span>
          </button>
        ))}
      </div>
      <div className="plain">
        {!state.profile.savedAt && <p className="note">{t("Save your profile first. Every JD assessment is based on it.")}</p>}
        {record ? <Result key={record.id} record={record} onDeleted={() => setSelected(null)} /> : <NewJD onDone={setSelected} />}
      </div>
    </div>
  );
}

/* ---------- Landing: link or pasted text ---------- */

function NewJD({ onDone }: { onDone: (id: string) => void }) {
  const { t, run, lang, putRecord, state, jdLink, openJD } = useApp();
  const [url, setUrl] = useState(jdLink);
  useEffect(() => {
    if (jdLink) setUrl(jdLink);
  }, [jdLink]);
  const [text, setText] = useState("");
  const [fallback, setFallback] = useState(false);

  const analyse = () =>
    run("analyze", async () => {
      let jdText = text.trim();
      if (!jdText && url.trim()) {
        const r = await send<{ ok: boolean; text?: string }>("POST", "/api/jd-fetch", { url: url.trim() });
        if (!r.ok || !r.text) {
          setFallback(true);
          return;
        }
        jdText = r.text;
        setText(jdText);
      }
      setFallback(false);
      const r = await send<{ record: AnalysisRecord }>("POST", "/api/run", { kind: "analyze", lang, jdUrl: url.trim(), jdText });
      putRecord(r.record);
      if (jdLink) openJD("");
      onDone(r.record.id);
    });

  return (
    <div className="card">
      <h2>{t("Target JD")}</h2>
      <div className="f">
        <label htmlFor="jd-url">{t("Job link")}</label>
        <input type="url" id="jd-url" placeholder="https://…" value={url} onChange={(e) => setUrl(e.target.value)} />
      </div>
      <div className="f">
        <label htmlFor="jd-text">{t("Job description")}</label>
        <textarea id="jd-text" style={{ minHeight: 160 }} placeholder={t("Optional if the link can be read")} value={text} onChange={(e) => setText(e.target.value)} />
      </div>
      {fallback && <p className="note">{t("This page could not be read. Paste the job description above, then run the analysis again.")}</p>}
      <div className="row">
        <Btn primary busyKey="analyze" disabled={!state.profile.savedAt || (!url.trim() && text.trim().length < 300)} onClick={analyse}>{t("Analyze")}</Btn>
      </div>
      <Working busyKey="analyze" />
    </div>
  );
}

/* ---------- Matching assessment + follow-ups ---------- */

function Result({ record, onDeleted }: { record: AnalysisRecord; onDeleted: () => void }) {
  const app = useApp();
  const { state, t, run, lang, putRecord, patch, toast, go } = app;
  const [tab, setTab] = useUrlState<ActionKind | "assessment">("jd", "assessment", ["assessment", ...TABS.map(([id]) => id)]);
  const fileRef = useRef<HTMLInputElement>(null);
  const a = record.analysis.output;
  const flagged = new Set([...(record.panelAudit?.audits ?? []), ...record.analysis.audits].flatMap((x) => x.issues)).size;
  const failed = record.analysis.quoteCheck.failed;
  const resume = record.tailoredText ?? state.profile.resumeText;
  const changed = resume !== record.assessedText;
  const [dotClass, tierLabel] = TIER[tier(record.gate.average, record.gate.min, state.config.thresholds.jd)];
  const first = record.history[0]?.average ?? record.gate.average;
  const delta = record.gate.average - first;

  const reassess = () =>
    run("reassess", async () => {
      const r = await send<{ record: AnalysisRecord; changed: boolean }>("POST", "/api/run", { kind: "reanalyze", lang, id: record.id });
      putRecord(r.record);
      const h = r.record.history;
      if (r.changed && h.length > 1) toast(`${t("Re-assessed with the revised resume")}: ${h[h.length - 2].average.toFixed(1)} → ${h[h.length - 1].average.toFixed(1)}`);
    });

  const uploadRevised = (file: File) =>
    run("upload-jd", async () => {
      const form = new FormData();
      form.append("file", file);
      const r = await api<{ record: AnalysisRecord }>(`/api/upload?id=${record.id}`, { method: "POST", body: form });
      putRecord(r.record);
      toast(t("Revised resume loaded for this JD. Re-assess to see the new score."));
    });

  const logApplication = async () => {
    const row: Omit<TrackerRow, "id"> = {
      company: a.meta.company,
      position: a.meta.title,
      location: a.meta.location,
      jobLink: record.jdUrl,
      oneLine: a.meta.oneLine,
      matchingScore: record.gate.average.toFixed(1),
      applyDate: today(),
      networkTarget: record.networkTarget,
      status: "Apply",
      notes: "",
    };
    // Copy and open the sheet first, while the click still counts as a user action.
    const copied = await copy(trackerTSV(row));
    if (state.profile.sheetUrl) window.open(state.profile.sheetUrl, "_blank", "noopener");
    const r = await run("log", () => send<{ tracker: TrackerRow[] }>("POST", "/api/tracker", row));
    if (!r) return;
    patch({ tracker: r.tracker });
    go("tracker");
    toast(
      !copied ? t("Row added to the tracker. Copying was blocked; use Copy row there.")
        : state.profile.sheetUrl ? t("Row added and copied. Paste it into the first empty row of your sheet.")
        : t("Row added and copied. Add your Google Sheet link in the tracker to open it automatically."),
    );
  };

  const remove = () =>
    run("delete", async () => {
      await api(`/api/run?id=${record.id}`, { method: "DELETE" });
      patch({ analyses: state.analyses.filter((x) => x.id !== record.id) });
      onDeleted();
    });

  return (
    <>
      <div className="pills subtabs" role="tablist">
        {[["assessment", "Matching assessment"] as const, ...TABS].map(([id, label]) => <button key={id} role="tab" aria-selected={tab === id} onClick={() => setTab(id)}>{t(label)}</button>)}
      </div>
      <div className="card" hidden={tab !== "assessment"}>
        <div className="row head">
          <div className="grow">
            <h2>{a.meta.title || t("Untitled")}</h2>
            <p className="sub">
              {[a.meta.company, a.meta.location].filter(Boolean).join(", ")}
              {record.jdUrl && <> <a href={record.jdUrl} target="_blank" rel="noopener noreferrer">{t("Job link")}</a></>}
            </p>
          </div>
          <input ref={fileRef} type="file" hidden accept=".docx,.pdf,.txt,.md" onChange={(e) => { const f = e.target.files?.[0]; if (f) uploadRevised(f); e.target.value = ""; }} />
          <Btn small busyKey="upload-jd" onClick={() => fileRef.current?.click()}>{t("Upload revised resume")}</Btn>
          {changed ? (
            <Btn small primary busyKey="reassess" onClick={reassess}>{t("Re-assess")}</Btn>
          ) : (
            <RetryButton runs={record.analysis.runs} feature="jd-assessment" busyKey="reassess" onRetry={reassess} />
          )}
          <Btn primary={!changed} busyKey="log" onClick={logApplication}>{t("Log application")}</Btn>
        </div>
        <Working busyKey="reassess" />
        {changed && <p className="note info">{t("The resume for this JD changed since the last assessment. Re-assess to update everything below.")}</p>}
        {record.ceiling && <p className="note bad">{ceilingText(record.ceiling, t)}</p>}
        <div className="gate">
          <div className="big">{record.gate.average.toFixed(1)}</div>
          <div className="grow">
            <div className="light" title={fill(t("Apply: average of {average} or more, every reviewer {min} or more. Fine-tune and re-assess: average {tuneFrom} or more. Below {tuneFrom}: risky, suggest not applying."), state.config.thresholds.jd)}><span className={dotClass} />{t(tierLabel)}</div>
            <ReviewFlag reviews={[record.analysis, record.panelAudit]} />
            <p>{a.strategy.instruction}</p>
            <div className="sub">
              {t("ATS after revisions")}: {Math.round(a.projectedAts.score)}%
              {record.history.length > 1 && <>. {t("Assessment history")}: {record.history.map((h, i) => `v${i + 1} ${h.average.toFixed(1)}`).join(", ")} ({delta >= 0 ? "+" : ""}{delta.toFixed(1)})</>}
            </div>
          </div>
        </div>
        <Reviewers panel={record.panel} />
        <div className="row sub">
          <b>{t("Profile fit")}</b>
          {a.profileFit.map((f) => <span key={f.item} className={`badge ${FIT[f.status]}`} title={f.note}>{t(FIT_ITEM[f.item])} {f.status === "ok" ? "✓" : f.status === "risk" ? "✕" : t("Needs confirmation")}</span>)}
        </div>
        <h3>{t("To fix")}</h3>
        <div className="tw">
          <table>
            <thead><tr><th>{t("Item")}</th><th>{t("What to do")}</th><th>{t("Label")}</th></tr></thead>
            <tbody>
              {a.missingKeywords.map((k) => (
                <tr key={k.keyword}><td><b>{k.keyword}</b></td><td>{k.whereToAdd}: {k.reason}</td><td><LabelBadge label={k.label} /></td></tr>
              ))}
              {a.requirements.filter((r) => r.label !== "confirmed").map((r, i) => (
                <tr key={i}><td><Quote bare e={r.requirement} failed={failed} /></td><td>{r.note}</td><td><LabelBadge label={r.label} /></td></tr>
              ))}
            </tbody>
          </table>
        </div>
        <details open={failed.length > 0}>
          <summary>{t("JD requirements and your evidence")} (✓ {a.requirements.filter((r) => r.label === "confirmed").length}/{a.requirements.length})</summary>
          <p className="sub">{a.companyContext}</p>
          <div className="tw">
            <table>
              <thead><tr><th>{t("JD requirement")}</th><th>{t("Your evidence")}</th><th>{t("Label")}</th></tr></thead>
              <tbody>
                {a.requirements.map((r, i) => (
                  <tr key={i}><td><Quote bare e={r.requirement} failed={failed} /></td><td><Quote bare e={r.evidence} failed={failed} /></td><td><LabelBadge label={r.label} /></td></tr>
                ))}
              </tbody>
            </table>
          </div>
        </details>
        <details>
          <summary>{t("Fidelity review")}{flagged > 0 && ` (${flagged} ${t("to check")})`}</summary>
          {record.panelAudit && <AuditBox r={record.panelAudit} title="Review of the three scores" />}
          <AuditBox r={record.analysis} title="Review of the assessment" />
        </details>
        <div><button type="button" className="btn s" onClick={remove}>{t("Delete this analysis")}</button></div>
      </div>

      {tab !== "assessment" && (
        <div className="card">
          <div><h2>{t(TABS.find(([id]) => id === tab)![1])}</h2><p className="sub">{a.meta.company}</p></div>
          <FollowUp key={tab} record={record} kind={tab} resume={resume} onReassess={reassess} changed={changed} />
        </div>
      )}
    </>
  );
}

const CEILING_TEXT = {
  no_evidence_left: "Tuning has reached its ceiling. Every remaining suggestion needs experience the resume does not show, so rewording cannot raise the score.",
  score_plateau: "Tuning has reached its ceiling. The last resume change raised the score by less than 1 point, so more rewording will not help.",
} as const;

function ceilingText(c: NonNullable<AnalysisRecord["ceiling"]>, t: (s: string) => string) {
  const gain = c.gain === undefined ? "" : ` (${c.gain >= 0 ? "+" : ""}${c.gain.toFixed(1)})`;
  return `${t(CEILING_TEXT[c.reason])}${gain} ${t("Add real experience to the resume and upload it, or choose another job.")}`;
}

function FollowUp({ record, kind, resume, onReassess, changed }: { record: AnalysisRecord; kind: ActionKind; resume: string; onReassess: () => void; changed: boolean }) {
  const { t, run, lang, putRecord, toast, state, patch } = useApp();
  const [input, setInput] = useState(kind === "coverLetter" ? (record.actions.coverLetter?.input ?? "") : "");
  const [edit, setEdit] = useState<string | null>(null);
  const [drafted, setDrafted] = useState(false);
  const [askRewrite, setAskRewrite] = useState(false);
  const [allOpen, setAllOpen] = useState(false);
  const [answers, setAnswers] = useState<Record<string, string>>(record.answers ?? {});
  const busyKey = `action-${kind}`;
  const generate = () =>
    run(busyKey, async () => {
      const r = await send<{ record: AnalysisRecord }>("POST", "/api/run", { kind: "action", lang, id: record.id, action: kind, input });
      putRecord(r.record);
      setEdit(null);
      setDrafted(false);
      setAskRewrite(false);
    });
  const retry = (r: { runs: number; demo: boolean }) => <RetryButton runs={r.runs} demo={r.demo} feature={kind} busyKey={busyKey} onRetry={generate} />;
  const start = (label: string, hint: string) => (
    <div className="plain">
      <div className="row"><Btn primary busyKey={busyKey} onClick={generate}>{t(label)}</Btn><span className="sub">{t(hint)}</span></div>
      <Working busyKey={busyKey} />
    </div>
  );

  if (kind === "fineTune") {
    const r = record.actions.fineTune;
    if (!r && record.ceiling) return <div className="plain"><p className="note bad">{ceilingText(record.ceiling, t)}</p></div>;
    if (!r) return start("Fine-tune my resume for this JD", "Goes through every line and suggests tracked changes in the JD's language.");
    const applyChanges = (accepted: Accepted[], rejected: string[]) =>
      run("apply-jd", async () => {
        const res = await send<{ record: AnalysisRecord; missedInFile: string[] }>("POST", "/api/resume-apply", { scope: "jd", id: record.id, accepted, rejected });
        putRecord(res.record);
        toast(res.missedInFile.length ? t("Saved. Some changes could not be placed in the original file; check the download.") : t("Saved to the resume for this JD. Re-assess to see whether the score improved."));
      });
    const o = r.output;
    const ask = o.additions.filter((x) => x.label === "needs_confirmation");
    // A rewrite stops asking what was answered, so saved answers keep their own place in the list.
    const questions = [...new Set([...ask.map((x) => x.suggestion), ...Object.keys(record.answers ?? {})])];
    const saveAnswers = async () => {
      const res = await send<{ record: AnalysisRecord }>("POST", "/api/run", { kind: "saveAnswers", id: record.id, answers });
      putRecord(res.record);
    };
    const retune = () =>
      run(busyKey, async () => {
        await saveAnswers();
        const res = await send<{ record: AnalysisRecord }>("POST", "/api/run", { kind: "action", lang, id: record.id, action: kind });
        putRecord(res.record);
      });
    // Without a key a new run only makes sample text, which must not replace a real result.
    const wouldLoseReal = !state.config.live && !r.demo;
    const extra = o.additions.filter((x) => x.label !== "needs_confirmation");
    const addition = (x: (typeof o.additions)[number], i: number) => <p key={i}><LabelBadge label={x.label} /> {x.suggestion} <span className="sub">{x.basis}</span></p>;
    return (
      <div className="plain">
        <div className="row">
          {!r.demo && !r.approved && <span className="badge bad">{t("Failed the fidelity review. Check the flagged items before accepting.")}</span>}
          <span className="grow" />
          {record.ceiling ? <span className="sub">{t("Ceiling reached")}</span> : retry(r)}
        </div>
        <Working busyKey={busyKey} />
        {questions.length > 0 && (
          <div className="it">
            <h3>{t("Answer first")}</h3>
            {questions.map((q, i) => (
              <div className="f" key={q}>
                <label htmlFor={`answer-${i}`}>{q}</label>
                {ask.find((x) => x.suggestion === q) && <small>{ask.find((x) => x.suggestion === q)!.basis}</small>}
                <textarea id={`answer-${i}`} rows={2} style={{ minHeight: 0 }} placeholder={t("Leave empty if you have not done this.")} value={answers[q] ?? ""} onChange={(e) => setAnswers({ ...answers, [q]: e.target.value })} />
              </div>
            ))}
            <div className="row">
              <Btn busyKey="save-answers" onClick={() => run("save-answers", async () => { await saveAnswers(); toast(t("Saved")); })}>{t("Save answers")}</Btn>
              <Btn primary={!wouldLoseReal} busyKey={busyKey} disabled={wouldLoseReal || !Object.values(answers).some((a) => a.trim())} onClick={retune}>{t("Fine-tune again with my answers")}</Btn>
            </div>
            {wouldLoseReal && <p className="sub">{t("No API key: save your answers now and fine-tune again once a key is set.")}</p>}
          </div>
        )}
        <ResumeReview text={resume} changes={o.changes} exportQuery={`scope=jd&id=${record.id}`} busyKey="apply-jd" onApply={applyChanges} />
        {changed && <div className="row"><Btn primary busyKey="reassess" onClick={onReassess}>{t("Re-assess with this resume")}</Btn></div>}
        <details>
          <summary>{t("Headline tags")}</summary>
          <div className="row" style={{ marginTop: 8 }}>{o.headlineTags.map((x) => <span className="chip" key={x}>{x}</span>)}</div>
        </details>
        {o.bulletOrder.length > 0 && (
          <details>
            <summary>{t("Suggested bullet order")}</summary>
            {o.bulletOrder.map((b) => (
              <div key={b.section}>
                <p><b>{b.section}</b> <span className="sub">{b.reason}</span></p>
                <ol>{b.orderedBullets.map((x) => <li key={x}>{x}</li>)}</ol>
                {b.drop.length > 0 && <p className="sub">{t("Consider dropping")}: {b.drop.join(" / ")}</p>}
              </div>
            ))}
          </details>
        )}
        {extra.length > 0 && (
          <details>
            <summary>{t("Skills and side projects to add")} ({extra.length})</summary>
            {extra.map(addition)}
          </details>
        )}
        <details>
          <summary>{t("Fidelity review")}</summary>
          <AuditBox r={r} />
        </details>
      </div>
    );
  }

  if (kind === "coverLetter") {
    const r = record.actions.coverLetter;
    const o = r?.output;
    const saved = o && !o.needsStory ? (r?.edited ?? o.letter) : "";
    const letter = edit ?? saved;
    const dirty = edit !== null && edit !== saved;
    const draftReason = () =>
      run("draft-reason", async () => {
        const res = await send<{ draft: string }>("POST", "/api/run", { kind: "draftReason", lang, id: record.id });
        setInput(res.draft);
        setDrafted(true);
      });
    const save = () =>
      run("save-letter", async () => {
        const res = await send<{ record: AnalysisRecord }>("POST", "/api/run", { kind: "editLetter", id: record.id, letter });
        putRecord(res.record);
        setEdit(null);
        toast(t("Saved"));
      });
    const open = o?.factCheck.filter((f) => f.label !== "confirmed") ?? [];
    const claims = (list: NonNullable<typeof o>["factCheck"]) => (
      <div className="tw">
        <table>
          <thead><tr><th>{t("Claim in the letter")}</th><th>{t("Label")}</th><th>{t("Source")}</th></tr></thead>
          <tbody>{list.map((f, i) => <tr key={i}><td>{f.claim}</td><td><LabelBadge label={f.label} /></td><td>{f.proof.source === "profile" ? f.proof.quote : <Quote e={f.proof} failed={r?.quoteCheck.failed} />}</td></tr>)}</tbody>
        </table>
      </div>
    );
    return (
      <div className="plain">
        {o && <p className="sub"><LabelBadge label={o.coreProblem.label} /> <b>{t("Core problem")}</b>: {o.coreProblem.text}</p>}
        <div className="f">
          <label htmlFor="cover-story">{t("Why this company and this role?")}</label>
          <textarea id="cover-story" style={{ minHeight: 110 }} placeholder={o?.needsStory ? o.storyRequest : t("Share a real reason or experience in your own words. The letter opens with it.")} value={input} onChange={(e) => setInput(e.target.value)} />
        </div>
        {drafted && <p className="note">{t("AI draft from your resume. Change it into your own words before writing.")}</p>}
        <div className="row">
          {saved && r ? (
            <RetryButton runs={r.runs} demo={r.demo} feature={kind} busyKey={busyKey} onRetry={() => (dirty || r.edited ? setAskRewrite(true) : generate())} label="Rewrite" disabled={!input.trim()} quiet={dirty} />
          ) : (
            <Btn primary busyKey={busyKey} disabled={!input.trim()} onClick={generate}>{t("Write cover letter")}</Btn>
          )}
          {!input.trim() && <Btn busyKey="draft-reason" onClick={draftReason}>{t("Draft an opening for me")}</Btn>}
        </div>
        {askRewrite && (
          <div className="dlg" onKeyDown={(e) => e.key === "Escape" && setAskRewrite(false)}>
            <div role="dialog" aria-modal="true" aria-label={t("Replace your edited letter?")}>
              <h2>{t("Replace your edited letter?")}</h2>
              <p>{t("Rewriting replaces the letter you edited.")}</p>
              <div className="row">
                <button type="button" className="btn p" autoFocus onClick={() => { setAskRewrite(false); generate(); }}>{t("Rewrite anyway")}</button>
                <button type="button" className="btn" onClick={() => setAskRewrite(false)}>{t("Cancel")}</button>
              </div>
            </div>
          </div>
        )}
        <Working busyKey={busyKey} />
        <Working busyKey="draft-reason" />
        {saved && r && (
          <div className="it">
            {!r.demo && !r.approved && <div><span className="badge bad">{t("Failed the fidelity review. Check the flagged items before sending.")}</span></div>}
            <div className="row">
              <h3 className="grow">{t("Draft letter")}</h3>
              <span className="sub">{words(letter)} {t("words")}</span>
              {dirty && <Btn primary small busyKey="save-letter" onClick={save}>{t("Save changes")}</Btn>}
              <button type="button" className="btn s" onClick={async () => toast(t((await copy(letter)) ? "Copied" : "Copying was blocked by the browser."))}>{t("Copy")}</button>
              <button type="button" className="btn s" disabled={dirty} onClick={() => download(`/api/export?kind=letter&id=${record.id}&format=docx`, toast)}>{t("Download .docx")}</button>
              <button type="button" className="btn s" disabled={dirty} onClick={() => download(`/api/export?kind=letter&id=${record.id}&format=pdf`, toast)}>{t("Download PDF")}</button>
            </div>
            {r.edited && <p className="sub">{t("Edited by you. The fact-check below covers the original text only.")}</p>}
            <textarea className="paper msg" aria-label={t("Draft letter")} rows={letter.split("\n").length + 4} style={{ fieldSizing: "content" }} value={letter} onChange={(e) => setEdit(e.target.value)} />
            {open.length > 0 && (
              <>
                <h3>{t("Fact-check before sending")}</h3>
                {claims(open)}
              </>
            )}
            <details>
              <summary>{t("All claims")} (✓ {o!.factCheck.length - open.length}/{o!.factCheck.length})</summary>
              {claims(o!.factCheck)}
            </details>
            <details>
              <summary>{t("Fidelity review")}</summary>
              <AuditBox r={r} />
            </details>
          </div>
        )}
      </div>
    );
  }

  if (kind === "interview") {
    const r = record.actions.interview;
    if (!r) return start("Prepare interview questions", "At least 12 in-depth questions from the product lead and the team, with the key points expected.");
    const groups = new Map<string, typeof r.output.questions>();
    for (const q of r.output.questions) {
      const key = isProductLead(q.interviewer) ? "Product lead interview" : "Team interview";
      groups.set(key, [...(groups.get(key) ?? []), q]);
    }
    const unproven = r.output.questions.filter((q) => !q.evidence.quote.trim()).length;
    const toggleAll = () => {
      document.querySelectorAll<HTMLDetailsElement>("#iv details.qcard").forEach((d) => (d.open = !allOpen));
      setAllOpen(!allOpen);
    };
    let n = 0;
    return (
      <div className="plain" id="iv">
        {!r.demo && !r.approved && <div><span className="badge bad">{t("Failed the fidelity review. Check the flagged items before relying on this.")}</span></div>}
        <div className="row">
          <span className="grow">{unproven > 0 && <span className="badge bad">{fill(t("{n} of {total} questions have no resume evidence"), { n: unproven, total: r.output.questions.length })}</span>}</span>
          <button type="button" className="btn s" onClick={toggleAll}>{t(allOpen ? "Close all" : "Open all")}</button>
          {retry(r)}
        </div>
        <Working busyKey={busyKey} />
        <details>
          <summary style={{ cursor: "pointer", fontWeight: 600 }}>{t("Risk map")}</summary>
          <div className="tw" style={{ marginTop: 8 }}>
            <table>
              <thead><tr><th>{t("JD requirement")}</th><th>{t("Your evidence")}</th><th>{t("Likely question")}</th><th>{t("Risk")}</th><th>{t("Preparation")}</th></tr></thead>
              <tbody>{r.output.riskMap.map((x, i) => <tr key={i}><td><Quote bare e={x.requirement} failed={r.quoteCheck.failed} /></td><td><Quote bare e={x.evidence} failed={r.quoteCheck.failed} /></td><td>{x.likelyQuestion}</td><td>{x.risk}</td><td>{x.preparation}</td></tr>)}</tbody>
            </table>
          </div>
        </details>
        {[...groups].map(([group, qs]) => (
          <div className="plain" key={group}>
            <div className="grp">{t(group)}</div>
            <div className="qgrid">
              {qs.map((q) => (
                <details className="qcard" key={q.question}>
                  <summary>
                    <span className="num">Q{++n}</span>
                    <span className="qq">{q.question}</span>
                    <span className="row">
                      {group === "Team interview" && <span className="sub">{q.interviewer}</span>}
                      {!q.evidence.quote.trim() && <span className="badge bad">{t("No evidence")}</span>}
                    </span>
                  </summary>
                  <div className="back">
                    <b>{t("Your evidence")}</b>
                    {q.evidence.quote.trim() ? <Quote bare e={q.evidence} failed={r.quoteCheck.failed} /> : <p className="sub">{t("No resume evidence. Prepare a real example or state your scope plainly.")}</p>}
                    <b>{t("Key elements expected")}</b>
                    <ul>{q.keyElements.map((k) => <li key={k}>{k}</li>)}</ul>
                    <p className="sub"><b>{t("Must prove")}</b>: {q.mustProve}</p>
                    <p className="sub"><b>{t("Likely concern")}</b>: {q.concern}</p>
                  </div>
                </details>
              ))}
            </div>
          </div>
        ))}
        <details>
          <summary style={{ cursor: "pointer", fontWeight: 600 }}>{t("Fidelity review")}</summary>
          <AuditBox r={r} />
        </details>
      </div>
    );
  }

  if (kind === "onePager") {
    const r = record.actions.onePager;
    const company = record.analysis.output.meta.company || "company";
    // The report is shown from its own address, where the server cuts it off from the app.
    const page = r ? `/api/onepager?id=${record.id}&v=${encodeURIComponent(r.generatedAt)}` : "";
    // Without a key a new run only makes sample text, which must not replace a real report.
    const wouldLoseReal = !state.config.live && !!r && !r.demo;
    return (
      <div className="plain">
        <div className="row">
          <input type="text" className="round" aria-label={t("Interview round (optional)")} placeholder={t("Interview round (optional)")} value={input} onChange={(e) => setInput(e.target.value)} />
          <Btn primary={!r} busyKey={busyKey} disabled={wouldLoseReal} onClick={generate}>{t(r ? "Generate again" : "Generate one-pager")}</Btn>
          <span className="sub grow wait">{t(wouldLoseReal ? "No API key, so this report is kept as it is." : "Takes several minutes.")}</span>
          {r && (
            <span className="row">
              <button type="button" className="btn s" onClick={() => window.open(page, "_blank", "noopener")}>{t("Open full page")}</button>
              <button type="button" className="btn s" onClick={() => saveBlob(new Blob([r.html], { type: "text/html" }), `One-pager - ${company}.html`)}>{t("Download .html")}</button>
            </span>
          )}
        </div>
        <Working busyKey={busyKey} />
        {r && (
          <>
            {r.demo && <div><span className="badge warn">{t("Sample output")}</span></div>}
            <iframe className="onepager" title={t("One-pager")} sandbox="allow-scripts allow-popups allow-popups-to-escape-sandbox" src={page} />
            {r.audit && <AuditBox r={r.audit} title="Review of what the report says about you" />}
            <p className="sub">{t("Company facts come from web sources and are outside what the auditors can verify. Check the numbered sources before quoting a figure.")}</p>
          </>
        )}
      </div>
    );
  }

  const r = record.actions.networking;
  if (!r) return start("Search for people", "Searches the web for people at this company and drafts two messages for each.");
  const setTarget = (target: string) =>
    run("target", async () => {
      const res = await send<{ record: AnalysisRecord; updated: number; tracker: TrackerRow[] }>("POST", "/api/run", { kind: "setTarget", lang, id: record.id, target });
      putRecord(res.record);
      patch({ tracker: res.tracker });
      toast(t(res.updated ? "Saved. The tracker row for this job is updated." : "Saved. It goes into the tracker when you log the application."));
    });
  const saveMessage = (person: number, message: number, text: string) =>
    run("save-message", async () => {
      const res = await send<{ record: AnalysisRecord }>("POST", "/api/run", { kind: "editMessage", id: record.id, person, message, text });
      putRecord(res.record);
      return true;
    });
  return (
    <div className="plain">
      <div className="row"><span className="sub grow">{t("Open each profile to check it before sending.")}</span>{retry(r)}</div>
      <Working busyKey={busyKey} />
      {record.networkTarget && <p className="sub"><b>{t("Contact for this job")}</b>: {record.networkTarget}</p>}
      <PeopleList targets={r.output.targets} onSave={saveMessage} action={(p) => <Btn small busyKey="target" onClick={() => setTarget(`${p.name}, ${p.title}`)}>{t("Set as my contact for this job")}</Btn>} />
      <AuditBox r={r} />
    </div>
  );
}
