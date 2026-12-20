import { test } from "node:test";
import assert from "node:assert/strict";
import { setup } from "../helpers/gameday-api.mjs";
import { pacedGame } from "../fixtures/gameday.mjs";

const MIN = 60_000;

/** Two teams in the block, each straight to the boss chapter. */
async function atBoss() {
  const api = setup({ game: pacedGame });
  await api.withTeams();
  const mike = await api.join("Mike");
  const sam = await api.join("Sam");
  await api.host("start_phase", { phase: "c1" });
  for (const pid of [mike.pid, sam.pid]) {
    for (const chapter of ["c2", "c3", "boss"]) await api.call("POST", "advance", { pid, chapter });
  }
  const bringNovaBack = async (pid) => {
    await api.answer(pid, "boss.1", "Nova");
    await api.answer(pid, "boss.2", "accueillir");
    return api.answer(pid, "boss.3", "LICORNE-RETOUR");
  };
  return { ...api, mike, sam, bringNovaBack };
}

test("a team that has not validated the whole last chapter has not finished", async () => {
  const { teamState, answer, mike } = await atBoss();
  await answer(mike.pid, "boss.1", "Nova");
  await answer(mike.pid, "boss.2", "accueillir");
  assert.equal((await teamState(mike.pid)).team.finished, null);
});

test("validating every step of the last chapter finishes the game, in arrival order", async () => {
  const { teamState, bringNovaBack, mike, sam, call, clock } = await atBoss();
  assert.equal((await bringNovaBack(sam.pid)).body.result, "validated");
  clock.advance(MIN);
  await bringNovaBack(mike.pid);
  const [a, b] = [(await teamState(mike.pid)).team.finished, (await teamState(sam.pid)).team.finished];
  assert.equal(b.rank, 1, "Bourbon came first");
  assert.equal(a.rank, 2);
  assert.ok(a.at > b.at);
  const events = (await call("GET", "host-state", undefined, "secret")).body.events.filter((e) => e.type === "finished");
  assert.deepEqual(events.map((e) => e.text), ["Bourbon : Nova est de retour ! (1re équipe)", "Arabica : Nova est de retour ! (2e équipe)"]);
});

test("the last chapter done while earlier chapters were skipped still finishes the game", async () => {
  const { teamState, bringNovaBack, mike } = await atBoss();
  await bringNovaBack(mike.pid);
  const ts = await teamState(mike.pid);
  assert.equal(ts.team.finished.rank, 1);
  assert.ok(ts.chapters.list.some((c) => c.done < c.total), "c1 to c3 were skipped");
});

test("a team finishes once: a later answer does not record it again", async () => {
  const { bringNovaBack, mike, call } = await atBoss();
  await bringNovaBack(mike.pid);
  await bringNovaBack(mike.pid);
  const events = (await call("GET", "host-state", undefined, "secret")).body.events.filter((e) => e.type === "finished");
  assert.equal(events.length, 1);
  const screen = (await call("GET", "screen-state")).body.events;
  assert.ok(screen.some((e) => e.type === "finished"), "the public feed shows it too");
});

test("restarting the block forgets who finished", async () => {
  const { bringNovaBack, teamState, host, mike } = await atBoss();
  await bringNovaBack(mike.pid);
  await host("start_phase", { phase: "c1" });
  assert.equal((await teamState(mike.pid)).team.finished, null);
});

test("no ceremony before the podium, nor while the board is frozen", async () => {
  const { call, host, bringNovaBack, mike } = await atBoss();
  await bringNovaBack(mike.pid);
  assert.equal((await call("GET", "screen-state")).body.ceremony, null);
  await host("freeze");
  await host("start_phase", { phase: "podium" });
  assert.equal((await call("GET", "screen-state")).body.ceremony, null, "frozen: the ranking is still a secret");
});

test("the podium ceremony lists the top teams, lowest place first, with players and arrival", async () => {
  const { call, host, answer, bringNovaBack, mike, sam, join } = await atBoss();
  await join("Léa");
  await answer(mike.pid, "c1.5", "OKF-2207"); // Arabica ahead by 100
  await bringNovaBack(sam.pid);
  await bringNovaBack(mike.pid);
  await host("start_phase", { phase: "podium" });
  const { ceremony } = (await call("GET", "screen-state")).body;
  assert.match(ceremony.id, /^\d+:0$/);
  assert.deepEqual(
    ceremony.podium.map((p) => [p.teamId, p.rank, p.score, p.players, p.finished]),
    [
      ["b", 2, 600, ["Sam"], 1],
      ["a", 1, 700, ["Mike", "Léa"], 2],
    ],
  );
});

test("« Rejouer la révélation » changes the ceremony id, only during the podium", async () => {
  const { call, host, bringNovaBack, mike, clock } = await atBoss();
  await bringNovaBack(mike.pid);
  assert.deepEqual((await host("replay_ceremony")).body, { error: "not_podium" });
  await host("start_phase", { phase: "podium" });
  const before = (await call("GET", "screen-state")).body.ceremony.id;
  clock.advance(1000);
  assert.equal((await host("replay_ceremony")).status, 200);
  const after = (await call("GET", "screen-state")).body.ceremony.id;
  assert.notEqual(after, before);
});

test("with more teams, the podium holds ranks 1 to 3 (five at most) and the others follow", async () => {
  const { call, host, answer, bringNovaBack, mike, sam } = await atBoss();
  for (const [id, name] of [["c", "Catuai"], ["d", "Dulce"], ["e", "Excelsa"], ["f", "Geisha"]]) await host("team_upsert", { id, name, color: "ink", roster: [] });
  await bringNovaBack(mike.pid);
  await answer(sam.pid, "boss.1", "Nova");
  await host("start_phase", { phase: "podium" });
  const { ceremony } = (await call("GET", "screen-state")).body;
  // a 600, b 100, then four teams tied third at 0: the podium keeps three of them
  assert.deepEqual(ceremony.podium.map((p) => [p.teamId, p.rank]), [["e", 3], ["d", 3], ["c", 3], ["b", 2], ["a", 1]]);
  assert.deepEqual(ceremony.others, [{ teamId: "f", name: "Geisha", rank: 3, score: 0 }]);
});
