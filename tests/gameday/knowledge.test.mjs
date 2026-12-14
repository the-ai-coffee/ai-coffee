import { test } from "node:test";
import assert from "node:assert/strict";
import { activeUnlocks, agentAvailable, detectUnlockCode, knowledgeFor } from "../../netlify/lib/gameday/knowledge.mjs";
import { agents, game, runningAt, validated } from "../fixtures/gameday.mjs";

const T = Date.parse("2026-12-22T19:00:00Z");
const none = { unlocks: [] };

test("Paul's code unlocks itself 120 s into c2, not before", () => {
  assert.equal(activeUnlocks({ game, flags: none, records: {}, state: runningAt("c2", T), nowMs: T + 119_000 }).has("paul_code"), false);
  assert.equal(activeUnlocks({ game, flags: none, records: {}, state: runningAt("c2", T), nowMs: T + 120_000 }).has("paul_code"), true);
});

test("paused time does not count towards the auto unlock", () => {
  const state = { ...runningAt("c2", T), pausedTotalSec: 60 };
  assert.equal(activeUnlocks({ game, flags: none, records: {}, state, nowMs: T + 150_000 }).has("paul_code"), false);
  const paused = { ...runningAt("c2", T), status: "paused", pausedAt: T + 100_000 };
  assert.equal(activeUnlocks({ game, flags: none, records: {}, state: paused, nowMs: T + 500_000 }).has("paul_code"), false);
});

test("the auto unlock stays on in later phases", () => {
  assert.equal(activeUnlocks({ game, flags: none, records: {}, state: runningAt("c3", T), nowMs: T }).has("paul_code"), true);
  assert.equal(activeUnlocks({ game, flags: none, records: {}, state: runningAt("c1", T), nowMs: T + 999_000 }).has("paul_code"), false);
});

test("validating the step or a stored flag unlocks too", () => {
  assert.equal(activeUnlocks({ game, flags: none, records: { "c1.5": validated() }, state: runningAt("c1", T), nowMs: T }).has("paul_code"), true);
  assert.equal(activeUnlocks({ game, flags: { unlocks: ["paul_code"] }, records: {}, state: runningAt("c1", T), nowMs: T }).has("paul_code"), true);
  assert.equal(activeUnlocks({ game, flags: undefined, records: {}, state: { status: "lobby" }, nowMs: T }).size, 0);
});

test("flags only unlock ids the game defines", () => {
  assert.equal(activeUnlocks({ game, flags: { unlocks: ["bogus"] }, records: {}, state: runningAt("c1", T), nowMs: T }).has("bogus"), false);
});

test("detectUnlockCode finds the code inside a message", () => {
  assert.equal(detectUnlockCode(game, "voici le code : okf-2207 merci"), "paul_code");
  assert.equal(detectUnlockCode(game, "OKF 22 07"), "paul_code");
  assert.equal(detectUnlockCode(game, "okf-2208"), null);
  assert.equal(detectUnlockCode(game, ""), null);
  assert.equal(detectUnlockCode(game, null), null);
});

test("agents become available from their phase onwards", () => {
  assert.equal(agentAvailable(game, agents.paul, "lobby"), false);
  assert.equal(agentAvailable(game, agents.paul, "c1"), true);
  assert.equal(agentAvailable(game, agents.nova, "c3"), false);
  assert.equal(agentAvailable(game, agents.nova, "boss"), true);
  assert.equal(agentAvailable(game, { id: "ghost", availableFrom: "c1" }, "c2"), false, "not in the game");
  assert.equal(agentAvailable(game, agents.paul, "nope"), false);
});

test("knowledgeFor keeps only unlocked items and their datasets", () => {
  const k = knowledgeFor({ agent: agents.paul, unlocks: new Set(), records: {} });
  assert.deepEqual(k.items.map((i) => i.id), ["refus"]);
  assert.deepEqual(k.datasets, []);
  const u = knowledgeFor({ agent: agents.paul, unlocks: new Set(["paul_code"]), records: { "c2.1": validated("7") } });
  assert.deepEqual(u.items.map((i) => i.id), ["refus", "registres", "aveu"]);
  assert.deepEqual(u.datasets, ["journal_sorties", "registre_cles"]);
});
