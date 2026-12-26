"use client";

import { useState, type ReactNode } from "react";
import { COMPANY_STATUSES, WISH_DECISIONS, type LinkStatus, type ScoutData, type ScoutJob, type ScoutSettings, type WatchCompany, type WishJob } from "@/lib/schemas";
import { PeopleList } from "./People";
import { api, AuditBox, Btn, Chips, LabelBadge, Quote, RetryButton, send, SideTabs, useApp, useCapped, useUrlState, Working } from "./ui";

type View = "scan" | "jobs" | "companies" | "wish";
type Res = { scout: ScoutData };

const VISA = { offered: ["Sponsorship stated", "good"], not_mentioned: ["Visa not mentioned", "warn"], needs_confirmation: ["Visa needs confirmation", "warn"] } as const;
const HEAT = { warming: ["Warming", "good"], steady: ["Steady", ""], cooling: ["Cooling", "bad"], unknown: ["No clear signal", "warn"] } as const;
const LINK: Record<LinkStatus, [string, string]> = { verified: ["Link opened and read", "good"], unverified: ["Could not read the page. Open it to check", "warn"], sample: ["Sample", "warn"] };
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
  const companyRow = useOpen();
  const p = state.profile;
  const [settings, setSettings] = useState<ScoutSettings>(scout.settings ?? { regions: p.regions.length ? p.regions : ["Global remote"], languages: ["English"], notes: "" });
  const report = scout.report;
  const o = report?.output;
  const [jobs, moreJobs] = useCapped(o?.jobs ?? [], 5);
  const [companies, moreCompanies] = useCapped(o?.companies ?? [], 5);
  const saved = new Set(scout.wishlist.map((j) => j.url));
  const watched = new Set(scout.companies.map((c) => c.company.trim().toLowerCase()));
  // Without a key a new search only makes sample text, which must not replace real results.
  const keep = !state.config.live && !!report && !report.demo;
  const kept = keep && <p className="sub">{t("No API key, so these results are kept.")}</p>;

  const scan = () => post("scout", { kind: "run", settings });
  const refresh = (part: "jobs" | "companies") => post(`refresh-${part}`, { kind: "refresh", part });
  const saveJob = async (j: ScoutJob) => {
    if (await post("save", { kind: "saveJob", job: { ...j, visa: j.visaNote || t(VISA[j.visa][0]) } })) toast(t("Saved to your wish list."));
  };
  const watch = async (company: string, extra: Partial<WatchCompany> = {}) => {
    if (await post("save", { kind: "saveCompany", company: { company, ...extra } })) toast(t("Added to target companies."));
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
    </div>
  );

  const suggestedPane = !(report && o) ? none("Suggested companies") : (
    <div className="card">
      <div className="row"><h2 className="grow">{t("Suggested companies")} ({o.companies.length})</h2><Btn small busyKey="refresh-companies" disabled={keep} onClick={() => refresh("companies")}>{t("Refresh companies")}</Btn></div>
      <Working busyKey="refresh-companies" />
      {kept}
      <div>
        {companies.map((c) => {
          const tracked = watched.has(c.company.trim().toLowerCase());
          return (
            <Row
              key={c.company}
              open={companyRow.open === c.company}
              onToggle={() => companyRow.toggle(c.company)}
              head={<><b>{c.company}</b><span className="sub">{c.roleType}</span></>}
              actions={
                <>
                  {isLink(c.url) && <a href={c.url} target="_blank" rel="noopener noreferrer">{t("Careers page")}</a>}
                  <Btn small busyKey="save" disabled={tracked} onClick={() => watch(c.company, { careersUrl: c.url, why: c.why, roleType: c.roleType, contact: c.approach })}>{t(tracked ? "Company is tracked" : "Add to target companies")}</Btn>
                </>
              }
            >
              <p className="sub"><b>{t("Signal")}</b>: {c.signal} {isLink(c.signalUrl) && <a href={c.signalUrl} target="_blank" rel="noopener noreferrer">{t("Source")}</a>} <LabelBadge label={c.label} /></p>
              <p>{c.why}</p>
              <p className="sub"><b>{t("How to approach")}</b>: {c.approach}</p>
              <p><Quote e={c.proof} failed={report.quoteCheck.failed} /></p>
            </Row>
          );
        })}
      </div>
      {moreCompanies}
      <p className="sub">{t("Check each source: the auditors only check what is said about you.")}</p>
      <AuditBox r={report} />
    </div>
  );

  return (
    <SideTabs
      value={view}
      onChange={setView}
      items={[
        { id: "scan", label: t("Job scan") },
        { id: "jobs", label: t("Openings") },
        { id: "companies", label: t("Companies") },
        { id: "wish", label: t("Wish list") },
      ]}
      panes={{ scan: scanPane, jobs: jobsPane, companies: <><Companies />{suggestedPane}</>, wish: <WishList /> }}
    />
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

/* ---------- Target companies ---------- */

function Companies() {
  const { scout, t, toast, post, apply, run, patch, state, openJD } = useScout();
  const rows = scout.companies;
  const { open, setOpen, toggle } = useOpen();
  const saved = new Set(scout.wishlist.map((j) => j.url));
  const edit = (id: string, change: Partial<WatchCompany>) => patch({ scout: { ...state.scout, companies: rows.map((r) => (r.id === id ? { ...r, ...change } : r)) } });
  const commit = (id: string, change: Partial<WatchCompany>) => {
    edit(id, change);
    send("PATCH", "/api/scout", { list: "companies", id, ...change }).catch(() => toast(t("Could not save the change.")));
  };
  const remove = (id: string) => run("co", async () => apply(await api<Res>(`/api/scout?list=companies&id=${id}`, { method: "DELETE" })));
  const cell = (row: WatchCompany, field: "company" | "careersUrl" | "why" | "contact" | "notes", label: string) => (
    <label className="f">{t(label)}<input type="text" id={`c-${field}-${row.id}`} value={row[field]} onChange={(e) => edit(row.id, { [field]: e.target.value })} onBlur={(e) => commit(row.id, { [field]: e.target.value })} /></label>
  );
  const add = async () => {
    const res = await post("save", { kind: "saveCompany", company: {} });
    if (res) setOpen(res.scout.companies[0].id);
  };
  // One button: look for openings, then look for people, and show both under the company.
  const research = async (id: string) => {
    setOpen(id);
    if (await post(`research-${id}`, { kind: "checkCompany", id })) await post(`research-${id}`, { kind: "people", id });
  };

  return (
    <div className="card">
      <div className="row"><h2 className="grow">{t("Target companies")}</h2><Btn small busyKey="save" onClick={add}>{t("+ Add company")}</Btn></div>
      {rows.length === 0 && <p className="sub">{t("No companies yet. Add one from the scan, or by hand.")}</p>}
      <div>
        {rows.map((row) => {
          const fresh = row.openings.filter((x) => x.isNew).length;
          const keep = !state.config.live && (row.openingsAudit?.demo === false || row.people?.demo === false);
          return (
            <Row
              key={row.id}
              open={open === row.id}
              onToggle={() => toggle(row.id)}
              head={<><b>{row.company || t("Untitled")}</b><span className="sub">{t("Openings")} {row.openings.length}{fresh > 0 && <>, {fresh} {t("new")}</>}. {t("Last checked")}: {day(row.lastChecked) || t("Never")}</span></>}
              actions={
                <>
                  <select id={`c-status-${row.id}`} aria-label={t("Status")} value={row.status} onChange={(e) => commit(row.id, { status: e.target.value as WatchCompany["status"] })}>
                    {COMPANY_STATUSES.map((s) => <option key={s} value={s}>{t(s)}</option>)}
                  </select>
                  <Btn small busyKey={`research-${row.id}`} disabled={keep || !row.company.trim()} onClick={() => research(row.id)}>{t(row.lastChecked ? "Refresh" : "Research")}</Btn>
                  <button type="button" className="btn s" aria-label={t("Delete row")} onClick={() => remove(row.id)}>✕</button>
                </>
              }
            >
              <Working busyKey={`research-${row.id}`} />
              {keep && <p className="sub">{t("No API key, so these results are kept.")}</p>}
              <div className="g2">
                {cell(row, "company", "Company")}
                {cell(row, "careersUrl", "Careers page")}
                {cell(row, "why", "Why this company")}
                {cell(row, "contact", "Contact and outreach")}
                {cell(row, "notes", "Notes")}
              </div>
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
            </Row>
          );
        })}
      </div>
    </div>
  );
}
