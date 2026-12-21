import { test } from "node:test";
import assert from "node:assert/strict";
import { blockOf, blockDurationSec, chapterOpening, freezeDueAt, teamView } from "../../netlify/lib/gameday/stages.mjs";
import { startPhase } from "../../gameday/lib/clock.js";
import { game, pacedGame as paced } from "../fixtures/gameday.mjs";

const T = Date.parse("2026-12-22T19:00:00Z");
const running = { ...startPhase({ id: "c1", durationSec: blockDurationSec(paced, "c1") }, T), status: "running" };

test("a self-paced block is the run of selfPaced phases around a phase", () => {
  assert.deepEqual(blockOf(paced, "c2"), ["c1", "c2", "c3", "boss"]);
  assert.equal(blockOf(paced, "lobby"), null);
  assert.equal(blockOf(game, "c1"), null);
  assert.equal(blockDurationSec(paced, "c3"), 4500);
});

test("teamView: the first chapter opens with the block, later ones as the team opens them", () => {
  let v = teamView(paced, running, {});
  assert.deepEqual([v.phase, v.opened, v.next, v.startedAt], ["c1", ["c1"], "c2", T]);
  const flags = { chapters: { c2: { block: T, at: T + 600000, paused: 0 } } };
  v = teamView(paced, running, flags);
  assert.deepEqual([v.phase, v.opened, v.next, v.startedAt], ["c2", ["c1", "c2"], "c3", T + 600000]);
  // entries from an earlier run of the block are ignored
  v = teamView(paced, { ...running, startedAt: T + 1 }, flags);
  assert.deepEqual(v.opened, ["c1"]);
});

test("teamView outside a block is the global state, all phases so far opened", () => {
  const lobby = { ...startPhase(paced.phases[0], T), status: "running" };
  const v = teamView(paced, lobby, {});
  assert.deepEqual([v.phase, v.opened, v.next], ["lobby", ["lobby"], null]);
});

test("pause time spent before a chapter opened does not count for it", () => {
  const paused = { ...running, pausedTotalSec: 300 };
  const flags = { chapters: { c2: { block: T, at: T + 900000, paused: 120 } } };
  assert.equal(teamView(paced, paused, flags).pausedTotalSec, 180);
});

test("chapterOpening records the block, the time and the pause so far", () => {
  assert.deepEqual(chapterOpening({ ...running, pausedTotalSec: 42 }, T + 5000), { block: T, at: T + 5000, paused: 42 });
});

test("the board freezes when the time left equals the freeze chapter's share of the block", () => {
  // block 4500 s, boss (freezeBoard) 900 s: freeze 3600 s after the start
  assert.equal(freezeDueAt(paced, running), T + 3600 * 1000);
  assert.equal(freezeDueAt(paced, { ...running, pausedTotalSec: 60 }), T + 3660 * 1000);
  assert.equal(freezeDueAt(game, { ...startPhase(game.phases[1], T), status: "running" }), null);
});
