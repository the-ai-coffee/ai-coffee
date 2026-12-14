// Step visibility, answer checking and scoring. Pure functions: the API
// reads the records from Blobs, calls these, and writes the result back with
// a conditional write so two teammates can never score the same step twice.

import { matchesAccept, normalizeAnswer } from "../../../gameday/lib/normalize.js";

/** Lockout after a wrong answer, per team and step. */
export const LOCK_MS = 15000;

const isValidated = (record) => record?.status === "validated";

/**
 * Steps of a phase that the team can see: a step with `after` only shows
 * once that step is validated.
 */
export function visibleSteps(game, phaseId, records = {}) {
  return game.steps.filter((s) => s.phase === phaseId && (!s.after || isValidated(records[s.after])));
}

/** True while the steps of earlier phases can still be answered (before `catchUpUntil`). */
export function catchUpOpen(game, phaseId) {
  if (!game.catchUpUntil) return false;
  const order = game.phases.map((p) => p.id);
  const current = order.indexOf(phaseId);
  const until = order.indexOf(game.catchUpUntil);
  return current >= 0 && until >= 0 && current < until;
}

/**
 * Steps a team may answer now: the current phase's, then, while catch-up is
 * open, the unfinished visible steps of earlier scored phases (`late: true`),
 * so a team that ran out of time can come back to them.
 */
export function openSteps(game, phaseId, records = {}) {
  const current = visibleSteps(game, phaseId, records).map((s) => ({ ...s, late: false }));
  if (!catchUpOpen(game, phaseId)) return current;
  const order = game.phases.map((p) => p.id);
  const earlier = game.phases.slice(0, order.indexOf(phaseId)).filter((p) => p.scored);
  const late = earlier.flatMap((p) => visibleSteps(game, p.id, records).filter((s) => !isValidated(records[s.id])).map((s) => ({ ...s, late: true })));
  return [...current, ...late];
}

function isRight(game, step, value, records) {
  if (Array.isArray(step.accept)) return matchesAccept(value, step.accept);
  const pool = game.sets?.[step.set];
  if (!Array.isArray(pool) || !matchesAccept(value, pool)) return false;
  const answer = normalizeAnswer(value);
  // a value counts once per set: another validated step already used it
  return !game.steps.some(
    (other) => other.id !== step.id && other.set === step.set && isValidated(records[other.id]) && records[other.id].value === answer,
  );
}

/**
 * @returns {{ result: "validated" | "wrong" | "locked" | "already_validated", record: object }}
 *   `record` is the record to store; it is the input record when nothing changes.
 */
export function checkAnswer({ game, step, value, record, records = {}, nowMs, by = null }) {
  if (isValidated(record)) return { result: "already_validated", record };
  if (nowMs < (record.lockedUntil ?? 0)) return { result: "locked", record };
  const attempts = (record.attempts ?? 0) + 1;
  if (isRight(game, step, value, records)) {
    return {
      result: "validated",
      record: { ...record, status: "validated", attempts, value: normalizeAnswer(value), by, at: new Date(nowMs).toISOString() },
    };
  }
  return { result: "wrong", record: { ...record, attempts, lockedUntil: nowMs + LOCK_MS } };
}

/**
 * Points a team pays to read a step's hint: the step's own `hintCost`, or
 * 30 % of its points rounded to the nearest ten.
 */
export function hintCost(step) {
  if (Number.isInteger(step.hintCost)) return step.hintCost;
  return Math.round((step.points * 0.3) / 10) * 10;
}

/**
 * Points of the validated steps, minus the hints the team bought (paid
 * whether or not the step was then validated). Unknown step ids count for nothing.
 */
export function teamScore(game, records = {}) {
  return game.steps.reduce(
    (sum, s) => sum + (isValidated(records[s.id]) ? s.points : 0) - (records[s.id]?.hintUsed ? hintCost(s) : 0),
    0,
  );
}
