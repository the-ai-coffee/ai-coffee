import { test } from "node:test";
import assert from "node:assert/strict";
import { buildBoard } from "../../netlify/lib/gameday/board.mjs";

const teams = [
  { id: "c", name: "Caféine" },
  { id: "a", name: "Arabica" },
  { id: "b", name: "Bourbon" },
];

test("teams with equal scores share a rank", () => {
  assert.deepEqual(buildBoard(teams, { a: 300, b: 300, c: 100 }), [
    { teamId: "a", name: "Arabica", score: 300, rank: 1 },
    { teamId: "b", name: "Bourbon", score: 300, rank: 1 },
    { teamId: "c", name: "Caféine", score: 100, rank: 3 },
  ]);
});

test("a team without a score counts as 0", () => {
  assert.deepEqual(buildBoard(teams, { c: 50 }).map((x) => [x.teamId, x.score, x.rank]), [
    ["c", 50, 1],
    ["a", 0, 2],
    ["b", 0, 2],
  ]);
});

test("no teams, empty board", () => assert.deepEqual(buildBoard([], {}), []));
