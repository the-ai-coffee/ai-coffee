import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const root = new URL("../../", import.meta.url);
const read = (path) => readFileSync(new URL(path, root), "utf8");

test("gameday API is an Edge Function on /api/gameday/*", async () => {
  // Importing is safe in Node: Netlify.env is only read inside the handler.
  const mod = await import("../../netlify/edge-functions/gameday-api.mjs");
  assert.equal(typeof mod.default, "function");
  assert.deepEqual(mod.config, { path: "/api/gameday/*" });
});

test("the edge wiring never reads process.env", () => {
  const src = read("netlify/edge-functions/gameday-api.mjs");
  assert.doesNotMatch(src, /process\.env/);
  assert.match(src, /Netlify\.env\.get\("DEEPSEEK_API_KEY"\)/);
  assert.match(src, /Netlify\.env\.get\("GAMEDAY_HOST_KEY"\)/);
  assert.match(src, /Netlify\.env\.get\("GAMEDAY_LLM"\)/);
});

test("no GameDay server module reads process.env", () => {
  for (const f of ["api", "content", "llm", "guard", "knowledge", "prompts", "steps", "tables", "board", "validate"]) {
    assert.doesNotMatch(read(`netlify/lib/gameday/${f}.mjs`), /process\.env/, f);
  }
});

test("gameday-data is never published", () => {
  assert.match(read("netlify.toml"), /from = "\/gameday-data\/\*"\s+to = "\/404"\s+status = 404\s+force = true/);
});

test("internal docs, which quote game answers, are never published", () => {
  assert.match(read("netlify.toml"), /from = "\/docs\/\*"\s+to = "\/404"\s+status = 404\s+force = true/);
});
