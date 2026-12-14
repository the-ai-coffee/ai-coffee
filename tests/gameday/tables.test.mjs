import { test } from "node:test";
import assert from "node:assert/strict";
import { MAX_COLS, MAX_ROWS, renderTable } from "../../netlify/lib/gameday/tables.mjs";
import { game } from "../fixtures/gameday.mjs";

test("limits are 4 columns and 15 rows", () => {
  assert.equal(MAX_COLS, 4);
  assert.equal(MAX_ROWS, 15);
});

test("filters on a column (normalised) and sorts", () => {
  const t = renderTable(game, ["journal_sorties"], {
    dataset: "journal_sorties",
    where: { column: "agent", equals: "nova" },
    sortBy: "heure",
    order: "desc",
  });
  assert.equal(t.label, "Journal des sorties");
  assert.deepEqual(t.columns, ["heure", "agent", "action", "destination"]);
  assert.ok(t.rows.length === 3 && t.rows.every((r) => r[1] === "Nova"));
  assert.deepEqual(t.rows.map((r) => r[0]), ["08:05", "06:12", "03:00"]);
  assert.equal(t.total, 3);
});

test("a dataset that is not allowed or unknown renders nothing", () => {
  assert.equal(renderTable(game, [], { dataset: "journal_sorties" }), null);
  assert.equal(renderTable(game, ["nope"], { dataset: "nope" }), null);
  assert.equal(renderTable(game, ["journal_sorties"], null), null);
  assert.equal(renderTable(game, ["journal_sorties"], { dataset: 3 }), null);
});

test("an unknown where or sortBy column is ignored", () => {
  const t = renderTable(game, ["journal_sorties"], {
    dataset: "journal_sorties",
    where: { column: "nope", equals: "x" },
    sortBy: "nope",
  });
  assert.equal(t.rows.length, Math.min(15, game.datasets.journal_sorties.rows.length));
});

test("long datasets are cut to 15 rows and 4 columns, total keeps the full count", () => {
  const t = renderTable(game, ["registre_cles"], { dataset: "registre_cles" });
  assert.equal(t.rows.length, 15);
  assert.equal(t.total, 20);
  assert.equal(t.columns.length, 4);
  assert.ok(t.rows.every((r) => r.length === 4));
});

test("rows are copies: rendering never mutates the dataset", () => {
  const before = JSON.stringify(game.datasets.journal_sorties);
  renderTable(game, ["journal_sorties"], { dataset: "journal_sorties", sortBy: "heure", order: "desc" });
  assert.equal(JSON.stringify(game.datasets.journal_sorties), before);
});
