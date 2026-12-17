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

test("matchAccept forgives one typo in a word of 5 letters or more", async () => {
  const { matchAccept } = await import("../../gameday/lib/normalize.js");
  assert.equal(matchAccept("PINOCHIO", ["Pinocchio"]), "pinocchio");
  assert.equal(matchAccept("Pinochcio", ["Pinocchio"]), "pinocchio"); // swapped letters
  assert.equal(matchAccept("Pinoccio", ["Pinocchio"]), "pinocchio");
  assert.equal(matchAccept("Pinochi", ["Pinocchio"]), "pinocchio"); // two typos, 9 letters
  assert.equal(matchAccept("Pnchi", ["Pinocchio"]), null);
  assert.equal(matchAccept("Expreso", ["ESPRESSO"]), null); // two typos, 8 letters
  assert.equal(matchAccept("Espreso", ["ESPRESSO"]), "espresso");
});

test("matchAccept stays exact for short words, codes and numbers", async () => {
  const { matchAccept } = await import("../../gameday/lib/normalize.js");
  assert.equal(matchAccept("Marx", ["Marc"]), null);
  assert.equal(matchAccept("Sem", ["Sam"]), null);
  assert.equal(matchAccept("OKF-2208", ["OKF-2207"]), null);
  assert.equal(matchAccept("06:13", ["06:12"]), null);
  assert.equal(matchAccept("NOVA-02", ["NOVA-01"]), null);
  assert.equal(matchAccept("6", ["7", "sept"]), null);
});

test("matchAccept prefers an exact form and refuses an ambiguous typo", async () => {
  const { matchAccept } = await import("../../gameday/lib/normalize.js");
  assert.equal(matchAccept("accueil", ["accueillir", "accueil"]), "accueil");
  assert.equal(matchAccept("chamel", ["chamal", "chamol"]), null);
  assert.equal(matchAccept("Chambre froid", ["Chambre froide", "La chambre froide"]), "chambrefroide");
});
