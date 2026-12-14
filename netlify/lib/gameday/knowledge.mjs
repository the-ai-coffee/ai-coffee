// Gated knowledge. The model only ever receives the knowledge items (and the
// datasets they list) that the team has unlocked, so no prompt injection can
// extract an answer the server never sent.

import { normalizeAnswer } from "../../../gameday/lib/normalize.js";

const phaseIndex = (game, phaseId) => game.phases.findIndex((p) => p.id === phaseId);

/** Seconds of play in the current phase, pauses excluded. */
function playedSec(state, nowMs) {
  const ref = state.pausedAt ?? nowMs;
  return (ref - state.startedAt) / 1000 - (state.pausedTotalSec ?? 0);
}

function autoReached(game, auto, state, nowMs) {
  if (!auto || !state || !Number.isFinite(state.startedAt)) return false;
  const target = phaseIndex(game, auto.phase);
  const current = phaseIndex(game, state.phase);
  if (target < 0 || current < 0) return false;
  if (current > target) return true; // the phase is over: the unlock stays
  if (current < target) return false;
  return playedSec(state, nowMs) >= auto.afterSec;
}

/**
 * Unlocks active for a team: stored flags ∪ unlocks whose step is validated
 * ∪ unlocks whose timer has run out.
 * @returns {Set<string>}
 */
export function activeUnlocks({ game, flags, records = {}, state, nowMs }) {
  const active = new Set();
  for (const [id, unlock] of Object.entries(game.unlocks ?? {})) {
    if (
      flags?.unlocks?.includes(id) ||
      (unlock.afterStep && records[unlock.afterStep]?.status === "validated") ||
      autoReached(game, unlock.auto, state, nowMs)
    ) {
      active.add(id);
    }
  }
  return active;
}

/** True when the agent belongs to the game and its first phase has come. */
export function agentAvailable(game, agent, phaseId) {
  if (!agent || !game.agents.includes(agent.id)) return false;
  const current = phaseIndex(game, phaseId);
  if (current < 0) return false;
  if (!agent.availableFrom) return true;
  const from = phaseIndex(game, agent.availableFrom);
  return from >= 0 && current >= from;
}

function itemUnlocked(when, unlocks, records) {
  if (when?.always === true) return true;
  if (typeof when?.unlock === "string") return unlocks.has(when.unlock);
  if (typeof when?.stepValidated === "string") return records[when.stepValidated]?.status === "validated";
  return false;
}

/** Knowledge items and dataset ids the model may see for this agent. */
export function knowledgeFor({ agent, unlocks, records = {} }) {
  const items = agent.knowledge.filter((k) => itemUnlocked(k.when, unlocks, records));
  const datasets = [...new Set(items.flatMap((k) => k.datasets ?? []))];
  return { items, datasets };
}

/** The unlock whose code appears in the text (normalised containment), or null. */
export function detectUnlockCode(game, text) {
  const haystack = normalizeAnswer(text);
  if (!haystack) return null;
  for (const [id, unlock] of Object.entries(game.unlocks ?? {})) {
    const code = normalizeAnswer(unlock.code);
    if (code && haystack.includes(code)) return id;
  }
  return null;
}
