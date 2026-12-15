import { test } from "node:test";
import assert from "node:assert/strict";
import { setup, T0 } from "../helpers/gameday-api.mjs";
import { game } from "../fixtures/gameday.mjs";

const SECRETS = ["OKF-2207", "accept", "persona", "hint", "rows", "LICORNE", "knowledge"];

async function msg(store, team, agent, ts, text, kind = "user") {
  const suffix = `${String(ts).padStart(15, "0")}-abcdef`;
  await store.setJSON(`games/t1/msgs/${team}/${agent}/${suffix}`, {
    id: `${agent}/${suffix}`, kind, agent, by: kind === "user" ? "Mike" : null, text, table: null, at: new Date(ts).toISOString(),
  });
  return suffix;
}

test("join picks the roster team and refuses an empty first name", async () => {
  const { call, join, withTeams } = setup();
  await withTeams();
  const j = await join(" mike ");
  assert.equal(j.teamId, "a");
  assert.equal(j.prenom, "mike");
  assert.ok(j.pid);
  assert.equal((await join("Léa ")).teamId, "a");
  assert.equal((await join("Sam")).teamId, "b");
  assert.deepEqual(await call("POST", "join", { prenom: "  " }), { status: 400, body: { error: "invalid_prenom" } });
  assert.deepEqual(await call("POST", "join", { prenom: 42 }), { status: 400, body: { error: "invalid_prenom" } });
});

test("a player cannot choose a team: teamId is ignored, the roster wins", async () => {
  const { join, withTeams } = setup();
  await withTeams();
  assert.equal((await join("Mike", "b")).teamId, "a");
});

test("players off the rosters fill free seats, then open teams with generated names", async () => {
  const { call, join, withTeams } = setup({ game: { ...game, teamSize: 2 } });
  await withTeams(); // a: Mike, Léa expected (full); b: Sam expected (one free seat)
  assert.equal((await join("Zoé")).teamId, "b", "the free seat of b");
  const yan = await join("Yan");
  assert.ok(!["a", "b"].includes(yan.teamId), "every seat taken: a new team");
  assert.equal((await join("Xavier")).teamId, yan.teamId, "the new team's second seat");
  const w = await join("Wendy");
  assert.ok(![yan.teamId, "a", "b"].includes(w.teamId));
  const teams = (await call("GET", "game")).body.teams;
  assert.equal((await call("GET", `team-state?pid=${w.pid}`)).body.team.of, teams.length, "the rank is out of every open team");
  const created = teams.find((t) => t.id === yan.teamId);
  assert.match(created.name, /^Les \S+ \S+$/);
  assert.equal(new Set(teams.map((t) => t.name)).size, teams.length, "names are unique");
});

test("a crowd joining at once never overfills a team", async () => {
  const { call, join } = setup({ game: { ...game, teamSize: 2 } });
  const names = Array.from({ length: 9 }, (_, i) => `Joueur${i}`);
  const joined = await Promise.all(names.map((n) => join(n)));
  const perTeam = new Map();
  for (const j of joined) perTeam.set(j.teamId, (perTeam.get(j.teamId) ?? 0) + 1);
  assert.ok([...perTeam.values()].every((n) => n <= 2), JSON.stringify([...perTeam]));
  assert.equal(perTeam.size, 5);
  const teams = (await call("GET", "game")).body.teams;
  assert.deepEqual(new Set(teams.map((t) => t.id)), new Set(perTeam.keys()), "every team was written");
});

test("team-state without a cursor returns the whole history", async () => {
  const { store, join, teamState, withTeams } = setup();
  await withTeams();
  const { pid } = await join("Mike");
  await msg(store, "a", "paul", T0 - 30000, "un");
  await msg(store, "a", "nova", T0 - 20000, "deux", "agent");
  const last = await msg(store, "a", "paul", T0 - 10000, "trois", "agent");
  const s = await teamState(pid);
  assert.deepEqual(s.messages.map((m) => m.text), ["un", "deux", "trois"]);
  assert.equal(s.cursor, last);
});

test("team-state only returns messages after the cursor (with a short overlap)", async () => {
  const { store, join, teamState, withTeams } = setup();
  await withTeams();
  const { pid } = await join("Mike");
  await msg(store, "a", "paul", T0 - 60000, "vieux");
  const first = await teamState(pid);
  await msg(store, "a", "paul", T0 - 1000, "neuf");
  const next = await teamState(pid, first.cursor);
  assert.deepEqual(next.messages.map((m) => m.text), ["neuf"]);
  assert.ok(next.cursor > first.cursor);
  const again = await teamState(pid, next.cursor);
  assert.ok(again.messages.every((m) => m.text === "neuf"), "only the overlap window repeats");
  assert.equal((await teamState(pid, "bogus")).error, "invalid_cursor");
});

test("a player never sees another team's chat or steps", async () => {
  const { store, host, join, teamState, answer, withTeams } = setup();
  await withTeams();
  const mike = await join("Mike");
  const sam = await join("Sam");
  await msg(store, "b", "paul", T0 - 1000, "secret de b");
  await host("start_phase", { phase: "c1" });
  await answer(sam.pid, "c1.5", "OKF-2207");
  const s = await teamState(mike.pid);
  assert.equal(s.team.id, "a");
  assert.deepEqual(s.messages, []);
  assert.equal(s.steps.find((x) => x.id === "c1.5").status, "todo");
  assert.equal(s.team.score, 0);
});

test("moved player reads only the new team", async () => {
  const { store, host, join, teamState, withTeams } = setup();
  await withTeams();
  const { pid } = await join("Mike");
  await msg(store, "a", "paul", T0 - 1000, "chez a");
  await host("move_player", { pid, teamId: "b" });
  const s = await teamState(pid);
  assert.equal(s.team.id, "b");
  assert.deepEqual(s.messages, []);
  assert.ok(await store.get(`games/t1/msgs/a/paul/${String(T0 - 1000).padStart(15, "0")}-abcdef`), "old message stays");
});

test("team-state lists agents with availability and the visible steps", async () => {
  const { host, join, teamState, withTeams } = setup();
  await withTeams();
  const { pid } = await join("Mike");
  let s = await teamState(pid);
  assert.equal(s.state.status, "lobby");
  assert.deepEqual(s.steps, []);
  assert.ok(s.agents.every((a) => a.available === false));
  await host("start_phase", { phase: "c1" });
  s = await teamState(pid);
  assert.deepEqual(s.agents.map((a) => [a.id, a.available, a.introduced]), [["paul", true, false], ["mystery-2", false, false]]);
  assert.equal(s.agents[0].role, undefined, "the role shows once the agent introduced itself");
  assert.deepEqual(s.steps, [
    { id: "c1.5", phase: "c1", question: "Code d'autorisation ?", points: 100, status: "todo", lockedUntil: 0, value: null, hintCost: 30, hint: null },
  ]);
  assert.equal(s.state.remainingSec, 1200);
});

test("wrong answer locks the step 15 s for the whole team", async () => {
  const { host, join, answer, clock, withTeams } = setup();
  await withTeams();
  const mike = await join("Mike");
  const lea = await join("Léa");
  await host("start_phase", { phase: "c1" });
  const w = await answer(mike.pid, "c1.5", "nope");
  assert.deepEqual(w.body, { result: "wrong", lockedUntil: T0 + 15000, points: 0 });
  clock.advance(10000);
  assert.equal((await answer(lea.pid, "c1.5", "OKF-2207")).body.result, "locked");
  clock.advance(5000);
  assert.deepEqual((await answer(lea.pid, "c1.5", "okf 2207")).body, { result: "validated", lockedUntil: 0, points: 100 });
});

test("concurrent validations award points once", async () => {
  const { host, join, answer, teamState, withTeams } = setup();
  await withTeams();
  const mike = await join("Mike");
  const lea = await join("Léa");
  await host("start_phase", { phase: "c2" });
  const rs = await Promise.all([answer(mike.pid, "c2.1", "7"), answer(lea.pid, "c2.1", "sept")]);
  assert.deepEqual(rs.map((r) => r.body.result).sort(), ["already_validated", "validated"]);
  assert.equal((await teamState(mike.pid)).team.score, 150);
});

test("the same lie sent at once on two cards counts once", async () => {
  const { host, join, answer, teamState, withTeams } = setup();
  await withTeams();
  const mike = await join("Mike");
  const lea = await join("Léa");
  await host("start_phase", { phase: "c3" });
  const rs = await Promise.all([answer(mike.pid, "c3.1", "5"), answer(lea.pid, "c3.2", "5")]);
  assert.deepEqual(rs.map((r) => r.body.result).sort(), ["validated", "wrong"]);
  assert.equal((await teamState(mike.pid)).team.score, 80);
});

test("a lie is free again when its card was won with another value", async () => {
  const { host, join, answer, teamState, withTeams } = setup();
  await withTeams();
  const mike = await join("Mike");
  const lea = await join("Léa");
  await host("start_phase", { phase: "c3" });
  // both on c3.1 at once: one validates, the other's claim must not stay behind
  const rs = await Promise.all([answer(mike.pid, "c3.1", "2"), answer(lea.pid, "c3.1", "5")]);
  assert.deepEqual(rs.map((r) => r.body.result).sort(), ["already_validated", "validated"]);
  const won = rs[0].body.result === "validated" ? "2" : "5";
  const other = won === "2" ? "5" : "2";
  assert.equal((await answer(mike.pid, "c3.2", other)).body.result, "validated");
  assert.equal((await teamState(mike.pid)).team.score, 160);
});

test("answers after the deadline are refused", async () => {
  const { host, join, answer, clock, withTeams } = setup();
  await withTeams();
  const { pid } = await join("Mike");
  assert.deepEqual(await answer(pid, "c1.5", "OKF-2207"), { status: 409, body: { error: "phase_closed" } });
  await host("auto_advance", { on: false }); // otherwise c2 starts and takes over
  await host("start_phase", { phase: "c1" });
  clock.advance(1200 * 1000);
  assert.deepEqual(await answer(pid, "c1.5", "OKF-2207"), { status: 409, body: { error: "phase_closed" } });
});

test("pause stops the clock and resume restarts it", async () => {
  const { host, join, answer, teamState, clock, withTeams } = setup();
  await withTeams();
  const { pid } = await join("Mike");
  await host("start_phase", { phase: "c1" });
  clock.advance(60000);
  await host("pause");
  clock.advance(600000);
  let s = await teamState(pid);
  assert.equal(s.state.status, "paused");
  assert.equal(s.state.remainingSec, 1140);
  assert.equal((await answer(pid, "c1.5", "OKF-2207")).body.error, "phase_closed");
  await host("resume");
  clock.advance(40000);
  s = await teamState(pid);
  assert.equal(s.state.remainingSec, 1100);
  await host("extend", { deltaSec: 120 });
  assert.equal((await teamState(pid)).state.remainingSec, 1220);
});

test("unknown and hidden steps are refused", async () => {
  const { host, join, answer, withTeams } = setup();
  await withTeams();
  const { pid } = await join("Mike");
  await host("start_phase", { phase: "c1" });
  assert.deepEqual(await answer(pid, "zz", "x"), { status: 404, body: { error: "unknown_step" } });
  assert.deepEqual(await answer(pid, "c2.1", "7"), { status: 403, body: { error: "step_not_visible" } });
  assert.deepEqual(await answer("nope", "c1.5", "x"), { status: 404, body: { error: "unknown_player" } });
  assert.deepEqual(await answer("../x", "c1.5", "x"), { status: 400, body: { error: "invalid_player" } });
});

test("boss level 2 is hidden until level 1 is validated", async () => {
  const { host, join, answer, withTeams } = setup();
  await withTeams();
  const { pid } = await join("Mike");
  await host("start_phase", { phase: "boss" });
  assert.deepEqual(await answer(pid, "boss.2", "accueillir"), { status: 403, body: { error: "step_not_visible" } });
  assert.equal((await answer(pid, "boss.1", "Nova")).body.result, "validated");
  assert.equal((await answer(pid, "boss.2", "accueillir")).body.result, "validated");
});

test("screen-state and game never expose answers, hints, personas or datasets", async () => {
  const { call, host, join, answer, withTeams } = setup();
  await withTeams();
  const { pid } = await join("Mike");
  await host("start_phase", { phase: "c1" });
  await answer(pid, "c1.5", "OKF-2207");
  for (const path of ["game", "screen-state"]) {
    const { status, body } = await call("GET", path);
    assert.equal(status, 200);
    const text = JSON.stringify(body);
    for (const secret of SECRETS) assert.ok(!text.includes(secret), `${path} leaks ${secret}`);
    assert.ok(!text.includes("Mike"), `${path} leaks a first name`);
    assert.ok(!text.includes("roster"), `${path} leaks the roster`);
  }
  const screen = (await call("GET", "screen-state")).body;
  assert.equal(screen.events.length, 1);
  assert.equal(screen.board[0].teamId, "a");
});

test("team-state never exposes answers or hints of unvalidated steps", async () => {
  const { host, join, teamState, withTeams } = setup();
  await withTeams();
  const { pid } = await join("Mike");
  await host("start_phase", { phase: "c1" });
  const text = JSON.stringify(await teamState(pid));
  // the "hint" field exists (null until bought); the hint texts must not
  const secrets = [...SECRETS.filter((x) => x !== "hint"), ...game.steps.map((st) => st.hint)];
  for (const secret of secrets) assert.ok(!text.includes(secret), `team-state leaks ${secret}`);
});

test("unknown game, route and method", async () => {
  const { api, call } = setup();
  const res = await api(new Request("http://localhost/api/gameday/game?g=zz"));
  assert.equal(res.status, 404);
  assert.deepEqual(await res.json(), { error: "unknown_game" });
  assert.deepEqual(await call("GET", "nope"), { status: 404, body: { error: "not_found" } });
  assert.deepEqual(await call("GET", "join"), { status: 405, body: { error: "method_not_allowed" } });
});

test("an untimed phase has no clock and keeps accepting answers until the host moves on", async () => {
  const untimed = { ...game, phases: game.phases.map((p) => (p.id === "c1" ? { ...p, durationSec: null } : p)) };
  const { host, join, answer, teamState, withTeams, clock } = setup({ game: untimed });
  await withTeams();
  const { pid } = await join("Mike");
  await host("start_phase", { phase: "c1" });
  clock.advance(3 * 3600 * 1000);
  const ts = await teamState(pid);
  assert.equal(ts.state.remainingSec, null);
  assert.equal(ts.state.status, "running");
  assert.equal((await answer(pid, "c1.5", "OKF-2207")).status, 200);
  assert.equal((await host("extend", { deltaSec: 120 })).status, 200, "+2 min is a harmless no-op");
});

test("an agent that has not arrived yet stays a mystery: no id, name, role or colour", async () => {
  const { host, join, teamState, withTeams } = setup();
  await withTeams();
  const { pid } = await join("Mike");
  await host("start_phase", { phase: "c1" });
  let s = await teamState(pid);
  const mystery = s.agents[1];
  assert.deepEqual(mystery, { id: "mystery-2", name: null, mystery: true, available: false, availableFrom: "boss", introduced: false, typing: false });
  assert.ok(!JSON.stringify(s.agents).toLowerCase().includes("nova"));
  assert.deepEqual([s.agents[0].name, s.agents[0].color, s.agents[0].mystery], ["Paul", "ink-2", undefined]);
  await host("start_phase", { phase: "boss" });
  s = await teamState(pid);
  assert.deepEqual([s.agents[1].id, s.agents[1].name, s.agents[1].available], ["nova", "Nova", true]);
});

test("the public game names no agent; the host gets them in host-state", async () => {
  const { call, host } = setup();
  const g = (await call("GET", "game")).body;
  assert.equal(g.agents, undefined);
  const hs = (await call("GET", "host-state", undefined, "secret")).body;
  assert.deepEqual(hs.agents.map((a) => a.id), ["paul", "nova"]);
  assert.equal(hs.agents[1].name, "Nova");
  void host;
});
