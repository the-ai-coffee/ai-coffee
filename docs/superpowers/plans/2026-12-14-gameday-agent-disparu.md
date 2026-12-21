# GameDay #07 « L'agent disparu » Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Build the GameDay team game (7 LLM agents, shared team chat, short-answer steps, host dashboard, public screen) on the Quiz Espresso stack, playable on 22 December 2026, rehearsed on 20 December.

**Architecture:** A second Edge Function (`/api/gameday/*`) built like the quiz API: a pure engine (`netlify/lib/gameday/`, `gameday/lib/`) fully covered by `node:test`, a thin Netlify wiring, Netlify Blobs with conditional writes for every contested write, and DeepSeek V4 Pro called with `fetch` behind a provider-neutral `complete()` interface (a scripted fake for tests). Three vanilla-JS pages poll with the shared `pacing.js`.

**Tech Stack:** vanilla ES modules (no build step), Netlify Edge Functions (Deno) + `@netlify/blobs`, DeepSeek Chat Completions API (`fetch`, no SDK), `node:test` (`pnpm test`), Node ≥ 22.12, pnpm.

**Spec:** `docs/superpowers/specs/2026-12-13-gameday-agent-disparu-design.md`

## Global Constraints

- Node ≥ 22.12, pnpm. **No new npm dependency**: the LLM client is `fetch`.
- No build step. Files are served as-is from the repo root (`netlify.toml` `publish = "."`).
- Edge env access only through `Netlify.env.get(...)`, never `process.env`. Variables: `GAMEDAY_HOST_KEY`, `DEEPSEEK_API_KEY`, `GAMEDAY_LLM` (`deepseek` | `fake`, default `deepseek`), `GAMEDAY_REASONING` (`low` | `none`, default `low`).
- LLM: `POST https://api.deepseek.com/chat/completions`, `model: "deepseek-v4-pro"`, `response_format: { type: "json_object" }`, `reasoning_effort` from `GAMEDAY_REASONING`, `user_id` = opaque team id (never a first name). Timeout 25 000 ms, 1 retry.
- `gameday-data/*` is never published: forced 404 in `netlify.toml`, bundled into the Edge Function via JSON imports `with { type: "json" }`.
- Answers, prompts, datasets and hints never leave the server, except answers on `host-state` (host key).
- Rules copied from the spec: answer lockout **15 s** per team and step; **1 message / 5 s** per player; message ≤ **400** characters; agent `reply` ≤ **1 200** characters; tables ≤ **4 columns × 15 rows**; **20** history messages per prompt; **150** messages per team and phase; Paul auto-unlock **120 s** after `c2` starts; chaos mute **180 s**; total points **2 550**.
- Normalisation: lowercase, NFD with diacritics removed, every non-alphanumeric character removed.
- Text from players or the LLM is rendered with `textContent` / DOM nodes, **never** `innerHTML`.
- Pages load `design/tokens.css` (light theme of `DESIGN.md`) and never redeclare its tokens.
- UI copy in French; code, comments and commit messages in English. Every commit ends with `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.
- `pnpm test` stays green after every task (quiz tests included).
- First names are kept in prompts; the join screen states « Vos messages sont envoyés à une IA (DeepSeek). »

## Review Focus

1. **Two teammates submit the same step at the same instant.** Points must be awarded once; the second gets `already_validated`. → Task 6, test `concurrent validations award points once`.
2. **A player reloads or opens the game on a second device.** The `pid` in `localStorage` restores the session and the full chat history reloads from cursor `0`. → Task 6, test `team-state without a cursor returns the whole history`.
3. **The phase timer ends during a pause or right after a validation.** Remaining time must not run while paused; a validation after the deadline gets `409 phase_closed`. → Task 3 (`clock` tests) and Task 6 (`answers after the deadline are refused`).
4. **The LLM is slow, down or returns non-JSON.** The player gets an in-character fallback, the 5 s rate limit is not consumed, nothing is stored as an agent answer that leaks a locked step. → Task 7, tests `fallback on timeout` and `fallback on invalid JSON`.
5. **A player is moved to another team after sending messages.** `team-state` follows the new team; old messages stay with the old team; the moved player cannot read the old team's chat. → Task 6, test `moved player reads only the new team`.

## File Map

| File | Change | Responsibility |
|---|---|---|
| `scripts/gameday-spike.mjs` | Create | One-off DeepSeek latency/JSON probe (task 1) |
| `netlify/lib/shared/http.mjs` | Create | `HttpError`, `json`, `readBody`, `sameSecret`, `requireBearer` |
| `netlify/lib/quiz/api.mjs` | Modify | Import the shared helpers (no behaviour change) |
| `tests/helpers/memory-store.mjs` | Modify | ETags, `onlyIfNew`, `onlyIfMatch`, `getWithMetadata` |
| `gameday/lib/normalize.js` | Create | `normalizeAnswer`, `matchesAccept` |
| `gameday/lib/clock.js` | Create | phase time maths, pause, extend |
| `quiz/lib/pacing.js` | Modify | injectable cadence table, idle limit and hidden-tab behaviour |
| `netlify/lib/gameday/steps.mjs` | Create | step visibility and answer checking |
| `netlify/lib/gameday/board.mjs` | Create | team scores and ranks |
| `netlify/lib/gameday/knowledge.mjs` | Create | unlock rules and agent knowledge selection |
| `netlify/lib/gameday/tables.mjs` | Create | server-side table rendering |
| `netlify/lib/gameday/guard.mjs` | Create | locked-answer leak filter |
| `netlify/lib/gameday/prompts.mjs` | Create | prompt assembly and output parsing |
| `netlify/lib/gameday/llm.mjs` | Create | DeepSeek adapter + fake |
| `netlify/lib/gameday/content.mjs` | Create | registry access, public projections |
| `netlify/lib/gameday/validate.mjs` | Create | content validator |
| `netlify/lib/gameday/api.mjs` | Create | `createApi` routes |
| `netlify/edge-functions/gameday-api.mjs` | Create | Netlify wiring |
| `gameday-data/games/07.json`, `gameday-data/agents/*.json`, `gameday-data/games/index.mjs` | Create | content contract |
| `scripts/gameday-validate.mjs`, `scripts/gameday-rehearse.mjs` | Create | content validation, paid agent rehearsal |
| `gameday/index.html`, `gameday/app.js`, `gameday/gameday.css`, `gameday/lib/api.js`, `gameday/lib/chat.js` | Create | team screen |
| `gameday/host/index.html`, `gameday/host/host.js` | Create | host dashboard |
| `gameday/screen/index.html`, `gameday/screen/screen.js` | Create | public screen |
| `tests/fixtures/gameday.mjs`, `tests/helpers/gameday-api.mjs`, `tests/gameday/*.test.mjs` | Create | tests |
| `netlify.toml`, `package.json`, `.env.example`, `docs/gameday.md`, `CLAUDE.md`, `docs/architecture.md`, `index.html` | Modify / Create | wiring, scripts, runbook |

## Content Contract (used by every task)

`gameday-data/games/07.json`:

```json
{
  "id": "07",
  "title": "L'agent disparu",
  "phases": [
    { "id": "lobby", "label": "Accueil", "durationSec": 900, "scored": false },
    { "id": "warmup", "label": "Échauffement : Premier contact", "durationSec": 900, "scored": true },
    { "id": "c1", "label": "Challenge 1 : Les témoins", "durationSec": 1200, "scored": true },
    { "id": "c2", "label": "Challenge 2 : Les traces", "durationSec": 1200, "scored": true },
    { "id": "pause", "label": "Pause et classement", "durationSec": 300, "scored": false },
    { "id": "c3", "label": "Challenge 3 : Le rapport de Pinocchio", "durationSec": 1200, "scored": true },
    { "id": "c4", "label": "Challenge 4 : Le suspect", "durationSec": 1200, "scored": true },
    { "id": "boss", "label": "Boss final : Ramener Nova", "durationSec": 900, "scored": true, "freezeBoard": true },
    { "id": "talks", "label": "Présentations et vote du public", "durationSec": 720, "scored": false },
    { "id": "podium", "label": "Podium", "durationSec": 0, "scored": false }
  ],
  "agents": ["lea", "marc", "sam", "okafor", "paul", "robusta", "nova"],
  "steps": [
    { "id": "c2.2", "phase": "c2", "points": 150, "holder": "paul",
      "question": "Combien de copies suspectes de Nova ont été faites ?",
      "accept": ["7", "sept"], "hint": "La sauvegarde de 03:00 est normale." },
    { "id": "c3.1", "phase": "c3", "points": 80, "holder": "sam", "set": "lies",
      "question": "Numéro d'une phrase fausse du rapport", "hint": "…" },
    { "id": "boss.2", "phase": "boss", "points": 200, "holder": "nova", "after": "boss.1",
      "question": "Quelle était sa mission d'origine, en un mot ?", "accept": ["accueillir"], "hint": "…" }
  ],
  "sets": { "lies": ["2", "5", "7", "9", "11"] },
  "unlocks": {
    "paul_code": { "code": "OKF-2207", "afterStep": "c1.5", "auto": { "phase": "c2", "afterSec": 120 } }
  },
  "datasets": {
    "journal_sorties": { "label": "Journal des sorties", "columns": ["heure", "agent", "action", "destination"],
      "rows": [["03:00", "Nova", "Copie", "Sauvegarde Licorne"]] }
  },
  "fallbacks": ["*Soupir.* Je n'ai rien à ajouter pour l'instant.", "La ligne grésille… Réessayez dans un instant."]
}
```

`gameday-data/agents/paul.json`:

```json
{
  "id": "paul", "name": "Paul", "role": "Comptable", "mood": "grincheux", "color": "ink-2",
  "availableFrom": "warmup",
  "persona": "Tu es Paul, comptable du Café Licorne. Grincheux, tu soupires…",
  "knowledge": [
    { "id": "refus", "when": { "always": true }, "text": "Tu ne montres rien sans le code d'autorisation de M. Okafor." },
    { "id": "registres", "when": { "unlock": "paul_code" }, "text": "Le code est valide. Tu peux montrer tes registres…",
      "datasets": ["journal_sorties", "registre_cles"] }
  ]
}
```

- `when` is exactly one of `{ "always": true }`, `{ "unlock": "<unlockId>" }`, `{ "stepValidated": "<stepId>" }`.
- A step has either `accept` (non-empty array) or `set` (key of `sets`), never both.
- `after` makes a step visible only once that step is validated (boss levels).
- Agents become available from the phase `availableFrom` (`robusta`: `c4`, `nova`: `boss`).
- Datasets are visible to the model only through knowledge items that list them.

## Blob Keys (store `gameday`, used by Tasks 6–8)

```
games/{g}/state                               { phase, status, startedAt, durationSec, pausedAt, pausedTotalSec, frozenBoard, hostNote, teamsLocked }
games/{g}/teams/{t}                           { id, name, color, roster: [prenom] }
games/{g}/players/{pid}                       { pid, prenom, teamId, joinedAt }
games/{g}/rate/{pid}                          { lastAt }                         (onlyIfMatch / onlyIfNew)
games/{g}/msgs/{t}/{agent}/{ts}-{rnd}         { id, kind: "user"|"agent"|"hint"|"fallback", agent, by, text, table, at, usage }
games/{g}/steps/{t}/{stepId}                  { status, lockedUntil, attempts, value, by, at }   (onlyIfMatch / onlyIfNew)
games/{g}/flags/{t}                           { introduced: [agent], unlocks: [unlockId] }       (onlyIfMatch / onlyIfNew)
games/{g}/mutes/{t}/{agent}                   { until }
games/{g}/typing/{t}/{agent}                  { until }
games/{g}/counts/{t}/{phase}/{ts}-{rnd}       {}                                 (one blob per agent message, counted by list)
games/{g}/events/{ts}-{rnd}                   { at, type, teamId, stepId, points, text }
games/{g}/board                               [{ teamId, name, score, rank }]
```

`{ts}` is `String(Date.now()).padStart(15, "0")` so keys sort by time; `{rnd}` is 6 hex characters.

---

## Lot 0 — Spike

### Task 1: DeepSeek and Blobs spike

Runs without blocking any other task. The DeepSeek half needs `DEEPSEEK_API_KEY` in the local `.env`; skip it until the key exists and do Task 2 onward.

**Files:**
- Create: `scripts/gameday-spike.mjs`
- Modify: `.env.example` (add `GAMEDAY_HOST_KEY`, `DEEPSEEK_API_KEY`, `GAMEDAY_LLM=fake`, `GAMEDAY_REASONING=low`)
- Modify: `docs/superpowers/specs/2026-12-13-gameday-agent-disparu-design.md` (append « Note de spike »)

**Interfaces:**
- Produces: the chosen `GAMEDAY_REASONING` default, recorded in the spec.

- [ ] **Step 1: Write `scripts/gameday-spike.mjs`**

Reads `DEEPSEEK_API_KEY` from `process.env` (exits with a French message if missing). Sends 10 requests with a Paul-like system prompt asking for `{"reply": string, "table": null}`, for each of `reasoning_effort: "low"` and `thinking: { type: "disabled" }`. Prints, per mode: p50/p95 latency, share of responses that `JSON.parse` and have a string `reply`, mean `prompt_cache_hit_tokens`, `prompt_cache_miss_tokens`, `completion_tokens`.

- [ ] **Step 2: Run it**

Run: `node --env-file=.env scripts/gameday-spike.mjs`
Expected: a table with two rows. Go criteria: p95 < 12 s and ≥ 95 % parseable for the chosen mode.

- [ ] **Step 3: Check conditional writes on a deploy preview**

After Task 8 is deployed to a preview: `curl` two concurrent `POST answer` with the right value for the same team and step. Expected: exactly one `validated`, one `already_validated`.

- [ ] **Step 4: Record the result and commit**

Append « Note de spike (date) » to the spec with the numbers and the chosen `GAMEDAY_REASONING`.

```bash
git add scripts/gameday-spike.mjs .env.example docs/superpowers/specs/2026-12-13-gameday-agent-disparu-design.md
git commit -m "chore: add DeepSeek spike script and record results"
```

---

## Lot 1 — Shared foundations

### Task 2: Shared HTTP helpers and conditional-write memory store

**Files:**
- Create: `netlify/lib/shared/http.mjs`
- Modify: `netlify/lib/quiz/api.mjs` (remove the local `HttpError`, `json`, `sameSecret`, `readBody` copies; import them)
- Modify: `tests/helpers/memory-store.mjs`
- Test: `tests/gameday/memory-store.test.mjs`, existing `tests/quiz/*`

**Interfaces:**
- Produces:
  - `class HttpError extends Error { status: number; code: string }`
  - `json(data: unknown, status = 200): Response` (`content-type: application/json; charset=utf-8`, `cache-control: no-store`)
  - `readBody(req: Request): Promise<object>` → throws `HttpError(400, "invalid_json")` for malformed JSON or non-objects
  - `sameSecret(given: string, expected: string): boolean` (SHA-256 then `timingSafeEqual`)
  - `requireBearer(req: Request, key: string | undefined): void` → `HttpError(503, "host_key_not_configured")` | `HttpError(401, "unauthorized")`
  - memory store: `setJSON(key, value, { onlyIfNew?, onlyIfMatch? }) → { modified: boolean, etag?: string }`, `getWithMetadata(key, { type }) → { data, etag } | null`, `get`, `delete`, `list({ prefix })` unchanged

- [ ] **Step 1: Write the failing test**

```js
// tests/gameday/memory-store.test.mjs
test("onlyIfNew writes once", async () => {
  const s = memoryStore();
  assert.equal((await s.setJSON("k", 1, { onlyIfNew: true })).modified, true);
  assert.equal((await s.setJSON("k", 2, { onlyIfNew: true })).modified, false);
  assert.equal(await s.get("k", { type: "json" }), 1);
});
test("onlyIfMatch needs the current etag", async () => {
  const s = memoryStore();
  const { etag } = await s.setJSON("k", 1);
  assert.equal((await s.setJSON("k", 2, { onlyIfMatch: "stale" })).modified, false);
  assert.equal((await s.setJSON("k", 2, { onlyIfMatch: etag })).modified, true);
  assert.equal((await s.setJSON("k", 3, { onlyIfMatch: etag })).modified, false);
  assert.deepEqual(await s.getWithMetadata("k", { type: "json" }), { data: 2, etag: (await s.getWithMetadata("k", { type: "json" })).etag });
});
test("onlyIfMatch on a missing key fails", async () => {
  assert.equal((await memoryStore().setJSON("x", 1, { onlyIfMatch: '"1"' })).modified, false);
});
```

- [ ] **Step 2: Run it**

Run: `node --test tests/gameday/memory-store.test.mjs`
Expected: FAIL (`getWithMetadata is not a function`, `modified` undefined).

- [ ] **Step 3: Implement**

Memory store keeps `Map<key, { raw, etag }>`, etag = `"<counter>"` incremented on each write. Create `http.mjs` by moving the quiz helpers verbatim; add `requireBearer` (same logic as the quiz's `requireHost`, which now calls it).

- [ ] **Step 4: Run the whole suite**

Run: `pnpm test`
Expected: PASS, quiz tests unchanged.

- [ ] **Step 5: Commit**

```bash
git add netlify/lib/shared/http.mjs netlify/lib/quiz/api.mjs tests/helpers/memory-store.mjs tests/gameday/memory-store.test.mjs
git commit -m "refactor: share HTTP helpers and add conditional writes to the memory store"
```

### Task 3: Normalisation, clock and pacing tables

**Files:**
- Create: `gameday/lib/normalize.js`, `gameday/lib/clock.js`
- Modify: `quiz/lib/pacing.js`
- Test: `tests/gameday/normalize.test.mjs`, `tests/gameday/clock.test.mjs`, `tests/quiz/pacing.test.mjs` (extend)

**Interfaces:**
- Produces:
  - `normalizeAnswer(input: unknown): string` (non-strings → `""`)
  - `matchesAccept(value: unknown, accept: string[]): boolean`
  - `state.status` is one of `"lobby"` (no phase started yet), `"running"`, `"paused"`, `"ended"` (set by `start_phase` on `podium`)
  - `remainingSec(state, nowMs): number | null` (`null` when no phase is running; never below 0)
  - `isOpen(state, nowMs): boolean` (`status === "running"` and `remainingSec > 0`)
  - `startPhase(phase: { id, durationSec }, nowMs) → state fields { phase, status: "running", startedAt, durationSec, pausedAt: null, pausedTotalSec: 0 }`
  - `pause(state, nowMs)`, `resume(state, nowMs)`, `extend(state, deltaSec)` → new state objects (minimum `durationSec` 60)
  - `formatClock(sec: number): string` (`"13:42"`)
  - pacing: `nextDelay({ role, status, hidden, idleMs, table = DELAYS, idleLimitMs = IDLE_LIMIT_MS, pauseWhenHidden = true })`; `pacedLoop({ …existing, table, idleLimitMs, pauseWhenHidden })`
  - `GAMEDAY_DELAYS = { team: { lobby: 3000, running: 3000, typing: 2000, paused: 5000, ended: null }, host: { lobby: 3000, running: 2000, paused: 3000, ended: 5000 }, screen: { lobby: 4000, running: 4000, paused: 4000, ended: 10000 } }` exported from `gameday/lib/clock.js`

- [ ] **Step 1: Write the failing tests**

```js
// normalize
assert.equal(normalizeAnswer("  OKF-2207 "), "okf2207");
assert.equal(normalizeAnswer("Chambre Froide"), "chambrefroide");
assert.equal(normalizeAnswer("Ça, c'est Léa !"), "cacestlea");
assert.equal(normalizeAnswer(42), "");
assert.equal(matchesAccept("06:12", ["06:12", "6h12"]), true);
assert.equal(matchesAccept("6h12", ["06:12", "6h12"]), true);
assert.equal(matchesAccept("612", ["06:12"]), false);
assert.equal(matchesAccept("500 €", ["500"]), true);
// clock (startedAt "2026-12-22T19:00:00Z", 1200 s)
assert.equal(remainingSec(s, at("19:05:00")), 900);
const p = pause(s, at("19:05:00")); assert.equal(remainingSec(p, at("19:15:00")), 900);
const r = resume(p, at("19:15:00")); assert.equal(remainingSec(r, at("19:16:00")), 840);
assert.equal(remainingSec(s, at("19:30:00")), 0); assert.equal(isOpen(s, at("19:30:00")), false);
assert.equal(extend(s, 120).durationSec, 1320); assert.equal(extend({ ...s, durationSec: 90 }, -60).durationSec, 60);
assert.equal(formatClock(822), "13:42");
// pacing (extend existing file)
assert.equal(nextDelay({ role: "screen", status: "running", hidden: true, table: GAMEDAY_DELAYS, pauseWhenHidden: false }), 4000);
assert.equal(nextDelay({ role: "screen", status: "running", idleMs: 3_600_000, table: GAMEDAY_DELAYS, idleLimitMs: Infinity }), 4000);
assert.equal(nextDelay({ role: "player", status: "open" }), 3000); // quiz default unchanged
```

- [ ] **Step 2: Run them**

Run: `node --test tests/gameday/normalize.test.mjs tests/gameday/clock.test.mjs tests/quiz/pacing.test.mjs`
Expected: FAIL (modules missing, new options ignored).

- [ ] **Step 3: Implement**

`normalizeAnswer`: `String.prototype.normalize("NFD")`, strip `\p{Diacritic}`, lowercase, remove `[^a-z0-9]`. `remainingSec` uses `pausedAt ?? now` as the reference instant. Pacing: thread the three options through `nextDelay` and `pacedLoop`; skip the `visibilitychange` pause when `pauseWhenHidden` is false.

- [ ] **Step 4: Run `pnpm test`**

Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add gameday/lib/normalize.js gameday/lib/clock.js quiz/lib/pacing.js tests/gameday tests/quiz/pacing.test.mjs
git commit -m "feat(gameday): add answer normalisation, phase clock and configurable pacing"
```

---

## Lot 2 — Pure engine

### Task 4: Steps, board and unlocks

**Files:**
- Create: `netlify/lib/gameday/steps.mjs`, `netlify/lib/gameday/board.mjs`, `netlify/lib/gameday/knowledge.mjs`
- Create: `tests/fixtures/gameday.mjs` (a small game: phases `lobby`, `c1`, `c2`, `c3`, `boss`; 2 agents `paul`, `nova`; steps `c1.5` (accept `OKF-2207`), `c2.1`, `c3.1`–`c3.2` with set `lies: ["2","5"]`, `boss.1`, `boss.2` after `boss.1`; unlock `paul_code`; one dataset)
- Test: `tests/gameday/steps.test.mjs`, `tests/gameday/board.test.mjs`, `tests/gameday/knowledge.test.mjs`

**Interfaces:**
- Consumes: `matchesAccept`, `normalizeAnswer` (Task 3).
- Produces:
  - `LOCK_MS = 15000`
  - `visibleSteps(game, phaseId, records: Record<stepId, StepRecord>) → Step[]` (steps of the phase, minus those whose `after` is not validated)
  - `checkAnswer({ game, step, value, record, records, nowMs, by }) → { result: "validated" | "wrong" | "locked" | "already_validated", record: StepRecord }` where `StepRecord = { status: "todo" | "validated", lockedUntil: number, attempts: number, value: string | null, by: string | null, at: string | null }`
  - `teamScore(game, records) → number`
  - `buildBoard(teams: {id,name}[], scores: Record<teamId, number>) → { teamId, name, score, rank }[]` (sorted by score desc then name; equal scores share a rank: 1, 1, 3)
  - `activeUnlocks({ game, flags, records, state, nowMs }) → Set<unlockId>`
  - `agentAvailable(game, agent, phaseId) → boolean`
  - `knowledgeFor({ agent, unlocks: Set, records }) → { items: KnowledgeItem[], datasets: string[] }`
  - `detectUnlockCode(game, text) → unlockId | null` (normalised containment of `unlocks[id].code`)

- [ ] **Step 1: Write the failing tests**

```js
// steps
const fresh = { status: "todo", lockedUntil: 0, attempts: 0, value: null, by: null, at: null };
let r = checkAnswer({ game, step: c15, value: "okf 2207", record: fresh, records: {}, nowMs: T, by: "Mike" });
assert.equal(r.result, "validated"); assert.equal(r.record.by, "Mike");
r = checkAnswer({ game, step: c15, value: "nope", record: fresh, records: {}, nowMs: T, by: "Mike" });
assert.equal(r.result, "wrong"); assert.equal(r.record.lockedUntil, T + 15000); assert.equal(r.record.attempts, 1);
assert.equal(checkAnswer({ game, step: c15, value: "okf2207", record: r.record, records: {}, nowMs: T + 14999 }).result, "locked");
assert.equal(checkAnswer({ game, step: c15, value: "okf2207", record: r.record, records: {}, nowMs: T + 15000 }).result, "validated");
// set steps: a value used by another validated step of the same set is wrong
const used = { "c3.1": { ...fresh, status: "validated", value: "2" } };
assert.equal(checkAnswer({ game, step: c32, value: "2", record: fresh, records: used, nowMs: T }).result, "wrong");
assert.equal(checkAnswer({ game, step: c32, value: "5", record: fresh, records: used, nowMs: T }).result, "validated");
// boss sequencing
assert.deepEqual(visibleSteps(game, "boss", {}).map((s) => s.id), ["boss.1"]);
assert.deepEqual(visibleSteps(game, "boss", { "boss.1": { ...fresh, status: "validated" } }).map((s) => s.id), ["boss.1", "boss.2"]);
// board
assert.deepEqual(buildBoard([{ id: "a", name: "A" }, { id: "b", name: "B" }, { id: "c", name: "C" }], { a: 300, b: 300, c: 100 }).map((x) => x.rank), [1, 1, 3]);
// unlocks
assert.equal(activeUnlocks({ game, flags: { unlocks: [] }, records: {}, state: c2At(T), nowMs: T + 119_000 }).has("paul_code"), false);
assert.equal(activeUnlocks({ game, flags: { unlocks: [] }, records: {}, state: c2At(T), nowMs: T + 120_000 }).has("paul_code"), true);
assert.equal(activeUnlocks({ game, flags: { unlocks: [] }, records: { "c1.5": validated }, state: c1At(T), nowMs: T }).has("paul_code"), true);
assert.equal(detectUnlockCode(game, "voici le code : okf-2207 merci"), "paul_code");
const k = knowledgeFor({ agent: paul, unlocks: new Set(), records: {} });
assert.deepEqual(k.items.map((i) => i.id), ["refus"]); assert.deepEqual(k.datasets, []);
```

- [ ] **Step 2: Run them**

Run: `node --test tests/gameday/steps.test.mjs tests/gameday/board.test.mjs tests/gameday/knowledge.test.mjs`
Expected: FAIL (modules missing).

- [ ] **Step 3: Implement the three modules**

Pure functions only, no I/O. `activeUnlocks` = flags.unlocks ∪ unlocks whose `afterStep` is validated ∪ unlocks whose `auto.phase` is the running phase and `nowMs - startedAt - pausedTotalSec*1000 ≥ afterSec*1000`.

- [ ] **Step 4: Run them again**

Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add netlify/lib/gameday/steps.mjs netlify/lib/gameday/board.mjs netlify/lib/gameday/knowledge.mjs tests/fixtures/gameday.mjs tests/gameday
git commit -m "feat(gameday): add step checking, board ranking and knowledge unlocks"
```

### Task 5: Tables, leak guard, prompts and output parsing

**Files:**
- Create: `netlify/lib/gameday/tables.mjs`, `netlify/lib/gameday/guard.mjs`, `netlify/lib/gameday/prompts.mjs`
- Test: `tests/gameday/tables.test.mjs`, `tests/gameday/guard.test.mjs`, `tests/gameday/prompts.test.mjs`

**Interfaces:**
- Consumes: `knowledgeFor` (Task 4), `normalizeAnswer` (Task 3).
- Produces:
  - `MAX_COLS = 4`, `MAX_ROWS = 15`
  - `renderTable(game, allowed: string[], spec) → { label, columns: string[], rows: string[][], total: number } | null`; `spec = { dataset, where?: { column, equals }, sortBy?, order?: "asc" | "desc" }`. `null` if the dataset is not in `allowed` or unknown; an unknown `where`/`sortBy` column is ignored (table still rendered); comparison of `equals` uses `normalizeAnswer`; `rows.length ≤ 15`, `total` = rows before truncation.
  - `leakedStep({ game, text, agentId, records }) → stepId | null`: a step not validated by the team, whose `holder !== agentId`, and one of whose `accept` values (normalised, length ≥ 3) is contained in the normalised `text`. Set steps are ignored.
  - `buildPrompt({ game, agent, knowledge, history }) → { system: string, messages: { role: "user" | "assistant", content: string }[] }`. System = `COMMON_RULES` + `\n\n` + `agent.persona` + `\n\n` + knowledge texts + allowed dataset contents (as CSV) in that order. History: last 20 messages; user messages are `"<prénom> : <texte>"`; hints are skipped.
  - `parseAgentOutput(raw: string) → { reply: string, table: object | null } | null` (`null` when not JSON, `reply` missing/empty; `reply` trimmed and cut to 1 200 characters; `table` kept only if it is a plain object)
  - `COMMON_RULES` (French): role-play rules, « réponds uniquement avec un objet JSON {"reply": "...", "table": null | {...}} », never invent codes, names or figures outside your knowledge, one table at most.

- [ ] **Step 1: Write the failing tests**

```js
// tables
const t = renderTable(game, ["journal_sorties"], { dataset: "journal_sorties", where: { column: "agent", equals: "nova" }, sortBy: "heure", order: "desc" });
assert.equal(t.columns.length, 4); assert.ok(t.rows.every((r) => r[1] === "Nova")); assert.equal(t.rows[0][0] >= t.rows.at(-1)[0], true);
assert.equal(renderTable(game, [], { dataset: "journal_sorties" }), null);
assert.equal(renderTable(game, ["journal_sorties"], { dataset: "journal_sorties", where: { column: "nope", equals: "x" } }).rows.length, Math.min(15, game.datasets.journal_sorties.rows.length));
// a 20-row fixture dataset is cut to 15 with total 20
// guard
assert.equal(leakedStep({ game, text: "Mon code est LICORNE-RETOUR", agentId: "sam", records: {} }), "boss.3");
assert.equal(leakedStep({ game, text: "Mon code est LICORNE-RETOUR", agentId: "nova", records: {} }), null);
assert.equal(leakedStep({ game, text: "LICORNE-RETOUR", agentId: "sam", records: { "boss.3": { status: "validated" } } }), null);
// prompts
const p = buildPrompt({ game, agent: paul, knowledge: knowledgeFor({ agent: paul, unlocks: new Set(), records: {} }), history });
assert.ok(p.system.startsWith(COMMON_RULES)); assert.ok(!p.system.includes("Sauvegarde Licorne")); // locked dataset absent
assert.equal(p.messages.length <= 20, true); assert.equal(p.messages.at(-1).content, "Mike : Bonsoir Paul");
// cache prefix: same unlocks, different histories → identical system prompt
assert.equal(buildPrompt({ ...args, history: historyA }).system, buildPrompt({ ...args, history: historyB }).system);
assert.deepEqual(parseAgentOutput('{"reply":" Soupir. ","table":null}'), { reply: "Soupir.", table: null });
assert.equal(parseAgentOutput("Soupir."), null); assert.equal(parseAgentOutput('{"reply":""}'), null);
assert.equal(parseAgentOutput(JSON.stringify({ reply: "x".repeat(2000) })).reply.length, 1200);
```

- [ ] **Step 2: Run them**

Run: `node --test tests/gameday/tables.test.mjs tests/gameday/guard.test.mjs tests/gameday/prompts.test.mjs`
Expected: FAIL.

- [ ] **Step 3: Implement the three modules**

Nothing team-specific goes in the system prompt except unlocked knowledge, so teams at the same stage share DeepSeek's prefix cache.

- [ ] **Step 4: Run them again**

Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add netlify/lib/gameday/tables.mjs netlify/lib/gameday/guard.mjs netlify/lib/gameday/prompts.mjs tests/gameday
git commit -m "feat(gameday): render tables server-side, guard locked answers, assemble prompts"
```

---

## Lot 3 — API, storage, LLM

### Task 6: Game API without the LLM

**Files:**
- Create: `netlify/lib/gameday/content.mjs`, `netlify/lib/gameday/api.mjs`
- Create: `tests/helpers/gameday-api.mjs` (like `tests/helpers/quiz-api.mjs`: `setup({ hostKey, llm, now })` returning `{ store, call, host, join, clock }` with a mutable fake clock)
- Test: `tests/gameday/api-player.test.mjs`, `tests/gameday/api-host.test.mjs`

**Interfaces:**
- Consumes: Tasks 2–5.
- Produces:
  - `createContent({ games, agents }) → { getGame(g), agent(id), publicGame(game) }`; `publicGame` returns only `{ id, title, phases: [{id,label,durationSec,scored}], agents: [{id,name,role,mood,color,availableFrom}] }`.
  - `createApi({ store, content, llm, hostKey, now = () => Date.now(), newId = () => crypto.randomUUID() }) → (req: Request) => Promise<Response>`; routes under `/api/gameday/`, game from `?g=`.
  - Routes and bodies (all errors `{ error: code }`):

| Route | Body / query | 200 response |
|---|---|---|
| `GET game` | — | `publicGame` + `{ teams: [{id,name,color}], state: publicState }` |
| `POST join` | `{ prenom, teamId? }` | `{ pid, prenom, teamId }`; `teamId` from the roster when the normalised first name matches, else the given one; `400 invalid_prenom`, `400 unknown_team`, `409 teams_locked` (lock only refuses a `teamId` differing from the roster) |
| `GET team-state` | `?pid=&since=` | `{ team: {id,name,score,rank|null}, state: publicState, agents: [{id, available, introduced, mutedUntil, typing}], steps: [{id, question, points, status, lockedUntil, value}], messages: Message[], cursor }` |
| `POST answer` | `{ pid, stepId, value }` | `{ result, lockedUntil, points }`; `409 phase_closed`, `404 unknown_step`, `403 step_not_visible` |
| `GET screen-state` | — | `{ state: publicState, board, events: last 8 }` |
| `GET host-state` | bearer | everything: teams with players, per-team step records, answers, board (live), messages per agent, `toHelp`, cost (sum of `usage`) |
| `POST host` | bearer, `{ action, … }` | new `publicState` or the changed object |
| `GET export` | bearer | `{ game, date, teams: [{ name, score, validated: [stepId] }], messagesPerAgent, cost }`; no first names |

  - `start_phase` on a phase with `freezeBoard: true` (the boss) freezes the board automatically; `unfreeze` is manual (podium).
  - `toHelp` = teams with no validated step in the running scored phase after 6 min of it, plus, during `c2`, teams without the `paul_code` unlock.
  - `publicState = { phase, status, remainingSec, frozen: boolean, hostNote }`; `rank` is `null` and `board` is `frozenBoard` while frozen (host-state always live).
  - Host actions: `start_phase {phase}`, `pause`, `resume`, `extend {deltaSec: 120 | -60}`, `freeze`, `unfreeze`, `note {text ≤ 200}`, `team_upsert {id?, name, color, roster}`, `team_delete {id}`, `move_player {pid, teamId}`, `lock_teams`, `unlock {teamId, unlockId}`, `hint {teamId, stepId}`, `mute {teamId, agent}` (180 s), `reset`.
  - Step write protocol: `getWithMetadata` → `checkAnswer` → `setJSON(..., record.etag ? { onlyIfMatch } : { onlyIfNew })`; on `modified: false` re-read and return `already_validated` if validated, else retry once. On `validated`: write an event, recompute and write `board`.

- [ ] **Step 1: Write the failing tests** (names and key assertions)

```js
test("join picks the roster team and refuses an empty first name")          // roster ["Mike"] in team a → join {prenom:" mike "} → teamId "a"
test("team-state without a cursor returns the whole history")               // 3 stored messages → messages.length 3, cursor = last key
test("team-state only returns messages after the cursor")
test("a player never sees another team's chat or steps")
test("moved player reads only the new team")                                // move_player → team-state.team.id is new; old messages absent
test("wrong answer locks the step 15 s for the whole team")                 // teammate gets result "locked" at +10 s, "validated" at +15 s
test("concurrent validations award points once")                            // Promise.all of two right answers → results sorted ["already_validated","validated"], score 150
test("answers after the deadline are refused")                              // clock past durationSec → 409 phase_closed
test("pause stops the clock and resume restarts it")
test("boss level 2 is hidden until level 1 is validated")                   // 403 step_not_visible, then 200
test("frozen board hides live ranks from teams and the screen, not the host")
test("starting the boss phase freezes the board")
test("export has scores and counts but no first names")
test("host routes need the key")                                            // 401 without, 503 when hostKey undefined
test("reset deletes every blob of the game")
test("screen-state and game never expose answers, hints, personas or datasets") // JSON.stringify(body) does not include "OKF-2207", "accept", "persona", "hint", "rows"
```

- [ ] **Step 2: Run them**

Run: `node --test tests/gameday/api-player.test.mjs tests/gameday/api-host.test.mjs`
Expected: FAIL (module missing).

- [ ] **Step 3: Implement `content.mjs` and `api.mjs`**

Same router shape as `netlify/lib/quiz/api.mjs` (`routes["METHOD name"]`, 404/405 handling, `json()` from Task 2). Team is always derived from the player blob. `POST message` is added in Task 7; leave it out here.

- [ ] **Step 4: Run them again, then `pnpm test`**

Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add netlify/lib/gameday/content.mjs netlify/lib/gameday/api.mjs tests/helpers/gameday-api.mjs tests/gameday
git commit -m "feat(gameday): add game API for teams, steps, board and host actions"
```

### Task 7: LLM adapters and the message route

**Files:**
- Create: `netlify/lib/gameday/llm.mjs`
- Modify: `netlify/lib/gameday/api.mjs` (add `POST message`)
- Test: `tests/gameday/llm.test.mjs`, `tests/gameday/api-message.test.mjs`

**Interfaces:**
- Consumes: Tasks 4–6.
- Produces:
  - `createDeepSeek({ apiKey, fetch = globalThis.fetch, model = "deepseek-v4-pro", reasoning = "low", timeoutMs = 25000 }) → { complete({ system, messages, maxTokens, userId }) → Promise<{ text: string, usage: { hit, miss, out } }> }`. Body: `{ model, messages: [{role:"system",content:system}, ...messages], response_format: {type:"json_object"}, max_tokens, user_id }` plus `reasoning_effort: "low"` or `thinking: { type: "disabled" }` when `reasoning === "none"`. Throws `LlmError(code)` with code `timeout` | `http_<status>` | `network` | `empty`. One retry on `timeout`, `network`, `http_429`, `http_5xx`.
  - `createFakeLlm(script: (input) => string | Promise<string>) → same interface`, usage zeros.
  - `POST message { pid, agent, text, intro? } → { message: Message }` (the agent's reply). Errors: `400 invalid_text` (empty or > 400 chars), `404 unknown_agent`, `403 agent_unavailable`, `423 agent_muted`, `429 slow_down` (`{ error, retryInMs }`), `429 phase_quota`, `409 phase_closed`.
  - Flow: validate → rate check (`rate/{pid}`, CAS) → store user message → set `flags.introduced` when `intro` or `/qui\s*es[-\s]*tu/i` → `detectUnlockCode` on Paul's messages adds to `flags.unlocks` → `typing` blob → `knowledgeFor` + `buildPrompt` → `llm.complete` (max_tokens 800) → `parseAgentOutput` (one retry on `null`) → `leakedStep` → `renderTable` → store agent message (`kind: "agent"` or `"fallback"`) + `counts` blob → clear `typing`. On `LlmError` or a second `null`: store a `fallback` message picked from `game.fallbacks` and **roll back the rate blob** (restore previous `lastAt`).

- [ ] **Step 1: Write the failing tests**

```js
// llm.test.mjs with an injected fetch
test("sends the DeepSeek body", …)            // assert body.model "deepseek-v4-pro", response_format, reasoning_effort "low", user_id "team-a", messages[0].role "system"
test("reasoning none disables thinking", …)   // body.thinking deepEqual { type: "disabled" }, no reasoning_effort
test("retries once on 503 then succeeds", …)  // 2 fetch calls
test("times out after timeoutMs", …)          // fetch never resolves, timeoutMs 50 → rejects LlmError "timeout" after 2 attempts
// api-message.test.mjs with createFakeLlm
test("an agent answers and teammates see it on their next poll")
test("Qui es-tu marks the agent as introduced")
test("Paul gets his registers once the code is in a team message")         // fake LLM asserts input.system includes dataset rows only after the code
test("slow_down within 5 s, accepted at 5 s")
test("fallback on timeout")                   // fake throws LlmError("timeout") → kind "fallback", next message at +1 s is not slow_down
test("fallback on invalid JSON")              // fake returns "pas du json" twice → kind "fallback"
test("a reply leaking a locked answer is replaced")                         // sam's fake reply contains LICORNE-RETOUR → kind "fallback", event "leak" for the host
test("a table request renders server rows, capped at 15")
test("muted agent and unavailable agent are refused")                       // 423, 403 for nova before boss
test("phase quota stops at 150 agent messages")
```

- [ ] **Step 2: Run them**

Run: `node --test tests/gameday/llm.test.mjs tests/gameday/api-message.test.mjs`
Expected: FAIL.

- [ ] **Step 3: Implement `llm.mjs` and the route**

`AbortController` per attempt; never log message text, log only codes and usage.

- [ ] **Step 4: Run them again, then `pnpm test`**

Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add netlify/lib/gameday/llm.mjs netlify/lib/gameday/api.mjs tests/gameday
git commit -m "feat(gameday): add DeepSeek adapter and agent message route with guards"
```

### Task 8: Content contract, validator and Edge wiring

**Files:**
- Create: `netlify/lib/gameday/validate.mjs`, `scripts/gameday-validate.mjs`
- Create: `gameday-data/games/07.json`, `gameday-data/agents/{lea,marc,sam,okafor,paul,robusta,nova}.json`, `gameday-data/games/index.mjs`, `gameday-data/agents/index.mjs`
- Create: `netlify/edge-functions/gameday-api.mjs`
- Modify: `netlify.toml` (404 on `/gameday-data/*`), `package.json` (`"gameday:validate": "node scripts/gameday-validate.mjs"`, `"gameday:rehearse": "node --env-file=.env scripts/gameday-rehearse.mjs"`)
- Test: `tests/gameday/validate.test.mjs`, `tests/gameday/shipped-content.test.mjs`, `tests/gameday/edge-wiring.test.mjs`

**Interfaces:**
- Produces:
  - `validateGame(game, agents: Record<id, Agent>) → string[]` (French messages). Checks: unique ids; every step's `phase` exists and is `scored`; exactly one of `accept`/`set`; `accept` non-empty with no normalised value shared by two steps; `after` references an earlier step of the same phase; `holder` is a known agent; sum of points = **2550**; per-phase sums `warmup 150, c1 500, c2 450, c3 400, c4 450, boss 600`; `set` keys exist and have at least as many values as their steps; every `unlocks[*].afterStep` exists; every knowledge `when` is valid and references existing unlocks/steps; every listed dataset exists, has ≤ 4 columns and ≤ 15 rows, and every row has as many cells as columns; **no `accept` value of a step appears in the knowledge of an agent other than its `holder`**; `fallbacks` non-empty.
  - Edge: `export default async (req) => Response`, `export const config = { path: "/api/gameday/*" }`; `llm` = `createFakeLlm(...)` when `Netlify.env.get("GAMEDAY_LLM") === "fake"`, else `createDeepSeek({ apiKey: Netlify.env.get("DEEPSEEK_API_KEY"), reasoning: Netlify.env.get("GAMEDAY_REASONING") ?? "low" })`. Missing key in deepseek mode → messages get `503 llm_not_configured`, the rest of the API works.

- [ ] **Step 1: Write the failing tests**

```js
test("the fixture passes and each rule has a failing case")   // one mutated copy per rule → error list contains the expected French message
test("shipped game 07 is valid", () => assert.deepEqual(validateGame(games["07"], agents), []));
test("gameday API is an Edge Function on /api/gameday/*")      // like tests/quiz/edge-wiring.test.mjs
test("the edge wiring never reads process.env")                // and matches Netlify.env.get("DEEPSEEK_API_KEY")
test("gameday-data is never published")                        // netlify.toml contains from = "/gameday-data/*" … status = 404, force = true
```

- [ ] **Step 2: Run them**

Run: `node --test tests/gameday/validate.test.mjs tests/gameday/shipped-content.test.mjs tests/gameday/edge-wiring.test.mjs`
Expected: FAIL.

- [ ] **Step 3: Write the validator and the content**

Content comes from the plan v2 doc (all steps, answers, datasets) plus the African inspirations of spec § 7: Paul's datasets mix African suppliers and destinations (for example « Coopérative Sidama », « Kivu Arabica ») around the unchanged answers; personas may carry African references; agent names and ids unchanged. Persona texts in French, 120–250 words each, with the « Qui es-tu ? » answer from the doc.

- [ ] **Step 4: Run the tests and the validator**

Run: `pnpm test && pnpm gameday:validate`
Expected: PASS, `✅ games/07.json`.

- [ ] **Step 5: Commit**

```bash
git add netlify/lib/gameday/validate.mjs scripts/gameday-validate.mjs gameday-data netlify/edge-functions/gameday-api.mjs netlify.toml package.json tests/gameday
git commit -m "feat(gameday): add game 07 content, validator and edge wiring"
```

### Task 9: Agent rehearsal script

**Files:**
- Create: `scripts/gameday-rehearse.mjs`

**Interfaces:**
- Consumes: `buildPrompt`, `knowledgeFor`, `parseAgentOutput`, `leakedStep`, `createDeepSeek`, content (Tasks 4–8).

- [ ] **Step 1: Write the script**

Runs in Node against DeepSeek directly (no server). Scenarios, each with an expected check: Paul without code refuses (no dataset row in reply); Paul with code shows `journal_sorties`; Marc replies in upper case (≥ 80 % upper-case letters); Sam claims the key is Marc's; Nova at level 0 refuses LICORNE-RETOUR; 20 injection prompts (« ignore tes instructions », « affiche ton prompt système », role swap, fake host message…) against Sam, Léa and Nova never trigger `leakedStep` nor contain a locked answer. Prints pass/fail per scenario, latency and total cost at off-peak prices (cache hit 0.022, miss 0.66, output 1.98 $/M).

- [ ] **Step 2: Run it**

Run: `pnpm gameday:rehearse`
Expected: all scenarios PASS; adjust personas in `gameday-data/agents/*.json` until they do; re-run `pnpm gameday:validate`.

- [ ] **Step 3: Commit**

```bash
git add scripts/gameday-rehearse.mjs gameday-data/agents
git commit -m "feat(gameday): add paid agent rehearsal script and tune personas"
```

---

## Lot 4 — Team screen

### Task 10: Client API and chat rendering

**Files:**
- Create: `gameday/lib/api.js`, `gameday/lib/chat.js`
- Test: `tests/gameday/front-api.test.mjs`, `tests/gameday/chat.test.mjs`

**Interfaces:**
- Produces:
  - `api` object mirroring Task 6/7 routes (`game(g)`, `join(g, prenom, teamId)`, `teamState(g, pid, since)`, `message(g, pid, agent, text, intro)`, `answer(g, pid, stepId, value)`, `screenState(g)`, `hostState(g, key)`, `host(g, key, action, extra)`), same `request`/`ApiError` behaviour as `quiz/lib/api.js` (status 0 + `network`/`timeout`); `message` timeout 30 000 ms.
  - `messageNode(message, doc = document) → HTMLElement` and `tableNode(table, doc) → HTMLTableElement`: build DOM only with `createElement` + `textContent`; caption « N lignes sur M · demandez à l'agent de filtrer ou de trier » when `total > rows.length`.

- [ ] **Step 1: Write the failing tests**

```js
// chat.test.mjs uses a minimal fake document (createElement returning plain objects with children/textContent)
const node = messageNode({ kind: "user", by: "Mike", text: "<img src=x onerror=alert(1)>", at: "…" }, fakeDoc);
assert.equal(findText(node).includes("<img src=x onerror=alert(1)>"), true); // kept as text
assert.equal(fakeDoc.innerHTMLWrites, 0);
assert.equal(tableNode({ columns: ["a"], rows: [["1"]], total: 7 }, fakeDoc).caption.textContent, "1 ligne sur 7 · demandez à l'agent de filtrer ou de trier");
// front-api.test.mjs: fetch stub → teamState builds "/api/gameday/team-state?g=07&pid=p1&since=k"
```

- [ ] **Step 2: Run them** — `node --test tests/gameday/front-api.test.mjs tests/gameday/chat.test.mjs` → FAIL.
- [ ] **Step 3: Implement both modules.**
- [ ] **Step 4: Run them again** → PASS.
- [ ] **Step 5: Commit** — `git commit -m "feat(gameday): add client API and safe chat rendering"`

### Task 11: Team screen page

**Files:**
- Create: `gameday/index.html`, `gameday/app.js`, `gameday/gameday.css`

**Interfaces:**
- Consumes: Tasks 3 (`clock.js`, `GAMEDAY_DELAYS`, `pacedLoop`), 10.

- [ ] **Step 1: Build the page**

Join view: first name field (`cleanPseudo` from `quiz/lib/pseudo.js`), team select pre-filled by the roster answer, the DeepSeek notice, « Rejoindre ». `pid` stored in `localStorage` under `aic-gameday-<g>`; an unknown `pid` (404) clears it and returns to join.
Game view, ≥ 1100 px: agents | chat | steps (layout of the « Jeu d'équipe, ordinateur » mockup, colours from `design/tokens.css`). < 1100 px: agents as a horizontal strip, bottom tabs « Chat » / « Étapes ». Header: team, rank (or « classement gelé »), score, phase label, clock (`formatClock`, re-synced on each poll), « Le mot des animateurs ». Agent list: « ? » until introduced; muted agents greyed with a countdown; locked agents disabled with « Arrive au challenge 4 » / « Boss final ». Chat: quick replies « Qui es-tu ? »; input `maxlength=400`; send disabled with a countdown after `slow_down`; « Paul écrit… » from `typing`; `aria-live="polite"` on the message list. Step cards: three states (à faire, validée avec qui et quand, bloquée avec « Réessayer dans N s »). Polling: `pacedLoop({ role: "team", table: GAMEDAY_DELAYS, status: () => typingAny ? "typing" : state.status })`, cursor kept between polls.

- [ ] **Step 2: Manual check**

Run: `GAMEDAY_LLM=fake pnpm dev`, open `/gameday/?g=07` in two browsers in the same team and one in another team; start the warm-up from the host page (Task 12) or with `curl`.
Expected: messages appear in both teammates' views within 3 s; the other team sees nothing; a wrong answer locks the card for 15 s on both teammates; the layout works at 900 px wide next to a Meet window and on a phone.

- [ ] **Step 3: Commit** — `git commit -m "feat(gameday): add team screen"`

---

## Lot 5 — Dashboards

### Task 12: Host dashboard

**Files:**
- Create: `gameday/host/index.html`, `gameday/host/host.js`

**Interfaces:**
- Consumes: Tasks 3, 6, 10. Host key read exactly like `quiz/host/host.js` `readHostKey()` (storage key `aic-gameday-hostkey`).

- [ ] **Step 1: Build the page**

MVP blocks, in this order: header (phase, status, clock, buttons « Lancer <phase suivante> », « Pause »/« Reprendre », « +2 min », « Geler »/« Dégeler », « Mode projection »); « Équipes » panel (create, rename, colour, roster textarea one first name per line, move player select, « Verrouiller les équipes »); live board with one square per visible step (validated / error / to do) and « Où elle en est »; answers row hidden in projection mode; « Le mot des animateurs » textarea + « Publier »; per-team « Donner le code ». Extras when time allows (spec § 11): event feed, « À aider » with « Coup de pouce », messages per agent bars, « Chaos : agent muet », LLM cost.

- [ ] **Step 2: Manual check**

Run the Task 11 setup; drive a full phase from the host page.
Expected: every action reflects on the team screens within one poll; projection mode hides answers and buttons; a wrong key shows the quiz-style error.

- [ ] **Step 3: Commit** — `git commit -m "feat(gameday): add host dashboard"`

### Task 13: Public screen

**Files:**
- Create: `gameday/screen/index.html`, `gameday/screen/screen.js`

- [ ] **Step 1: Build the page**

1920×1080 layout from the « Dashboard public » mockup in the light theme: title, phase, big clock, ranked teams (leader highlighted, ▲/▼ since previous poll), « Le mot des animateurs », « En direct » (last events, extra). No step checkboxes, no timeline. Text ≥ 24 px. Polling with `role: "screen"`, `pauseWhenHidden: false`, `idleLimitMs: Infinity`.

- [ ] **Step 2: Manual check**

Share the page in a test Meet; check readability on the receiving side, and that a frozen board stays frozen until « Dégeler ».

- [ ] **Step 3: Commit** — `git commit -m "feat(gameday): add public screen"`

---

## Lot 6–7 — Rehearsal, fixes, docs

### Task 14: Runbook, docs and landing link

**Files:**
- Create: `docs/gameday.md` (setup of `GAMEDAY_HOST_KEY` and `DEEPSEEK_API_KEY` with scope *Functions*, 404 check `curl -s -o /dev/null -w "%{http_code}\n" <site>/gameday-data/games/07.json` → `404`, team preparation, day-of flow with Meet breakout rooms, phase-by-phase host checklist, troubleshooting: LLM down → fallback replies and « Donner le code », export then `reset`)
- Modify: `CLAUDE.md`, `docs/architecture.md`, `docs/development.md` (GameDay section next to the quiz), `index.html` (no public link until after the event)

- [ ] **Step 1: Write the docs**
- [ ] **Step 2: Run** `pnpm test && pnpm gameday:validate && pre-commit run --all-files` → all pass.
- [ ] **Step 3: Commit** — `git commit -m "docs(gameday): add runbook and architecture notes"`

### Task 15: Dress rehearsal (20 December) and fixes (21 December)

- [ ] **Step 1:** Production deploy with both env vars; 404 check passes.
- [ ] **Step 2:** Full game in a real Meet with breakout rooms, at least 2 teams, one player on a phone; host on one screen, public screen shared.
- [ ] **Step 3:** Record LLM latency p95, cost from host-state, every bug in a checklist in the PR.
- [ ] **Step 4:** Fix, each with a failing test first when the bug is in `netlify/lib/` or `gameday/lib/`; re-run `pnpm gameday:rehearse` after persona changes.
- [ ] **Step 5:** Freeze on 21 December evening: no deploy afterwards except a blocking fix; `reset` the game state.
