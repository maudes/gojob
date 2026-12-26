"use client";

import { useState, type ReactNode } from "react";
import type { Networking } from "@/lib/schemas";
import { Btn, copy, useApp } from "./ui";

type Person = Networking["targets"][number];
type Message = Person["messages"][number];
/** Stores one reworded message. Resolves to a falsy value when it could not be saved. */
type Save = (person: number, message: number, text: string) => Promise<unknown>;
const TYPE = { hiring_manager_or_hr: "Hiring manager / HR", employee: "Team member", similar_background: "Similar background" } as const;
const words = (s: string) => s.trim().split(/\s+/).filter(Boolean).length;

/** People found by web search. One row each; opening a row shows the two first-contact messages. */
export function PeopleList({ targets, onSave, action }: { targets: Person[]; onSave: Save; action?: (p: Person) => ReactNode }) {
  const { t } = useApp();
  return (
    <div>
      {targets.map((p, i) => (
        <details className="it person" key={`${p.name}-${i}`}>
          <summary>
            <span className="row">
              <span className="grow who"><b>{p.name}</b><span className="sub">{p.title}</span></span>
              <span className="sub">{t(TYPE[p.type])}</span>
              {/^https?:\/\//.test(p.profileUrl) && <a href={p.profileUrl} target="_blank" rel="noopener noreferrer">{t("Open LinkedIn profile")}</a>}
            </span>
          </summary>
          <div className="plain">
            <p className="sub">{p.why}</p>
            {p.messages.map((m, k) => <MessageBox key={k} number={k + 1} message={m} onSave={(text) => onSave(i, k, text)} />)}
            {action && <div>{action(p)}</div>}
          </div>
        </details>
      ))}
    </div>
  );
}

function MessageBox({ number, message, onSave }: { number: number; message: Message; onSave: (text: string) => Promise<unknown> }) {
  const { t, toast } = useApp();
  const [draft, setDraft] = useState<string | null>(null);
  const saved = message.edited ?? message.text;
  const text = draft ?? saved;
  const dirty = draft !== null && draft !== saved;
  const marks = (text.match(/[?？]/g) ?? []).length;
  const count = words(text);
  const label = `${t("Message")} ${number}: ${message.angle}`;
  return (
    <div className="f">
      <b className="sub">{label}</b>
      <textarea className="msg" aria-label={label} style={{ fieldSizing: "content" }} value={text} onChange={(e) => setDraft(e.target.value)} />
      <div className="row">
        {(count > 75 || marks !== 1) && <span className="badge bad">{count} / 75 {t("words")}, {marks} {t("question")}</span>}
        {dirty && <Btn small primary busyKey="save-message" onClick={async () => { if (await onSave(text)) { setDraft(null); toast(t("Saved")); } }}>{t("Save changes")}</Btn>}
        <button type="button" className="btn s" onClick={async () => toast(t((await copy(text)) ? "Copied" : "Copying was blocked by the browser."))}>{t("Copy")}</button>
      </div>
    </div>
  );
}
