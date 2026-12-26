"use client";

import { useEffect, useRef, useState } from "react";
import type { CoachCategory, CoachData, CoachItem, CoachMode, CoachPrompt } from "@/lib/schemas";
import { ConfirmDelete, Dialog, Row, useOpen } from "./list";
import { api, AuditBox, Btn, download, saveBlob, send, SideTabs, useApp, useCapped, useUrlState, Working } from "./ui";

const CATS: [CoachCategory | "auto", string][] = [
  ["auto", "Auto (balanced)"],
  ["self_intro", "Self-intro"],
  ["behavioral", "Behavioural"],
  ["general", "General"],
  ["story", "My stories"],
  ["jd", "JD-related"],
  ["product", "Product"],
];
const CAT_NAME = Object.fromEntries(CATS) as Record<string, string>;
const MODES: [CoachMode, string, number, [number, number]][] = [
  ["30s", "30 seconds", 30, [55, 90]],
  ["2min", "2 minutes", 120, [230, 320]],
];
const WEAK: Record<string, string> = {
  too_long: "Too long", too_short: "Too short", unclear_situation: "Situation unclear", no_challenge: "No challenge stated",
  no_decision: "No decision stated", no_impact: "No impact stated", weak_relevance: "Weak link to the role", grammar: "Grammar", vague_wording: "Vague wording",
};
const ELEMENT: Record<string, string> = { situation: "Situation", challenge: "Challenge", decision: "Decision", impact: "Impact", relevance: "Role relevance" };
const words = (s: string) => s.trim().split(/\s+/).filter(Boolean).length;

type Recognition = { start: () => void; stop: () => void; onresult: ((e: { resultIndex: number; results: { isFinal: boolean; 0: { transcript: string } }[] }) => void) | null; onend: (() => void) | null; continuous: boolean; interimResults: boolean; lang: string };

export function CoachTab() {
  const { state, patch, t, toast, run, lang } = useApp();
  const [view, setView] = useUrlState<"practice" | "history">("coach", "practice", ["practice", "history"]);
  const coach = state.coach;
  const [items, moreItems] = useCapped(coach.items, 10);
  const setCoach = (c: CoachData) => patch({ coach: c });

  const [jdIds, setJdIds] = useState<string[]>([]);
  const [category, setCategory] = useState<CoachCategory | "auto">("auto");
  const [mode, setMode] = useState<CoachMode>("30s");
  const [prompt, setPrompt] = useState<CoachPrompt | null>(null);
  const [answer, setAnswer] = useState("");
  const [result, setResult] = useState<CoachItem | null>(null);
  // Feedback on the last attempt, kept at hand while the answer is rewritten.
  const [previous, setPrevious] = useState<CoachItem | null>(null);
  const [seconds, setSeconds] = useState(0);
  const [running, setRunning] = useState(false);
  const [listening, setListening] = useState(false);
  const [bankMode, setBankMode] = useState<"file" | "link" | "paste">("file");
  const [bankInput, setBankInput] = useState("");
  const fileRef = useRef<HTMLInputElement>(null);
  const [sources, setSources] = useState(false);
  // The question whose hint is showing, so a new question starts with it hidden.
  const [hintFor, setHintFor] = useState("");
  const { open, toggle } = useOpen();
  const [removing, setRemoving] = useState<CoachItem | null>(null);
  const rec = useRef<Recognition | null>(null);

  const [, , limit, [lo, hi]] = MODES.find((m) => m[0] === mode)!;

  useEffect(() => {
    if (!running) return;
    const id = setInterval(() => setSeconds((s) => s + 1), 1000);
    return () => clearInterval(id);
  }, [running]);

  const stopAll = () => {
    setRunning(false);
    rec.current?.stop();
    setListening(false);
  };

  /** Dictation through the browser, when it offers speech recognition (Chrome, Edge, Safari). */
  const dictate = () => {
    if (listening) return stopAll();
    const Ctor = (window as unknown as Record<string, new () => Recognition>).SpeechRecognition ?? (window as unknown as Record<string, new () => Recognition>).webkitSpeechRecognition;
    if (!Ctor) return toast(t("This browser has no dictation. Type your answer, or use Chrome."));
    const r = new Ctor();
    r.continuous = true;
    r.interimResults = false;
    r.lang = "en-US";
    r.onresult = (e) => {
      let text = "";
      for (let i = e.resultIndex; i < e.results.length; i++) if (e.results[i].isFinal) text += e.results[i][0].transcript;
      if (text) setAnswer((a) => `${a} ${text}`.trim());
    };
    r.onend = () => setListening(false);
    rec.current = r;
    r.start();
    setListening(true);
    setRunning(true);
  };

  const loadBank = (init: RequestInit) =>
    run("bank", async () => {
      const r = await api<{ coach: CoachData }>("/api/coach/bank", init);
      setCoach(r.coach);
      setBankInput("");
      toast(t("Story bank loaded."));
    });
  const json = (body: unknown): RequestInit => ({ method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });

  const next = (cat = category) =>
    run("coach-next", async () => {
      stopAll();
      const r = await send<{ prompt: CoachPrompt }>("POST", "/api/coach", { kind: "next", lang, category: cat, jdIds });
      setPrompt(r.prompt);
      setAnswer("");
      setResult(null);
      setPrevious(null);
      setSeconds(0);
    });

  const feedback = () =>
    run("coach-feedback", async () => {
      stopAll();
      const r = await send<{ coach: CoachData; item: CoachItem }>("POST", "/api/coach", { kind: "feedback", lang, prompt, mode, answer, seconds, jdIds });
      setCoach(r.coach);
      setResult(r.item);
    });

  const again = (m: CoachMode) => {
    setMode(m);
    setPrevious(result);
    setResult(null);
    setSeconds(0);
  };

  const report = () => run("coach-report", async () => setCoach((await send<{ coach: CoachData }>("POST", "/api/coach", { kind: "report", lang })).coach));
  const removeItem = (id: string) => run("coach-del", async () => setCoach((await api<{ coach: CoachData }>(`/api/coach?id=${id}`, { method: "DELETE" })).coach));

  const count = words(answer);
  const fb = result?.feedback;
  const rep = coach.report;
  const reportMd = rep
    ? [`# Weekly interview practice report ${rep.at.slice(0, 10)}`, `Questions practised: ${rep.total}`, ...Object.entries(rep.counts).map(([k, v]) => `- ${CAT_NAME[k] ?? k}: ${v}`),
        "## Strengths", ...rep.output.strengths.map((x) => `- ${x}`), "## Weak areas", ...rep.output.weakAreas.map((x) => `- ${x}`), "## Prepare next", ...rep.output.prepare.map((x) => `- ${x}`),
        "## Delivery", `- 30 seconds: ${rep.output.delivery30}`, `- 2 minutes: ${rep.output.delivery2min}`].join("\n")
    : "";

  // Without a key a new report is only sample text, which must not replace a real one.
  const keepReport = !state.config.live && !!rep && !rep.demo;
  const jobNames = state.analyses.filter((a) => jdIds.includes(a.id)).map((a) => a.analysis.output.meta.company || t("Untitled"));

  const material = (
    <>
      <div className="row">
        <span className="sub">{t("Questions use")}{lang === "en" ? ": " : "："}{coach.storyBank.text ? `${t("Resume")}${lang === "en" ? ", " : "、"}${t("Story bank")}` : t("Resume")}{lang === "en" ? ". " : "。"}{t("Jobs to practise for")}{lang === "en" ? ": " : "："}{jobNames.join(", ") || t("None")}</span>
        <button type="button" className="textlink" onClick={() => setSources(true)}>{t("Change")}</button>
      </div>
      {sources && (
      <Dialog title={t("What questions use")} onClose={() => setSources(false)}>
        <h2>{t("What questions use")}</h2>
        <div className="plain">
          <div className="f">
            <span>{t("Story bank")}</span>
            {coach.storyBank.text ? (
              <small>{coach.storyBank.name}, {coach.storyBank.text.length.toLocaleString()} {t("characters")}, {coach.storyBank.updatedAt?.slice(0, 10)}</small>
            ) : (
              <small>{t("Your own stories make the questions and feedback specific to you. Without one the coach uses your resume only.")}</small>
            )}
            <div className="pills sm" role="tablist">
              {([["file", "Upload file"], ["link", "Google Drive link"], ["paste", "Paste text"]] as const).map(([id, label]) => (
                <button key={id} role="tab" aria-selected={bankMode === id} onClick={() => { setBankMode(id); setBankInput(""); }}>{t(label)}</button>
              ))}
            </div>
            {bankMode === "file" && (
              <div className="row">
                <input ref={fileRef} type="file" hidden accept=".docx,.pdf,.txt,.md,.csv" onChange={(e) => { const f = e.target.files?.[0]; if (f) { const form = new FormData(); form.append("file", f); loadBank({ method: "POST", body: form }); } e.target.value = ""; }} />
                <Btn small busyKey="bank" onClick={() => fileRef.current?.click()}>{t("Choose file")}</Btn>
                <small>.docx, .pdf, .txt, .md, .csv</small>
              </div>
            )}
            {bankMode === "link" && (
              <>
                <details>
                  <summary className="sub">{t("The file must be shared as \"Anyone with the link\"")}</summary>
                  <small>{t("Google Drive: the link only works when the file is shared as \"Anyone with the link\" (Share → General access). Private files cannot be read because the app never signs in to Google; download those and upload the file instead. Google Sheets are read as the first tab unless the link points to another tab.")}</small>
                </details>
                <input type="url" id="bank-link" aria-label={t("Google Drive link")} placeholder="https://docs.google.com/…" value={bankInput} onChange={(e) => setBankInput(e.target.value)} />
                <div className="row"><Btn small busyKey="bank" disabled={!bankInput.trim()} onClick={() => loadBank(json({ link: bankInput.trim() }))}>{t("Read link")}</Btn></div>
              </>
            )}
            {bankMode === "paste" && (
              <>
                <textarea id="bank-text" aria-label={t("Paste text")} style={{ minHeight: 120 }} value={bankInput} onChange={(e) => setBankInput(e.target.value)} />
                <div className="row"><Btn small busyKey="bank" disabled={bankInput.trim().length < 80} onClick={() => loadBank(json({ text: bankInput }))}>{t("Save stories")}</Btn></div>
              </>
            )}
          </div>
          <div className="f">
            <span>{t("Jobs to practise for")}</span>
            {state.analyses.length === 0 ? (
              <small>{t("No analysed jobs yet. Analyse a JD in step 3 to practise for it.")}</small>
            ) : (
              state.analyses.map((a) => {
                const n = a.actions.interview?.output.questions.length ?? 0;
                return (
                  <label className="check" key={a.id}>
                    <input type="checkbox" id={`coach-jd-${a.id}`} checked={jdIds.includes(a.id)} onChange={(e) => setJdIds(e.target.checked ? [...jdIds, a.id] : jdIds.filter((x) => x !== a.id))} />
                    <span>{a.analysis.output.meta.company || t("Untitled")}, {a.analysis.output.meta.title} <small>{n ? `${n} ${t("prepared questions from step 3")}` : t("no prepared questions yet; the coach writes them from the JD")}</small></span>
                  </label>
                );
              })
            )}
          </div>
        </div>
        <div className="row"><button type="button" className="btn p" onClick={() => setSources(false)}>{t("Done")}</button></div>
      </Dialog>
      )}
    </>
  );

  const practice = (
      <div className="card">
        <div className="row">
          <h2 className="grow">{t("Practice")}</h2>
          <select className="compact" aria-label={t("Category")} value={category} onChange={(e) => setCategory(e.target.value as CoachCategory | "auto")}>
            {CATS.map(([id, label]) => <option key={id} value={id}>{t(label)}</option>)}
          </select>
          <div className="pills sm" role="tablist">
            {MODES.map(([id, label]) => <button key={id} role="tab" aria-selected={mode === id} onClick={() => setMode(id)}>{t(label)}</button>)}
          </div>
        </div>
        {material}
        {!prompt && (
          <div className="row">
            <Btn primary busyKey="coach-next" disabled={!state.profile.savedAt} onClick={() => next()}>{t("Get a question")}</Btn>
          </div>
        )}

        {prompt && (
          <div className="plain">
            <div className="qcard" style={{ padding: 16, display: "grid", gap: 8 }}>
              <div className="row">
                <span className="badge">{t(CAT_NAME[prompt.category])}</span>
                {prompt.source && <span className="sub">{prompt.source}</span>}
                {prompt.audit && !prompt.audit.demo && !prompt.audit.approved && <span className="badge bad">{t("Not approved")}</span>}
              </div>
              <p className="qq" style={{ fontWeight: 600 }}>{prompt.question}</p>
              {(prompt.storyHint || prompt.why) && (
                <>
                  <div><button type="button" className="textlink" aria-expanded={hintFor === prompt.question} onClick={() => setHintFor(hintFor === prompt.question ? "" : prompt.question)}>{t(hintFor === prompt.question ? "Hide hint" : "Show hint")}</button></div>
                  {hintFor === prompt.question && <div className="sub">{prompt.storyHint && <p>{prompt.storyHint}</p>}{prompt.why && <p>{prompt.why}</p>}</div>}
                </>
              )}
            </div>

            {!result && (
              <>
                <div className="row">
                  <button type="button" className="btn" onClick={() => (running ? stopAll() : setRunning(true))}>{t(running ? "Stop timer" : "Start timer")}</button>
                  <button type="button" className="btn" onClick={dictate}>{t(listening ? "Stop dictation" : "Dictate answer")}</button>
                  <span className="grow" />
                  <b style={{ fontVariantNumeric: "tabular-nums", color: seconds > limit ? "var(--bad)" : "inherit" }}>{Math.floor(seconds / 60)}:{String(seconds % 60).padStart(2, "0")} / {Math.floor(limit / 60)}:{String(limit % 60).padStart(2, "0")}</b>
                </div>
                <textarea id="coach-answer" aria-label={t("Your answer")} style={{ minHeight: mode === "30s" ? 120 : 220 }} placeholder={t("Speak with dictation or type your answer in English.")} value={answer} onChange={(e) => setAnswer(e.target.value)} />
                <div className="row">
                  <span className="grow"><span className={count > hi ? "badge bad" : "sub"}>{count} {t("words")}</span> <span className="sub">({t("Aim for")} {lo}–{hi}{mode === "30s" ? `, ${t("about 5 sentences")}` : ""})</span></span>
                  <Btn small busyKey="coach-next" onClick={() => next()}>{t("Next question")}</Btn>
                  {count < 8
                    ? <button type="button" className="btn p off" onClick={() => toast(t("Write at least 8 words to get feedback."))}>{t("Get feedback")}</button>
                    : <Btn primary busyKey="coach-feedback" onClick={feedback}>{t("Get feedback")}</Btn>}
                </div>
                <Working busyKey="coach-feedback" />
                {previous && (
                  <details className="sub">
                    <summary>
                      {t("Last feedback")}: {previous.feedback.score}.{previous.feedback.content.filter((c) => !c.present).map((c) => ` ✕ ${t(ELEMENT[c.element])}.`)}
                      {previous.feedback.weaknesses.filter((w) => w === "too_long" || w === "too_short").map((w) => ` ${t(WEAK[w])}.`)}
                    </summary>
                    <p><b>{previous.feedback.headline}</b></p>
                    {[...previous.feedback.content].sort((a, b) => Number(b.present) - Number(a.present)).map((c) => (
                      <p key={c.element}><span className={`badge ${c.present ? "good" : "bad"}`}>{c.present ? "✓" : "✕"}</span> <b>{t(ELEMENT[c.element])}</b> {c.note}</p>
                    ))}
                  </details>
                )}
              </>
            )}

            {result && fb && (
              <div className="plain">
                <div className="gate">
                  <div className="big">{fb.score}</div>
                  <div className="grow">
                    <p><b>{fb.headline}</b></p>
                    <p className="sub">{fb.delivery}</p>
                    <div className="row" style={{ marginTop: 4 }}>{fb.weaknesses.map((w) => <span key={w} className="badge bad">{t(WEAK[w] ?? w)}</span>)}</div>
                  </div>
                </div>
                <div className="revs">
                  {[...fb.content].sort((a, b) => Number(b.present) - Number(a.present)).map((c) => (
                    <div className="rev" key={c.element}>
                      <span><span className={`badge ${c.present ? "good" : "bad"}`}>{c.present ? "✓" : "✕"}</span> <b>{t(ELEMENT[c.element])}</b></span>
                      <span className="sub">{c.note}</span>
                    </div>
                  ))}
                </div>
                {fb.english.length > 0 && (
                  <div className="it">
                    <h3>{t("English")}</h3>
                    {fb.english.map((e, i) => <p key={i}><del>{e.original}</del> <ins>{e.better}</ins> <span className="sub">{e.why}</span></p>)}
                  </div>
                )}
                {fb.tighter && (
                  <div className="it">
                    <h3>{t("Tighter version, in your own facts")}</h3>
                    <p className="rw msg">{fb.tighter}</p>
                    <p className="sub">{words(fb.tighter)} {t("words")}</p>
                  </div>
                )}
                {fb.confirm.length > 0 && (
                  <div className="it">
                    <h3>{t("Confirm before you use this answer")}</h3>
                    <ul>{fb.confirm.map((x) => <li key={x}>{x}</li>)}</ul>
                  </div>
                )}
                {result.feedbackAudit?.demo && <p className="sub">{t("Sample feedback is not saved to your history.")}</p>}
                {result.feedbackAudit && <AuditBox r={result.feedbackAudit} title="Review of this feedback" />}
                <details className="sub"><summary>{t("Your answer")}</summary><p className="msg">{result.answer}</p></details>
                <div className="row">
                  <button type="button" className="btn" onClick={() => again(mode)}>{t("Try this question again")}</button>
                  <button type="button" className="btn" onClick={() => again(mode === "30s" ? "2min" : "30s")}>{t(mode === "30s" ? "Now the 2-minute version" : "Now the 30-second version")}</button>
                  <Btn primary busyKey="coach-next" onClick={() => next()}>{t("Next question")}</Btn>
                </div>
              </div>
            )}
          </div>
        )}
      </div>
  );

  const history = (
      <div className="card">
        <div className="row">
          <h2 className="grow">{t("History and weekly report")}</h2>
          <Btn small busyKey="coach-report" disabled={coach.items.length === 0 || keepReport} onClick={report}>{t("Write weekly report")}</Btn>
          <button type="button" className="btn s" disabled={coach.items.length === 0} onClick={() => download("/api/coach", toast)}>{t("Download practice log")}</button>
        </div>
        <Working busyKey="coach-report" />
        {keepReport && <p className="sub">{t("No API key, so these results are kept.")}</p>}
        {rep && (
          <div className="it">
            <div className="row">
              <h3 className="grow">{t("Last 7 days")}: {t("Questions")} {rep.total} <span className="sub">{rep.at.slice(0, 10)}</span></h3>
              {rep.demo && <span className="badge warn">{t("Sample output")}</span>}
              <button type="button" className="btn s" onClick={() => saveBlob(new Blob([reportMd], { type: "text/markdown" }), `weekly-report-${rep.at.slice(0, 10)}.md`)}>{t("Download report")}</button>
            </div>
            <div className="row">{Object.entries(rep.counts).map(([k, v]) => <span className="chip" key={k}>{t(CAT_NAME[k] ?? k)} {v}</span>)}</div>
            <div className="plain">
              {([["Recurring strengths", rep.output.strengths], ["Weak areas", rep.output.weakAreas], ["Prepare next", rep.output.prepare]] as const).map(([title, list]) => (
                <div className="rev" key={title}><b>{t(title)}</b>{list.length ? <ul>{list.map((x) => <li key={x}>{t(WEAK[x.replace(/ \(\d+x\)$/, "")] ?? x)}{/ \(\d+x\)$/.exec(x)?.[0] ?? ""}</li>)}</ul> : <span className="sub">{t("None")}</span>}</div>
              ))}
            </div>
            {rep.output.delivery30 && <p className="sub"><b>{t("30 seconds")}</b>: {rep.output.delivery30}</p>}
            {rep.output.delivery2min && <p className="sub"><b>{t("2 minutes")}</b>: {rep.output.delivery2min}</p>}
            {rep.audit && <AuditBox r={rep.audit} title="Review of this report" />}
          </div>
        )}
        {coach.items.length === 0 ? (
          <p className="sub">{t("No practice yet. Your answers and scores will be listed here.")}</p>
        ) : (
          <div>
            {items.map((i) => (
              <Row
                key={i.id}
                open={open === i.id}
                onToggle={() => toggle(i.id)}
                onRemove={() => setRemoving(i)}
                head={<><b>{i.question}</b><span className="sub"><span className="nowrap">{i.at.slice(0, 10)}</span>, {t(CAT_NAME[i.category])}, {t(i.mode === "30s" ? "30 seconds" : "2 minutes")}</span></>}
                actions={<span className="sub">{t("Score")} <b>{i.feedback.score}</b></span>}
              >
                <p>{i.feedback.headline}</p>
                <p className="msg">{i.answer}</p>
              </Row>
            ))}
            {moreItems}
          </div>
        )}
      </div>
  );

  return (
    <div className="plain">
      {!state.profile.savedAt && <p className="note">{t("Save your profile first. The coach uses your resume.")}</p>}
      <SideTabs
        value={view}
        onChange={setView}
        items={[{ id: "practice", label: t("Practice") }, { id: "history", label: t("History and weekly report") }]}
        panes={{ practice, history }}
      />
      {removing && <ConfirmDelete title={t("Delete this practice answer?")} name={removing.question} onDelete={() => removeItem(removing.id)} onClose={() => setRemoving(null)} />}
    </div>
  );
}
