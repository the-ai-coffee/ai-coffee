// Step visibility, answer checking and scoring. Pure functions: the API
// reads the records from Blobs, calls these, and writes the result back with
// a conditional write so two teammates can never score the same step twice.

import { matchAccept } from "../../../gameday/lib/normalize.js";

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

/**
 * Steps a team may answer: the visible steps of every phase it has opened
 * (one phase outside a self-paced block; its opened chapters inside one).
 */
export function playableSteps(game, opened, records = {}) {
  return opened.flatMap((id) => visibleSteps(game, id, records));
}

/**
 * The canonical (normalised) value a right answer stands for, or null when
 * it is wrong. A typo is forgiven (see matchAccept), so the stored value is
 * the accepted form it matched, never the typo itself.
 */
function rightValue(game, step, value, records) {
  if (Array.isArray(step.accept)) return matchAccept(value, step.accept);
  const answer = matchAccept(value, game.sets?.[step.set]);
  if (answer === null) return null;
  // a value counts once per set: another validated step already used it
  const used = game.steps.some(
    (other) => other.id !== step.id && other.set === step.set && isValidated(records[other.id]) && records[other.id].value === answer,
  );
  return used ? null : answer;
}

/**
 * @returns {{ result: "validated" | "wrong" | "locked" | "already_validated", record: object }}
 *   `record` is the record to store; it is the input record when nothing changes.
 */
export function checkAnswer({ game, step, value, record, records = {}, nowMs, by = null }) {
  if (isValidated(record)) return { result: "already_validated", record };
  if (nowMs < (record.lockedUntil ?? 0)) return { result: "locked", record };
  const attempts = (record.attempts ?? 0) + 1;
  const right = rightValue(game, step, value, records);
  if (right !== null) {
    return {
      result: "validated",
      record: { ...record, status: "validated", attempts, value: right, by, at: new Date(nowMs).toISOString() },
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
