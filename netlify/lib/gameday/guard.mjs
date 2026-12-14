// Output leak filter, the second line of defence after gated knowledge: an
// agent reply that contains the answer of a step the team has not validated,
// and that the agent does not hold, is never stored or shown.

import { normalizeAnswer } from "../../../gameday/lib/normalize.js";

const MIN_LEN = 3; // shorter answers ("7") would match everywhere

/** The id of the first leaked step, or null. Set steps are not checked. */
export function leakedStep({ game, text, agentId, records = {} }) {
  const haystack = normalizeAnswer(text);
  if (!haystack) return null;
  for (const step of game.steps) {
    if (!Array.isArray(step.accept) || step.holder === agentId) continue;
    if (records[step.id]?.status === "validated") continue;
    const hit = step.accept.some((a) => {
      const needle = normalizeAnswer(a);
      return needle.length >= MIN_LEN && haystack.includes(needle);
    });
    if (hit) return step.id;
  }
  return null;
}
