import assert from "node:assert/strict";
import { test } from "node:test";
import { launchButton } from "../../gameday/lib/launch.js";

const base = { autoAdvance: true, armed: false, nextLabel: "Podium" };

test("before the game and between phases: one click, primary", () => {
  for (const status of ["lobby", "ended", undefined]) {
    assert.deepEqual(launchButton({ ...base, status }), { confirm: false, primary: true, label: "Lancer : Podium" });
  }
});

test("a running phase: secondary, asks for a second click", () => {
  const b = launchButton({ ...base, status: "running" });
  assert.equal(b.confirm, true);
  assert.equal(b.primary, false);
  assert.equal(b.label, "Lancer maintenant : Podium");
});

test("paused, or auto advance off: plain « Lancer »", () => {
  assert.equal(launchButton({ ...base, status: "paused" }).label, "Lancer : Podium");
  assert.equal(launchButton({ ...base, status: "running", autoAdvance: false }).label, "Lancer : Podium");
});

test("armed: the label says the current phase ends", () => {
  const b = launchButton({ ...base, status: "running", armed: true });
  assert.equal(b.confirm, true);
  assert.match(b.label, /^Confirmer : terminer la phase et lancer Podium$/);
});

test("armed is ignored when nothing runs", () => {
  assert.equal(launchButton({ ...base, status: "lobby", armed: true }).label, "Lancer : Podium");
});
