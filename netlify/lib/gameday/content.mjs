import agentRegistry from "../../../gameday-data/agents/index.mjs";
import gameRegistry from "../../../gameday-data/games/index.mjs";

// Access to the private GameDay content and its public projections.
// Allowlists, not denylists: a new secret field can never leak by default.

const PUBLIC_PHASE_FIELDS = ["id", "label", "durationSec", "scored", "selfPaced"];
// `role` is left out on purpose: an agent reveals it when it introduces itself.
const pick = (obj, fields) => Object.fromEntries(fields.filter((f) => f in obj).map((f) => [f, obj[f]]));

/**
 * @param {{ games: Record<string, object>, agents: Record<string, object> }} registry
 */
export function createContent({ games, agents }) {
  const agent = (id) => (typeof id === "string" && Object.hasOwn(agents, id) ? agents[id] : null);
  return {
    getGame(g) {
      return typeof g === "string" && Object.hasOwn(games, g) ? games[g] : null;
    },
    agent,
    /**
     * What anyone may see: title and phases. No agent (their arrival is a
     * surprise: team-state names them once they are there), step, answer,
     * persona or dataset.
     */
    publicGame(game) {
      return {
        id: game.id,
        title: game.title,
        phases: game.phases.map((p) => pick(p, PUBLIC_PHASE_FIELDS)),
      };
    },
  };
}

/** The shipped content, bundled into the Edge Function. */
export const content = createContent({ games: gameRegistry, agents: agentRegistry });
