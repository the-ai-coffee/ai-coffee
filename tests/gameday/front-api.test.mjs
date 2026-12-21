import { test } from "node:test";
import assert from "node:assert/strict";
import { ApiError, MESSAGE_TIMEOUT_MS, api } from "../../gameday/lib/api.js";

function stubFetch(t, impl) {
  const original = globalThis.fetch;
  const calls = [];
  globalThis.fetch = (url, init) => {
    calls.push({ url, init });
    return impl(url, init);
  };
  t.after(() => {
    globalThis.fetch = original;
  });
  return calls;
}
const ok = (data) => async () => new Response(JSON.stringify(data), { status: 200 });

test("teamState builds the cursor URL", async (t) => {
  const calls = stubFetch(t, ok({ messages: [] }));
  await api.teamState("07", "p1", "000001-abcdef");
  assert.equal(calls[0].url, "/api/gameday/team-state?g=07&pid=p1&since=000001-abcdef");
  await api.teamState("07", "p 1");
  assert.equal(calls[1].url, "/api/gameday/team-state?g=07&pid=p%201");
});

test("posts carry JSON bodies and the host key as a bearer token", async (t) => {
  const calls = stubFetch(t, ok({}));
  await api.message("07", "p1", "paul", "Bonjour", false);
  assert.equal(calls[0].url, "/api/gameday/message?g=07");
  assert.deepEqual(JSON.parse(calls[0].init.body), { pid: "p1", agent: "paul", text: "Bonjour", intro: false });
  await api.host("07", "k", "pause");
  assert.equal(calls[1].init.headers.authorization, "Bearer k");
  assert.deepEqual(JSON.parse(calls[1].init.body), { action: "pause" });
  await api.message("07", "p1", "paul", "Bonjour", false, "c-0001-abcd");
  assert.deepEqual(JSON.parse(calls[2].init.body), { pid: "p1", agent: "paul", text: "Bonjour", intro: false, clientId: "c-0001-abcd" });
});

test("HTTP errors keep their code and extra fields", async (t) => {
  stubFetch(t, async () => new Response(JSON.stringify({ error: "slow_down", retryInMs: 1200 }), { status: 429 }));
  await assert.rejects(api.message("07", "p1", "paul", "x"), (e) => e instanceof ApiError && e.status === 429 && e.code === "slow_down" && e.retryInMs === 1200);
});

test("a hanging message times out after 36 s", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  stubFetch(t, (_u, { signal }) => new Promise((_r, reject) => signal.addEventListener("abort", () => reject(new DOMException("aborted", "AbortError")))));
  const pending = api.message("07", "p1", "paul", "x");
  t.mock.timers.tick(MESSAGE_TIMEOUT_MS);
  assert.equal(MESSAGE_TIMEOUT_MS, 36000);
  await assert.rejects(pending, (e) => e.status === 0 && e.code === "timeout");
});

test("network failures are ApiError network", async (t) => {
  stubFetch(t, async () => {
    throw new TypeError("Failed to fetch");
  });
  await assert.rejects(api.screenState("07"), (e) => e.status === 0 && e.code === "network");
});

test("hint posts the player and the step", async (t) => {
  const calls = stubFetch(t, ok({ hint: "x", cost: 30, charged: true }));
  assert.deepEqual(await api.hint("07", "p1", "c1.5"), { hint: "x", cost: 30, charged: true });
  assert.equal(calls[0].url, "/api/gameday/hint?g=07");
  assert.deepEqual(JSON.parse(calls[0].init.body), { pid: "p1", stepId: "c1.5" });
});
