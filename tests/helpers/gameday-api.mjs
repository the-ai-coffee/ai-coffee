import { createApi } from "../../netlify/lib/gameday/api.mjs";
import { createContent } from "../../netlify/lib/gameday/content.mjs";
import { agents, game } from "../fixtures/gameday.mjs";
import { memoryStore } from "./memory-store.mjs";

export const T0 = Date.parse("2026-12-22T19:00:00Z");

/**
 * A GameDay API on an in-memory store with a fake clock.
 * `call(method, path, body, key)` → { status, body }; `host(action, extra)`
 * uses the host key; `join(prenom, teamId)` returns the join body.
 */
export function setup({ hostKey = "secret", llm, now, llmClock, llmBudgetMs, game: gameOverride, rng } = {}) {
  const store = memoryStore();
  const content = createContent({ games: { t1: gameOverride ?? game }, agents });
  const clock = {
    t: T0,
    advance(ms) {
      this.t += ms;
      return this.t;
    },
  };
  let n = 0;
  const api = createApi({ store, content, llm, hostKey, now: now ?? (() => clock.t), newId: () => `p${++n}`, llmClock, llmBudgetMs, rng });
  const call = async (method, path, body, key) => {
    const headers = {};
    if (body !== undefined) headers["content-type"] = "application/json";
    if (key) headers.authorization = `Bearer ${key}`;
    const sep = path.includes("?") ? "&" : "?";
    const res = await api(
      new Request(`http://localhost/api/gameday/${path}${sep}g=t1`, {
        method,
        headers,
        body: body === undefined ? undefined : JSON.stringify(body),
      }),
    );
    return { status: res.status, body: await res.json() };
  };
  const host = (action, extra = {}) => call("POST", "host", { action, ...extra }, "secret");
  const join = async (prenom, teamId) => (await call("POST", "join", { prenom, teamId })).body;
  const teamState = async (pid, since) =>
    (await call("GET", `team-state?pid=${encodeURIComponent(pid)}${since ? `&since=${since}` : ""}`)).body;
  const answer = (pid, stepId, value) => call("POST", "answer", { pid, stepId, value });

  /** Two teams: a (roster Mike, Léa) and b (roster Sam). */
  const withTeams = async () => {
    await host("team_upsert", { id: "a", name: "Arabica", color: "accent", roster: ["Mike", "Léa"] });
    await host("team_upsert", { id: "b", name: "Bourbon", color: "ink-2", roster: ["Sam"] });
  };
  return { store, api, call, host, join, teamState, answer, withTeams, clock };
}
