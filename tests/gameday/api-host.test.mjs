import { test } from "node:test";
import assert from "node:assert/strict";
import { setup, T0 } from "../helpers/gameday-api.mjs";

test("host routes need the key", async () => {
  const { call } = setup();
  assert.deepEqual(await call("GET", "host-state"), { status: 401, body: { error: "unauthorized" } });
  assert.deepEqual(await call("POST", "host", { action: "pause" }, "wrong"), { status: 401, body: { error: "unauthorized" } });
  assert.deepEqual(await call("GET", "export", undefined, "wrong"), { status: 401, body: { error: "unauthorized" } });
  const noKey = setup({ hostKey: "" });
  assert.deepEqual(await noKey.call("GET", "host-state", undefined, "x"), { status: 503, body: { error: "host_key_not_configured" } });
});

test("team management: upsert, roster, delete only when empty", async () => {
  const { call, host, join, withTeams } = setup();
  await withTeams();
  const r = await host("team_upsert", { name: "  Caféine ", color: "accent", roster: ["  Ana ", "", 3] });
  assert.equal(r.status, 200);
  assert.match(r.body.team.id, /^[a-z0-9-]+$/);
  assert.deepEqual(r.body.team.roster, ["Ana"]);
  assert.equal((await host("team_upsert", { name: "", color: "accent" })).body.error, "invalid_team");
  assert.equal((await host("team_upsert", { id: "../x", name: "X", color: "accent" })).body.error, "invalid_team");
  await join("Mike");
  assert.deepEqual(await host("team_delete", { id: "a" }), { status: 409, body: { error: "team_not_empty" } });
  assert.equal((await host("team_delete", { id: r.body.team.id })).status, 200);
  const g = (await call("GET", "game")).body;
  assert.deepEqual(g.teams.map((t) => t.id), ["a", "b"]);
});

test("starting the first phase after the lobby locks the teams", async () => {
  const { call, host, withTeams } = setup();
  await withTeams();
  await host("start_phase", { phase: "lobby" });
  assert.equal((await host("rebalance")).status, 200);
  await host("start_phase", { phase: "c1" });
  assert.equal((await call("GET", "host-state", undefined, "secret")).body.state.teamsLocked, true);
  assert.deepEqual(await host("rebalance"), { status: 409, body: { error: "teams_locked" } });
  assert.equal((await call("POST", "join", { prenom: "Retardataire" })).status, 200, "late comers still join");
});

test("the host renames and removes a player; a removed player is sent back to the join form", async () => {
  const { call, host, join, teamState, withTeams } = setup();
  await withTeams();
  const mike = await join("Mike");
  const r = await host("rename_player", { pid: mike.pid, prenom: "  Michaël " });
  assert.deepEqual(r.body.player, { pid: mike.pid, prenom: "Michaël", teamId: "a" });
  assert.equal((await teamState(mike.pid)).me.prenom, "Michaël");
  assert.equal((await host("rename_player", { pid: mike.pid, prenom: " " })).body.error, "invalid_prenom");
  assert.equal((await host("rename_player", { pid: "nobody", prenom: "X" })).body.error, "unknown_player");
  assert.deepEqual((await host("remove_player", { pid: mike.pid })).body, { removed: mike.pid });
  assert.deepEqual(await call("GET", `team-state?pid=${mike.pid}`), { status: 404, body: { error: "unknown_player" } });
  const hs = (await call("GET", "host-state", undefined, "secret")).body;
  assert.equal(hs.teams.find((t) => t.id === "a").players.length, 0);
});

test("rebalance deals every player out evenly, keeps roster players and drops emptied teams", async () => {
  const { call, host, join, withTeams } = setup({ rng: () => 0.5 });
  await withTeams(); // a: Mike, Léa; b: Sam
  const ids = [];
  for (const n of ["Mike", "Zoé", "Yan", "Xavier", "Wendy"]) ids.push((await join(n)).pid);
  // stack everyone in one auto team to unbalance
  const before = (await call("GET", "host-state", undefined, "secret")).body;
  const auto = before.teams.find((t) => !t.roster.length);
  for (const pid of ids.slice(1)) await host("move_player", { pid, teamId: auto.id });
  const r = await host("rebalance");
  assert.equal(r.status, 200);
  const hs = (await call("GET", "host-state", undefined, "secret")).body;
  const sizes = hs.teams.map((t) => t.players.length).filter((n) => n > 0);
  assert.equal(sizes.reduce((x, y) => x + y, 0), 5);
  assert.ok(Math.max(...sizes) - Math.min(...sizes) <= 1, JSON.stringify(sizes));
  assert.ok(hs.teams.find((t) => t.id === "a").players.some((p) => p.prenom === "Mike"), "Mike stays in his roster team");
  assert.ok(hs.teams.every((t) => t.players.length || t.roster.length), "no empty team without a roster is left");
});

test("host actions validate their input", async () => {
  const { host, withTeams } = setup();
  await withTeams();
  assert.equal((await host("start_phase", { phase: "zz" })).body.error, "unknown_phase");
  assert.equal((await host("pause")).body.error, "not_running");
  await host("start_phase", { phase: "c1" });
  assert.equal((await host("extend", { deltaSec: 300 })).body.error, "invalid_delta");
  assert.equal((await host("note", { text: "x".repeat(201) })).body.error, "invalid_note");
  assert.equal((await host("note", { text: " Plus que 5 min " })).body.hostNote, "Plus que 5 min");
  assert.equal((await host("hint", { teamId: "zz", stepId: "c1.5" })).body.error, "unknown_team");
  assert.equal((await host("dance")).body.error, "invalid_action");
  assert.equal((await host("mute", { teamId: "a", agent: "paul" })).body.error, "invalid_action");
});

test("frozen board hides live ranks from teams and the screen, not the host", async () => {
  const { call, host, join, answer, teamState, withTeams } = setup();
  await withTeams();
  const mike = await join("Mike");
  await host("start_phase", { phase: "c1" });
  await host("freeze");
  await answer(mike.pid, "c1.5", "OKF-2207");
  const s = await teamState(mike.pid);
  assert.equal(s.state.frozen, true);
  assert.equal(s.team.rank, null);
  const screen = (await call("GET", "screen-state")).body;
  assert.ok(screen.board.every((row) => row.score === 0), "screen shows the snapshot");
  assert.deepEqual(screen.events, [], "the feed would give the frozen scores away");
  const h = (await call("GET", "host-state", undefined, "secret")).body;
  assert.equal(h.board.find((row) => row.teamId === "a").score, 100);
  await host("unfreeze");
  const after = (await call("GET", "screen-state")).body;
  assert.equal(after.board[0].score, 100);
  assert.equal(after.events.length, 1, "the feed comes back on unfreeze");
});

test("starting the boss phase freezes the board", async () => {
  const { call, host, withTeams } = setup();
  await withTeams();
  await host("start_phase", { phase: "boss" });
  assert.equal((await call("GET", "screen-state")).body.state.frozen, true);
  await host("start_phase", { phase: "podium" });
  const st = (await call("GET", "screen-state")).body.state;
  assert.equal(st.status, "ended");
  assert.equal(st.frozen, true, "unfreeze stays manual");
});

test("host-state carries answers, players, records and the help list", async () => {
  const { call, host, join, answer, clock, withTeams } = setup();
  await withTeams();
  const mike = await join("Mike");
  await join("Sam");
  await host("start_phase", { phase: "c2" });
  clock.advance(6 * 60 * 1000);
  await answer(mike.pid, "c2.1", "7");
  const h = (await call("GET", "host-state", undefined, "secret")).body;
  assert.deepEqual(h.teams.map((t) => [t.id, t.players.map((p) => p.prenom)]), [["a", ["Mike"]], ["b", ["Sam"]]]);
  assert.equal(h.records.a["c2.1"].status, "validated");
  assert.deepEqual(h.steps.find((s) => s.id === "c2.1").accept, ["7", "sept"]);
  assert.equal(h.unlockDefs.paul_code.code, "OKF-2207");
  assert.deepEqual(h.toHelp, [{ teamId: "b", reason: "stuck" }]);
  assert.equal(h.unlocks.a.includes("paul_code"), true, "auto unlock after 120 s of c2");
  assert.deepEqual(h.cost, { calls: 0, hitTokens: 0, missTokens: 0, outputTokens: 0, usd: 0 });
});

test("help list flags teams still without an unlock during its phase", async () => {
  const { call, host, withTeams } = setup();
  await withTeams();
  await host("start_phase", { phase: "c1" });
  // c1 is not the auto phase of paul_code: nobody flagged before 6 min
  assert.deepEqual((await call("GET", "host-state", undefined, "secret")).body.toHelp, []);
});

test("unlock and hint act on one team", async () => {
  const { call, host, join, teamState, withTeams } = setup();
  await withTeams();
  const mike = await join("Mike");
  const sam = await join("Sam");
  await host("start_phase", { phase: "c1" });
  assert.equal((await host("unlock", { teamId: "a", unlockId: "paul_code" })).status, 200);
  assert.equal((await host("unlock", { teamId: "a", unlockId: "zz" })).body.error, "unknown_unlock");
  const h = (await call("GET", "host-state", undefined, "secret")).body;
  assert.deepEqual(h.unlocks, { a: ["paul_code"], b: [] });
  await host("hint", { teamId: "a", stepId: "c1.5" });
  const s = await teamState(mike.pid);
  assert.deepEqual(s.messages.map((m) => [m.kind, m.agent, m.by, m.text]), [["hint", "paul", "Animateurs", "Demandez à M. Okafor."]]);
  assert.deepEqual((await teamState(sam.pid)).messages, []);
});

test("export has scores and counts but no first names", async () => {
  const { call, host, join, answer, withTeams } = setup();
  await withTeams();
  const mike = await join("Mike");
  await host("start_phase", { phase: "c1" });
  await answer(mike.pid, "c1.5", "OKF-2207");
  await host("hint", { teamId: "a", stepId: "c1.5" });
  const { status, body } = await call("GET", "export", undefined, "secret");
  assert.equal(status, 200);
  assert.equal(body.game, "t1");
  assert.equal(body.date, "2026-12-22");
  assert.deepEqual(body.teams, [
    { name: "Arabica", score: 100, validated: ["c1.5"] },
    { name: "Bourbon", score: 0, validated: [] },
  ]);
  assert.deepEqual(body.messagesPerAgent, { paul: 1 });
  const text = JSON.stringify(body);
  assert.ok(!text.includes("Mike") && !text.includes("Léa") && !text.includes("Sam"));
});

test("reset deletes every blob of the game", async () => {
  const { store, host, join, withTeams } = setup();
  await withTeams();
  await join("Mike");
  await host("start_phase", { phase: "c1" });
  await store.setJSON("games/other/state", { keep: true });
  assert.equal((await host("reset")).status, 200);
  assert.deepEqual([...store.data.keys()], ["games/other/state"]);
});

test("teams_setup creates the preset teams and deals the names out in turn", async () => {
  const { call, host } = setup();
  const r = await host("teams_setup", { count: 2, names: ["Ana", " Bea ", "", "Chloé", "Dan", "Eve"] });
  assert.equal(r.status, 200);
  assert.deepEqual(
    r.body.teams.map((t) => [t.id, t.name, t.color, t.roster]),
    [
      ["torrefacteurs", "Les Torréfacteurs", "accent", ["Ana", "Chloé", "Eve"]],
      ["baobabs", "Les Baobabs", "ink-2", ["Bea", "Dan"]],
    ],
  );
  const g = (await call("GET", "game")).body;
  assert.deepEqual(g.teams.map((t) => t.name).sort(), ["Les Baobabs", "Les Torréfacteurs"]);
  assert.equal(g.teamPresets, undefined, "presets stay server-side until created");
});

test("teams_setup again keeps players and rewrites the rosters", async () => {
  const { call, host, join } = setup();
  await host("teams_setup", { count: 2, names: ["Ana", "Bea"] });
  const ana = await join("Ana");
  assert.equal(ana.teamId, "torrefacteurs");
  const r = await host("teams_setup", { count: 3, names: ["Bea", "Ana", "Cy"] });
  assert.deepEqual(r.body.teams.map((t) => t.roster), [["Bea"], ["Ana"], ["Cy"]]);
  const h = (await call("GET", "host-state", undefined, "secret")).body;
  assert.deepEqual(h.teams.find((t) => t.id === "torrefacteurs").players.map((p) => p.prenom), ["Ana"], "joined players stay");
});

test("teams_setup refuses a count outside the presets", async () => {
  const { host } = setup();
  for (const count of [0, 4, "2"]) assert.equal((await host("teams_setup", { count, names: [] })).body.error, "invalid_count");
});

test("host-state shows one agent's conversation, or all of a team's in time order", async () => {
  const { call, store } = setup();
  const put = (agent, ts, text) =>
    store.setJSON(`games/t1/msgs/a/${agent}/${String(ts).padStart(15, "0")}-abcdef`, { id: `${agent}/${ts}`, kind: "user", agent, by: "Mike", text, table: null, at: new Date(ts).toISOString() });
  await put("paul", T0 + 2000, "deux");
  await put("nova", T0 + 1000, "un");
  await put("paul", T0 + 3000, "trois");
  const one = (await call("GET", "host-state?team=a&agent=paul", undefined, "secret")).body.conversation;
  assert.deepEqual(one.map((m) => m.text), ["deux", "trois"]);
  const all = (await call("GET", "host-state?team=a&agent=*", undefined, "secret")).body.conversation;
  assert.deepEqual(all.map((m) => m.text), ["un", "deux", "trois"]);
  assert.equal((await call("GET", "host-state?team=a&agent=zz", undefined, "secret")).body.conversation, null);
});
