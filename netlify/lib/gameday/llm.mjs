// LLM adapters behind one neutral interface:
//   complete({ system, messages, maxTokens, userId }) → { text, usage: { hit, miss, out } }
// `deepseek` calls the DeepSeek chat API with native fetch (no SDK, nothing to
// bundle into the Edge Function); `fake` runs a script, for tests and local play.
// Never log message text here: only error codes and token counts.

export const DEEPSEEK_URL = "https://api.deepseek.com/chat/completions";

// `deepseek-flash` is DeepSeek's current Flash model name (served by
// DeepSeek-V4.1-Flash-1214 since December 2026); GAMEDAY_MODEL overrides it.
export const DEFAULT_MODEL = "deepseek-flash";

// USD per million tokens, off-peak (the 22 December game runs off-peak);
// peak hours cost twice as much. Used only for the host's cost estimate.
// Source: https://api-docs.deepseek.com/quick_start/pricing (December 2026).
export const PRICES_PER_M = Object.freeze({
  "deepseek-flash": Object.freeze({ hit: 0.003, miss: 0.15, out: 0.6 }),
  "deepseek-v4-pro": Object.freeze({ hit: 0.022, miss: 0.66, out: 1.98 }),
});
export const PRICE_PER_M = PRICES_PER_M[DEFAULT_MODEL];

export class LlmError extends Error {
  /** @param {string} code timeout | network | empty | not_configured | http_<status> */
  constructor(code) {
    super(`llm ${code}`);
    this.name = "LlmError";
    this.code = code;
  }
}

const retryable = (code) => code === "timeout" || code === "network" || code === "http_429" || /^http_5\d\d$/.test(code);

/**
 * Estimated cost in USD of one call's usage. An unknown model is priced like
 * the dearest known one, so the estimate never under-reports.
 */
export function usageUsd({ hit = 0, miss = 0, out = 0 }, model = DEFAULT_MODEL) {
  const p = PRICES_PER_M[model] ?? PRICES_PER_M["deepseek-v4-pro"];
  return (hit * p.hit + miss * p.miss + out * p.out) / 1e6;
}

export function createDeepSeek({
  apiKey,
  fetch: fetchImpl = globalThis.fetch,
  model = DEFAULT_MODEL,
  reasoning = "none", // "low" turns DeepSeek's thinking on: better reasoning, seconds slower
  timeoutMs = 15000,
  minAttemptMs = 3000,
}) {
  async function attempt(body, timeoutMs) {
    const ctrl = new AbortController();
    let timer;
    // Rejects when the deadline passes even if the fetch ignores the signal.
    const deadline = new Promise((_, reject) => {
      timer = setTimeout(() => {
        ctrl.abort();
        reject(new LlmError("timeout"));
      }, timeoutMs);
    });
    try {
      const call = (async () => {
        let res;
        try {
          res = await fetchImpl(DEEPSEEK_URL, {
            method: "POST",
            headers: { "content-type": "application/json", authorization: `Bearer ${apiKey}` },
            body: JSON.stringify(body),
            signal: ctrl.signal,
          });
        } catch {
          throw new LlmError(ctrl.signal.aborted ? "timeout" : "network");
        }
        if (!res.ok) throw new LlmError(`http_${res.status}`);
        let data;
        try {
          data = await res.json();
        } catch {
          throw new LlmError(ctrl.signal.aborted ? "timeout" : "empty");
        }
        const text = data?.choices?.[0]?.message?.content;
        if (typeof text !== "string" || !text.trim()) throw new LlmError("empty");
        const u = data.usage ?? {};
        return {
          text,
          usage: { hit: u.prompt_cache_hit_tokens ?? 0, miss: u.prompt_cache_miss_tokens ?? 0, out: u.completion_tokens ?? 0 },
        };
      })();
      call.catch(() => {}); // the deadline may win; never leave a rejection unhandled
      return await Promise.race([call, deadline]);
    } finally {
      clearTimeout(timer);
    }
  }

  return {
    model,
    /**
     * `budgetMs` caps the whole call, retry included: the route must answer
     * before Netlify's 40 s header limit, whatever DeepSeek does.
     */
    async complete({ system, messages, maxTokens, userId, budgetMs = Infinity }) {
      if (!apiKey) throw new LlmError("not_configured");
      const endAt = Date.now() + budgetMs;
      const slice = () => Math.min(timeoutMs, endAt - Date.now());
      // No `response_format: json_object`: in that mode DeepSeek replaces any
      // answer that is not pure JSON with spaces, and deepseek-flash without
      // thinking often wraps its JSON, so every reply came back blank.
      // parseAgentOutput reads the JSON (or plain prose) itself.
      const body = {
        model,
        messages: [{ role: "system", content: system }, ...messages],
        max_tokens: maxTokens,
        stream: false,
        user_id: userId,
      };
      if (reasoning === "none") body.thinking = { type: "disabled" };
      else body.reasoning_effort = reasoning;
      if (slice() <= 0) throw new LlmError("timeout");
      try {
        return await attempt(body, slice());
      } catch (err) {
        if (!(err instanceof LlmError) || !retryable(err.code)) throw err;
        if (endAt - Date.now() < minAttemptMs) throw err; // not enough time left for a useful retry
        return attempt(body, slice()); // one retry
      }
    },
  };
}

/** Scripted LLM: `script(input)` returns the raw text (or throws an LlmError). */
export function createFakeLlm(script) {
  return {
    async complete(input) {
      return { text: await script(input), usage: { hit: 0, miss: 0, out: 0 } };
    },
  };
}
