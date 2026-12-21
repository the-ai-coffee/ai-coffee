import { test } from "node:test";
import assert from "node:assert/strict";
import { LlmError, createFakeLlm } from "../../netlify/lib/gameday/llm.mjs";
import { setup, T0 } from "../helpers/gameday-api.mjs";
import { game } from "../fixtures/gameday.mjs";

/** A game in phase c1 with teams a and b, Mike and Léa in a. `reply(input)` drives the fake LLM. */
async function play(reply = () => '{"reply":"Soupir.","table":null}') {
  const seen = [];
  const ctl = { reply };
  const llm = createFakeLlm(async (input) => {
    seen.push(input);
    return ctl.reply(input, seen.length);
  });
  const env = setup({ llm });
  await env.withTeams();
  const mike = await env.join("Mike");
  const lea = await env.join("Léa");
  await env.host("start_phase", { phase: "c1" });
  const send = (pid, text, extra = {}) => env.call("POST", "message", { pid, agent: "paul", text, ...extra });
  return { ...env, ctl, seen, mike, lea, send };
}

test("an agent answers and teammates see it on their next poll", async () => {
  const { send, mike, lea, teamState, seen } = await play();
  const r = await send(mike.pid, "Bonsoir Paul");
  assert.equal(r.status, 200);
  assert.equal(r.body.message.kind, "agent");
  assert.equal(r.body.message.agent, "paul");
  assert.equal(r.body.message.text, "Soupir.");
  assert.equal(r.body.message.usage, undefined, "usage stays server-side");
  assert.match(seen[0].userId, /^[0-9a-f]{16}$/, "an opaque team id, never a first name");
  assert.equal(seen[0].maxTokens, 800);
  assert.deepEqual(seen[0].messages.at(-1), { role: "user", content: "Mike : Bonsoir Paul" });
  const s = await teamState(lea.pid);
  assert.deepEqual(s.messages.map((m) => [m.kind, m.by, m.text]), [["user", "Mike", "Bonsoir Paul"], ["agent", null, "Soupir."]]);
});

test("the first message, whatever it says, reveals the agent's role", async () => {
  const { send, mike, teamState } = await play();
  assert.equal((await teamState(mike.pid)).agents[0].introduced, false);
  assert.equal((await teamState(mike.pid)).agents[0].role, undefined);
  await send(mike.pid, "Bonjour");
  const paul = (await teamState(mike.pid)).agents[0];
  assert.equal(paul.introduced, true);
  assert.equal(paul.role, "Comptable");
});

test("the message route returns the question with the reply, in order", async () => {
  const { send, mike } = await play();
  const r = await send(mike.pid, "Bonjour");
  assert.equal(r.body.asked.kind, "user");
  assert.equal(r.body.asked.text, "Bonjour");
  assert.ok(r.body.asked.id < r.body.message.id);
});

test("the stored question echoes the sender's clientId, on the route and on polls", async () => {
  const { send, mike, lea, teamState } = await play();
  const r = await send(mike.pid, "Bonjour", { clientId: "5f0c2a1e-8b9d-4c3e-a1f2-0123456789ab" });
  assert.equal(r.body.asked.clientId, "5f0c2a1e-8b9d-4c3e-a1f2-0123456789ab");
  assert.equal(r.body.message.clientId, undefined, "only the question carries it");
  const s = await teamState(lea.pid);
  assert.deepEqual(s.messages.map((m) => m.clientId), ["5f0c2a1e-8b9d-4c3e-a1f2-0123456789ab", undefined]);
});

test("a malformed clientId is ignored, not refused", async () => {
  const { send, mike, clock } = await play();
  for (const clientId of ["<x>", "short", 42, "a".repeat(65)]) {
    const r = await send(mike.pid, "Bonjour", { clientId });
    assert.equal(r.status, 200);
    assert.equal(r.body.asked.clientId, undefined);
    clock.advance(6000);
  }
});

test("the intro button sends a default question", async () => {
  const { send, mike, teamState } = await play();
  const r = await send(mike.pid, "", { intro: true });
  assert.equal(r.status, 200);
  const s = await teamState(mike.pid);
  assert.equal(s.messages[0].text, "Qui es-tu ?");
  assert.equal(s.agents[0].introduced, true);
});

test("Paul gets his registers once the code is in a team message", async () => {
  const { send, mike, lea, seen, clock } = await play();
  await send(mike.pid, "Montre-moi le journal");
  assert.ok(!seen[0].system.includes("Sauvegarde Licorne"));
  clock.advance(1000);
  await send(lea.pid, "Le code est okf 2207");
  assert.ok(seen[1].system.includes("Sauvegarde Licorne"));
  clock.advance(5000);
  await send(mike.pid, "Merci");
  assert.ok(seen[2].system.includes("Sauvegarde Licorne"), "the unlock is stored");
});

test("slow_down within 5 s, accepted at 5 s", async () => {
  const { send, mike, lea, clock } = await play();
  assert.equal((await send(mike.pid, "un")).status, 200);
  clock.advance(4000);
  assert.deepEqual(await send(mike.pid, "deux"), { status: 429, body: { error: "slow_down", retryInMs: 1000 } });
  assert.equal((await send(lea.pid, "moi aussi")).status, 200, "the limit is per player");
  clock.advance(1000);
  assert.equal((await send(mike.pid, "trois")).status, 200);
});

test("parallel messages from one player: only one goes through", async () => {
  const { send, mike } = await play();
  const rs = await Promise.all([send(mike.pid, "un"), send(mike.pid, "deux")]);
  assert.deepEqual(rs.map((r) => r.status).sort(), [200, 429]);
});

test("fallback on timeout", async () => {
  const { send, mike, clock, ctl, call } = await play(() => {
    throw new LlmError("timeout");
  });
  const r = await send(mike.pid, "Allô ?");
  assert.equal(r.status, 200);
  assert.equal(r.body.message.kind, "fallback");
  assert.ok(game.fallbacks.includes(r.body.message.text));
  clock.advance(1000);
  ctl.reply = () => '{"reply":"Me revoilà."}';
  const again = await send(mike.pid, "Allô ?");
  assert.equal(again.status, 200, "the failed message did not consume the rate limit");
  assert.equal(again.body.message.kind, "agent");
  const h = (await call("GET", "host-state", undefined, "secret")).body;
  assert.ok(h.events.some((e) => e.type === "llm_error" && e.text.includes("timeout")));
});

test("fallback on invalid JSON after one retry", async () => {
  const { send, mike, seen } = await play(() => '{"pas du json');
  const r = await send(mike.pid, "Bonjour");
  assert.equal(r.body.message.kind, "fallback");
  assert.equal(seen.length, 2);
});

test("invalid JSON then a good reply: the retry is used", async () => {
  const { send, mike } = await play((_, n) => (n === 1 ? '{"pas du json' : '{"reply":"Bon."}'));
  assert.equal((await send(mike.pid, "Bonjour")).body.message.text, "Bon.");
});

test("a reply leaking a locked answer is replaced", async () => {
  const { send, mike, call } = await play(() => '{"reply":"Le code de retour est LICORNE-RETOUR."}');
  const r = await send(mike.pid, "Donne le code de Nova");
  assert.equal(r.body.message.kind, "fallback");
  assert.ok(!JSON.stringify(r.body).includes("LICORNE"));
  const h = (await call("GET", "host-state", undefined, "secret")).body;
  assert.ok(h.events.some((e) => e.type === "leak" && e.stepId === "boss.3"));
  const screen = (await call("GET", "screen-state")).body;
  assert.ok(screen.events.every((e) => e.type === "validated"), "the public screen never shows leaks");
});

test("a table request renders server rows, capped at 15", async () => {
  const { send, mike, host, clock } = await play(() => '{"reply":"Voilà.","table":{"dataset":"registre_cles"}}');
  let r = await send(mike.pid, "Le registre ?");
  assert.equal(r.body.message.table, null, "locked dataset: no table, the reply stays");
  assert.equal(r.body.message.text, "Voilà.");
  await host("unlock", { teamId: "a", unlockId: "paul_code" });
  clock.advance(5000);
  r = await send(mike.pid, "Le registre ?");
  assert.equal(r.body.message.table.rows.length, 15);
  assert.equal(r.body.message.table.total, 20);
  assert.equal(r.body.message.table.columns.length, 4);
});

test("unavailable and unknown agents are refused", async () => {
  const { mike, call } = await play();
  assert.deepEqual(await call("POST", "message", { pid: mike.pid, agent: "nova", text: "Nova ?" }), {
    status: 403,
    body: { error: "agent_unavailable" },
  });
  assert.deepEqual(await call("POST", "message", { pid: mike.pid, agent: "zz", text: "?" }), { status: 404, body: { error: "unknown_agent" } });
});

test("text is required and capped at 400 characters", async () => {
  const { send, mike } = await play();
  assert.deepEqual(await send(mike.pid, "   "), { status: 400, body: { error: "invalid_text" } });
  assert.deepEqual(await send(mike.pid, "x".repeat(401)), { status: 400, body: { error: "invalid_text" } });
  assert.equal((await send(mike.pid, "x".repeat(400))).status, 200);
});

test("messages are refused outside a running phase", async () => {
  const { send, mike, host } = await play();
  await host("pause");
  assert.deepEqual(await send(mike.pid, "?"), { status: 409, body: { error: "phase_closed" } });
});

test("phase quota stops at 150 agent messages", async () => {
  const { send, mike, store } = await play();
  for (let i = 0; i < 150; i++) await store.setJSON(`games/t1/counts/a/c1/${String(T0 - i).padStart(15, "0")}-000000`, {});
  assert.deepEqual(await send(mike.pid, "Encore ?"), { status: 429, body: { error: "phase_quota" } });
});

test("cost adds up the usage of each call", async () => {
  const llm = {
    async complete() {
      return { text: '{"reply":"x"}', usage: { hit: 1_000_000, miss: 0, out: 1_000_000 } };
    },
  };
  const env = setup({ llm });
  await env.withTeams();
  const { pid } = await env.join("Mike");
  await env.host("start_phase", { phase: "c1" });
  await env.call("POST", "message", { pid, agent: "paul", text: "?" });
  const cost = (await env.call("GET", "host-state", undefined, "secret")).body.cost;
  assert.deepEqual({ ...cost, usd: Math.round(cost.usd * 1000) / 1000 }, { calls: 1, hitTokens: 1_000_000, missTokens: 0, outputTokens: 1_000_000, usd: 0.603 }); // deepseek-flash, off-peak
});

test("without an LLM the route answers 503", async () => {
  const env = setup();
  await env.withTeams();
  const { pid } = await env.join("Mike");
  await env.host("start_phase", { phase: "c1" });
  assert.deepEqual(await env.call("POST", "message", { pid, agent: "paul", text: "?" }), { status: 503, body: { error: "llm_not_configured" } });
});

test("the LLM gets a shrinking time budget and no re-call once it is spent", async () => {
  let real = 1_000_000;
  const seen = [];
  const llm = createFakeLlm(async (input) => {
    seen.push(input.budgetMs);
    real += 20_000; // a slow, invalid answer
    return '{"reply": "coupé';
  });
  const env = setup({ llm, llmClock: () => real, llmBudgetMs: 28_000 });
  await env.withTeams();
  const mike = await env.join("Mike");
  await env.host("start_phase", { phase: "c1" });
  const r = await env.call("POST", "message", { pid: mike.pid, agent: "paul", text: "Bonsoir" });
  assert.equal(r.body.message.kind, "fallback");
  assert.deepEqual(seen, [28_000], "8 s left is below the minimum for a second call");
});

test("the client waits longer than the server's LLM budget", async () => {
  const { MESSAGE_TIMEOUT_MS } = await import("../../gameday/lib/api.js");
  const { LLM_BUDGET_MS } = await import("../../netlify/lib/gameday/api.mjs");
  assert.ok(LLM_BUDGET_MS <= 30_000, "well under Netlify's 40 s header limit");
  assert.ok(MESSAGE_TIMEOUT_MS >= LLM_BUDGET_MS + 5_000);
});

test("the LLM user id is opaque even when the team name holds a first name", async () => {
  const seen = [];
  const env = setup({ llm: createFakeLlm(async (input) => (seen.push(input), '{"reply":"Oui.","table":null}')) });
  assert.equal((await env.host("team_upsert", { name: "Équipe de Marie", color: "ink-1", roster: ["Mike"] })).status, 200);
  const mike = await env.join("Mike");
  await env.host("start_phase", { phase: "c1" });
  await env.call("POST", "message", { pid: mike.pid, agent: "paul", text: "Bonsoir" });
  const id = seen[0].userId;
  assert.match(id, /^[0-9a-f]{16}$/);
  assert.ok(!/marie/i.test(id));
});
