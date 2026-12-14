import { test } from "node:test";
import assert from "node:assert/strict";
import { matchesAccept, normalizeAnswer } from "../../gameday/lib/normalize.js";

test("normalizeAnswer folds case, accents, spaces and punctuation", () => {
  assert.equal(normalizeAnswer("  OKF-2207 "), "okf2207");
  assert.equal(normalizeAnswer("Chambre Froide"), "chambrefroide");
  assert.equal(normalizeAnswer("Ça, c'est Léa !"), "cacestlea");
});

test("normalizeAnswer returns an empty string for non-strings", () => {
  assert.equal(normalizeAnswer(42), "");
  assert.equal(normalizeAnswer(null), "");
  assert.equal(normalizeAnswer(undefined), "");
  assert.equal(normalizeAnswer({ toString: () => "x" }), "");
});

test("matchesAccept compares normalised forms against every accepted answer", () => {
  assert.equal(matchesAccept("06:12", ["06:12", "6h12"]), true);
  assert.equal(matchesAccept("6h12", ["06:12", "6h12"]), true);
  assert.equal(matchesAccept("612", ["06:12"]), false);
  assert.equal(matchesAccept("500 €", ["500"]), true);
});

test("matchesAccept never matches an empty answer", () => {
  assert.equal(matchesAccept("", [""]), false);
  assert.equal(matchesAccept("!!!", ["?"]), false);
  assert.equal(matchesAccept(7, ["7"]), false);
  assert.equal(matchesAccept("x", undefined), false);
});
