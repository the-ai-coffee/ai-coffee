import { getStore } from "@netlify/blobs";
import { createApi } from "../lib/gameday/api.mjs";
import { content } from "../lib/gameday/content.mjs";
import { DEFAULT_MODEL, createDeepSeek, createFakeLlm } from "../lib/gameday/llm.mjs";

// Thin Netlify wiring: everything testable lives in netlify/lib/gameday/.
// Edge, like the quiz, for the larger free quota. Env is read only through
// Netlify.env.get, inside the handler. A missing DEEPSEEK_API_KEY only breaks
// agent messages (503 llm_not_configured); the rest of the game works.
const fakeReply = () =>
  JSON.stringify({ reply: "*Mode test.* Je suis un agent factice : aucune IA n'est appelée.", table: null });

export default async (req) => {
  const llm =
    Netlify.env.get("GAMEDAY_LLM") === "fake"
      ? createFakeLlm(fakeReply)
      : createDeepSeek({
          apiKey: Netlify.env.get("DEEPSEEK_API_KEY")?.trim(),
          model: Netlify.env.get("GAMEDAY_MODEL")?.trim() || DEFAULT_MODEL,
          // thinking off by default: it cost seconds per reply in play tests
          reasoning: Netlify.env.get("GAMEDAY_REASONING") === "low" ? "low" : "none",
        });
  const api = createApi({
    store: getStore({ name: "gameday", consistency: "strong" }),
    content,
    llm,
    hostKey: Netlify.env.get("GAMEDAY_HOST_KEY")?.trim(),
  });
  return api(req);
};

export const config = { path: "/api/gameday/*" };
