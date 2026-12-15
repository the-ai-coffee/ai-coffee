import { test } from "node:test";
import assert from "node:assert/strict";
import { NAME_ADJECTIVES, NAME_NOUNS, TEAM_SIZE, chooseTeam, generateTeamName, rebalancePlan, teamIdFor, teamSizeOf } from "../../netlify/lib/gameday/teams.mjs";

const seq = (...values) => {
  let i = 0;
  return () => values[i++ % values.length];
};

test("team size defaults to 2 and accepts the game's own", () => {
  assert.equal(TEAM_SIZE, 2);
  assert.equal(teamSizeOf({}), 2);
  assert.equal(teamSizeOf({ teamSize: 4 }), 4);
  assert.equal(teamSizeOf({ teamSize: 0 }), 2);
});

test("generated names are « Les <nom> <adjectif> », unique, with a fresh noun first", () => {
  const first = generateTeamName([], seq(0));
  assert.equal(first, `Les ${NAME_NOUNS[0]} ${NAME_ADJECTIVES[0]}`);
  const second = generateTeamName([first], seq(0));
  assert.ok(!second.startsWith(`Les ${NAME_NOUNS[0]} `), second);
  const taken = NAME_NOUNS.flatMap((n) => NAME_ADJECTIVES.map((a) => `Les ${n} ${a}`));
  assert.equal(generateTeamName(taken), "Équipe 1");
  assert.equal(generateTeamName([...taken, "Équipe 1"]), "Équipe 2");
});

test("team ids are folded and unique", () => {
  assert.equal(teamIdFor("Les Grains Rusés", []), "lesgrainsruses");
  assert.equal(teamIdFor("Les Grains Rusés", ["lesgrainsruses"]), "lesgrainsruses-2");
});

test("chooseTeam: roster first, then the emptiest free seat, then a new team", () => {
  const teams = [
    { id: "a", name: "A", roster: ["Mike"] },
    { id: "b", name: "B", roster: [] },
  ];
  assert.deepEqual(chooseTeam({ teams, players: [], prenom: "mike", size: 2 }), { teamId: "a", create: null });
  // a: one seat expected for Mike, one free; b: two free → b is emptier
  assert.equal(chooseTeam({ teams, players: [], prenom: "Zoé", size: 2 }).teamId, "b");
  const players = [
    { pid: "1", prenom: "Zoé", teamId: "b" },
    { pid: "2", prenom: "Yan", teamId: "b" },
    { pid: "3", prenom: "Xav", teamId: "a" },
  ];
  const r = chooseTeam({ teams, players, prenom: "Wendy", size: 2, rng: seq(0) });
  assert.ok(r.create, "a full (Mike expected + Xav), b full");
  assert.equal(r.teamId, r.create.id);
  assert.deepEqual(r.create.roster, []);
});

test("chooseTeam counts the seats given moments ago and their new teams", () => {
  const recent = [{ pid: "9", prenom: "Ana", teamId: "new", team: { id: "new", name: "Les Grains Vifs", roster: [] } }];
  assert.equal(chooseTeam({ teams: [], players: [], recent, prenom: "Bob", size: 2 }).teamId, "new");
  const full = [...recent, { pid: "8", prenom: "Bob", teamId: "new", team: null }];
  assert.ok(chooseTeam({ teams: [], players: [], recent: full, prenom: "Cy", size: 2 }).create);
});

test("rebalancePlan spreads players evenly into as few teams as needed", () => {
  const teams = [
    { id: "x", name: "X", roster: [] },
    { id: "y", name: "Y", roster: [] },
    { id: "z", name: "Z", roster: [] },
  ];
  const players = ["1", "2", "3", "4"].map((pid) => ({ pid, prenom: `P${pid}`, teamId: "x" }));
  const plan = rebalancePlan({ teams, players, size: 2, rng: seq(0.3) });
  assert.equal(plan.teams.length, 2);
  assert.deepEqual(plan.teams.map((t) => t.pids.length), [2, 2]);
  assert.deepEqual(plan.remove, ["z"]);
  assert.deepEqual(plan.create, []);
});

test("rebalancePlan creates teams when needed and keeps roster players in place", () => {
  const teams = [{ id: "a", name: "A", roster: ["Mike"] }];
  const players = ["Mike", "B", "C", "D", "E"].map((prenom, i) => ({ pid: String(i), prenom, teamId: "a" }));
  const plan = rebalancePlan({ teams, players, size: 2, rng: seq(0.7) });
  assert.equal(plan.teams.length, 3);
  assert.equal(plan.create.length, 2);
  assert.ok(plan.teams.find((t) => t.id === "a").pids.includes("0"));
  const sizes = plan.teams.map((t) => t.pids.length).sort();
  assert.deepEqual(sizes, [1, 2, 2]);
});
