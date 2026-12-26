"use client";

import { useState } from "react";
import { COMPANY_STATUSES, WISH_DECISIONS, type LinkStatus, type ScoutData, type ScoutJob, type ScoutSettings, type WatchCompany, type WishJob } from "@/lib/schemas";
import { PeopleList } from "./People";
import { api, AuditBox, Btn, Chips, LabelBadge, Quote, RetryButton, send, SideTabs, useApp, useCapped, useUrlState, Working } from "./ui";

type View = "scan" | "direction" | "market" | "jobs" | "recommended" | "wish" | "companies";
type Res = { scout: ScoutData };

const VISA = { offered: ["Sponsorship stated", "good"], not_mentioned: ["Visa not mentioned", "warn"], needs_confirmation: ["Visa needs confirmation", "warn"] } as const;
const HEAT = { warming: ["Warming", "good"], steady: ["Steady", ""], cooling: ["Cooling", "bad"], unknown: ["No clear signal", "warn"] } as const;
const LINK: Record<LinkStatus, [string, string]> = { verified: ["Link opened and read", "good"], unverified: ["Could not read the page. Open it to check", "warn"], sample: ["Sample", "warn"] };
const day = (iso: string | null) => (iso ? iso.slice(0, 10) : "");
const isLink = (u: string) => /^https?:\/\//.test(u);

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
  const [view, setView] = useUrlState<View>("find", "scan", ["scan", "direction", "market", "jobs", "recommended", "wish", "companies"]);
  const p = state.profile;
  const [settings, setSettings] = useState<ScoutSettings>(scout.settings ?? { regions: p.regions.length ? p.regions : ["Global remote"], languages: ["English"], notes: "" });
  const report = scout.report;
  const o = report?.output;
  const [jobs, moreJobs] = useCapped(o?.jobs ?? [], 5);
  const [companies, moreCompanies] = useCapped(o?.companies ?? [], 5);
  const saved = new Set(scout.wishlist.map((j) => j.url));
  const watched = new Set(scout.companies.map((c) => c.company.trim().toLowerCase()));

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
        <p className="sub">
          {t("Searches the web for openings and companies that fit your saved profile, and reads the market in each region. Roles, domains, work type and sponsorship come from step 1.")}
        </p>
        <div className="f">
          <label htmlFor="scout-regions">{t("Regions to scan")} <small>{t("up to 8, one search round each")}</small></label>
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
          {report ? <RetryButton runs={report.runs} feature="scout" busyKey="scout" onRetry={scan} label="Scan again" /> : <Btn primary busyKey="scout" disabled={!p.savedAt} onClick={scan}>{t("Run today's scan")}</Btn>}
          {report && <span className="sub">{t("Last scan")}: {report.at.slice(0, 16).replace("T", " ")}</span>}
        </div>
        <p className="sub">{t("The scan runs when you press the button; the app does not run in the background. A scan takes several minutes.")}</p>
        <Working busyKey="scout" />
      </div>
    </>
  );

  const directionPane = !(report && o) || !(o.direction?.length > 0) ? none("Search basis") : (
            <div className="card">
              <h2>{t("Search basis")}</h2>
              <p className="sub">{t("Read from your saved profile and resume (step 1). Every opening and company below traces back to one of these. Change your profile and scan again to change the direction.")}</p>
              <p className="sub"><b>{t("Roles")}</b>: {p.roles.join(", ") || t("None")}<br /><b>{t("Domains")}</b>: {p.domains.join(", ") || t("None")}<br /><b>{t("Sponsorship required?")}</b> {t(p.sponsorship ? "Yes" : "No")}</p>
              {o.direction.map((d, i) => (
                <div className="it" key={i}>
                  <h3>{d.theme}</h3>
                  <p>{d.searchFor}</p>
                  <p><Quote e={d.proof} failed={report.quoteCheck.failed} /></p>
                </div>
              ))}
            </div>
  );

  const marketPane = !(report && o) ? none("Market today") : (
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
          </div>
  );

  const jobsPane = !(report && o) ? none("Openings") : (
          <div className="card">
            <div className="row"><h2 className="grow">{t("Openings")} ({o.jobs.length})</h2><Btn small busyKey="refresh-jobs" onClick={() => refresh("jobs")}>{t("Refresh openings")}</Btn></div>
            <Working busyKey="refresh-jobs" />
            <p className="sub">{t("The app opened every link itself. Nothing here is applied to automatically: save what interests you and decide later.")}{report.dropped > 0 && <> {report.dropped} {t("items were removed because they had no real link.")}</>}</p>
            {o.jobs.length === 0 && <p className="sub">{t("Nothing passed the filters today. That is a valid result; the filters were not relaxed.")}</p>}
            {(report.refreshes ?? 0) > 0 && <p className="sub">{t("Refresh looks for items not shown before in this scan. Anything you saved stays in your wish list and target companies.")}</p>}
            {jobs.map((j) => {
              const link = LINK[report.links[j.url] ?? "unverified"];
              return (
                <div className="it" key={j.url}>
                  <div className="row">
                    <span className="badge">{t("Tier")} {j.tier}</span>
                    <div className="grow"><h3>{j.title}</h3><p className="sub">{j.company}, {j.location}</p></div>
                    <a href={j.url} target="_blank" rel="noopener noreferrer">{t("Open posting")}</a>
                  </div>
                  <div className="row sub">
                    <span className={`badge ${VISA[j.visa][1]}`}>{t(VISA[j.visa][0])}</span>
                    <span className={`badge ${link[1]}`}>{t(link[0])}</span>
                    <span>{t("Posted")}: {j.posted === "unverified" || !j.posted ? t("date not verified") : j.posted}</span>
                    <LabelBadge label={j.label} />
                  </div>
                  {j.visaNote && <p className="sub">{j.visaNote}</p>}
                  <p>{j.fit}</p>
                  <p><Quote e={j.proof} failed={report.quoteCheck.failed} /></p>
                  <div className="row">
                    <Btn small busyKey="save" disabled={saved.has(j.url)} onClick={() => saveJob(j)}>{t(saved.has(j.url) ? "In wish list" : "Save to wish list")}</Btn>
                    <Btn small busyKey="save" disabled={watched.has(j.company.trim().toLowerCase())} onClick={() => watch(j.company, { roleType: j.title })}>{t(watched.has(j.company.trim().toLowerCase()) ? "Company is tracked" : "Track this company")}</Btn>
                  </div>
                </div>
              );
            })}
            {moreJobs}
          </div>
  );

  const companiesPane = !(report && o) ? none("Suggested companies") : (
          <div className="card">
            <div className="row"><h2 className="grow">{t("Suggested companies")} ({o.companies.length})</h2><Btn small busyKey="refresh-companies" onClick={() => refresh("companies")}>{t("Refresh companies")}</Btn></div>
            <Working busyKey="refresh-companies" />
            <p className="sub">{t("No exactly matching opening right now, but a close fit with a recent signal.")}</p>
            {companies.map((c) => {
              const tracked = watched.has(c.company.trim().toLowerCase());
              return (
                <div className="it" key={c.company}>
                  <div className="row">
                    <h3 className="grow">{c.company}</h3>
                    <LabelBadge label={c.label} />
                    {isLink(c.url) && <a href={c.url} target="_blank" rel="noopener noreferrer">{t("Careers page")}</a>}
                  </div>
                  <p className="sub"><b>{t("Signal")}</b>: {c.signal} {isLink(c.signalUrl) && <a href={c.signalUrl} target="_blank" rel="noopener noreferrer">{t("Source")}</a>}</p>
                  <p>{c.why}</p>
                  <p className="sub"><b>{t("Role to pitch")}</b>: {c.roleType}<br /><b>{t("How to approach")}</b>: {c.approach}</p>
                  <p><Quote e={c.proof} failed={report.quoteCheck.failed} /></p>
                  <div className="row">
                    <Btn small busyKey="save" disabled={tracked} onClick={() => watch(c.company, { careersUrl: c.url, why: c.why, roleType: c.roleType, contact: c.approach })}>{t(tracked ? "Company is tracked" : "Add to target companies")}</Btn>
                  </div>
                </div>
              );
            })}
            {moreCompanies}
            <p className="sub">{t("Jobs, companies and market signals come from web search and are outside what the auditors can verify. The auditors check what is said about you.")}</p>
            <AuditBox r={report} />
          </div>
  );

  return (
    <SideTabs
      value={view}
      onChange={setView}
      items={[
        { id: "scan", label: t("Job scan") },
        { id: "direction", label: t("Search basis") },
        { id: "market", label: t("Market today") },
        { id: "jobs", label: t("Openings") },
        { id: "recommended", label: t("Suggested companies") },
        { id: "wish", label: t("Wish list") },
        { id: "companies", label: t("Target companies") },
      ]}
      panes={{ scan: scanPane, direction: directionPane, market: marketPane, jobs: jobsPane, recommended: companiesPane, wish: <WishList />, companies: <Companies /> }}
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
  const remove = (id: string) => run("wish", async () => apply(await api<Res>(`/api/scout?list=jobs&id=${id}`, { method: "DELETE" })));
  const cell = (row: WishJob, field: "company" | "title" | "location" | "url" | "notes", label: string) => (
    <input type="text" id={`w-${field}-${row.id}`} aria-label={t(label)} value={row[field]} onChange={(e) => edit(row.id, { [field]: e.target.value })} onBlur={(e) => commit(row.id, { [field]: e.target.value })} />
  );

  return (
    <div className="card tracker">
      <h2>{t("Wish list")}</h2>
      <p className="sub">{t("Jobs you are not ready to apply for yet. Come back, check they are still open, and decide. Analyze sends the link to step 3.")}</p>
      <div className="row"><Btn small busyKey="save" onClick={() => post("save", { kind: "saveJob", job: {} })}>{t("+ Add job")}</Btn></div>
      {rows.length === 0 ? (
        <p className="sub">{t("Nothing saved yet. Save an opening from the scan, or add one by hand.")}</p>
      ) : (
        <div className="tw">
          <table>
            <thead>
              <tr>{["Company", "Job position", "Location", "Job link", "Tier", "Fit", "Decision", "Still open?", "Notes", "Saved"].map((h) => <th key={h}>{t(h)}</th>)}<th /></tr>
            </thead>
            <tbody>
              {rows.map((row) => (
                <tr key={row.id}>
                  <td>{cell(row, "company", "Company")}</td>
                  <td>{cell(row, "title", "Job position")}</td>
                  <td>{cell(row, "location", "Location")}</td>
                  <td>{cell(row, "url", "Job link")}</td>
                  <td>{row.tier ? <span className="badge">{row.tier}</span> : null}</td>
                  <td className="sub clip" title={[row.fit, row.visa].filter(Boolean).join(". ")}>{[row.fit, row.visa].filter(Boolean).join(". ") || ""}</td>
                  <td>
                    <select id={`w-decision-${row.id}`} aria-label={t("Decision")} value={row.decision} onChange={(e) => commit(row.id, { decision: e.target.value as WishJob["decision"] })}>
                      {WISH_DECISIONS.map((s) => <option key={s} value={s}>{t(s)}</option>)}
                    </select>
                  </td>
                  <td>
                    {row.open && <span className={`badge ${row.open === "open" ? "good" : "warn"}`}>{t(row.open === "open" ? "Open" : "Could not confirm")}</span>}{" "}
                    <span className="sub">{day(row.lastChecked)}</span>{" "}
                    <Btn small busyKey={`chk-${row.id}`} disabled={!isLink(row.url)} onClick={() => post(`chk-${row.id}`, { kind: "checkJob", id: row.id })}>{t("Still open?")}</Btn>
                  </td>
                  <td>{cell(row, "notes", "Notes")}</td>
                  <td className="sub">{day(row.savedAt)}</td>
                  <td>
                    {isLink(row.url) && <a className="btn s" href={row.url} target="_blank" rel="noopener noreferrer">{t("Open link")}</a>}{" "}
                    <button type="button" className="btn s" disabled={!isLink(row.url)} onClick={() => openJD(row.url)}>{t("Analyze")}</button>{" "}
                    <button type="button" className="btn s" aria-label={t("Delete row")} onClick={() => remove(row.id)}>✕</button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

/* ---------- Target companies ---------- */

function Companies() {
  const { scout, t, toast, post, apply, run, patch, state } = useScout();
  const rows = scout.companies;
  const [open, setOpen] = useState<string | null>(null);
  const saved = new Set(scout.wishlist.map((j) => j.url));
  const edit = (id: string, change: Partial<WatchCompany>) => patch({ scout: { ...state.scout, companies: rows.map((r) => (r.id === id ? { ...r, ...change } : r)) } });
  const commit = (id: string, change: Partial<WatchCompany>) => {
    edit(id, change);
    send("PATCH", "/api/scout", { list: "companies", id, ...change }).catch(() => toast(t("Could not save the change.")));
  };
  const remove = (id: string) => run("co", async () => apply(await api<Res>(`/api/scout?list=companies&id=${id}`, { method: "DELETE" })));
  const cell = (row: WatchCompany, field: "company" | "careersUrl" | "why" | "contact" | "notes", label: string) => (
    <input type="text" id={`c-${field}-${row.id}`} aria-label={t(label)} value={row[field]} onChange={(e) => edit(row.id, { [field]: e.target.value })} onBlur={(e) => commit(row.id, { [field]: e.target.value })} />
  );
  const detail = rows.find((r) => r.id === open) ?? null;
  // One button: look for openings, then look for people, and show both in the panel below.
  const research = async (id: string) => {
    setOpen(id);
    if (await post(`research-${id}`, { kind: "checkCompany", id })) await post(`research-${id}`, { kind: "people", id });
  };

  return (
    <>
      <div className="card tracker">
        <h2>{t("Target companies")}</h2>
        <p className="sub">{t("Companies you keep coming back to: check for new openings, and keep track of who you have reached out to.")}</p>
        <div className="row"><Btn small busyKey="save" onClick={() => post("save", { kind: "saveCompany", company: {} })}>{t("+ Add company")}</Btn></div>
        {rows.length === 0 ? (
          <p className="sub">{t("No companies yet. Add one from the scan, or by hand.")}</p>
        ) : (
          <div className="tw">
            <table>
              <thead>
                <tr>{["Company", "Careers page", "Why this company", "Status", "Contact and outreach", "Notes", "Openings", "Last checked"].map((h) => <th key={h}>{t(h)}</th>)}<th /></tr>
              </thead>
              <tbody>
                {rows.map((row) => {
                  const fresh = row.openings.filter((x) => x.isNew).length;
                  return (
                    <tr key={row.id}>
                      <td>{cell(row, "company", "Company")}</td>
                      <td>{cell(row, "careersUrl", "Careers page")}</td>
                      <td>{cell(row, "why", "Why this company")}</td>
                      <td>
                        <select id={`c-status-${row.id}`} aria-label={t("Status")} value={row.status} onChange={(e) => commit(row.id, { status: e.target.value as WatchCompany["status"] })}>
                          {COMPANY_STATUSES.map((s) => <option key={s} value={s}>{t(s)}</option>)}
                        </select>
                      </td>
                      <td>{cell(row, "contact", "Contact and outreach")}</td>
                      <td>{cell(row, "notes", "Notes")}</td>
                      <td>
                        <button type="button" className="btn s" onClick={() => setOpen(open === row.id ? null : row.id)}>{row.openings.length}{fresh > 0 && <>, {fresh} {t("new")}</>}</button>
                      </td>
                      <td className="sub">{day(row.lastChecked) || t("Never")}</td>
                      <td>
                        <Btn small busyKey={`research-${row.id}`} disabled={!row.company.trim()} onClick={() => research(row.id)}>{t(row.lastChecked ? "Refresh" : "Research")}</Btn>{" "}
                        <button type="button" className="btn s" aria-label={t("Delete row")} onClick={() => remove(row.id)}>✕</button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {detail && (
        <div className="card">
          <div className="row"><h2 className="grow">{detail.company || t("Untitled")}</h2><button type="button" className="btn s" onClick={() => setOpen(null)}>{t("Close")}</button></div>
          <Working busyKey={`research-${detail.id}`} />
          <h3>{t("Openings")} {detail.lastChecked && <small className="sub">{t("Last checked")} {day(detail.lastChecked)}</small>}</h3>
          {!detail.lastChecked && <p className="sub">{t("Not researched yet. Research searches this company's careers page for roles that fit your profile and finds people to reach.")}</p>}
          {detail.lastChecked && detail.openings.length === 0 && <p className="sub">{t("No fitting opening found at the last check.")}</p>}
          {detail.openings.map((x) => (
            <div className="it" key={x.url}>
              <div className="row">
                <div className="grow"><h3>{x.title}</h3><p className="sub">{x.location}, {t("First seen")} {day(x.firstSeen)}</p></div>
                {x.isNew && <span className="badge good">{t("New")}</span>}
                <span className={`badge ${LINK[x.link][1]}`}>{t(LINK[x.link][0])}</span>
                <a href={x.url} target="_blank" rel="noopener noreferrer">{t("Open posting")}</a>
              </div>
              <p className="sub">{x.fit}</p>
              <div><Btn small busyKey="save" disabled={saved.has(x.url)} onClick={() => post("save", { kind: "saveJob", job: { company: detail.company, title: x.title, location: x.location, url: x.url, fit: x.fit } })}>{t(saved.has(x.url) ? "In wish list" : "Save to wish list")}</Btn></div>
            </div>
          ))}
          {detail.openingsNote && <p className="sub">{detail.openingsNote}</p>}
          {detail.openingsAudit && <AuditBox r={detail.openingsAudit} />}

          {detail.people && (
            <>
              <h3>{t("People to reach")}</h3>
              <p className="sub">{t("Open each profile to check it before sending.")}</p>
              <PeopleList
                onSave={(person, message, text) => post("save-message", { kind: "editMessage", id: detail.id, person, message, text })}
                targets={detail.people.output.targets}
                action={(p) => <button type="button" className="btn s" onClick={() => { commit(detail.id, { contact: `${p.name}, ${p.title}` }); toast(t("Saved as the contact for this company.")); }}>{t("Save as my contact for this company")}</button>}
              />
              <AuditBox r={detail.people} />
            </>
          )}
        </div>
      )}
    </>
  );
}
