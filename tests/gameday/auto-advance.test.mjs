import { test } from "node:test";
import assert from "node:assert/strict";
import { setup, T0 } from "../helpers/gameday-api.mjs";
import { game } from "../fixtures/gameday.mjs";

const MIN = 60_000;
const screen = async (call) => (await call("GET", "screen-state")).body.state;

test("a timed phase hands over to the next one when its clock runs out", async () => {
  const { call, host, clock } = setup();
  await host("start_phase", { phase: "c1" });
  clock.advance(20 * MIN + 5000);
  const st = await screen(call);
  assert.equal(st.phase, "c2");
  assert.equal(st.status, "running");
  assert.equal(st.remainingSec, 1200 - 5, "the next phase started when the previous one ended, not at the read");
});

test("several expired phases chain at once, and the freeze of the boss phase still happens", async () => {
  const { call, host, clock } = setup();
  await host("start_phase", { phase: "c3" });
  clock.advance(20 * MIN + 1000);
  const st = await screen(call);
  assert.equal(st.phase, "boss");
  assert.equal(st.frozen, true);
});

test("pause stops the chain; the last phase ends the game", async () => {
  const { call, host, clock } = setup();
  await host("start_phase", { phase: "boss" });
  await host("pause");
  clock.advance(60 * MIN);
  assert.equal((await screen(call)).phase, "boss");
  await host("resume");
  clock.advance(15 * MIN + 1000);
  const st = await screen(call);
  assert.equal(st.phase, "podium");
  assert.equal(st.status, "ended");
});

test("the host can turn the chain off", async () => {
  const { call, host, clock } = setup();
  assert.equal((await host("auto_advance", { on: false })).status, 200);
  await host("start_phase", { phase: "c1" });
  clock.advance(25 * MIN);
  const st = await screen(call);
  assert.equal(st.phase, "c1");
  assert.equal(st.remainingSec, 0);
  assert.equal(st.autoAdvance, false);
  assert.equal((await host("auto_advance", { on: "yes" })).body.error, "invalid_auto_advance");
});

test("an untimed phase with steps ends once every team with players has validated them", async () => {
  const untimed = { ...game, phases: game.phases.map((p) => (p.id === "c1" ? { ...p, durationSec: null } : p)) };
  const { call, host, join, answer, withTeams, clock } = setup({ game: untimed });
  await withTeams();
  const mike = await join("Mike");
  const sam = await join("Sam");
  await host("start_phase", { phase: "c1" });
  clock.advance(10 * MIN);
  await answer(mike.pid, "c1.5", "OKF-2207");
  assert.equal((await screen(call)).phase, "c1", "team b has not validated yet");
  await answer(sam.pid, "c1.5", "OKF-2207");
  const st = await screen(call);
  assert.equal(st.phase, "c2");
  assert.equal(st.remainingSec, 1200);
});

test("an untimed phase never ends on its own when no team has players", async () => {
  const untimed = { ...game, phases: game.phases.map((p) => (p.id === "c1" ? { ...p, durationSec: null } : p)) };
  const { call, host, withTeams, clock } = setup({ game: untimed });
  await withTeams();
  await host("start_phase", { phase: "c1" });
  clock.advance(60 * MIN);
  assert.equal((await screen(call)).phase, "c1");
  void T0;
});
