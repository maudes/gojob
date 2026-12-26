"use client";

import { Fragment, useEffect, useState, type ReactNode } from "react";
import { COMPANY_STATUSES, WISH_DECISIONS, type LinkStatus, type ScoutData, type ScoutSettings, type WatchCompany, type WishJob } from "@/lib/schemas";
import { PeopleList } from "./People";
import { api, AuditBox, Btn, Chips, LabelBadge, Quote, RetryButton, ReviewFlag, send, SideTabs, useApp, useCapped, useUrlState, Working } from "./ui";

type View = "scan" | "jobs" | "companies";
type Part = "jobs" | "companies";
type Res = { scout: ScoutData };

const VISA = { offered: ["Sponsorship stated", "good"], not_mentioned: ["Visa not mentioned", "warn"], needs_confirmation: ["Visa needs confirmation", "warn"] } as const;
const HEAT = { warming: ["Warming", "good"], steady: ["Steady", ""], cooling: ["Cooling", "bad"], unknown: ["No clear signal", "warn"] } as const;
const LINK: Record<LinkStatus, [string, string]> = { verified: ["Link opened and read", "good"], unverified: ["Could not read the page. Open it to check", "warn"], sample: ["Not checked", "warn"] };
const day = (iso: string | null) => (iso ? iso.slice(0, 10) : "");
const isLink = (u: string) => /^https?:\/\//.test(u);

/** One line with its actions always in view; the rest opens below it. */
function Row({ open, onToggle, head, actions, onRemove, children }: { open: boolean; onToggle: () => void; head: ReactNode; actions: ReactNode; onRemove: () => void; children: ReactNode }) {
  const { t } = useApp();
  return (
    <div className="it listrow">
      <div className="entry-head">
        <button type="button" className="fold" aria-expanded={open} onClick={onToggle}>{head}</button>
        <div className="entry-actions">{actions}</div>
        <button type="button" className="btn s entry-remove" aria-label={t("Delete row")} onClick={onRemove}>✕</button>
      </div>
      <div className="plain" hidden={!open}>{children}</div>
    </div>
  );
}

function useOpen() {
  const [open, setOpen] = useState<string | null>(null);
  return { open, setOpen, toggle: (id: string) => setOpen(open === id ? null : id) };
}

/* ---------- Headhunter scan ---------- */

function useScout() {
  const app = useApp();
  const apply = (r: Res | undefined) => {
    if (r) app.patch({ scout: r.scout });
    return r;
  };
  const post = (key: string, body: Record<string, unknown>) => app.run(key, async () => apply(await send<Res>("POST", "/api/scout", { lang: app.lang, ...body })));
  return { ...app, scout: app.state.scout, post, apply };
}

export function ScoutTab() {
  const { state, scout, t, toast, post } = useScout();
  const [view, setView] = useUrlState<View>("find", "scan", ["scan", "jobs", "companies"]);
  const p = state.profile;
  // Criteria saved before a field existed get its default.
  const defaults: ScoutSettings = { regions: p.regions.length ? p.regions : ["Global remote"], languages: ["English"], industries: p.domains.slice(0, 6), visaSupport: true, relocation: true, notes: "" };
  const stored: ScoutSettings = { ...defaults, ...scout.settings };
  const [settings, setSettings] = useState<ScoutSettings>(stored);
  const same = (a: ScoutSettings, b: ScoutSettings) => (Object.keys(defaults) as (keyof ScoutSettings)[]).every((k) => JSON.stringify(a[k]) === JSON.stringify(b[k]));
  const report = scout.report;
  const o = report?.output;
  // Suggestions the candidate has not decided on yet.
  const lower = (values: string[]) => new Set(values.map((v) => v.trim().toLowerCase()));
  const goneCompanies = lower([...scout.companies.map((c) => c.company), ...scout.rejected]);
  const goneJobs = lower([...scout.wishlist.map((j) => j.url), ...scout.rejectedJobs]);
  const newCompanies = (scout.companySearch?.output.companies ?? []).filter((c) => !goneCompanies.has(c.company.trim().toLowerCase()));
  const newJobs = (scout.jobSearch?.output.jobs ?? []).filter((j) => !goneJobs.has(j.url.trim().toLowerCase()));
  const [reviewing, setReviewing] = useState<Part | null>(null);
  // Without a key a new search only makes sample text, which must not replace real results.
  const kept = (r: ScoutReportView | null) => !state.config.live && !!r && !r.demo;

  const scan = () => post("scout", { kind: "run", settings });
  const saveSettings = async () => {
    const res = await post("save-settings", { kind: "saveSettings", settings });
    if (res?.scout.settings) {
      setSettings(res.scout.settings);
      toast(t("Criteria saved"));
    }
  };
  // The brief below was made with other criteria than the ones saved or on screen.
  const outdated = !!report && !same(settings, { ...defaults, ...(report.settings ?? scout.settings) });
  // The pop-up opens only when asked for, never on its own.
  const find = async (part: Part) => {
    const res = await post(`find-${part}`, { kind: "find", part });
    if (!res) return;
    const run = part === "jobs" ? res.scout.jobSearch : res.scout.companySearch;
    if (run?.output[part].length) setReviewing(part);
    else toast(t(part === "jobs" ? "No new openings found." : "No new companies found."));
  };
  const finder = (part: Part) => ({ keep: kept(part === "jobs" ? scout.jobSearch : scout.companySearch), ready: !!p.savedAt, onFind: () => find(part) });

  const scanPane = (
    <>
      {!state.profile.savedAt && <p className="note">{t("Save your profile first. The search is based on it.")}</p>}
      <div className="card">
        <div><h2>{t("Job scan")}</h2><p className="sub">{t("Searches use your profile and the criteria below.")}</p></div>
        <div className="f">
          <label htmlFor="scout-regions">{t("Regions")}</label>
          <Chips id="scout-regions" items={settings.regions} max={8} onChange={(regions) => setSettings({ ...settings, regions })} />
        </div>
        <div className="f">
          <label htmlFor="scout-langs">{t("Languages")} <small>{t("postings in other languages are excluded")}</small></label>
          <Chips id="scout-langs" items={settings.languages} max={4} onChange={(languages) => setSettings({ ...settings, languages })} />
        </div>
        <div className="f">
          <label htmlFor="scout-industries">{t("Industries")} <small>{t("starts from your profile")}</small></label>
          <Chips id="scout-industries" items={settings.industries} max={6} onChange={(industries) => setSettings({ ...settings, industries })} />
        </div>
        <div className="f">
          <span>{t("Nice to have")}</span>
          <div className="row">
            {([["visaSupport", "Visa sponsorship"], ["relocation", "Relocation support"]] as const).map(([key, label]) => (
              <label className="check" key={key}><input type="checkbox" checked={settings[key]} onChange={(e) => setSettings({ ...settings, [key]: e.target.checked })} />{t(label)}</label>
            ))}
          </div>
        </div>
        <div className="f">
          <label htmlFor="scout-notes">{t("Notes")} <small>{t("optional")}</small></label>
          <textarea id="scout-notes" style={{ minHeight: 64 }} maxLength={500} placeholder={t("For example: compare Europe with other regions; include adjacent industries.")} value={settings.notes} onChange={(e) => setSettings({ ...settings, notes: e.target.value })} />
        </div>
        <div className="row"><Btn primary busyKey="save-settings" disabled={!p.savedAt || same(settings, stored)} onClick={saveSettings}>{t("Save")}</Btn></div>
      </div>
      <div className="card">
        <div className="row">
          <div className="grow"><h2>{t("Market brief")}</h2>{report && <p className="sub">{t("Last 30 days, updated")} {day(report.at)}</p>}</div>
          {report ? <RetryButton runs={report.runs} demo={report.demo} feature="scout" busyKey="scout" onRetry={scan} label="Update brief" quiet /> : <Btn busyKey="scout" disabled={!p.savedAt} onClick={scan}>{t("Update brief")}</Btn>}
        </div>
        <Working busyKey="scout" />
        {!report && <p className="sub">{t("Takes several minutes.")}</p>}
        {outdated && <p className="note">{t("Your criteria changed. This brief is from before.")}</p>}
        {report && o && (
          <>
            <p><b>{o.headline}</b></p>
            <div>
              {o.regions.map((r) => (
                <div className="it" key={r.region}>
                  <div className="row">
                    <h3 className="grow">{r.region}</h3>
                    <div className="heat">
                      <span className={`badge ${HEAT[r.heat][1]}`}>{t(HEAT[r.heat][0])}</span>
                      {isLink(r.sourceUrl) ? <a href={r.sourceUrl} target="_blank" rel="noopener noreferrer">{t("Source")}</a> : <LabelBadge label="inference" bare />}
                    </div>
                  </div>
                  <p className="sub">{r.summary}</p>
                </div>
              ))}
            </div>
            {o.unreachable.length > 0 && <p className="sub">{t("Could not be opened this run")}: {o.unreachable.join("; ")}</p>}
          </>
        )}
      </div>
    </>
  );

  return (
    <>
    {reviewing === "companies" && scout.companySearch && newCompanies.length > 0 && <NewCompanies found={newCompanies} run={scout.companySearch} onClose={() => setReviewing(null)} />}
    {reviewing === "jobs" && scout.jobSearch && newJobs.length > 0 && <NewJobs found={newJobs} run={scout.jobSearch} onClose={() => setReviewing(null)} />}
    <SideTabs
      value={view}
      onChange={setView}
      items={[
        { id: "scan", label: t("Job scan") },
        { id: "jobs", label: t("Openings") },
        { id: "companies", label: t("Companies") },
      ]}
      panes={{ scan: scanPane, jobs: <Jobs {...finder("jobs")} />, companies: <Companies {...finder("companies")} /> }}
    />
    </>
  );
}

/* ---------- Jobs ---------- */

type Finder = { keep: boolean; ready: boolean; onFind: () => void };

const JOB_FORM: Field[] = [
  ["title", "Job position"],
  ["company", "Company"],
  ["location", "Location"],
  ["url", "Job link"],
  ["fit", "Why it fits"],
  ["notes", "Notes"],
];

function Jobs({ keep, ready, onFind }: Finder) {
  const { scout, t, toast, post, apply, run, patch, state, openJD, busy } = useScout();
  const rows = scout.wishlist;
  const { open, setOpen, toggle } = useOpen();
  // Turned-down jobs sink to the bottom.
  const [shown, more] = useCapped([...rows].sort((a, b) => Number(a.decision === "Pass") - Number(b.decision === "Pass")), 8);
  // null: closed. "new": adding. A row: changing that one.
  const [form, setForm] = useState<WishJob | "new" | null>(null);
  const [removing, setRemoving] = useState<WishJob | null>(null);
  const watched = new Set(scout.companies.map((c) => c.company.trim().toLowerCase()));
  const edit = (id: string, change: Partial<WishJob>) => patch({ scout: { ...state.scout, wishlist: rows.map((r) => (r.id === id ? { ...r, ...change } : r)) } });
  const commit = (id: string, change: Partial<WishJob>) => {
    edit(id, change);
    send("PATCH", "/api/scout", { list: "jobs", id, ...change }).catch(() => toast(t("Could not save the change.")));
  };
  const remove = (id: string) => run("wish", async () => apply(await api<Res>(`/api/scout?list=jobs&id=${id}`, { method: "DELETE" })));
  const save = async (draft: Draft) => {
    const link = draft.url.trim();
    if (link && rows.some((r) => r.url === link && (form === "new" || r.id !== form?.id))) return toast(t("This link is already in your list."));
    if (form === "new") {
      const res = await post("save", { kind: "saveJob", job: draft });
      if (res) setOpen(res.scout.wishlist[0].id);
    } else if (form) {
      commit(form.id, { ...draft, title: draft.title.trim() });
    }
    setForm(null);
  };
  const same = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();
  const tracked = (row: WishJob) => state.tracker.some((r) => (row.url && r.jobLink === row.url) || (!!row.company && same(r.company, row.company) && same(r.position, row.title)));

  return (
    <div className="card">
      <div className="row">
        <h2 className="grow">{t("Openings")}</h2>
        <Btn small busyKey="find-jobs" disabled={!ready || keep} onClick={onFind}>{t("Find new openings")}</Btn>
        <Btn small onClick={() => setForm("new")}>{t("+ Add job")}</Btn>
      </div>
      <Working busyKey="find-jobs" />
      {keep && <p className="sub">{t("No API key, so these results are kept.")}</p>}
      {rows.length === 0 && <p className="sub">{t("No jobs yet. Find new ones, or add one by hand.")}</p>}
      <div>
        {shown.map((row) => (
          <Row
            key={row.id}
            open={open === row.id}
            onToggle={() => toggle(row.id)}
            onRemove={() => setRemoving(row)}
            head={<><b>{row.title || t("Untitled")}</b><span className="sub">{[row.company, row.location].filter(Boolean).join(", ")}</span></>}
            actions={
              <>
                {tracked(row) ? <span className="badge good">{t("In your tracker")}</span> : (
                  <select id={`w-decision-${row.id}`} aria-label={t("Decision")} value={row.decision} onChange={(e) => commit(row.id, { decision: e.target.value as WishJob["decision"] })}>
                    {WISH_DECISIONS.filter((d) => d !== "Applied" || row.decision === d).map((d) => <option key={d} value={d}>{t(d)}</option>)}
                  </select>
                )}
                {isLink(row.url) ? <a className="btn s" href={row.url} target="_blank" rel="noopener noreferrer">{t("Open posting")}</a> : <button type="button" className="btn s" disabled>{t("Open posting")}</button>}
                <button type="button" className={`btn s${row.decision === "Want to apply" && !tracked(row) && isLink(row.url) ? " p" : ""}`} disabled={!isLink(row.url)} onClick={() => openJD(row.url)}>{t("Analyze")}</button>
              </>
            }
          >
            <Facts
              rows={[
                ["Why it fits", row.fit || EMPTY],
                ["Visa", row.visa],
                ["Posted", row.posted !== "unverified" && row.posted],
                ["Notes", row.notes || EMPTY],
                ["Company list", row.company && (watched.has(row.company.trim().toLowerCase())
                  ? t("In your companies")
                  : <button type="button" className="textlink" disabled={busy != null} onClick={() => post("save", { kind: "saveCompany", company: { company: row.company, roleType: row.title } })}>{t("Add to companies")}</button>)],
              ]}
            />
            {row.proof && <details><summary>{t("Proof")}</summary><p><Quote e={row.proof} /></p></details>}
            <EntryFoot date={`${t("Saved on")} ${day(row.savedAt)}`} onEdit={() => setForm(row)} />
          </Row>
        ))}
      </div>
      {more}
      {form && <RecordForm title={t(form === "new" ? "Add job" : "Edit job")} fields={JOB_FORM} row={form === "new" ? null : form} onSave={save} onClose={() => setForm(null)} />}
      {removing && <ConfirmDelete title={t("Delete this job?")} name={removing.title || t("Untitled")} onDelete={() => remove(removing.id)} onClose={() => setRemoving(null)} />}
    </div>
  );
}

/* ---------- Companies ---------- */

type Suggested = ScoutReportView["output"]["companies"][number];
type ScoutReportView = NonNullable<ScoutData["report"]>;

const EMPTY = "—";

/** Under an entry's details: when it was saved, and the way to change what is written there. Kept apart from the action buttons above. */
function EntryFoot({ date, onEdit }: { date: string; onEdit: () => void }) {
  const { t } = useApp();
  return (
    <div className="row">
      <span className="sub grow">{date}</span>
      <button type="button" className="textlink" onClick={onEdit}>{t("Edit details")}</button>
    </div>
  );
}

/** Label on the left, answer on the right, so a company can be read line by line. */
function Facts({ rows }: { rows: [string, ReactNode][] }) {
  const { t } = useApp();
  return (
    <dl className="facts">
      {rows.filter(([, value]) => value).map(([label, value]) => (
        <Fragment key={label}><dt>{t(label)}</dt><dd className={value === EMPTY ? "none" : undefined}>{value}</dd></Fragment>
      ))}
    </dl>
  );
}

function News({ signal, url, label }: { signal?: string; url?: string; label?: Suggested["label"] }) {
  const { t } = useApp();
  if (!signal) return null;
  return <>{signal} {url && isLink(url) && <a href={url} target="_blank" rel="noopener noreferrer">{t("Source")}</a>} {label && <LabelBadge label={label} />}</>;
}

function Dialog({ title, onClose, children }: { title: string; onClose: () => void; children: ReactNode }) {
  // On the window: a decided card takes the focused button away with it.
  useEffect(() => {
    const escape = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", escape);
    return () => window.removeEventListener("keydown", escape);
  });
  return (
    <div className="dlg">
      <div role="dialog" aria-modal="true" aria-label={title}>{children}</div>
    </div>
  );
}

type Choice = "watch" | "skip";
type FoundJob = ScoutReportView["output"]["jobs"][number];

/** Keep or turn down each suggestion. Closing leaves the rest for the next find. */
function Suggestions({ title, run, onClose, children }: { title: string; run: ScoutReportView; onClose: () => void; children: ReactNode }) {
  const { t } = useApp();
  return (
    <Dialog title={title} onClose={onClose}>
      <div className="row">
        <h2 className="grow">{title}</h2>
        <button type="button" className="btn s" autoFocus aria-label={t("Close")} onClick={onClose}>✕</button>
      </div>
      <p className="sub">{t("Check each source: the auditors only check what is said about you.")}</p>
      <ReviewFlag reviews={[run]} />
      {run.dropped > 0 && <p className="sub">{run.dropped} {t("items were removed because they had no real link.")}</p>}
      <div>{children}</div>
      <AuditBox r={run} />
    </Dialog>
  );
}

function Decide({ id, keep, link, onDecide }: { id: string; keep: string; link: ReactNode; onDecide: (choice: Choice) => void }) {
  const { t } = useApp();
  return (
    <div className="row">
      <div className="grow">{link}</div>
      <Btn small busyKey={`decide-${id}`} onClick={() => onDecide("skip")}>{t("Not for me")}</Btn>
      <Btn primary small busyKey={`decide-${id}`} onClick={() => onDecide("watch")}>{t(keep)}</Btn>
    </div>
  );
}

function NewCompanies({ found, run, onClose }: { found: Suggested[]; run: ScoutReportView; onClose: () => void }) {
  const { t, post } = useScout();
  return (
    <Suggestions title={`${t("New companies")} (${found.length})`} run={run} onClose={onClose}>
      {found.map((c) => (
        <div className="it" key={c.company}>
          <div><h3>{c.company}</h3><p className="sub">{c.roleType}</p></div>
          <Facts
            rows={[
              ["Why", c.why],
              ["Recent news", <News key="n" signal={c.signal} url={c.signalUrl} label={c.label} />],
              ["How to approach", c.approach],
            ]}
          />
          <details><summary>{t("Proof")}</summary><p><Quote e={c.proof} failed={run.quoteCheck.failed} /></p></details>
          <Decide id={c.company} keep="Keep watching" link={isLink(c.url) && <a href={c.url} target="_blank" rel="noopener noreferrer">{t("Careers page")}</a>} onDecide={(choice) => post(`decide-${c.company}`, { kind: "decide", choice, name: c.company })} />
        </div>
      ))}
    </Suggestions>
  );
}

function NewJobs({ found, run, onClose }: { found: FoundJob[]; run: ScoutReportView; onClose: () => void }) {
  const { t, post } = useScout();
  return (
    <Suggestions title={`${t("New openings")} (${found.length})`} run={run} onClose={onClose}>
      {found.map((j) => (
        <div className="it" key={j.url}>
          <div className="row">
            <div className="grow"><h3>{j.title}</h3><p className="sub">{j.company}, {j.location}</p></div>
            <span className={`badge ${VISA[j.visa][1]}`}>{t(VISA[j.visa][0])}</span>
          </div>
          <Facts
            rows={[
              ["Why it fits", j.fit],
              ["Visa", j.visaNote],
              ["Posted", j.posted !== "unverified" && j.posted],
            ]}
          />
          {run.links[j.url] === "unverified" && <p className="note">{t(LINK.unverified[0])}</p>}
          <details><summary>{t("Proof")}</summary><p><Quote e={j.proof} failed={run.quoteCheck.failed} /></p></details>
          <Decide id={j.url} keep="Add to list" link={<a href={j.url} target="_blank" rel="noopener noreferrer">{t("Open posting")}</a>} onDecide={(choice) => post(`decide-${j.url}`, { kind: "decide", list: "jobs", choice, url: j.url })} />
        </div>
      ))}
    </Suggestions>
  );
}

const COMPANY_FORM: Field[] = [
  ["company", "Company"],
  ["careersUrl", "Careers page"],
  ["why", "Why this company"],
  ["contact", "Contact and outreach"],
  ["notes", "Notes"],
];
type Field = [string, string];
type Draft = Record<string, string>;

/** Add or change a job or a company. Nothing is stored until Save. The first field is required. */
function RecordForm({ title, fields, row, taken = [], onSave, onClose }: { title: string; fields: Field[]; row: object | null; taken?: string[]; onSave: (draft: Draft) => void; onClose: () => void }) {
  const { t, busy } = useScout();
  const [draft, setDraft] = useState<Draft>(() => Object.fromEntries(fields.map(([field]) => [field, (row as Draft | null)?.[field] ?? ""])));
  const [required] = fields[0];
  const name = draft[required].trim().toLowerCase();
  const duplicate = name !== ((row as Draft | null)?.[required]?.trim().toLowerCase() ?? "") && taken.includes(name);
  return (
    <Dialog title={title} onClose={onClose}>
      <form className="plain" onSubmit={(e) => { e.preventDefault(); onSave(draft); }}>
        <h2>{title}</h2>
        {fields.map(([field, label], i) => (
          <label className="f" key={field}>{t(label)}<input type="text" autoFocus={i === 0} required={i === 0} value={draft[field]} onChange={(e) => setDraft({ ...draft, [field]: e.target.value })} /></label>
        ))}
        {duplicate && <p className="note bad">{t("This company is already in your list.")}</p>}
        <div className="row">
          <button type="submit" className="btn p" disabled={!name || duplicate || busy != null}>{t("Save")}</button>
          <button type="button" className="btn" onClick={onClose}>{t("Cancel")}</button>
        </div>
      </form>
    </Dialog>
  );
}

function ConfirmDelete({ title, name, onDelete, onClose }: { title: string; name: string; onDelete: () => void; onClose: () => void }) {
  const { t } = useApp();
  return (
    <Dialog title={title} onClose={onClose}>
      <h2>{title}</h2>
      <p>{name}</p>
      <div className="row">
        <button type="button" className="btn p" autoFocus onClick={onClose}>{t("Cancel")}</button>
        <button type="button" className="btn" onClick={() => { onDelete(); onClose(); }}>{t("Delete")}</button>
      </div>
    </Dialog>
  );
}

function Companies({ keep, ready, onFind }: Finder) {
  const { scout, t, lang, toast, post, apply, run, patch, state, openJD } = useScout();
  const rows = scout.companies;
  const { open, setOpen, toggle } = useOpen();
  const [removing, setRemoving] = useState<WatchCompany | null>(null);
  const saved = new Set(scout.wishlist.map((j) => j.url));
  const edit = (id: string, change: Partial<WatchCompany>) => patch({ scout: { ...state.scout, companies: rows.map((r) => (r.id === id ? { ...r, ...change } : r)) } });
  const commit = (id: string, change: Partial<WatchCompany>) => {
    edit(id, change);
    send("PATCH", "/api/scout", { list: "companies", id, ...change }).catch(() => toast(t("Could not save the change.")));
  };
  const remove = (id: string) => run("co", async () => apply(await api<Res>(`/api/scout?list=companies&id=${id}`, { method: "DELETE" })));
  // null: closed. "new": adding. A row: changing that one.
  const [form, setForm] = useState<WatchCompany | "new" | null>(null);
  const save = async (draft: Draft) => {
    if (form === "new") {
      const res = await post("save", { kind: "saveCompany", company: draft });
      if (res) setOpen(res.scout.companies[0].id);
    } else if (form) {
      commit(form.id, { ...draft, company: draft.company.trim() });
    }
    setForm(null);
  };
  const search = async (id: string, kind: "checkCompany" | "people") => {
    setOpen(id);
    await post(`${kind}-${id}`, { kind, id });
  };
  const count = (n: number, one: string, many: string) => `${n} ${t(n === 1 ? one : many)}`;
  // What the last search for openings means for the candidate.
  const jobsAt = (row: WatchCompany) => {
    if (!row.lastChecked) return <span className="sub">{t("Openings not checked yet")}</span>;
    const waiting = row.openings.filter((x) => !saved.has(x.url)).length;
    if (waiting) return <span className="badge warn">{count(waiting, "opening to check", "openings to check")}</span>;
    return <span className="sub">{row.openings.length ? t("Openings are in your job list") : t("No fitting opening now")}. {day(row.lastChecked)}</span>;
  };
  const contacts = (row: WatchCompany) => row.people && <span className="sub">{count(row.people.output.targets.length, "contact", "contacts")}</span>;

  return (
    <div className="card">
      <div className="row">
        <h2 className="grow">{t("Companies")}</h2>
        <Btn small busyKey="find-companies" disabled={!ready || keep} onClick={onFind}>{t("Find new companies")}</Btn>
        <Btn small onClick={() => setForm("new")}>{t("+ Add company")}</Btn>
      </div>
      <Working busyKey="find-companies" />
      {keep && <p className="sub">{t("No API key, so these results are kept.")}</p>}
      {rows.length === 0 && <p className="sub">{t("No companies yet. Find new ones, or add one by hand.")}</p>}
      <div>
        {rows.map((row) => {
          const keepOpenings = !state.config.live && row.openingsAudit?.demo === false;
          const keepPeople = !state.config.live && row.people?.demo === false;
          return (
            <Row
              key={row.id}
              open={open === row.id}
              onToggle={() => toggle(row.id)}
              onRemove={() => setRemoving(row)}
              head={<><b>{row.company || t("Untitled")}</b>{jobsAt(row)}{contacts(row)}</>}
              actions={
                <>
                  <select id={`c-status-${row.id}`} aria-label={t("Contacts")} value={row.status} onChange={(e) => commit(row.id, { status: e.target.value as WatchCompany["status"] })}>
                    {COMPANY_STATUSES.map((s) => <option key={s} value={s}>{`${t("Contacts")}${lang === "en" ? ": " : "："}${t(s)}`}</option>)}
                  </select>
                  <Btn small busyKey={`checkCompany-${row.id}`} disabled={keepOpenings || !row.company.trim()} onClick={() => search(row.id, "checkCompany")}>{t("Find openings")}</Btn>
                  <Btn small busyKey={`people-${row.id}`} disabled={keepPeople || !row.company.trim()} onClick={() => search(row.id, "people")}>{t("Find contacts")}</Btn>
                </>
              }
            >
              <Working busyKey={`checkCompany-${row.id}`} />
              <Working busyKey={`people-${row.id}`} />
              {(keepOpenings || keepPeople) && <p className="sub">{t("No API key, so these results are kept.")}</p>}
              <Facts
                rows={[
                  ["Why", row.why || EMPTY],
                  ["Recent news", row.signal && <News signal={row.signal} url={row.signalUrl} label={row.label} />],
                  ["How to approach", row.contact || EMPTY],
                  ["Careers page", isLink(row.careersUrl) ? <a href={row.careersUrl} target="_blank" rel="noopener noreferrer">{row.careersUrl}</a> : row.careersUrl || EMPTY],
                  ["Notes", row.notes || EMPTY],
                ]}
              />
              {row.proof && <details><summary>{t("Proof")}</summary><p><Quote e={row.proof} /></p></details>}
              <EntryFoot date={`${t("Added on")} ${day(row.addedAt)}`} onEdit={() => setForm(row)} />
              {row.lastChecked && row.openings.length === 0 && <p className="sub">{t("No fitting opening found at the last check.")}</p>}
              {row.openings.map((x) => (
                <div className="it" key={x.url}>
                  <div className="row">
                    <div className="grow"><h3>{x.title}</h3><p className="sub">{x.location}, {t("First seen")} {day(x.firstSeen)}</p></div>
                    {x.isNew && <span className="badge good">{t("New")}</span>}
                    <span className={`badge ${LINK[x.link][1]}`}>{t(LINK[x.link][0])}</span>
                    <a href={x.url} target="_blank" rel="noopener noreferrer">{t("Open posting")}</a>
                    <button type="button" className="btn s" onClick={() => openJD(x.url)}>{t("Analyze")}</button>
                    <Btn small busyKey="save" disabled={saved.has(x.url)} onClick={() => post("save", { kind: "saveJob", job: { company: row.company, title: x.title, location: x.location, url: x.url, fit: x.fit } })}>{t(saved.has(x.url) ? "In job list" : "Add to job list")}</Btn>
                  </div>
                  <p className="sub">{x.fit}</p>
                </div>
              ))}
              {row.openingsNote && <p className="sub">{row.openingsNote}</p>}
              {row.openingsAudit && <AuditBox r={row.openingsAudit} />}
              {row.people && (
                <>
                  <h3>{t("People to reach")}</h3>
                  <p className="sub">{t("Open each profile to check it before sending.")}</p>
                  <PeopleList
                    onSave={(person, message, text) => post("save-message", { kind: "editMessage", id: row.id, person, message, text })}
                    targets={row.people.output.targets}
                    action={(p) => <button type="button" className="btn s" onClick={() => { commit(row.id, { contact: `${p.name}, ${p.title}` }); toast(t("Saved as the contact for this company.")); }}>{t("Save as my contact for this company")}</button>}
                  />
                  <AuditBox r={row.people} />
                </>
              )}
            </Row>
          );
        })}
      </div>
      {form && <RecordForm title={t(form === "new" ? "Add company" : "Edit company")} fields={COMPANY_FORM} row={form === "new" ? null : form} taken={rows.map((r) => r.company.trim().toLowerCase())} onSave={save} onClose={() => setForm(null)} />}
      {removing && <ConfirmDelete title={t("Delete this company?")} name={removing.company || t("Untitled")} onDelete={() => remove(removing.id)} onClose={() => setRemoving(null)} />}
    </div>
  );
}
