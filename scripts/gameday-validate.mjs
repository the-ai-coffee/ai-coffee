#!/usr/bin/env node
// Validates every shipped GameDay against the content contract.
// Usage: pnpm gameday:validate
import agents from "../gameday-data/agents/index.mjs";
import games from "../gameday-data/games/index.mjs";
import { validateGame } from "../netlify/lib/gameday/validate.mjs";

let failed = false;
for (const [id, game] of Object.entries(games)) {
  const errors = validateGame(game, agents);
  if (errors.length === 0) {
    console.log(`✅ games/${id}.json`);
    continue;
  }
  failed = true;
  console.error(`❌ games/${id}.json`);
  for (const e of errors) console.error(`   - ${e}`);
}
process.exit(failed ? 1 : 0);
