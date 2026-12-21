// Phase clock. The server stores only when a phase started, its length and
// the paused time; the remaining time is computed on read, so no timer runs
// anywhere and every client derives the same value from the same state.

/** Polling cadence per role and game status (ms; null = stop). */
export const GAMEDAY_DELAYS = {
  team: { lobby: 3000, running: 3000, typing: 2000, paused: 5000, ended: null },
  host: { lobby: 3000, running: 2000, paused: 3000, ended: 5000 },
  screen: { lobby: 4000, running: 4000, paused: 4000, ended: 10000 },
};

export const MIN_DURATION_SEC = 60;

/**
 * State fields for a phase that starts now.
 * @param {{ id: string, durationSec: number | null }} phase  null = untimed: open until the host launches the next phase
 * @param {number} nowMs
 */
export function startPhase(phase, nowMs) {
  return {
    phase: phase.id,
    status: "running",
    startedAt: nowMs,
    durationSec: phase.durationSec ?? null,
    pausedAt: null,
    pausedTotalSec: 0,
  };
}

/**
 * Seconds of play since the phase started, pauses excluded (0 without a clock).
 * @returns {number}
 */
export function elapsedSec(state, nowMs) {
  if (!state || !Number.isFinite(state.startedAt)) return 0;
  const ref = state.pausedAt ?? nowMs;
  return Math.max(0, (ref - state.startedAt) / 1000 - (state.pausedTotalSec ?? 0));
}

/**
 * Milliseconds left in the current phase, or null when no phase is running or paused.
 * @returns {number | null}
 */
export function remainingMs(state, nowMs) {
  if (!state || (state.status !== "running" && state.status !== "paused")) return null;
  if (!Number.isFinite(state.startedAt) || !Number.isFinite(state.durationSec)) return null;
  return Math.max(0, Math.round((state.durationSec - elapsedSec(state, nowMs)) * 1000));
}

/** Same as `remainingMs`, in whole seconds rounded up: 0 means the time is up. */
export function remainingSec(state, nowMs) {
  const ms = remainingMs(state, nowMs);
  return ms === null ? null : Math.ceil(ms / 1000);
}

/** True while answers and messages are accepted. An untimed phase stays open while it runs. */
export function isOpen(state, nowMs) {
  if (state?.status !== "running") return false;
  if (!Number.isFinite(state.durationSec)) return true;
  return remainingSec(state, nowMs) > 0;
}

/** Freezes the clock. Returns the same object when already paused or not running. */
export function pause(state, nowMs) {
  if (state.status !== "running") return state;
  return { ...state, status: "paused", pausedAt: nowMs };
}

/** Restarts a paused clock. Returns the same object when not paused. */
export function resume(state, nowMs) {
  if (state.status !== "paused" || state.pausedAt == null) return state;
  const pausedSec = Math.max(0, (nowMs - state.pausedAt) / 1000);
  return {
    ...state,
    status: "running",
    pausedAt: null,
    pausedTotalSec: (state.pausedTotalSec ?? 0) + pausedSec,
  };
}

/** Adds (or removes) time; the phase never lasts less than 60 s in total. No-op on an untimed phase. */
export function extend(state, deltaSec) {
  if (!Number.isFinite(state.durationSec)) return state;
  const durationSec = Math.max(MIN_DURATION_SEC, Math.round(state.durationSec + deltaSec));
  return { ...state, durationSec };
}

/**
 * "13:42" under an hour, "1:48:59" from an hour on (never "108:59", which
 * reads like a score on a projector); "--:--" when there is no clock.
 */
export function formatClock(sec) {
  if (!Number.isFinite(sec)) return "--:--";
  const s = Math.max(0, Math.floor(sec));
  const pad = (n) => String(n).padStart(2, "0");
  const hours = Math.floor(s / 3600);
  const minutes = Math.floor((s % 3600) / 60);
  return hours ? `${hours}:${pad(minutes)}:${pad(s % 60)}` : `${pad(minutes)}:${pad(s % 60)}`;
}

/**
 * Clock text for a screen: "13:42", "⏸ 13:42", "sans chrono" for a running
 * untimed phase, "" when no phase runs.
 * @param {string} status
 * @param {number | null} sec
 */
export function clockText(status, sec) {
  if (status !== "running" && status !== "paused") return "";
  const text = Number.isFinite(sec) ? formatClock(sec) : "sans chrono";
  return status === "paused" ? `⏸ ${text}` : text;
}

/**
 * The countdown a page shows between two polls. The server reads its clock
 * somewhere between the moment the request leaves and the moment the answer
 * arrives, so each poll gives a window for the end of the phase. The end only
 * moves when it falls outside that window (phase change, +2 min, resume):
 * network delays never make the display jump.
 * @param {() => number} now
 */
export function createCountdown(now = Date.now) {
  let state = null;
  let endsAt = null;

  const leftMs = () => {
    if (!state || state.remainingMs === null) return null;
    return state.status === "running" ? Math.max(0, endsAt - now()) : state.remainingMs;
  };

  return {
    /** @param {{ status: string, remainingMs: number | null }} next  @param {number} sentAt  when the request left */
    sync(next, sentAt) {
      state = next;
      if (next.remainingMs === null) {
        endsAt = null;
        return;
      }
      const earliest = sentAt + next.remainingMs;
      const latest = now() + next.remainingMs;
      endsAt = endsAt === null ? (earliest + latest) / 2 : Math.min(latest, Math.max(earliest, endsAt));
    },
    /** Whole seconds to show, or null without a clock. */
    seconds() {
      const ms = leftMs();
      return ms === null ? null : Math.ceil(ms / 1000);
    },
    /** Milliseconds until the shown second changes (1 to 1000). */
    msToNextSecond() {
      const ms = leftMs();
      return ms && state.status === "running" ? ms % 1000 || 1000 : 1000;
    },
  };
}

/**
 * Calls `render` right after each change of second. A fixed one-second
 * interval drifts against the clock and ends up skipping or holding a second.
 */
export function everySecond(countdown, render, timers = globalThis) {
  const next = () =>
    timers.setTimeout(() => {
      render();
      next();
    }, Math.ceil(countdown.msToNextSecond()) + 1);
  next();
}
