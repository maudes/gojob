/**
 * Tests for the helpers the screens use. Run with `npm run test:web` (Node's built-in test runner,
 * no extra packages). The same rules are tested for the backend in backend/tests/test_core.py.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { applyToText, diffOps, fill, isProductLead, splitLabel, tier, trackerTSV, TRACKER_COLUMNS, type DiffOp } from "./text.ts";

const shown = (ops: DiffOp[], hide: DiffOp["type"]) => ops.filter((o) => o.type !== hide).map((o) => o.text).join("");

const PAIRS: [string, string][] = [
  ["Aligned firmware teams", "Managed stakeholders across firmware teams"],
  ["Owned roadmap", "Owned the roadmap"],
  ["Led a team of 5 engineers to ship BLE firmware", "Led a cross-functional team of 5 engineers to ship BLE connectivity firmware, cutting defects by [X%]"],
  ["Product Manager, IoT", "Senior Product Manager | IoT, Hardware"],
  ["", "A brand new line"],
  ["Remove this line", ""],
];

test("tracked changes: hiding the deletions always gives the new text", () => {
  for (const [before, after] of PAIRS) assert.equal(shown(diffOps(before, after), "del"), after);
});

test("tracked changes: hiding the insertions always gives the old text", () => {
  for (const [before, after] of PAIRS) assert.equal(shown(diffOps(before, after), "ins"), before);
});

test("tracked changes: removed and added words are both marked", () => {
  const ops = diffOps("Aligned firmware teams", "Managed stakeholders across firmware teams");
  assert.ok(ops.some((o) => o.type === "del" && o.text.includes("Aligned")));
  assert.ok(ops.some((o) => o.type === "ins" && o.text.includes("Managed")));
  assert.ok(ops.some((o) => o.type === "same" && o.text.includes("firmware teams")));
});

test("tracked changes: identical text has no marks", () => {
  assert.deepEqual(diffOps("Owned the roadmap", "Owned the roadmap"), [{ type: "same", text: "Owned the roadmap" }]);
});

test("tracked changes: a spacing-only edit has no marks and shows the new spacing", () => {
  assert.deepEqual(diffOps("a  b", "a b"), [{ type: "same", text: "a b" }]);
});

test("tracked changes: neighbouring pieces of the same kind are merged", () => {
  const ops = diffOps("one two three", "one 2 3 three");
  for (let i = 1; i < ops.length; i++) assert.notEqual(ops[i].type, ops[i - 1].type);
});

const RULE = { average: 80, min: 70, tuneFrom: 60 };

test("JD tiers: average 80 with minimum 70 is apply, average 60 is tune, below is risky", () => {
  assert.equal(tier(80, 70, RULE), "apply");
  assert.equal(tier(79.9, 75, RULE), "tune");
  assert.equal(tier(85, 69, RULE), "tune");
  assert.equal(tier(60, 40, RULE), "tune");
  assert.equal(tier(59.9, 50, RULE), "risky");
});

test("JD tiers follow the numbers they are given, not fixed ones", () => {
  const strict = { average: 90, min: 80, tuneFrom: 70 };
  assert.equal(tier(85, 85, strict), "tune");
  assert.equal(tier(69.9, 85, strict), "risky");
  assert.equal(tier(90, 80, strict), "apply");
});

test("fill puts values into {placeholders} and leaves unknown ones visible", () => {
  assert.equal(fill("average ≥ {average}, min {min}", { average: 80, min: 70 }), "average ≥ 80, min 70");
  assert.equal(fill("below {tuneFrom} and {tuneFrom}", { tuneFrom: 60 }), "below 60 and 60");
  assert.equal(fill("keeps {other}", { average: 1 }), "keeps {other}");
});

test("tracker row: columns come out in sheet order, tab separated", () => {
  const row = Object.fromEntries(TRACKER_COLUMNS.map((c) => [c, c.toUpperCase()])) as Record<(typeof TRACKER_COLUMNS)[number], string>;
  assert.equal(trackerTSV(row), TRACKER_COLUMNS.map((c) => c.toUpperCase()).join("\t"));
});

test("tracker row: tabs and line breaks inside a cell cannot break the paste", () => {
  const row = Object.fromEntries(TRACKER_COLUMNS.map((c) => [c, ""])) as Record<(typeof TRACKER_COLUMNS)[number], string>;
  const line = trackerTSV({ ...row, company: "Acme\tCorp", notes: "line one\nline two\r\nline three" });
  assert.equal(line.split("\t").length, TRACKER_COLUMNS.length);
  assert.ok(!/[\n\r]/.test(line));
  assert.ok(line.startsWith("Acme Corp\t") && line.endsWith("line one line two line three"));
});

test("accepted changes: applied in place, and a change that is not found is reported", () => {
  const { text, missed } = applyToText("A\nOwned roadmap\nB", [
    { find: "Owned roadmap", replace: "Owned the roadmap" },
    { find: "Not in the resume", replace: "x" },
  ]);
  assert.equal(text, "A\nOwned the roadmap\nB");
  assert.deepEqual(missed, ["Not in the resume"]);
});

test("accepted changes: a dollar sign in the new text is kept as typed", () => {
  assert.equal(applyToText("Saved money", [{ find: "Saved money", replace: "Saved [$X] in year one" }]).text, "Saved [$X] in year one");
});

test("interview groups: the product lead's side, in English and 繁中", () => {
  for (const who of ["Product lead", "Head of Product", "Director of Product", "Hiring manager", "產品主管", "產品總監", "用人主管"]) assert.equal(isProductLead(who), true, who);
  for (const who of ["Engineering lead", "QA manager", "Peer PM", "Designer", "工程主管", "設計師", "同儕產品經理"]) assert.equal(isProductLead(who), false, who);
});

test("a label the model wrote in front of a sentence is split off it", () => {
  assert.deepEqual(splitLabel("Confirmed: owned an API platform"), { label: "confirmed", text: "owned an API platform" });
  assert.deepEqual(splitLabel("needs_confirmation: no Azure work"), { label: "needs_confirmation", text: "no Azure work" });
  assert.deepEqual(splitLabel("Inference： 6+ years in platform"), { label: "inference", text: "6+ years in platform" });
  assert.deepEqual(splitLabel("Confirmed users grew: 40%"), { label: null, text: "Confirmed users grew: 40%" });
});
