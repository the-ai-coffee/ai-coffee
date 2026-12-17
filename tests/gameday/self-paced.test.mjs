import { test } from "node:test";
import assert from "node:assert/strict";
import { setup, T0 } from "../helpers/gameday-api.mjs";
import { pacedGame } from "../fixtures/gameday.mjs";

const MIN = 60_000;

async function started() {
  const api = setup({ game: pacedGame });
  await api.withTeams();
  const mike = await api.join("Mike");
  const sam = await api.join("Sam");
  await api.host("start_phase", { phase: "c1" });
  return { ...api, mike, sam };
}

test("launching any phase of the block starts the whole block on one clock", async () => {
  const { host, call } = setup({ game: pacedGame });
  await host("start_phase", { phase: "c3" });
  const st = (await call("GET", "screen-state")).body.state;
  assert.deepEqual([st.phase, st.remainingSec], ["c1", 4500]);
});

test("a team starts on the first chapter: its steps, agents and chapter list", async () => {
  const { teamState, mike } = await started();
  const ts = await teamState(mike.pid);
  assert.deepEqual(ts.steps.map((s) => s.id), ["c1.5"]);
  assert.deepEqual(ts.agents.map((a) => [a.id, a.available]), [["paul", true], ["mystery-2", false]]);
  assert.deepEqual(ts.chapters.list.map((c) => [c.id, c.opened, c.done, c.total]), [["c1", true, 0, 1], ["c2", false, 0, 1], ["c3", false, 0, 2], ["boss", false, 0, 3]]);
  assert.deepEqual([ts.chapters.current, ts.chapters.next], ["c1", "c2"]);
});

test("« Passer au suivant » opens the next chapter for that team only; earlier ones stay playable", async () => {
  const { call, teamState, answer, mike, sam } = await started();
  assert.deepEqual((await call("POST", "advance", { pid: mike.pid, chapter: "c3" })).body, { error: "stale_chapter" });
  assert.deepEqual((await call("POST", "advance", { pid: mike.pid, chapter: "c2" })).body, { chapter: "c2" });
  assert.deepEqual((await teamState(mike.pid)).steps.map((s) => s.id), ["c1.5", "c2.1"]);
  assert.deepEqual((await teamState(sam.pid)).steps.map((s) => s.id), ["c1.5"], "the other team has not moved");
  assert.equal((await answer(mike.pid, "c1.5", "OKF-2207")).body.result, "validated", "the skipped chapter is still open");
  const events = (await call("GET", "screen-state")).body.events;
  assert.ok(events.some((e) => e.type === "chapter" && e.text.includes("Challenge 2")));
});

test("finishing every step of the current chapter opens the next one", async () => {
  const { teamState, answer, mike } = await started();
  await answer(mike.pid, "c1.5", "OKF-2207");
  const ts = await teamState(mike.pid);
  assert.equal(ts.chapters.current, "c2");
  assert.deepEqual(ts.steps.map((s) => s.id), ["c1.5", "c2.1"]);
});

test("timed unlocks and agent arrivals count from the team's own chapter", async () => {
  const { call, teamState, mike, sam, clock, host } = await started();
  clock.advance(30 * MIN);
  await call("POST", "advance", { pid: mike.pid, chapter: "c2" });
  clock.advance(2 * MIN + 1000);
  const hs = (await call("GET", "host-state", undefined, "secret")).body;
  assert.deepEqual(hs.unlocks.a, ["paul_code"], "2 min after team a opened c2");
  assert.deepEqual(hs.unlocks.b, [], "team b is still in c1");
  assert.deepEqual(hs.teams.map((t) => [t.id, t.chapter]), [["a", "c2"], ["b", "c1"]]);
  // the boss agent arrives with the team's boss chapter
  await call("POST", "advance", { pid: sam.pid, chapter: "c2" });
  await call("POST", "advance", { pid: sam.pid, chapter: "c3" });
  await call("POST", "advance", { pid: sam.pid, chapter: "boss" });
  assert.equal((await teamState(sam.pid)).agents[1].id, "nova");
  assert.equal((await teamState(mike.pid)).agents[1].mystery, true);
  assert.deepEqual((await call("POST", "advance", { pid: sam.pid, chapter: "boss" })).body, { error: "no_next_chapter" });
  void host;
});

test("the board freezes before the end of the block, then the block hands over", async () => {
  const { call, clock } = await started();
  clock.advance(59 * MIN);
  let s = (await call("GET", "screen-state")).body;
  assert.equal(s.state.frozen, false);
  assert.deepEqual(s.chapters, { a: "c1", b: "c1" });
  clock.advance(2 * MIN);
  s = (await call("GET", "screen-state")).body;
  assert.equal(s.state.frozen, true, "15 min (the boss's length) before the end");
  assert.deepEqual(s.chapters, {}, "positions hidden while frozen");
  clock.advance(15 * MIN);
  s = (await call("GET", "screen-state")).body;
  assert.deepEqual([s.state.phase, s.state.status], ["podium", "ended"]);
  void T0;
});

test("the frozen board still freezes on time when the chain is off", async () => {
  const { call, clock, host } = await started();
  await host("auto_advance", { on: false });
  clock.advance(61 * MIN);
  assert.equal((await call("GET", "screen-state")).body.state.frozen, true);
});
