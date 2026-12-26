"use client";

import { useState } from "react";
import type { Profile, TrackerRow } from "@/lib/schemas";
import { today, TRACKER_COLUMNS, trackerTSV } from "@/lib/text";
import { ConfirmDelete, EMPTY, Facts, RecordForm, Row, useOpen, type Draft, type Field } from "./list";
import { api, Btn, copy, send, useApp } from "./ui";

const HEAD: Record<(typeof TRACKER_COLUMNS)[number], string> = {
  company: "Company",
  position: "Job position",
  location: "Location",
  jobLink: "Job link",
  oneLine: "One line description",
  matchingScore: "Matching score",
  applyDate: "Apply date",
  networkTarget: "Network Target",
  status: "Status",
  notes: "Notes",
};
/** What each stored status is called on screen. The copied row keeps the stored word, which the sheet already uses. */
const STATUS: Record<TrackerRow["status"], string> = { Apply: "Applied", HR: "HR contact", Interview: "Interviewing", Reject: "Rejected" };
const FORM: Field[] = (["company", "position", "applyDate", "location", "jobLink", "matchingScore", "oneLine", "networkTarget", "notes"] as const).map((c) => [c, HEAD[c], c === "notes" ? "long" : undefined]);

export function TrackerTab() {
  const { state, patch, t, toast, run } = useApp();
  const [sheet, setSheet] = useState(state.profile.sheetUrl);
  const { open, setOpen, toggle } = useOpen();
  const [removing, setRemoving] = useState<TrackerRow | null>(null);
  // null: closed. "new": adding. A row: changing that one.
  const [form, setForm] = useState<TrackerRow | "new" | null>(null);

  const saveSheet = () =>
    run("sheet", async () => {
      const r = await send<{ profile: Profile }>("PUT", "/api/profile", { ...state.profile, sheetUrl: sheet.trim() });
      patch({ profile: r.profile });
      toast(t("Sheet link saved."));
    });

  const change = (id: string, fields: Partial<TrackerRow>) =>
    run("row", async () => patch({ tracker: (await send<{ tracker: TrackerRow[] }>("PATCH", "/api/tracker", { id, ...fields })).tracker }));
  const save = (draft: Draft) => {
    const editing = form;
    setForm(null);
    if (editing === "new") {
      run("row", async () => {
        const r = await send<{ tracker: TrackerRow[]; row: TrackerRow }>("POST", "/api/tracker", draft);
        patch({ tracker: r.tracker });
        setOpen(r.row.id);
      });
    } else if (editing) change(editing.id, draft);
  };
  const remove = (id: string) => run("row", async () => patch({ tracker: (await api<{ tracker: TrackerRow[] }>(`/api/tracker?id=${id}`, { method: "DELETE" })).tracker }));

  const copyRow = async (row: TrackerRow) => {
    const ok = await copy(trackerTSV(row));
    if (ok && state.profile.sheetUrl) window.open(state.profile.sheetUrl, "_blank", "noopener");
    toast(t(ok ? "Row copied. Paste it into the first empty row of your sheet." : "Copying was blocked by the browser."));
  };

  const name = (row: TrackerRow) => row.position || row.company || t("Untitled");

  return (
    <div className="stack">
      <div className="card">
        <div className="row">
          <h2 className="grow">{t("Application tracker")}</h2>
          <button type="button" className="btn" onClick={() => setForm("new")}>{t("+ Add entry")}</button>
        </div>
        {state.tracker.length === 0 && <p className="sub">{t("No applications yet. Use Log application on a JD, or add an entry.")}</p>}
        <div>
          {state.tracker.map((row) => (
            <Row
              key={row.id}
              open={open === row.id}
              onToggle={() => toggle(row.id)}
              onRemove={() => setRemoving(row)}
              head={<><b>{name(row)}</b><span className="sub">{row.position && row.company}{row.position && row.company && row.applyDate && ", "}{row.applyDate && <span className="nowrap">{t("Applied on")} {row.applyDate}</span>}</span></>}
              actions={
                <>
                  <select aria-label={t("Status")} value={row.status} onChange={(e) => change(row.id, { status: e.target.value as TrackerRow["status"] })}>
                    {Object.entries(STATUS).map(([value, label]) => <option key={value} value={value}>{t(label)}</option>)}
                  </select>
                  {/^https?:\/\//.test(row.jobLink) ? <a className="btn s" href={row.jobLink} target="_blank" rel="noopener noreferrer">{t("Open posting")}</a> : <button type="button" className="btn s" disabled>{t("Open posting")}</button>}
              </>
            }
          >
            <Facts rows={(["matchingScore", "location", "oneLine", "networkTarget", "notes"] as const).map((c) => [HEAD[c], c === "notes" && row[c] ? <span className="lines">{row[c]}</span> : row[c] || EMPTY])} />
            <div className="row">
              <span className="grow"><button type="button" className="textlink" onClick={() => copyRow(row)}>{t("Copy row")}</button></span>
              <button type="button" className="textlink" onClick={() => setForm(row)}>{t("Edit details")}</button>
            </div>
          </Row>
        ))}
      </div>
      {form && <RecordForm title={t(form === "new" ? "Add entry" : "Edit entry")} fields={FORM} row={form === "new" ? { applyDate: today() } : form} onSave={save} onClose={() => setForm(null)} />}
      {removing && <ConfirmDelete title={t("Delete this entry?")} name={name(removing)} onDelete={() => remove(removing.id)} onClose={() => setRemoving(null)} />}
    </div>
    {/* A note of where the user's own sheet is. The app never reads or writes it, so it is kept out of the tracker's box. */}
    <div className="card">
      <h2>Google Sheet</h2>
      <div className="row">
        <div className="f grow">
          <label htmlFor="sheet">{t("Sheet link")}</label>
          <input type="url" id="sheet" placeholder="https://docs.google.com/spreadsheets/d/…" value={sheet} onChange={(e) => setSheet(e.target.value)} />
        </div>
        <Btn busyKey="sheet" disabled={sheet.trim() === state.profile.sheetUrl} onClick={saveSheet}>{t("Save link")}</Btn>
      </div>
      <p className="sub">{t("Only the link is saved. The app does not read or change your sheet, so paste copied rows yourself.")}</p>
      <div className="row">
        {/^https?:\/\//.test(state.profile.sheetUrl) && <a className="btn s" href={state.profile.sheetUrl} target="_blank" rel="noopener noreferrer">{t("Open sheet")}</a>}
        <button type="button" className="btn s" onClick={async () => toast(t((await copy(TRACKER_COLUMNS.map((c) => HEAD[c]).join("\t"))) ? "Header row copied. Paste it into row 1 of a new sheet." : "Copying was blocked by the browser."))}>{t("Copy header row")}</button>
      </div>
    </div>
    </div>
  );
}
