import { test } from "node:test";
import assert from "node:assert/strict";
import {
  createCountdown,
  everySecond,
  GAMEDAY_DELAYS,
  extend,
  formatClock,
  isOpen,
  pause,
  remainingMs,
  remainingSec,
  resume,
  startPhase,
} from "../../gameday/lib/clock.js";

const at = (hms) => Date.parse(`2026-12-22T${hms}Z`);
const s = { status: "running", ...startPhase({ id: "enquete", durationSec: 1200 }, at("19:00:00")) };

test("startPhase opens a running phase with no pause", () => {
  assert.deepEqual(startPhase({ id: "enquete", durationSec: 1200 }, at("19:00:00")), {
    phase: "enquete",
    status: "running",
    startedAt: at("19:00:00"),
    durationSec: 1200,
    pausedAt: null,
    pausedTotalSec: 0,
  });
});

test("remainingSec counts down from the start", () => {
  assert.equal(remainingSec(s, at("19:05:00")), 900);
});

test("pause freezes the clock and resume continues it", () => {
  const p = pause(s, at("19:05:00"));
  assert.equal(p.status, "paused");
  assert.equal(remainingSec(p, at("19:15:00")), 900);
  assert.equal(isOpen(p, at("19:15:00")), false);
  const r = resume(p, at("19:15:00"));
  assert.equal(r.status, "running");
  assert.equal(remainingSec(r, at("19:16:00")), 840);
});

test("pause and resume are idempotent", () => {
  assert.equal(resume(s, at("19:05:00")), s);
  const p = pause(s, at("19:05:00"));
  assert.equal(pause(p, at("19:06:00")), p);
});

test("the clock never goes below zero and closes at zero", () => {
  assert.equal(remainingSec(s, at("19:30:00")), 0);
  assert.equal(isOpen(s, at("19:30:00")), false);
  assert.equal(isOpen(s, at("19:10:00")), true);
});

test("remainingSec is null when no phase runs", () => {
  assert.equal(remainingSec({ status: "lobby" }, at("19:00:00")), null);
  assert.equal(remainingSec({ status: "ended" }, at("19:00:00")), null);
  assert.equal(isOpen({ status: "lobby" }, at("19:00:00")), false);
});

test("extend adds time and keeps at least 60 seconds", () => {
  assert.equal(extend(s, 120).durationSec, 1320);
  assert.equal(extend({ ...s, durationSec: 90 }, -60).durationSec, 60);
});

test("formatClock prints mm:ss", () => {
  assert.equal(formatClock(822), "13:42");
  assert.equal(formatClock(0), "00:00");
  assert.equal(formatClock(null), "--:--");
});

test("formatClock switches to h:mm:ss from an hour on", () => {
  assert.equal(formatClock(3599), "59:59");
  assert.equal(formatClock(3600), "1:00:00");
  assert.equal(formatClock(6539), "1:48:59");
  assert.equal(formatClock(36000), "10:00:00");
});

test("GAMEDAY_DELAYS matches the plan", () => {
  assert.deepEqual(GAMEDAY_DELAYS, {
    team: { lobby: 3000, running: 3000, typing: 2000, paused: 5000, ended: null },
    host: { lobby: 3000, running: 2000, paused: 3000, ended: 5000 },
    screen: { lobby: 4000, running: 4000, paused: 4000, ended: 10000 },
  });
});

test("an untimed phase (durationSec null) stays open with no clock", () => {
  const u = startPhase({ id: "ready", durationSec: null }, at("19:00:00"));
  assert.equal(u.durationSec, null);
  assert.equal(remainingSec(u, at("23:00:00")), null);
  assert.equal(isOpen(u, at("23:00:00")), true);
  assert.equal(isOpen(pause(u, at("19:01:00")), at("19:02:00")), false);
  assert.equal(extend(u, 120), u);
  assert.equal(formatClock(remainingSec(u, at("19:00:00"))), "--:--");
});

test("clockText labels untimed, paused and idle clocks", async () => {
  const { clockText } = await import("../../gameday/lib/clock.js");
  assert.equal(clockText("running", 125), "02:05");
  assert.equal(clockText("paused", 60), "⏸ 01:00");
  assert.equal(clockText("running", null), "sans chrono");
  assert.equal(clockText("paused", null), "⏸ sans chrono");
  assert.equal(clockText("lobby", null), "");
  assert.equal(clockText("ended", null), "");
});

// ---------- the countdown shown between two polls ----------

const running = (remainingMs) => ({ status: "running", remainingMs });

test("remainingMs is exact and remainingSec rounds it up", () => {
  assert.equal(remainingMs(s, s.startedAt + 400), remainingMs(s, s.startedAt) - 400);
  assert.equal(remainingSec(s, s.startedAt + 400), remainingSec(s, s.startedAt));
  assert.equal(remainingMs({ status: "lobby" }, 0), null);
});

test("the countdown shows every second once, whatever the network delays", () => {
  const END = 100_000; // true end of the phase, on the server
  const delays = [[40, 40], [900, 20], [10, 700], [300, 300], [1500, 50], [20, 1200]]; // request, answer
  let t = 0;
  const countdown = createCountdown(() => t);
  const shown = [];
  let poll = 0;
  let pending = null;
  for (; t < 40_000; t += 10) {
    if (t % 4000 === 0) {
      const [up, down] = delays[poll++ % delays.length];
      pending = { sentAt: t, state: running(END - (t + up)), at: t + up + down };
    }
    if (pending?.at === t) {
      countdown.sync(pending.state, pending.sentAt);
      pending = null;
    }
    const sec = countdown.seconds();
    if (sec !== null && sec !== shown.at(-1)?.sec) shown.push({ sec, t });
  }
  for (let i = 1; i < shown.length; i++) assert.equal(shown[i].sec, shown[i - 1].sec - 1, "no skip, no step back");
  for (let i = 2; i < shown.length; i++) assert.equal(shown[i].t - shown[i - 1].t, 1000, "each second lasts one second");
});

test("the countdown follows an extension, a pause and an untimed phase", () => {
  let t = 0;
  const countdown = createCountdown(() => t);
  assert.equal(countdown.seconds(), null);
  countdown.sync(running(60_000), 0);
  t = 10_000;
  assert.equal(countdown.seconds(), 50);
  countdown.sync(running(170_000), 10_000);
  assert.equal(countdown.seconds(), 170);
  countdown.sync({ status: "paused", remainingMs: 169_500 }, 10_000);
  t = 60_000;
  assert.equal(countdown.seconds(), 170);
  assert.equal(countdown.msToNextSecond(), 1000);
  countdown.sync(running(169_500), 60_000);
  assert.equal(countdown.seconds(), 170);
  assert.equal(countdown.msToNextSecond(), 500);
  t += 200_000;
  assert.equal(countdown.seconds(), 0);
  countdown.sync({ status: "running", remainingMs: null }, t);
  assert.equal(countdown.seconds(), null);
});

test("everySecond wakes just after each change of second", () => {
  let t = 0;
  const countdown = createCountdown(() => t);
  countdown.sync(running(10_400), 0);
  const seen = [];
  let job = null;
  everySecond(countdown, () => seen.push(countdown.seconds()), { setTimeout: (fn, ms) => (job = { fn, ms }) });
  for (let i = 0; i < 4; i++) {
    t += job.ms + 15; // a timer always fires a little late
    job.fn();
  }
  assert.deepEqual(seen, [10, 9, 8, 7]);
});
