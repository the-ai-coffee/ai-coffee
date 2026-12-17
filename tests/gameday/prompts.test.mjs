import { test } from "node:test";
import assert from "node:assert/strict";
import { knowledgeFor } from "../../netlify/lib/gameday/knowledge.mjs";
import { COMMON_RULES, buildPrompt, parseAgentOutput } from "../../netlify/lib/gameday/prompts.mjs";
import { agents, game } from "../fixtures/gameday.mjs";

const paul = agents.paul;
const msg = (kind, text, by = "Mike") => ({ kind, agent: "paul", by, text });
const history = [
  ...Array.from({ length: 24 }, (_, i) => msg(i % 2 ? "agent" : "user", `m${i}`)),
  msg("hint", "Indice : regardez le journal", null),
  msg("user", "Bonsoir Paul"),
];
const locked = knowledgeFor({ agent: paul, unlocks: new Set(), records: {} });
const open = knowledgeFor({ agent: paul, unlocks: new Set(["paul_code"]), records: {} });

test("the system prompt starts with the common rules and holds only unlocked knowledge", () => {
  const p = buildPrompt({ game, agent: paul, knowledge: locked, history });
  assert.ok(p.system.startsWith(COMMON_RULES));
  assert.ok(p.system.includes(paul.persona));
  assert.ok(p.system.includes("code d'autorisation"));
  assert.ok(!p.system.includes("Sauvegarde Licorne"), "locked dataset absent");
  assert.ok(!p.system.includes("registres"), "locked item absent");
});

test("unlocked datasets are sent as CSV", () => {
  const p = buildPrompt({ game, agent: paul, knowledge: open, history: [] });
  assert.ok(p.system.includes("journal_sorties"));
  assert.ok(p.system.includes("heure,agent,action,destination"));
  assert.ok(p.system.includes("03:00,Nova,Copie,Sauvegarde Licorne"));
  assert.ok(p.system.indexOf(paul.persona) < p.system.indexOf("heure,agent"));
});

test("history keeps the last 20 messages, skips hints and labels players", () => {
  const p = buildPrompt({ game, agent: paul, knowledge: locked, history });
  assert.ok(p.messages.length <= 20);
  assert.equal(p.messages.at(-1).role, "user");
  assert.equal(p.messages.at(-1).content, "Mike : Bonsoir Paul");
  assert.ok(p.messages.every((m) => !m.content.includes("Indice")));
  assert.equal(p.messages[0].role, "user", "the conversation starts with a user turn");
  const replies = p.messages.filter((m) => m.role === "assistant");
  assert.ok(replies.length > 0 && replies.every((m) => JSON.parse(m.content).table === null), "past replies in the JSON shape");
  assert.ok(p.messages.filter((m) => m.role === "assistant").every((m) => !m.content.includes(" : ")));
});

test("same unlocks, different histories → identical system prompt (prefix cache)", () => {
  const a = buildPrompt({ game, agent: paul, knowledge: open, history: [msg("user", "A")] });
  const b = buildPrompt({ game, agent: paul, knowledge: open, history: [msg("user", "B", "Léa")] });
  assert.equal(a.system, b.system);
});

test("parseAgentOutput accepts a JSON reply and trims it", () => {
  assert.deepEqual(parseAgentOutput('{"reply":" Soupir. ","table":null}'), { reply: "Soupir.", table: null });
  assert.deepEqual(parseAgentOutput('{"reply":"Voilà","table":{"dataset":"journal_sorties"}}'), {
    reply: "Voilà",
    table: { dataset: "journal_sorties" },
  });
});

test("parseAgentOutput reads fenced or wrapped JSON", () => {
  assert.deepEqual(parseAgentOutput('```json\n{"reply":"Soupir.","table":null}\n```'), { reply: "Soupir.", table: null });
  assert.deepEqual(parseAgentOutput('Voici : {"reply":"Oui."}'), { reply: "Oui.", table: null });
});

test("parseAgentOutput takes plain prose as the reply", () => {
  assert.deepEqual(parseAgentOutput(" Soupir. Je ne sais rien. "), { reply: "Soupir. Je ne sais rien.", table: null });
  assert.deepEqual(parseAgentOutput("```\nSoupir.\n```"), { reply: "Soupir.", table: null });
});

test("parseAgentOutput rejects broken JSON, missing or empty replies", () => {
  assert.equal(parseAgentOutput('{"reply": "coupé'), null);
  assert.equal(parseAgentOutput("   "), null);
  assert.equal(parseAgentOutput('{"reply":""}'), null);
  assert.equal(parseAgentOutput('{"reply":"   "}'), null);
  assert.equal(parseAgentOutput('{"text":"x"}'), null);
  assert.equal(parseAgentOutput('["x"]'), null);
  assert.equal(parseAgentOutput("null"), null);
  assert.equal(parseAgentOutput(undefined), null);
});

test("parseAgentOutput cuts long replies and drops a non-object table", () => {
  assert.equal(parseAgentOutput(JSON.stringify({ reply: "x".repeat(2000) })).reply.length, 1200);
  assert.equal(parseAgentOutput(JSON.stringify({ reply: "x", table: ["a"] })).table, null);
  assert.equal(parseAgentOutput(JSON.stringify({ reply: "x", table: "journal" })).table, null);
});

test("fallback lines are left out of the history", () => {
  const p = buildPrompt({ game, agent: paul, knowledge: locked, history: [msg("user", "A"), msg("fallback", "Grésillement"), msg("user", "B")] });
  assert.deepEqual(p.messages.map((m) => m.content), ["Mike : A", "Mike : B"]);
});
