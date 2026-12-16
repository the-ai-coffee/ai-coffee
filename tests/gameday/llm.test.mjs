import { test } from "node:test";
import assert from "node:assert/strict";
import { LlmError, createDeepSeek, createFakeLlm } from "../../netlify/lib/gameday/llm.mjs";

const ok = (content, usage = { prompt_cache_hit_tokens: 3000, prompt_cache_miss_tokens: 1500, completion_tokens: 600 }) =>
  new Response(JSON.stringify({ choices: [{ message: { role: "assistant", content } }], usage }), {
    status: 200,
    headers: { "content-type": "application/json" },
  });

function recorder(responses) {
  const calls = [];
  const fetch = async (url, init) => {
    calls.push({ url, init, body: JSON.parse(init.body) });
    const next = responses.shift();
    return typeof next === "function" ? next(init) : next;
  };
  return { calls, fetch };
}

const input = { system: "SYS", messages: [{ role: "user", content: "Mike : Bonjour" }], maxTokens: 800, userId: "team-a" };

test("sends the DeepSeek body and returns text and usage", async () => {
  const { calls, fetch } = recorder([ok('{"reply":"Soupir."}')]);
  const llm = createDeepSeek({ apiKey: "k", fetch });
  const out = await llm.complete(input);
  assert.deepEqual(out, { text: '{"reply":"Soupir."}', usage: { hit: 3000, miss: 1500, out: 600 } });
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, "https://api.deepseek.com/chat/completions");
  assert.equal(calls[0].init.method, "POST");
  assert.equal(calls[0].init.headers.authorization, "Bearer k");
  const body = calls[0].body;
  assert.equal(body.model, "deepseek-flash");
  assert.equal(body.response_format, undefined, "no JSON mode: it blanks wrapped JSON");
  assert.deepEqual(body.thinking, { type: "disabled" }, "thinking off by default: fast replies");
  assert.equal(body.reasoning_effort, undefined);
  assert.equal(body.user_id, "team-a");
  assert.equal(body.max_tokens, 800);
  assert.equal(body.stream, false);
  assert.deepEqual(body.messages, [{ role: "system", content: "SYS" }, { role: "user", content: "Mike : Bonjour" }]);
});

test("reasoning low turns thinking on with a low effort", async () => {
  const { calls, fetch } = recorder([ok("{}")]);
  await createDeepSeek({ apiKey: "k", fetch, reasoning: "low" }).complete(input);
  assert.equal(calls[0].body.reasoning_effort, "low");
  assert.equal(calls[0].body.thinking, undefined);
});

test("retries once on 503 then succeeds", async () => {
  const { calls, fetch } = recorder([new Response("busy", { status: 503 }), ok('{"reply":"x"}')]);
  const out = await createDeepSeek({ apiKey: "k", fetch }).complete(input);
  assert.equal(calls.length, 2);
  assert.equal(out.text, '{"reply":"x"}');
});

test("does not retry a 400 or a 401", async () => {
  for (const status of [400, 401]) {
    const { calls, fetch } = recorder([new Response("no", { status }), ok("{}")]);
    await assert.rejects(createDeepSeek({ apiKey: "k", fetch }).complete(input), (e) => e instanceof LlmError && e.code === `http_${status}`);
    assert.equal(calls.length, 1);
  }
});

test("times out after timeoutMs, twice", async () => {
  const { calls, fetch } = recorder([() => new Promise(() => {}), () => new Promise(() => {})]);
  const started = Date.now();
  await assert.rejects(
    createDeepSeek({ apiKey: "k", fetch, timeoutMs: 50 }).complete(input),
    (e) => e instanceof LlmError && e.code === "timeout",
  );
  assert.equal(calls.length, 2);
  assert.ok(Date.now() - started < 2000);
});

test("network errors and empty content are LlmErrors", async () => {
  const net = recorder([() => Promise.reject(new TypeError("fetch failed")), () => Promise.reject(new TypeError("fetch failed"))]);
  await assert.rejects(createDeepSeek({ apiKey: "k", fetch: net.fetch }).complete(input), (e) => e.code === "network");
  assert.equal(net.calls.length, 2);
  const empty = recorder([ok("  ")]);
  await assert.rejects(createDeepSeek({ apiKey: "k", fetch: empty.fetch }).complete(input), (e) => e.code === "empty");
});

test("a missing key fails without calling the API", async () => {
  const { calls, fetch } = recorder([]);
  await assert.rejects(createDeepSeek({ apiKey: undefined, fetch }).complete(input), (e) => e.code === "not_configured");
  assert.equal(calls.length, 0);
});

test("the fake LLM runs the script and reports zero usage", async () => {
  const llm = createFakeLlm(async (i) => `{"reply":"${i.userId}"}`);
  assert.deepEqual(await llm.complete(input), { text: '{"reply":"team-a"}', usage: { hit: 0, miss: 0, out: 0 } });
});

test("a budget caps the whole call, retry included", async () => {
  const { calls, fetch } = recorder([() => new Promise(() => {}), () => new Promise(() => {})]);
  const started = Date.now();
  await assert.rejects(
    createDeepSeek({ apiKey: "k", fetch, timeoutMs: 250, minAttemptMs: 20 }).complete({ ...input, budgetMs: 300 }),
    (e) => e instanceof LlmError && e.code === "timeout",
  );
  const took = Date.now() - started;
  assert.equal(calls.length, 2);
  assert.ok(took < 420, `took ${took} ms`);
});

test("no retry when the budget left is too short", async () => {
  const { calls, fetch } = recorder([() => new Promise(() => {}), ok("{}")]);
  await assert.rejects(
    createDeepSeek({ apiKey: "k", fetch, timeoutMs: 200, minAttemptMs: 150 }).complete({ ...input, budgetMs: 250 }),
    (e) => e.code === "timeout",
  );
  assert.equal(calls.length, 1);
});

test("an exhausted budget fails without calling", async () => {
  const { calls, fetch } = recorder([ok("{}")]);
  await assert.rejects(createDeepSeek({ apiKey: "k", fetch }).complete({ ...input, budgetMs: 0 }), (e) => e.code === "timeout");
  assert.equal(calls.length, 0);
});

test("prices the cost estimate per model, the unknown ones at the dearest rate", async () => {
  const { usageUsd } = await import("../../netlify/lib/gameday/llm.mjs");
  const usage = { hit: 1e6, miss: 1e6, out: 1e6 };
  assert.ok(Math.abs(usageUsd(usage) - 0.753) < 1e-9);
  assert.ok(Math.abs(usageUsd(usage, "deepseek-v4-pro") - 2.662) < 1e-9);
  assert.equal(usageUsd(usage, "mystery-model"), usageUsd(usage, "deepseek-v4-pro"));
});

test("uses the model it is given", async () => {
  const calls = [];
  const fetch = async (url, init) => {
    calls.push(JSON.parse(init.body));
    return new Response(JSON.stringify({ choices: [{ message: { content: "{}" } }], usage: {} }));
  };
  const llm = createDeepSeek({ apiKey: "k", fetch, model: "deepseek-v4-pro" });
  assert.equal(llm.model, "deepseek-v4-pro");
  await llm.complete({ system: "s", messages: [], maxTokens: 10, userId: "u" });
  assert.equal(calls[0].model, "deepseek-v4-pro");
});
