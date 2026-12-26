"use client";

/** The list layout shared by Find jobs and the tracker: one line per entry, details below, changes in a pop-up. */
import { Fragment, useEffect, useState, type ReactNode } from "react";
import { useApp } from "./ui";

/** [key, label], plus "long" for text that runs over several lines. */
export type Field = [string, string, "long"?];
export type Draft = Record<string, string>;

export function Dialog({ title, onClose, children }: { title: string; onClose: () => void; children: ReactNode }) {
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

/** One line with its actions always in view; the rest opens below it. */
export function Row({ open, onToggle, head, actions, onRemove, children }: { open: boolean; onToggle: () => void; head: ReactNode; actions: ReactNode; onRemove: () => void; children: ReactNode }) {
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

export function useOpen() {
  const [open, setOpen] = useState<string | null>(null);
  return { open, setOpen, toggle: (id: string) => setOpen(open === id ? null : id) };
}

export const EMPTY = "—";

/** Under an entry's details: when it was saved, and the way to change what is written there. Kept apart from the action buttons above. */
export function EntryFoot({ date, onEdit }: { date: string; onEdit: () => void }) {
  const { t } = useApp();
  return (
    <div className="row">
      <span className="sub grow">{date}</span>
      <button type="button" className="textlink" onClick={onEdit}>{t("Edit details")}</button>
    </div>
  );
}

/** Label on the left, answer on the right, so a company can be read line by line. */
export function Facts({ rows }: { rows: [string, ReactNode][] }) {
  const { t } = useApp();
  return (
    <dl className="facts">
      {rows.filter(([, value]) => value).map(([label, value]) => (
        <Fragment key={label}><dt>{t(label)}</dt><dd className={value === EMPTY ? "none" : undefined}>{value}</dd></Fragment>
      ))}
    </dl>
  );
}

/** Add or change a job or a company. Nothing is stored until Save. The first field is required. */
export function RecordForm({ title, fields, row, taken = [], onSave, onClose }: { title: string; fields: Field[]; row: object | null; taken?: string[]; onSave: (draft: Draft) => void; onClose: () => void }) {
  const { t, busy } = useApp();
  const [draft, setDraft] = useState<Draft>(() => Object.fromEntries(fields.map(([field]) => [field, (row as Draft | null)?.[field] ?? ""])));
  const [required] = fields[0];
  const name = draft[required].trim().toLowerCase();
  const duplicate = name !== ((row as Draft | null)?.[required]?.trim().toLowerCase() ?? "") && taken.includes(name);
  return (
    <Dialog title={title} onClose={onClose}>
      <form className="plain" onSubmit={(e) => { e.preventDefault(); onSave(draft); }}>
        <h2>{title}</h2>
        {fields.map(([field, label, long], i) => (
          <label className="f" key={field}>
            {t(label)}
            {long
              ? <textarea rows={8} value={draft[field]} onChange={(e) => setDraft({ ...draft, [field]: e.target.value })} />
              : <input type="text" autoFocus={i === 0} required={i === 0} value={draft[field]} onChange={(e) => setDraft({ ...draft, [field]: e.target.value })} />}
          </label>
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

export function ConfirmDelete({ title, name, onDelete, onClose }: { title: string; name: string; onDelete: () => void; onClose: () => void }) {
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

export const isLink = (u: string) => /^https?:\/\//.test(u);

/** A button that needs the job link. Without one it looks unavailable, and pressing it says why. */
export function NeedsLink({ label }: { label: string }) {
  const { t, toast } = useApp();
  return <button type="button" className="btn s off" onClick={() => toast(t("No job link yet. Open Edit details and add one that starts with https://."))}>{t(label)}</button>;
}

export function PostingLink({ url }: { url: string }) {
  const { t } = useApp();
  return isLink(url) ? <a className="btn s" href={url} target="_blank" rel="noopener noreferrer">{t("Open posting")}</a> : <NeedsLink label="Open posting" />;
}
