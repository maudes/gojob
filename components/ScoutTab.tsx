"use client";

import { Fragment, useEffect, useState, type ReactNode } from "react";
import { COMPANY_STATUSES, WISH_DECISIONS, type LinkStatus, type ScoutData, type ScoutJob, type ScoutSettings, type WatchCompany, type WishJob } from "@/lib/schemas";
import { PeopleList } from "./People";
import { api, AuditBox, Btn, Chips, LabelBadge, Quote, RetryButton, ReviewFlag, send, SideTabs, useApp, useCapped, useUrlState, Working } from "./ui";

type View = "scan" | "jobs" | "companies" | "wish";
type Res = { scout: ScoutData };

const VISA = { offered: ["Sponsorship stated", "good"], not_mentioned: ["Visa not mentioned", "warn"], needs_confirmation: ["Visa needs confirmation", "warn"] } as const;
const HEAT = { warming: ["Warming", "good"], steady: ["Steady", ""], cooling: ["Cooling", "bad"], unknown: ["No clear signal", "warn"] } as const;
const LINK: Record<LinkStatus, [string, string]> = { verified: ["Link opened and read", "good"], unverified: ["Could not read the page. Open it to check", "warn"], sample: ["Not checked", "warn"] };
const day = (iso: string | null) => (iso ? iso.slice(0, 10) : "");
const isLink = (u: string) => /^https?:\/\//.test(u);

/** One line with its actions always in view; the rest opens below it. */
function Row({ open, onToggle, head, actions, children }: { open: boolean; onToggle: () => void; head: ReactNode; actions: ReactNode; children: ReactNode }) {
  return (
    <div className="it">
      <div className="row">
        <button type="button" className="fold grow" aria-expanded={open} onClick={onToggle}>{head}</button>
        {actions}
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
  const { state, scout, t, toast, post, openJD } = useScout();
  const [view, setView] = useUrlState<View>("find", "scan", ["scan", "jobs", "companies", "wish"]);
  const jobRow = useOpen();
  const p = state.profile;
  const [settings, setSettings] = useState<ScoutSettings>(scout.settings ?? { regions: p.regions.length ? p.regions : ["Global remote"], languages: ["English"], notes: "" });
  const report = scout.report;
  const o = report?.output;
  const [jobs, moreJobs] = useCapped(o?.jobs ?? [], 5);
  const saved = new Set(scout.wishlist.map((j) => j.url));
  const watched = new Set(scout.companies.map((c) => c.company.trim().toLowerCase()));
  // Suggestions the candidate has not decided on yet.
  const turnedDown = new Set(scout.rejected.map((n) => n.trim().toLowerCase()));
  const pending = (o?.companies ?? []).filter((c) => !watched.has(c.company.trim().toLowerCase()) && !turnedDown.has(c.company.trim().toLowerCase()));
  const [reviewing, setReviewing] = useState(false);
  // Without a key a new search only makes sample text, which must not replace real results.
  const keep = !state.config.live && !!report && !report.demo;
  const kept = keep && <p className="sub">{t("No API key, so these results are kept.")}</p>;

  const scan = () => post("scout", { kind: "run", settings });
  const refresh = (part: "jobs" | "companies") => post(`refresh-${part}`, { kind: "refresh", part });
  // The pop-up opens only when asked for, never on its own.
  const findCompanies = async () => {
    const res = await refresh("companies");
    if (!res) return;
    if (res.scout.report?.output.companies.length) setReviewing(true);
    else toast(t("No new companies found."));
  };
  const saveJob = async (j: ScoutJob) => {
    if (await post("save", { kind: "saveJob", job: { ...j, visa: j.visaNote || t(VISA[j.visa][0]) } })) toast(t("Saved to your wish list."));
  };
  const watch = async (company: string, extra: Partial<WatchCompany> = {}) => {
    if (await post("save", { kind: "saveCompany", company: { company, ...extra } })) toast(t("Added to your companies."));
  };

  const none = (title: string) => (
    <div className="card">
      <h2>{t(title)}</h2>
      <p className="sub">{t("Run today's scan first. The results appear here.")}</p>
    </div>
  );

  const scanPane = (
    <>
      {!state.profile.savedAt && <p className="note">{t("Save your profile first. The search is based on it.")}</p>}
      <div className="card">
        <h2>{t("Job scan")}</h2>
        <div className="f">
          <label htmlFor="scout-regions">{t("Regions to scan")}</label>
          <Chips id="scout-regions" items={settings.regions} max={8} onChange={(regions) => setSettings({ ...settings, regions })} />
        </div>
        <div className="f">
          <label htmlFor="scout-langs">{t("Working languages you accept")} <small>{t("postings in other languages are excluded")}</small></label>
          <Chips id="scout-langs" items={settings.languages} max={4} onChange={(languages) => setSettings({ ...settings, languages })} />
        </div>
        <div className="f">
          <label htmlFor="scout-notes">{t("Notes for the scan")} <small>{t("optional")}</small></label>
          <textarea id="scout-notes" style={{ minHeight: 64 }} maxLength={500} placeholder={t("For example: compare Europe with other regions; include adjacent industries.")} value={settings.notes} onChange={(e) => setSettings({ ...settings, notes: e.target.value })} />
        </div>
        <div className="row">
          {report ? <RetryButton runs={report.runs} demo={report.demo} feature="scout" busyKey="scout" onRetry={scan} label="Scan again" /> : <Btn primary busyKey="scout" disabled={!p.savedAt} onClick={scan}>{t("Run today's scan")}</Btn>}
          <span className="sub">{report && <>{t("Last scan")}: {report.at.slice(0, 16).replace("T", " ")}. </>}{!keep && t("Takes several minutes.")}</span>
        </div>
        <Working busyKey="scout" />
      </div>
      {report && o && (
        <div className="card">
          <h2>{t("Market today")}</h2>
          <p><b>{o.headline}</b></p>
          {o.regions.map((r) => (
            <div className="it" key={r.region}>
              <div className="row">
                <h3 className="grow">{r.region}</h3>
                <span className={`badge ${HEAT[r.heat][1]}`}>{t(HEAT[r.heat][0])}</span>
                <LabelBadge label={r.label} />
                {isLink(r.sourceUrl) && <a href={r.sourceUrl} target="_blank" rel="noopener noreferrer">{t("Source")}</a>}
              </div>
              <p className="sub">{r.summary}</p>
            </div>
          ))}
          {o.weekly && <><h3>{t("Against the past week")}</h3><p className="sub">{o.weekly}</p></>}
          {o.priorities.length > 0 && <><h3>{t("Do first today")}</h3><ul>{o.priorities.map((x) => <li key={x}>{x}</li>)}</ul></>}
          {o.unreachable.length > 0 && <p className="sub">{t("Could not be opened this run")}: {o.unreachable.join("; ")}</p>}
          {o.direction?.length > 0 && (
            <details>
              <summary>{t("Search basis")}</summary>
              <p className="sub"><b>{t("Roles")}</b>: {p.roles.join(", ") || t("None")}<br /><b>{t("Domains")}</b>: {p.domains.join(", ") || t("None")}<br /><b>{t("Sponsorship required?")}</b> {t(p.sponsorship ? "Yes" : "No")}</p>
              {o.direction.map((d, i) => (
                <div className="it" key={i}>
                  <h3>{d.theme}</h3>
                  <p>{d.searchFor}</p>
                  <p><Quote e={d.proof} failed={report.quoteCheck.failed} /></p>
                </div>
              ))}
            </details>
          )}
        </div>
      )}
    </>
  );

  const jobsPane = !(report && o) ? none("Openings") : (
    <div className="card">
      <div className="row"><h2 className="grow">{t("Openings")} ({o.jobs.length})</h2><Btn small busyKey="refresh-jobs" disabled={keep} onClick={() => refresh("jobs")}>{t("Refresh openings")}</Btn></div>
      <Working busyKey="refresh-jobs" />
      {kept}
      {report.dropped > 0 && <p className="sub">{report.dropped} {t("items were removed because they had no real link.")}</p>}
      {o.jobs.length === 0 && <p className="sub">{t("Nothing passed the filters today. That is a valid result; the filters were not relaxed.")}</p>}
      <div>
        {jobs.map((j) => {
          const status = report.links[j.url] ?? "unverified";
          const link = LINK[status];
          const tracked = watched.has(j.company.trim().toLowerCase());
          return (
            <Row
              key={j.url}
              open={jobRow.open === j.url}
              onToggle={() => jobRow.toggle(j.url)}
              head={<><b>{j.title}</b><span className="sub">{j.company}, {j.location}</span></>}
              actions={
                <>
                  <span className={`badge ${VISA[j.visa][1]}`}>{t(VISA[j.visa][0])}</span>
                  {status === "unverified" && <span className="badge warn">{t(link[0])}</span>}
                  <a href={j.url} target="_blank" rel="noopener noreferrer">{t("Open posting")}</a>
                  <button type="button" className="btn s" onClick={() => openJD(j.url)}>{t("Analyze")}</button>
                  <Btn small busyKey="save" disabled={saved.has(j.url)} onClick={() => saveJob(j)}>{t(saved.has(j.url) ? "In wish list" : "Save to wish list")}</Btn>
                </>
              }
            >
              <div className="row sub">
                <span className="badge">{t("Tier")} {j.tier}</span>
                <span className={`badge ${link[1]}`}>{t(link[0])}</span>
                <span>{t("Posted")}: {j.posted === "unverified" || !j.posted ? t("date not verified") : j.posted}</span>
                <LabelBadge label={j.label} />
              </div>
              {j.visaNote && <p className="sub">{j.visaNote}</p>}
              <p>{j.fit}</p>
              <p><Quote e={j.proof} failed={report.quoteCheck.failed} /></p>
              <div><Btn small busyKey="save" disabled={tracked} onClick={() => watch(j.company, { roleType: j.title })}>{t(tracked ? "Company is tracked" : "Track this company")}</Btn></div>
            </Row>
          );
        })}
      </div>
      {moreJobs}
      <AuditBox r={report} />
    </div>
  );

  return (
    <>
    {reviewing && report && pending.length > 0 && <Suggestions pending={pending} report={report} onClose={() => setReviewing(false)} />}
    <SideTabs
      value={view}
      onChange={setView}
      items={[
        { id: "scan", label: t("Job scan") },
        { id: "jobs", label: t("Openings") },
        { id: "companies", label: t("Companies") },
        { id: "wish", label: t("Wish list") },
      ]}
      panes={{ scan: scanPane, jobs: jobsPane, companies: <Companies keep={keep} onFind={findCompanies} />, wish: <WishList /> }}
    />
    </>
  );
}

/* ---------- Wish list ---------- */

function WishList() {
  const { scout, t, toast, post, apply, run, patch, state, openJD } = useScout();
  const rows = scout.wishlist;
  const edit = (id: string, change: Partial<WishJob>) => patch({ scout: { ...state.scout, wishlist: rows.map((r) => (r.id === id ? { ...r, ...change } : r)) } });
  const commit = (id: string, change: Partial<WishJob>) => {
    edit(id, change);
    send("PATCH", "/api/scout", { list: "jobs", id, ...change }).catch(() => toast(t("Could not save the change.")));
  };
  const row_ = useOpen();
  const add = async () => {
    const res = await post("save", { kind: "saveJob", job: {} });
    if (res) row_.setOpen(res.scout.wishlist[0].id);
  };
  const remove = (id: string) => run("wish", async () => apply(await api<Res>(`/api/scout?list=jobs&id=${id}`, { method: "DELETE" })));
  const cell = (row: WishJob, field: "company" | "title" | "location" | "url" | "notes", label: string) => (
    <label className="f">{t(label)}<input type="text" id={`w-${field}-${row.id}`} value={row[field]} onChange={(e) => edit(row.id, { [field]: e.target.value })} onBlur={(e) => commit(row.id, { [field]: e.target.value })} /></label>
  );

  return (
    <div className="card">
      <div className="row"><h2 className="grow">{t("Wish list")}</h2><Btn small busyKey="save" onClick={add}>{t("+ Add job")}</Btn></div>
      {rows.length === 0 && <p className="sub">{t("Nothing saved yet. Save an opening from the scan, or add one by hand.")}</p>}
      <div>
        {rows.map((row) => (
          <Row
            key={row.id}
            open={row_.open === row.id}
            onToggle={() => row_.toggle(row.id)}
            head={<><b>{row.title || t("Untitled")}</b><span className="sub">{[row.company, row.location].filter(Boolean).join(", ")}</span></>}
            actions={
              <>
                {row.open && <span className={`badge ${row.open === "open" ? "good" : "warn"}`}>{t(row.open === "open" ? "Open" : "Could not confirm")}</span>}
                <select id={`w-decision-${row.id}`} aria-label={t("Decision")} value={row.decision} onChange={(e) => commit(row.id, { decision: e.target.value as WishJob["decision"] })}>
                  {WISH_DECISIONS.map((s) => <option key={s} value={s}>{t(s)}</option>)}
                </select>
                <button type="button" className="btn s" disabled={!isLink(row.url)} onClick={() => openJD(row.url)}>{t("Analyze")}</button>
                <Btn small busyKey={`chk-${row.id}`} disabled={!isLink(row.url)} onClick={() => post(`chk-${row.id}`, { kind: "checkJob", id: row.id })}>{t("Still open?")}</Btn>
                <button type="button" className="btn s" aria-label={t("Delete row")} onClick={() => remove(row.id)}>✕</button>
              </>
            }
          >
            <div className="g2">
              {cell(row, "company", "Company")}
              {cell(row, "title", "Job position")}
              {cell(row, "location", "Location")}
              {cell(row, "url", "Job link")}
              {cell(row, "notes", "Notes")}
            </div>
            {(row.fit || row.visa) && <p className="sub">{[row.fit, row.visa].filter(Boolean).join(". ")}</p>}
            <div className="row sub">
              {row.tier && <span className="badge">{t("Tier")} {row.tier}</span>}
              <span>{t("Saved")}: {day(row.savedAt)}</span>
              {row.lastChecked && <span>{t("Last checked")}: {day(row.lastChecked)}</span>}
              {isLink(row.url) && <a href={row.url} target="_blank" rel="noopener noreferrer">{t("Open link")}</a>}
            </div>
          </Row>
        ))}
      </div>
    </div>
  );
}

/* ---------- Companies ---------- */

type Suggested = ScoutReportView["output"]["companies"][number];
type ScoutReportView = NonNullable<ScoutData["report"]>;

/** Label on the left, answer on the right, so a company can be read line by line. */
function Facts({ rows }: { rows: [string, ReactNode][] }) {
  const { t } = useApp();
  return (
    <dl className="facts">
      {rows.filter(([, value]) => value).map(([label, value]) => (
        <Fragment key={label}><dt>{t(label)}</dt><dd>{value}</dd></Fragment>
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

/** Keep or turn down each suggestion. Closing leaves the rest for the next find. */
function Suggestions({ pending, report, onClose }: { pending: Suggested[]; report: ScoutReportView; onClose: () => void }) {
  const { t, post } = useScout();
  const decide = (choice: "watch" | "skip", name: string) => post(`decide-${name}`, { kind: "decide", choice, name });
  const title = `${t("New companies")} (${pending.length})`;
  return (
    <Dialog title={title} onClose={onClose}>
      <div className="row">
        <h2 className="grow">{title}</h2>
        <button type="button" className="btn s" autoFocus aria-label={t("Close")} onClick={onClose}>✕</button>
      </div>
      <p className="sub">{t("Check each source: the auditors only check what is said about you.")}</p>
      <ReviewFlag reviews={[report]} />
      <div>
        {pending.map((c) => (
          <div className="it" key={c.company}>
            <div><h3>{c.company}</h3><p className="sub">{c.roleType}</p></div>
            <Facts
              rows={[
                ["Why", c.why],
                ["Recent news", <News key="n" signal={c.signal} url={c.signalUrl} label={c.label} />],
                ["How to approach", c.approach],
              ]}
            />
            <details><summary>{t("Proof")}</summary><p><Quote e={c.proof} failed={report.quoteCheck.failed} /></p></details>
            <div className="row">
              {isLink(c.url) && <a className="grow" href={c.url} target="_blank" rel="noopener noreferrer">{t("Careers page")}</a>}
              <Btn small busyKey={`decide-${c.company}`} onClick={() => decide("skip", c.company)}>{t("Not for me")}</Btn>
              <Btn primary small busyKey={`decide-${c.company}`} onClick={() => decide("watch", c.company)}>{t("Keep watching")}</Btn>
            </div>
          </div>
        ))}
      </div>
    </Dialog>
  );
}

const COMPANY_FORM = [
  ["company", "Company"],
  ["careersUrl", "Careers page"],
  ["why", "Why this company"],
  ["contact", "Contact and outreach"],
  ["notes", "Notes"],
] as const;
type CompanyDraft = Record<(typeof COMPANY_FORM)[number][0], string>;

/** Add or change a company. Nothing is stored until Save. */
function CompanyForm({ row, taken, onSave, onClose }: { row: WatchCompany | null; taken: string[]; onSave: (draft: CompanyDraft) => void; onClose: () => void }) {
  const { t, busy } = useScout();
  const [draft, setDraft] = useState<CompanyDraft>(() => Object.fromEntries(COMPANY_FORM.map(([field]) => [field, row?.[field] ?? ""])) as CompanyDraft);
  const name = draft.company.trim().toLowerCase();
  const duplicate = name !== (row?.company.trim().toLowerCase() ?? "") && taken.includes(name);
  const title = t(row ? "Edit company" : "Add company");
  return (
    <Dialog title={title} onClose={onClose}>
      <form className="plain" onSubmit={(e) => { e.preventDefault(); onSave(draft); }}>
        <h2>{title}</h2>
        {COMPANY_FORM.map(([field, label], i) => (
          <label className="f" key={field}>{t(label)}<input type="text" autoFocus={i === 0} required={field === "company"} value={draft[field]} onChange={(e) => setDraft({ ...draft, [field]: e.target.value })} /></label>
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

function Companies({ keep, onFind }: { keep: boolean; onFind: () => void }) {
  const { scout, t, toast, post, apply, run, patch, state, openJD } = useScout();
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
  const save = async (draft: CompanyDraft) => {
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
  const found = (row: WatchCompany) => {
    const fresh = row.openings.filter((x) => x.isNew).length;
    const parts = [
      row.lastChecked && `${count(row.openings.length, "opening", "openings")}${fresh > 0 ? ` (${fresh} ${t("new")})` : ""}`,
      row.people && count(row.people.output.targets.length, "contact", "contacts"),
    ].filter(Boolean);
    return parts.length ? `${parts.join(", ")}${row.lastChecked ? `. ${day(row.lastChecked)}` : ""}` : t("Not searched yet");
  };

  return (
    <div className="card">
      <div className="row">
        <h2 className="grow">{t("Companies")}</h2>
        <Btn small busyKey="refresh-companies" disabled={!scout.report || keep} onClick={onFind}>{t("Find new companies")}</Btn>
        <Btn small onClick={() => setForm("new")}>{t("+ Add company")}</Btn>
      </div>
      <Working busyKey="refresh-companies" />
      {rows.length === 0 && <p className="sub">{t("No companies yet. Run a job scan, or add one by hand.")}</p>}
      <div>
        {rows.map((row) => {
          const keepOpenings = !state.config.live && row.openingsAudit?.demo === false;
          const keepPeople = !state.config.live && row.people?.demo === false;
          return (
            <Row
              key={row.id}
              open={open === row.id}
              onToggle={() => toggle(row.id)}
              head={<><b>{row.company || t("Untitled")}</b><span className="sub">{found(row)}</span></>}
              actions={
                <>
                  <select id={`c-status-${row.id}`} aria-label={t("Status")} value={row.status} onChange={(e) => commit(row.id, { status: e.target.value as WatchCompany["status"] })}>
                    {COMPANY_STATUSES.map((s) => <option key={s} value={s}>{t(s)}</option>)}
                  </select>
                  <Btn small busyKey={`checkCompany-${row.id}`} disabled={keepOpenings || !row.company.trim()} onClick={() => search(row.id, "checkCompany")}>{t("Find openings")}</Btn>
                  <Btn small busyKey={`people-${row.id}`} disabled={keepPeople || !row.company.trim()} onClick={() => search(row.id, "people")}>{t("Find contacts")}</Btn>
                  <button type="button" className="btn s" aria-label={t("Delete row")} onClick={() => setRemoving(row)}>✕</button>
                </>
              }
            >
              <Working busyKey={`checkCompany-${row.id}`} />
              <Working busyKey={`people-${row.id}`} />
              {(keepOpenings || keepPeople) && <p className="sub">{t("No API key, so these results are kept.")}</p>}
              <Facts
                rows={[
                  ["Why", row.why],
                  ["Recent news", row.signal && <News signal={row.signal} url={row.signalUrl} label={row.label} />],
                  ["How to approach", row.contact],
                  ["Careers page", isLink(row.careersUrl) && <a href={row.careersUrl} target="_blank" rel="noopener noreferrer">{row.careersUrl}</a>],
                  ["Notes", row.notes],
                ]}
              />
              {row.proof && <details><summary>{t("Proof")}</summary><p><Quote e={row.proof} /></p></details>}
              {row.lastChecked && row.openings.length === 0 && <p className="sub">{t("No fitting opening found at the last check.")}</p>}
              {row.openings.map((x) => (
                <div className="it" key={x.url}>
                  <div className="row">
                    <div className="grow"><h3>{x.title}</h3><p className="sub">{x.location}, {t("First seen")} {day(x.firstSeen)}</p></div>
                    {x.isNew && <span className="badge good">{t("New")}</span>}
                    <span className={`badge ${LINK[x.link][1]}`}>{t(LINK[x.link][0])}</span>
                    <a href={x.url} target="_blank" rel="noopener noreferrer">{t("Open posting")}</a>
                    <button type="button" className="btn s" onClick={() => openJD(x.url)}>{t("Analyze")}</button>
                    <Btn small busyKey="save" disabled={saved.has(x.url)} onClick={() => post("save", { kind: "saveJob", job: { company: row.company, title: x.title, location: x.location, url: x.url, fit: x.fit } })}>{t(saved.has(x.url) ? "In wish list" : "Save to wish list")}</Btn>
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
              <div><button type="button" className="btn s" onClick={() => setForm(row)}>{t("Edit")}</button></div>
            </Row>
          );
        })}
      </div>
      {form && <CompanyForm row={form === "new" ? null : form} taken={rows.map((r) => r.company.trim().toLowerCase())} onSave={save} onClose={() => setForm(null)} />}
      {removing && (
        <Dialog title={t("Delete this company?")} onClose={() => setRemoving(null)}>
          <h2>{t("Delete this company?")}</h2>
          <p>{removing.company || t("Untitled")}</p>
          <div className="row">
            <button type="button" className="btn p" autoFocus onClick={() => setRemoving(null)}>{t("Cancel")}</button>
            <button type="button" className="btn" onClick={() => { remove(removing.id); setRemoving(null); }}>{t("Delete")}</button>
          </div>
        </Dialog>
      )}
    </div>
  );
}
