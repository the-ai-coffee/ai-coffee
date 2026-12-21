import { test } from "node:test";
import assert from "node:assert/strict";
import { createConversations, newClientId } from "../../gameday/lib/conversations.js";

const at = "2026-12-22T19:05:00.000Z";
const local = { id: "lea/~local-1", kind: "user", agent: "lea", by: "Mike", text: "Bonjour", table: null, at };
const stored = { id: "lea/000001766430300000-aaaaaa", kind: "user", agent: "lea", by: "Mike", text: "Bonjour", table: null, at, clientId: "c-0001-abcd" };
const reply = { id: "lea/000001766430300001-bbbbbb", kind: "agent", agent: "lea", by: null, text: "Salut.", table: null, at };

test("a poll that returns the stored question while the agent writes replaces the local bubble", () => {
  const c = createConversations();
  c.addPending(local, "c-0001-abcd");
  const r = c.absorb([stored]);
  assert.deepEqual(r.dropped, ["lea/~local-1"]);
  assert.deepEqual(r.added, [], "the player's own question is not an unread message");
  assert.deepEqual(c.list("lea").map((m) => m.id), [stored.id]);
});

test("the message route's answer after that poll adds only the reply", () => {
  const c = createConversations();
  c.addPending(local, "c-0001-abcd");
  c.absorb([stored]);
  const r = c.absorb([stored, reply]);
  assert.deepEqual(r, { added: ["lea"], dropped: [] });
  assert.deepEqual(c.list("lea").map((m) => m.text), ["Bonjour", "Salut."]);
  assert.equal(c.dropPending("c-0001-abcd"), null, "already gone");
});

test("without an echoed clientId, dropPending removes the local bubble", () => {
  const c = createConversations();
  c.addPending(local, "c-0001-abcd");
  const { clientId, ...old } = stored;
  c.absorb([old, reply]);
  assert.equal(c.size("lea"), 3);
  assert.equal(c.dropPending("c-0001-abcd"), "lea/~local-1");
  assert.deepEqual(c.list("lea").map((m) => m.id), [old.id, reply.id]);
});

test("a teammate's question with an unknown clientId stays and counts as new", () => {
  const c = createConversations();
  c.addPending(local, "c-0001-abcd");
  const r = c.absorb([{ ...stored, by: "Léa", clientId: "c-9999-zzzz" }]);
  assert.deepEqual(r, { added: ["lea"], dropped: [] });
  assert.equal(c.size("lea"), 2);
});

test("clear forgets messages and pending bubbles", () => {
  const c = createConversations();
  c.addPending(local, "c-0001-abcd");
  c.clear();
  assert.equal(c.size("lea"), 0);
  assert.deepEqual(c.absorb([stored]).dropped, []);
});

test("client ids are UUIDs, or 32 hex digits without randomUUID", () => {
  assert.match(newClientId(), /^[0-9a-f-]{36}$/);
  assert.match(newClientId({ getRandomValues: (b) => b.fill(171) }), /^(ab){16}$/);
  assert.match(newClientId({}), /^[0-9a-f]{32}$/);
});
