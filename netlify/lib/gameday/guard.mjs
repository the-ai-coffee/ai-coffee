// Output leak filter, the second line of defence after gated knowledge: an
// agent reply that contains the answer of a step the team has not validated,
// and that the agent does not hold, is never stored or shown.

import { normalizeAnswer } from "../../../gameday/lib/normalize.js";

const MIN_LEN = 3; // shorter answers ("7") would match everywhere

/**
 * The id of the first leaked step, or null. Not checked: set steps, steps
 * marked `guard: false` (answers every agent says anyway, like a name), and
 * the agents that hold the answer (`holder`, `sharedWith`), and, when
 * `phase` is given, steps of earlier phases: they can no longer be scored,
 * and guarding them would mute every agent that says "espresso" all game.
 */
export function leakedStep({ game, text, agentId, records = {}, phase = null }) {
  const haystack = normalizeAnswer(text);
  if (!haystack) return null;
  const order = game.phases.map((p) => p.id);
  const current = phase === null ? -1 : order.indexOf(phase);
  for (const step of game.steps) {
    if (!Array.isArray(step.accept) || step.guard === false) continue;
    if (order.indexOf(step.phase) < current) continue;
    if (step.holder === agentId || step.sharedWith?.includes(agentId)) continue;
    if (records[step.id]?.status === "validated") continue;
    const hit = step.accept.some((a) => {
      const needle = normalizeAnswer(a);
      return needle.length >= MIN_LEN && haystack.includes(needle);
    });
    if (hit) return step.id;
  }
  return null;
}
