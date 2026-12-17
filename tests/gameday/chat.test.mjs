import { test } from "node:test";
import assert from "node:assert/strict";
import { messageNode, tableNode } from "../../gameday/lib/chat.js";
import { fakeDocument } from "../helpers/fake-dom.mjs";

const at = "2026-12-22T19:05:00.000Z";

test("player text is rendered as text, never as HTML", () => {
  const doc = fakeDocument();
  const node = messageNode({ id: "paul/1", kind: "user", agent: "paul", by: "Mike", text: "<img src=x onerror=alert(1)>", at }, doc);
  assert.ok(node.textContent.includes("<img src=x onerror=alert(1)>"));
  assert.ok(node.textContent.includes("Mike"));
  assert.equal(doc.innerHTMLWrites, 0);
  assert.match(node.className, /msg--user/);
});

test("agent replies carry the agent name and their table", () => {
  const doc = fakeDocument();
  const node = messageNode(
    { id: "paul/2", kind: "agent", agent: "paul", text: "*Soupir.* Voilà.", table: { label: "Journal", columns: ["heure", "agent"], rows: [["03:00", "<b>Nova</b>"]], total: 1 }, at },
    doc,
    { paul: "Paul" },
  );
  assert.ok(node.textContent.startsWith("Paul"));
  assert.equal(node.querySelectorAll("table").length, 1);
  assert.ok(node.textContent.includes("<b>Nova</b>"));
  assert.equal(doc.innerHTMLWrites, 0);
});

test("hints are signed by the hosts, fallbacks look like agent lines", () => {
  const doc = fakeDocument();
  assert.ok(messageNode({ kind: "hint", agent: "paul", by: "Animateurs", text: "Regardez l'heure.", at }, doc).textContent.startsWith("Animateurs"));
  assert.match(messageNode({ kind: "fallback", agent: "paul", text: "…", at }, doc, { paul: "Paul" }).className, /msg--agent/);
});

test("a cut table says how many rows are shown", () => {
  const doc = fakeDocument();
  assert.equal(tableNode({ columns: ["a"], rows: [["1"]], total: 7 }, doc).caption.textContent, "1 ligne sur 7 · demandez à l'agent de filtrer ou de trier");
  assert.equal(tableNode({ columns: ["a"], rows: [["1"], ["2"]], total: 9 }, doc).caption.textContent, "2 lignes sur 9 · demandez à l'agent de filtrer ou de trier");
  assert.equal(tableNode({ label: "Journal", columns: ["a"], rows: [["1"]], total: 1 }, doc).caption.textContent, "Journal");
  const t = tableNode({ columns: ["a", "b"], rows: [["1", "2"]], total: 1 }, doc);
  assert.equal(t.querySelectorAll("th").length, 2);
  assert.equal(t.querySelectorAll("td").length, 2);
});
