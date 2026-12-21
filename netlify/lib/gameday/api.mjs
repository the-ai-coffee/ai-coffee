// GameDay API (`/api/gameday/*`). Same shape as the quiz API: a route table,
// HttpError for expected failures, no-store JSON. Everything private (answers,
// hints, personas, datasets) stays here; players only ever get their own
// team's data, derived from their secret pid, never from a client parameter.

import { HttpError, json, readBody, requireBearer } from "../shared/http.mjs";
import { elapsedSec, extend, isOpen, pause, remainingMs, remainingSec, resume, startPhase } from "../../../gameday/lib/clock.js";
import { normalizeAnswer } from "../../../gameday/lib/normalize.js";
import { buildBoard } from "./board.mjs";
import { leakedStep } from "./guard.mjs";
import { activeUnlocks, agentAvailable, detectUnlockCode, knowledgeFor } from "./knowledge.mjs";
import { LlmError, usageUsd } from "./llm.mjs";
import { HISTORY_LIMIT, buildPrompt, parseAgentOutput } from "./prompts.mjs";
import { LOCK_MS, checkAnswer, hintCost, playableSteps, teamScore } from "./steps.mjs";
import { blockDurationSec, blockOf, chapterOpening, freezeDueAt, teamView } from "./stages.mjs";
import { renderTable } from "./tables.mjs";
import { chooseTeam, maxTeamsOf, rebalancePlan, teamSizeOf } from "./teams.mjs";

export const MAX_PLAYERS = 80;
export const MAX_PRENOM = 30;
export const MAX_ANSWER = 200;
export const MAX_NOTE = 200;
export const STUCK_SEC = 360;
export const EVENTS_ON_SCREEN = 8;
// The podium ceremony names at most this many teams (ties can push past three).
export const CEREMONY_MAX = 5;
export const MAX_MESSAGE = 400;
export const RATE_MS = 5000;
export const PHASE_QUOTA = 150;
export const TYPING_MS = 30_000;
export const MAX_TOKENS = 800;
// Whole time budget for the LLM in one message request. Netlify drops a
// request without response headers after 40 s; the rest is blob I/O margin.
export const LLM_BUDGET_MS = 28_000;
// Below this, a re-call after invalid JSON cannot finish: answer with a fallback.
export const LLM_MIN_CALL_MS = 10_000;
// Messages written this recently are sent again on every poll, so one that
// lands just after a later one is never skipped by the cursor. Clients
// de-duplicate by id.
export const RESEND_MS = 5000;
/** A sender-chosen id for one question (a UUID or 32 hex digits). */
export const CLIENT_ID_RE = /^[A-Za-z0-9-]{8,64}$/;
// Seats given this recently count as taken even if the player blob is not
// readable yet, so a crowd joining at once never overfills a team.
export const ASSIGN_WINDOW_MS = 60_000;
const ASSIGN_KEEP = 200;
const JOIN_SETTLE_MS = 5000;
// A whole room scanning the QR code at once contends on the assign blob:
// retry with a growing, jittered pause rather than fail the join.
const ASSIGN_ATTEMPTS = 25;
const backoff = (attempt) => new Promise((resolve) => setTimeout(resolve, Math.random() * Math.min(250, 20 * attempt)));

// Ids end up in blob keys: never "/" or "..".
const PID_RE = /^[A-Za-z0-9-]{1,64}$/;
const TEAM_RE = /^[a-z0-9-]{1,40}$/;
const COLOR_RE = /^[a-z0-9-]{1,20}$/;
const CURSOR_RE = /^\d{15}-[0-9a-f]{6}$/;

const FRESH_RECORD = Object.freeze({ status: "todo", lockedUntil: 0, attempts: 0, value: null, by: null, at: null });
const EMPTY_FLAGS = Object.freeze({ introduced: [], unlocks: [] });
export const EMPTY_COST = Object.freeze({ calls: 0, hitTokens: 0, missTokens: 0, outputTokens: 0, usd: 0 });
const INITIAL_STATE = Object.freeze({
  phase: null,
  status: "lobby",
  startedAt: null,
  durationSec: null,
  pausedAt: null,
  pausedTotalSec: 0,
  frozenBoard: null,
  frozenAt: null, // ms; the public feed stops here while the board is frozen
  hostNote: null,
  teamsLocked: false,
  autoAdvance: true, // a phase hands over to the next one on its own (see settle)
  ceremonyAt: null, // ms; « Rejouer la révélation » bumps it so the public screen plays the podium again
});

const rndHex = (n) => {
  const bytes = crypto.getRandomValues(new Uint8Array(Math.ceil(n / 2)));
  return [...bytes].map((b) => b.toString(16).padStart(2, "0")).join("").slice(0, n);
};
/** Sortable key suffix: zero-padded ms timestamp + 6 random hex characters. */
/**
 * The id sent to the LLM provider for abuse tracking: stable per team, but
 * never the team slug, which is built from a name that may hold a first name.
 */
export async function opaqueId(g, t) {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(`gameday:${g}:${t}`));
  return [...new Uint8Array(digest).slice(0, 8)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

export const keySuffix = (ms) => `${String(ms).padStart(15, "0")}-${rndHex(6)}`;
const suffixMs = (suffix) => Number(suffix.slice(0, 15));

/** Collapses whitespace, drops control characters; null when nothing is left. */
export function cleanText(input, max) {
  if (typeof input !== "string") return null;
  const text = input.replace(/\p{Cc}/gu, " ").replace(/\s+/g, " ").trim();
  return text && text.length <= max ? text : null;
}

/** A message as players see it: no usage, no internal fields. */
export const publicMessage = (m) => ({
  id: m.id,
  kind: m.kind,
  agent: m.agent,
  by: m.by ?? null,
  text: m.text,
  table: m.table ?? null,
  at: m.at,
  // the sender's own id for a question, so its screen swaps the local bubble
  ...(m.clientId ? { clientId: m.clientId } : {}),
});

export function createApi({
  store,
  content,
  llm,
  hostKey,
  now = () => Date.now(),
  newId = () => crypto.randomUUID(),
  llmClock = () => Date.now(), // real time, even when `now` is a game clock
  llmBudgetMs = LLM_BUDGET_MS,
  rng = Math.random, // team names and rebalance order
}) {
  const k = {
    game: (g) => `games/${g}/`,
    state: (g) => `games/${g}/state`,
    teams: (g) => `games/${g}/teams/`,
    team: (g, t) => `games/${g}/teams/${t}`,
    players: (g) => `games/${g}/players/`,
    player: (g, pid) => `games/${g}/players/${pid}`,
    rate: (g, pid) => `games/${g}/rate/${pid}`,
    msgs: (g) => `games/${g}/msgs/`,
    teamMsgs: (g, t) => `games/${g}/msgs/${t}/`,
    agentMsgs: (g, t, a) => `games/${g}/msgs/${t}/${a}/`,
    msg: (g, t, a, suffix) => `games/${g}/msgs/${t}/${a}/${suffix}`,
    // one blob per set value a team has scored: the conditional create is the lock
    claim: (g, t, set, value) => `games/${g}/claims/${t}/${set}/${encodeURIComponent(value)}`,
    steps: (g) => `games/${g}/steps/`,
    teamSteps: (g, t) => `games/${g}/steps/${t}/`,
    step: (g, t, s) => `games/${g}/steps/${t}/${s}`,
    flags: (g, t) => `games/${g}/flags/${t}`,
    typings: (g, t) => `games/${g}/typing/${t}/`,
    typing: (g, t, a) => `games/${g}/typing/${t}/${a}`,
    counts: (g, t, phase) => `games/${g}/counts/${t}/${phase}/`,
    count: (g, t, phase, suffix) => `games/${g}/counts/${t}/${phase}/${suffix}`,
    events: (g) => `games/${g}/events/`,
    event: (g, suffix) => `games/${g}/events/${suffix}`,
    board: (g) => `games/${g}/board`,
    // seat assignment: its conditional write serialises joins and rebalances
    assign: (g) => `games/${g}/assign`,
    cost: (g) => `games/${g}/cost`,
    // the teams that finished the last chapter, in arrival order (see finishGame)
    finishers: (g) => `games/${g}/finishers`,
  };

  const getJSON = (key) => store.get(key, { type: "json" });

  /** Reads every blob under a prefix: [{ key, rest, value }], sorted by key. */
  async function readAll(prefix) {
    const { blobs } = await store.list({ prefix });
    const keys = blobs.map((b) => b.key).sort();
    const values = await Promise.all(keys.map(getJSON));
    return keys.map((key, i) => ({ key, rest: key.slice(prefix.length), value: values[i] })).filter((x) => x.value !== null);
  }

  /**
   * Read-modify-write with a conditional write, retried on conflict.
   * `fn(current)` returns the new value, or null to leave the blob as it is.
   */
  async function update(key, fn, initial) {
    for (let attempt = 0; attempt < 5; attempt++) {
      const cur = await store.getWithMetadata(key, { type: "json" });
      const next = fn(cur?.data ?? initial);
      if (next === null) return cur?.data ?? initial;
      const res = await store.setJSON(key, next, cur ? { onlyIfMatch: cur.etag } : { onlyIfNew: true });
      if (res.modified) return next;
    }
    throw new HttpError(409, "busy");
  }

  /**
   * The game state, with the phase chain applied: a timed phase whose clock
   * ran out hands over to the next one, which starts when the previous one
   * ended (so every reader computes the same clock). With `checkDone`, an
   * untimed phase with steps also ends once every team that has players has
   * validated all of them; that check reads every team's records, so only
   * the host and screen polls ask for it. No timer runs anywhere: the first
   * read after the deadline does the hand-over, with a conditional write so
   * concurrent readers agree on one result.
   */
  async function readState(g, game, { checkDone = false } = {}) {
    const cur = await store.getWithMetadata(k.state(g), { type: "json" });
    const state = { ...INITIAL_STATE, ...(cur?.data ?? {}) };
    if (!game || state.status !== "running") return state;
    const nowMs = now();
    let next = state;
    for (let guard = 0; guard < game.phases.length && next.status === "running"; guard++) {
      // a self-paced block freezes the board on time, before it ends
      const freezeAt = freezeDueAt(game, next);
      if (freezeAt !== null && next.frozenBoard === null && nowMs >= freezeAt) {
        next = { ...next, frozenBoard: await liveBoard(g, game, await readTeams(g)), frozenAt: freezeAt };
      }
      if (!next.autoAdvance) break;
      const block = blockOf(game, next.phase);
      const index = game.phases.findIndex((p) => p.id === (block ? block.at(-1) : next.phase));
      const following = game.phases[index + 1];
      if (index < 0 || !following) break;
      let endAt;
      if (Number.isFinite(next.durationSec)) {
        if (remainingSec(next, nowMs) > 0) break;
        endAt = next.startedAt + (next.durationSec + (next.pausedTotalSec ?? 0)) * 1000;
      } else {
        if (!checkDone || !(await everyTeamDone(g, game, next.phase))) break;
        endAt = nowMs;
      }
      next = await enterPhase(g, game, next, following, endAt);
    }
    if (next === state) return state;
    const res = await store.setJSON(k.state(g), next, cur ? { onlyIfMatch: cur.etag } : { onlyIfNew: true });
    // another reader handed over first: its result wins
    return res.modified ? next : { ...INITIAL_STATE, ...((await getJSON(k.state(g))) ?? {}) };
  }

  /** True when every team with at least one player has validated every step of the phase. */
  async function everyTeamDone(g, game, phaseId) {
    const steps = game.steps.filter((s) => s.phase === phaseId);
    if (!steps.length) return false;
    const players = await readAll(k.players(g));
    const teamIds = [...new Set(players.map((p) => p.value.teamId))];
    if (!teamIds.length) return false;
    const records = await Promise.all(teamIds.map((t) => readRecords(g, t)));
    return records.every((r) => steps.every((s) => r[s.id]?.status === "validated"));
  }

  /**
   * Opens a chapter of the self-paced block for a team (once: a second call
   * is a no-op) and tells the public feed. Returns true when it opened it.
   */
  async function openChapter(g, game, t, state, chapterId, teamName) {
    let opened = false;
    await update(
      k.flags(g, t),
      (f) => {
        const view = teamView(game, state, f);
        if (view.next !== chapterId) return null; // already opened, or not the next one
        opened = true;
        return { ...f, chapters: { ...(f.chapters ?? {}), [chapterId]: chapterOpening(state, now()) } };
      },
      EMPTY_FLAGS,
    );
    if (opened) {
      const label = game.phases.find((p) => p.id === chapterId)?.label ?? chapterId;
      await addEvent(g, { type: "chapter", teamId: t, chapter: chapterId, text: `${teamName ?? "Une équipe"} ouvre « ${label.split(" : ")[0]} »` });
    }
    return opened;
  }

  /**
   * Records that a team validated every step of the block's last chapter
   * (« ramener Nova »): once, in arrival order, with an event for the feed.
   * Returns the team's arrival rank, or null when it was already recorded.
   */
  async function finishGame(g, t, state, teamName) {
    let rank = null;
    await update(
      k.finishers(g),
      (f) => {
        // a list from an earlier run of the block (the host restarted it) starts over
        const teams = f.block === state.startedAt ? f.teams : [];
        if (teams.some((x) => x.teamId === t)) return null;
        rank = teams.length + 1;
        return { block: state.startedAt, teams: [...teams, { teamId: t, at: now() }] };
      },
      { block: null, teams: [] },
    );
    if (rank !== null) {
      const place = rank === 1 ? "1re équipe" : `${rank}e équipe`;
      await addEvent(g, { type: "finished", teamId: t, rank, text: `${teamName ?? "Une équipe"} : Nova est de retour ! (${place})` });
    }
    return rank;
  }

  /** teamId → { rank, at } for the teams that finished the game, in arrival order. */
  async function readFinishers(g) {
    const f = await getJSON(k.finishers(g));
    return new Map((f?.teams ?? []).map((x, i) => [x.teamId, { rank: i + 1, at: x.at }]));
  }

  /** The chapters of the block a team is in, for its screen: opened ones and their progress. */
  function chaptersOf(game, view, records) {
    const ids = view.phase ? blockOf(game, view.phase) : null;
    if (!ids) return null;
    return {
      current: view.phase,
      next: view.next,
      list: ids.map((id) => {
        const steps = game.steps.filter((s) => s.phase === id);
        return {
          id,
          label: game.phases.find((p) => p.id === id).label,
          opened: view.opened.includes(id),
          done: steps.filter((s) => records[s.id]?.status === "validated").length,
          total: steps.length,
        };
      }),
    };
  }

  /** The state once `phase` starts at `atMs`: shared by « Lancer » and the chain. */
  async function enterPhase(g, game, state, phase, atMs) {
    // inside a self-paced block, the whole block starts: its first phase, its total length
    const block = blockOf(game, phase.id);
    if (block) {
      phase = { ...game.phases.find((p) => p.id === block[0]), durationSec: blockDurationSec(game, phase.id) };
      // a new run of the block: nobody has brought Nova back yet
      await store.delete(k.finishers(g));
    }
    const next = { ...state, ...startPhase(phase, atMs) };
    if (phase.durationSec === 0) next.status = "ended";
    // Leaving the first phase (the lobby) fixes the teams; the host can still move players.
    if (game.phases.indexOf(phase) > 0) next.teamsLocked = true;
    // a block freezes the board later, on time (see freezeDueAt)
    if (!block && phase.freezeBoard && state.frozenBoard === null) {
      next.frozenBoard = await liveBoard(g, game, await readTeams(g));
      next.frozenAt = atMs;
    }
    return next;
  }
  const writeState = (g, state) => store.setJSON(k.state(g), state);

  async function readTeams(g) {
    const rows = await readAll(k.teams(g));
    return rows.map((r) => r.value).sort((a, b) => a.name.localeCompare(b.name, "fr"));
  }

  /**
   * Gives a joining player a seat (see chooseTeam) and returns its team id.
   * The decision is written to the assign blob with a conditional write
   * before anything else, so concurrent joins see each other's seats; a
   * team created for the seat is written by whoever lands in it first.
   */
  async function assignSeat(g, game, pid, prenom) {
    const size = teamSizeOf(game);
    for (let attempt = 0; attempt < ASSIGN_ATTEMPTS; attempt++) {
      if (attempt > 0) await backoff(attempt);
      const [cur, teams, players] = await Promise.all([
        store.getWithMetadata(k.assign(g), { type: "json" }),
        readTeams(g),
        readAll(k.players(g)),
      ]);
      const nowMs = now();
      const recent = (cur?.data?.recent ?? []).filter((r) => nowMs - r.at < ASSIGN_WINDOW_MS);
      const { teamId, create } = chooseTeam({ teams, players: players.map((p) => p.value), recent, prenom, size, maxTeams: maxTeamsOf(game), rng });
      const pendingTeam = create ?? recent.find((r) => r.team?.id === teamId)?.team ?? null;
      const entry = { pid, prenom, teamId, team: create, at: nowMs };
      const next = { recent: [...recent, entry].slice(-ASSIGN_KEEP) };
      const res = await store.setJSON(k.assign(g), next, cur ? { onlyIfMatch: cur.etag } : { onlyIfNew: true });
      if (!res.modified) continue; // another join decided first: decide again
      if (pendingTeam && !teams.some((t) => t.id === teamId)) {
        await store.setJSON(k.team(g, teamId), pendingTeam, { onlyIfNew: true });
        await refreshBoard(g, game);
      }
      return teamId;
    }
    throw new HttpError(409, "busy");
  }

  async function readRecords(g, t) {
    const rows = await readAll(k.teamSteps(g, t));
    return Object.fromEntries(rows.map((r) => [r.rest, r.value]));
  }

  async function liveBoard(g, game, teams) {
    const records = await Promise.all(teams.map((t) => readRecords(g, t.id)));
    const scores = Object.fromEntries(teams.map((t, i) => [t.id, teamScore(game, records[i])]));
    return buildBoard(teams, scores);
  }

  async function refreshBoard(g, game) {
    const board = await liveBoard(g, game, await readTeams(g));
    await store.setJSON(k.board(g), board);
    return board;
  }

  /**
   * The podium ceremony for the public screen: in the game's last phase, once
   * the board is unfrozen, the teams ranked 1 to 3 (ties included), lowest
   * place first so the screen can reveal them in order, with their players'
   * first names and their arrival rank; then the other teams (2 to 8 teams
   * play). `id` changes when the host asks to
   * replay it. Null outside the ceremony.
   */
  async function ceremonyOf(g, game, state, board) {
    if (state.phase !== game.phases.at(-1)?.id || state.frozenBoard !== null) return null;
    const rows = board.filter((r) => r.rank <= 3).slice(0, CEREMONY_MAX);
    if (!rows.length) return null;
    const [players, finishers] = await Promise.all([readAll(k.players(g)), readFinishers(g)]);
    const roster = players.map((p) => p.value).sort((a, b) => (a.joinedAt < b.joinedAt ? -1 : 1));
    return {
      id: `${state.startedAt}:${state.ceremonyAt ?? 0}`,
      podium: rows
        .map((r) => ({
          teamId: r.teamId,
          name: r.name,
          rank: r.rank,
          score: r.score,
          players: roster.filter((p) => p.teamId === r.teamId).map((p) => p.prenom),
          finished: finishers.get(r.teamId)?.rank ?? null,
        }))
        .reverse(),
      // the rest of the ranking (up to 8 teams in a game), shown under the podium
      others: board.filter((r) => !rows.includes(r)).map(({ teamId, name, rank, score }) => ({ teamId, name, rank, score })),
    };
  }

  function publicState(state, nowMs) {
    return {
      phase: state.phase,
      status: state.status,
      remainingSec: remainingSec(state, nowMs),
      remainingMs: remainingMs(state, nowMs), // exact: pages resync on it without jumps
      frozen: state.frozenBoard !== null,
      hostNote: state.hostNote,
      autoAdvance: state.autoAdvance !== false,
    };
  }

  async function requirePlayer(g, pid) {
    if (typeof pid !== "string" || !PID_RE.test(pid)) throw new HttpError(400, "invalid_player");
    const player = await getJSON(k.player(g, pid));
    if (!player) throw new HttpError(404, "unknown_player");
    return player;
  }

  async function requireTeam(g, teamId) {
    if (typeof teamId !== "string" || !TEAM_RE.test(teamId)) throw new HttpError(404, "unknown_team");
    const team = await getJSON(k.team(g, teamId));
    if (!team) throw new HttpError(404, "unknown_team");
    return team;
  }

  async function addEvent(g, event) {
    const at = now();
    await store.setJSON(k.event(g, keySuffix(at)), { at: new Date(at).toISOString(), ...event });
  }

  async function readEvents(g, limit) {
    const { blobs } = await store.list({ prefix: k.events(g) });
    const keys = blobs.map((b) => b.key).sort().slice(-limit);
    return (await Promise.all(keys.map(getJSON))).filter(Boolean);
  }

  const readCost = async (g) => ({ ...EMPTY_COST, ...((await getJSON(k.cost(g))) ?? {}) });

  /** Adds the usage of one request's LLM calls to the game's running cost (conditional write). */
  const addCost = (g, usages) =>
    update(
      k.cost(g),
      (c) => ({
        calls: c.calls + usages.length,
        hitTokens: c.hitTokens + usages.reduce((n, u) => n + u.hit, 0),
        missTokens: c.missTokens + usages.reduce((n, u) => n + u.miss, 0),
        outputTokens: c.outputTokens + usages.reduce((n, u) => n + u.out, 0),
        usd: c.usd + usages.reduce((n, u) => n + usageUsd(u, llm?.model), 0),
      }),
      EMPTY_COST,
    );

  /** { teamId: { agentId: count } } and { agentId: count }, from key names only. */
  async function messageCounts(g) {
    const { blobs } = await store.list({ prefix: k.msgs(g) });
    const perTeam = {};
    const perAgent = {};
    for (const { key } of blobs) {
      const [t, a] = key.slice(k.msgs(g).length).split("/");
      (perTeam[t] ??= {})[a] = (perTeam[t][a] ?? 0) + 1;
      perAgent[a] = (perAgent[a] ?? 0) + 1;
    }
    return { perTeam, perAgent };
  }

  /** Writes a chat message; returns the stored message. `atMs` defaults to now. */
  async function writeMessage(g, teamId, message, atMs = now()) {
    const at = atMs;
    const suffix = keySuffix(at);
    const stored = { id: `${message.agent}/${suffix}`, at: new Date(at).toISOString(), table: null, by: null, ...message };
    await store.setJSON(k.msg(g, teamId, message.agent, suffix), stored);
    return stored;
  }

  /** Teams the host should look at: stuck in the running phase, or still missing a timed unlock. */
  function helpList({ game, state, teams, records, flags, nowMs }) {
    if (state.status !== "running" && state.status !== "paused") return [];
    if (!game.phases.some((p) => p.id === state.phase)) return [];
    const out = [];
    teams.forEach((team, i) => {
      // each team at its own position: in a block, its current chapter and its clock
      const view = teamView(game, state, flags[i]);
      const phase = game.phases.find((p) => p.id === view.phase);
      const phaseSteps = game.steps.filter((s) => s.phase === phase.id);
      const stuck = phase.scored && phaseSteps.length > 0 && elapsedSec(view, nowMs) >= STUCK_SEC;
      if (stuck && !phaseSteps.some((s) => records[i][s.id]?.status === "validated")) out.push({ teamId: team.id, reason: "stuck" });
      const unlocks = activeUnlocks({ game, flags: flags[i], records: records[i], state: view, nowMs });
      for (const [id, unlock] of Object.entries(game.unlocks ?? {})) {
        if (unlock.auto?.phase === phase.id && !unlocks.has(id)) out.push({ teamId: team.id, reason: `unlock:${id}` });
      }
    });
    return out;
  }

  const requireHost = (req) => requireBearer(req, hostKey);

  // ---------- host actions ----------

  const actions = {
    async start_phase({ g, game, body, state }) {
      const phase = game.phases.find((p) => p.id === body.phase);
      if (!phase) throw new HttpError(404, "unknown_phase");
      const nowMs = now();
      const next = await enterPhase(g, game, state, phase, nowMs);
      await writeState(g, next);
      return publicState(next, nowMs);
    },
    async auto_advance({ g, body, state }) {
      if (typeof body.on !== "boolean") throw new HttpError(400, "invalid_auto_advance");
      const next = { ...state, autoAdvance: body.on };
      await writeState(g, next);
      return publicState(next, now());
    },
    async pause({ g, state }) {
      if (state.status !== "running") throw new HttpError(409, "not_running");
      const next = pause(state, now());
      await writeState(g, next);
      return publicState(next, now());
    },
    async resume({ g, state }) {
      if (state.status !== "paused") throw new HttpError(409, "not_paused");
      const next = resume(state, now());
      await writeState(g, next);
      return publicState(next, now());
    },
    async extend({ g, body, state }) {
      if (state.status !== "running" && state.status !== "paused") throw new HttpError(409, "not_running");
      if (body.deltaSec !== 120 && body.deltaSec !== -60) throw new HttpError(400, "invalid_delta");
      const next = extend(state, body.deltaSec);
      await writeState(g, next);
      return publicState(next, now());
    },
    async freeze({ g, game, state }) {
      const next = { ...state, frozenBoard: await liveBoard(g, game, await readTeams(g)), frozenAt: now() };
      await writeState(g, next);
      return publicState(next, now());
    },
    async unfreeze({ g, game, state }) {
      const next = { ...state, frozenBoard: null, frozenAt: null };
      await writeState(g, next);
      await refreshBoard(g, game);
      return publicState(next, now());
    },
    async replay_ceremony({ g, game, state }) {
      if (state.phase !== game.phases.at(-1)?.id) throw new HttpError(409, "not_podium");
      const next = { ...state, ceremonyAt: now() };
      await writeState(g, next);
      return publicState(next, now());
    },
    async note({ g, body, state }) {
      // null or blank clears the note
      const blank = body.text === null || body.text === undefined || (typeof body.text === "string" && body.text.trim() === "");
      const hostNote = blank ? null : cleanText(body.text, MAX_NOTE);
      if (!blank && hostNote === null) throw new HttpError(400, "invalid_note");
      const next = { ...state, hostNote };
      await writeState(g, next);
      return publicState(next, now());
    },
    async lock_teams({ g, body, state }) {
      const next = { ...state, teamsLocked: body.locked !== false };
      await writeState(g, next);
      return { teamsLocked: next.teamsLocked };
    },
    async team_upsert({ g, game, body }) {
      const name = cleanText(body.name, 40);
      const color = typeof body.color === "string" && COLOR_RE.test(body.color) ? body.color : null;
      if (!name || !color) throw new HttpError(400, "invalid_team");
      let id = body.id;
      if (id !== undefined && (typeof id !== "string" || !TEAM_RE.test(id))) throw new HttpError(400, "invalid_team");
      if (id === undefined) {
        const base = normalizeAnswer(name).slice(0, 30) || "equipe";
        const taken = new Set((await readTeams(g)).map((t) => t.id));
        id = base;
        for (let n = 2; taken.has(id); n++) id = `${base}-${n}`;
      }
      const roster = (Array.isArray(body.roster) ? body.roster : [])
        .map((p) => cleanText(p, MAX_PRENOM))
        .filter(Boolean)
        .slice(0, 30);
      const team = { id, name, color, roster };
      await store.setJSON(k.team(g, id), team);
      await refreshBoard(g, game);
      return { team };
    },
    // Quick setup before the event: create the first `count` preset teams of
    // the game (names chosen in advance) and deal the registered first names
    // out in turn, in the order given. Existing teams keep their players;
    // their rosters are rewritten.
    async teams_setup({ g, game, body }) {
      const presets = game.teamPresets ?? [];
      if (!Number.isInteger(body.count) || body.count < 1 || body.count > presets.length) throw new HttpError(400, "invalid_count");
      const names = (Array.isArray(body.names) ? body.names : [])
        .map((p) => cleanText(p, MAX_PRENOM))
        .filter(Boolean)
        .slice(0, MAX_PLAYERS);
      const chosen = presets.slice(0, body.count);
      const teams = chosen.map(({ id, name, color }, i) => ({
        id,
        name,
        color,
        roster: names.filter((_, n) => n % body.count === i),
      }));
      await Promise.all(teams.map((team) => store.setJSON(k.team(g, team.id), team)));
      await refreshBoard(g, game);
      return { teams };
    },
    async team_delete({ g, game, body }) {
      const team = await requireTeam(g, body.id);
      const players = await readAll(k.players(g));
      if (players.some((p) => p.value.teamId === team.id)) throw new HttpError(409, "team_not_empty");
      await store.delete(k.team(g, team.id));
      await refreshBoard(g, game);
      return { deleted: team.id };
    },
    async move_player({ g, body }) {
      const player = await requirePlayer(g, body.pid);
      const team = await requireTeam(g, body.teamId);
      const next = { ...player, teamId: team.id };
      await store.setJSON(k.player(g, player.pid), next);
      return { player: { pid: next.pid, prenom: next.prenom, teamId: next.teamId } };
    },
    async rename_player({ g, body }) {
      const player = await requirePlayer(g, body.pid);
      const prenom = cleanText(body.prenom, MAX_PRENOM);
      if (!prenom) throw new HttpError(400, "invalid_prenom");
      const next = { ...player, prenom };
      await store.setJSON(k.player(g, player.pid), next);
      return { player: { pid: next.pid, prenom: next.prenom, teamId: next.teamId } };
    },
    // The player's screen goes back to the join form at its next poll.
    async remove_player({ g, body }) {
      const player = await requirePlayer(g, body.pid);
      await Promise.all([store.delete(k.player(g, player.pid)), store.delete(k.rate(g, player.pid))]);
      return { removed: player.pid };
    },
    // Before the game: every player dealt out again, evenly (see rebalancePlan).
    async rebalance({ g, game, state }) {
      if (state.teamsLocked) throw new HttpError(409, "teams_locked");
      for (let attempt = 0; attempt < 5; attempt++) {
        const [cur, teams, players] = await Promise.all([
          store.getWithMetadata(k.assign(g), { type: "json" }),
          readTeams(g),
          readAll(k.players(g)),
        ]);
        // a join of the last seconds may not be readable yet: let it land first
        const nowMs = now();
        const known = new Set(players.map((p) => p.value.pid));
        if ((cur?.data?.recent ?? []).some((r) => nowMs - r.at < JOIN_SETTLE_MS && !known.has(r.pid))) throw new HttpError(409, "busy");
        const plan = rebalancePlan({ teams, players: players.map((p) => p.value), size: teamSizeOf(game), maxTeams: maxTeamsOf(game), rng });
        const res = await store.setJSON(k.assign(g), { recent: [] }, cur ? { onlyIfMatch: cur.etag } : { onlyIfNew: true });
        if (!res.modified) continue;
        await Promise.all(plan.create.map((t) => store.setJSON(k.team(g, t.id), t)));
        const byPid = new Map(players.map((p) => [p.value.pid, p.value]));
        await Promise.all(plan.moves.map((m) => store.setJSON(k.player(g, m.pid), { ...byPid.get(m.pid), teamId: m.teamId })));
        await Promise.all(plan.remove.map((id) => store.delete(k.team(g, id))));
        await refreshBoard(g, game);
        return { moved: plan.moves.length, created: plan.create.map((t) => t.id), removed: plan.remove, teams: plan.teams };
      }
      throw new HttpError(409, "busy");
    },
    async unlock({ g, game, body }) {
      const team = await requireTeam(g, body.teamId);
      if (typeof body.unlockId !== "string" || !Object.hasOwn(game.unlocks ?? {}, body.unlockId)) {
        throw new HttpError(404, "unknown_unlock");
      }
      const flags = await update(
        k.flags(g, team.id),
        (f) => (f.unlocks.includes(body.unlockId) ? null : { ...f, unlocks: [...f.unlocks, body.unlockId] }),
        EMPTY_FLAGS,
      );
      return { flags };
    },
    async hint({ g, game, body }) {
      const team = await requireTeam(g, body.teamId);
      const step = game.steps.find((s) => s.id === body.stepId);
      if (!step) throw new HttpError(404, "unknown_step");
      const message = await writeMessage(g, team.id, { kind: "hint", agent: step.holder, by: "Animateurs", text: step.hint });
      return { message: publicMessage(message) };
    },
    async reset({ g }) {
      const { blobs } = await store.list({ prefix: k.game(g) });
      await Promise.all(blobs.map((b) => store.delete(b.key)));
      return { deleted: blobs.length };
    },
  };

  // ---------- routes ----------

  const routes = {
    async "GET game"({ g, game }) {
      const [state, teams] = await Promise.all([readState(g, game), readTeams(g)]);
      return {
        ...content.publicGame(game),
        teams: teams.map(({ id, name, color }) => ({ id, name, color })),
        state: publicState(state, now()),
      };
    },

    // Players only give their first name: the server picks the team (see assignSeat).
    async "POST join"({ g, game, req }) {
      const body = await readBody(req);
      const prenom = cleanText(body.prenom, MAX_PRENOM);
      if (!prenom) throw new HttpError(400, "invalid_prenom");
      const { blobs } = await store.list({ prefix: k.players(g) });
      if (blobs.length >= MAX_PLAYERS) throw new HttpError(403, "game_full");
      const pid = newId();
      const teamId = await assignSeat(g, game, pid, prenom);
      await store.setJSON(k.player(g, pid), { pid, prenom, teamId, joinedAt: new Date(now()).toISOString() });
      return { pid, prenom, teamId };
    },

    async "GET team-state"({ g, game, url }) {
      const since = url.searchParams.get("since") ?? "";
      if (since !== "" && !CURSOR_RE.test(since)) throw new HttpError(400, "invalid_cursor");
      const player = await requirePlayer(g, url.searchParams.get("pid"));
      const t = player.teamId;
      const nowMs = now();
      const [team, state, records, flags, typing, board, msgList, finishers] = await Promise.all([
        requireTeam(g, t),
        readState(g, game),
        readRecords(g, t),
        getJSON(k.flags(g, t)),
        readAll(k.typings(g, t)),
        getJSON(k.board(g)),
        store.list({ prefix: k.teamMsgs(g, t) }),
        readFinishers(g),
      ]);

      // Messages after the cursor, plus the very recent ones (see RESEND_MS).
      const fresh = msgList.blobs
        .map((b) => ({ key: b.key, suffix: b.key.slice(b.key.lastIndexOf("/") + 1) }))
        .filter((m) => m.suffix > since || suffixMs(m.suffix) > nowMs - RESEND_MS)
        .sort((a, b) => (a.suffix < b.suffix ? -1 : 1));
      const messages = (await Promise.all(fresh.map((m) => getJSON(m.key)))).filter(Boolean).map(publicMessage);
      const cursor = fresh.reduce((max, m) => (m.suffix > max ? m.suffix : max), since);

      const view = teamView(game, state, flags);
      const untilOf = (rows, agent) => rows.find((r) => r.rest === agent)?.value.until ?? 0;
      const introduced = flags?.introduced ?? [];
      // An agent that has not arrived yet is a mystery: its arrival is a surprise,
      // so neither its id nor its name, colour or mood leave the server.
      const agents = game.agents.map(content.agent).filter(Boolean).map((a, i) => {
        const available = view.phase !== null && agentAvailable(game, a, view.phase);
        if (!available) {
          return { id: `mystery-${i + 1}`, name: null, mystery: true, available: false, availableFrom: a.availableFrom ?? null, introduced: false, typing: false };
        }
        const entry = {
          id: a.id,
          name: a.name,
          color: a.color,
          mood: a.mood,
          available: true,
          introduced: introduced.includes(a.id),
          typing: untilOf(typing, a.id) > nowMs,
        };
        if (entry.introduced) entry.role = a.role;
        return entry;
      });

      const steps = playableSteps(game, view.opened, records).map((s) => {
        const r = records[s.id] ?? FRESH_RECORD;
        return {
          id: s.id,
          phase: s.phase,
          question: s.question,
          points: s.points,
          status: r.status,
          lockedUntil: r.lockedUntil ?? 0,
          value: r.status === "validated" ? r.value : null,
          // the hint itself only once the team paid for it
          hintCost: s.hint ? hintCost(s) : null,
          hint: s.hint && r.hintUsed ? s.hint : null,
        };
      });

      const frozen = state.frozenBoard !== null;
      return {
        team: {
          id: team.id,
          name: team.name,
          color: team.color,
          score: teamScore(game, records),
          rank: frozen ? null : (board?.find((row) => row.teamId === t)?.rank ?? null),
          // teams open while players join: the count the rank is out of
          of: board?.length ?? null,
          // the team brought Nova back: its arrival rank (1 = first), for the fireworks
          finished: finishers.get(t) ?? null,
        },
        me: { prenom: player.prenom },
        state: publicState(state, nowMs),
        // the team's own position: in a self-paced block, the chapters it opened
        chapters: chaptersOf(game, view, records),
        agents,
        steps,
        messages,
        cursor,
      };
    },

    async "POST answer"({ g, game, req }) {
      const body = await readBody(req);
      const player = await requirePlayer(g, body.pid);
      const t = player.teamId;
      const [state, flags] = await Promise.all([readState(g, game), getJSON(k.flags(g, t))]);
      const phase = game.phases.find((p) => p.id === state.phase);
      if (!phase?.scored || !isOpen(state, now())) throw new HttpError(409, "phase_closed");
      const view = teamView(game, state, flags);
      const step = game.steps.find((s) => s.id === body.stepId);
      if (!step) throw new HttpError(404, "unknown_step");
      if (typeof body.value !== "string" || body.value.length > MAX_ANSWER) throw new HttpError(400, "invalid_value");

      for (let attempt = 0; attempt < 3; attempt++) {
        const [cur, records] = await Promise.all([store.getWithMetadata(k.step(g, t, step.id), { type: "json" }), readRecords(g, t)]);
        if (!playableSteps(game, view.opened, records).some((s) => s.id === step.id)) throw new HttpError(403, "step_not_visible");
        const record = cur?.data ?? { ...FRESH_RECORD };
        const out = checkAnswer({ game, step, value: body.value, record, records, nowMs: now(), by: player.prenom });
        const respond = () => ({
          result: out.result,
          lockedUntil: out.result === "validated" || out.result === "already_validated" ? 0 : (out.record.lockedUntil ?? 0),
          points: out.result === "validated" ? step.points : 0,
        });
        if (out.result === "locked" || out.result === "already_validated") return respond();
        // A set value counts once per team: claim it before writing the step,
        // or two cards validated at once could both score the same value.
        let claimKey = null;
        if (out.result === "validated" && step.set) {
          claimKey = k.claim(g, t, step.set, out.record.value);
          const claim = await store.setJSON(claimKey, { stepId: step.id }, { onlyIfNew: true });
          if (!claim.modified) {
            const owner = await getJSON(claimKey);
            if (!owner) continue; // freed meanwhile: decide again
            if (owner.stepId !== step.id) {
              out.result = "wrong";
              out.record = { ...record, attempts: out.record.attempts, lockedUntil: now() + LOCK_MS };
              claimKey = null;
            }
          }
        }
        const res = await store.setJSON(k.step(g, t, step.id), out.record, cur ? { onlyIfMatch: cur.etag } : { onlyIfNew: true });
        if (!res.modified) {
          if (claimKey) await store.delete(claimKey); // a teammate wrote this card first: free the value
          continue; // re-read and decide again
        }
        if (out.result === "validated") {
          // the event, the board and the next chapter are independent: write them together
          const team = await getJSON(k.team(g, t));
          const done = { ...records, [step.id]: out.record };
          const phaseDone = step.phase === view.phase && game.steps.filter((s) => s.phase === view.phase).every((s) => done[s.id]?.status === "validated");
          const chapterDone = view.next && phaseDone;
          // the block's last chapter done: the team has finished the game
          const gameDone = !view.next && phaseDone && blockOf(game, step.phase)?.at(-1) === step.phase;
          await Promise.all([
            addEvent(g, { type: "validated", teamId: t, stepId: step.id, points: step.points, text: `${team?.name ?? "Une équipe"} valide une étape (+${step.points})` }),
            refreshBoard(g, game),
            // the whole chapter done: the next one opens on its own
            chapterDone ? openChapter(g, game, t, state, view.next, team?.name) : null,
          ]);
          // after the step's own event, so the feed reads in order
          if (gameDone) await finishGame(g, t, state, team?.name);
        }
        return respond();
      }
      throw new HttpError(409, "busy");
    },

    // « Passer au suivant »: in a self-paced block, a team opens its next
    // chapter before finishing the current one. Earlier chapters stay open.
    async "POST advance"({ g, game, req }) {
      const body = await readBody(req);
      const player = await requirePlayer(g, body.pid);
      const t = player.teamId;
      const state = await readState(g, game);
      if (!isOpen(state, now())) throw new HttpError(409, "phase_closed");
      const view = teamView(game, state, await getJSON(k.flags(g, t)));
      if (!view.next) throw new HttpError(409, "no_next_chapter");
      if (body.chapter !== view.next) throw new HttpError(409, "stale_chapter");
      const team = await getJSON(k.team(g, t));
      await openChapter(g, game, t, state, view.next, team?.name);
      return { chapter: view.next };
    },

    // A paid hint: the team pays hintCost(step) once, and every teammate then
    // sees the hint on the card. The flag lives in the step record, so the
    // conditional write that guards answers guards the charge too.
    async "POST hint"({ g, game, req }) {
      const body = await readBody(req);
      const player = await requirePlayer(g, body.pid);
      const t = player.teamId;
      const step = game.steps.find((s) => s.id === body.stepId);
      if (!step || !step.hint) throw new HttpError(404, "unknown_step");
      const state = await readState(g, game);
      const phase = game.phases.find((p) => p.id === state.phase);
      if (!phase?.scored || !isOpen(state, now())) throw new HttpError(409, "phase_closed");
      const view = teamView(game, state, await getJSON(k.flags(g, t)));
      for (let attempt = 0; attempt < 3; attempt++) {
        const [cur, records] = await Promise.all([store.getWithMetadata(k.step(g, t, step.id), { type: "json" }), readRecords(g, t)]);
        if (!playableSteps(game, view.opened, records).some((s) => s.id === step.id)) throw new HttpError(403, "step_not_visible");
        const record = cur?.data ?? { ...FRESH_RECORD };
        const reply = (charged) => ({ hint: step.hint, cost: hintCost(step), charged });
        if (record.hintUsed) return reply(false);
        if (record.status === "validated") throw new HttpError(409, "already_validated");
        const res = await store.setJSON(k.step(g, t, step.id), { ...record, hintUsed: true }, cur ? { onlyIfMatch: cur.etag } : { onlyIfNew: true });
        if (!res.modified) continue; // a teammate wrote first: re-read and decide again
        await refreshBoard(g, game);
        return reply(true);
      }
      throw new HttpError(409, "busy");
    },

    async "POST message"({ g, game, req }) {
      if (!llm) throw new HttpError(503, "llm_not_configured");
      const body = await readBody(req);
      const intro = body.intro === true;
      const llmEndAt = llmClock() + llmBudgetMs;
      const text = intro && (body.text === "" || body.text === undefined) ? "Qui es-tu ?" : cleanText(body.text, MAX_MESSAGE);
      if (!text) throw new HttpError(400, "invalid_text");
      // optional; anything else than a short token is ignored, not refused
      const clientId = typeof body.clientId === "string" && CLIENT_ID_RE.test(body.clientId) ? body.clientId : null;
      const player = await requirePlayer(g, body.pid);
      const t = player.teamId;
      const agent = game.agents.includes(body.agent) ? content.agent(body.agent) : null;
      if (!agent) throw new HttpError(404, "unknown_agent");
      // Every blob round trip adds to the wait before the agent answers:
      // independent reads and writes go out together.
      const rateKey = k.rate(g, player.pid);
      const [state, storedFlags, rate] = await Promise.all([
        readState(g, game),
        getJSON(k.flags(g, t)),
        store.getWithMetadata(rateKey, { type: "json" }),
      ]);
      const nowMs = now();
      if (!isOpen(state, nowMs)) throw new HttpError(409, "phase_closed");
      // the team's own position: chapter, its clock for timed unlocks, its quota
      const view = teamView(game, state, storedFlags);
      if (!agentAvailable(game, agent, view.phase)) throw new HttpError(403, "agent_unavailable");

      // Rate limit: one message per player every 5 s, with a conditional
      // write so parallel requests cannot both pass.
      const lastAt = rate?.data?.lastAt ?? 0;
      if (nowMs - lastAt < RATE_MS) {
        throw Object.assign(new HttpError(429, "slow_down"), { extra: { retryInMs: RATE_MS - (nowMs - lastAt) } });
      }
      const [quota, claimed] = await Promise.all([
        store.list({ prefix: k.counts(g, t, view.phase) }),
        store.setJSON(rateKey, { lastAt: nowMs }, rate ? { onlyIfMatch: rate.etag } : { onlyIfNew: true }),
      ]);
      if (!claimed.modified) throw Object.assign(new HttpError(429, "slow_down"), { extra: { retryInMs: RATE_MS } });
      const rollbackRate = () => store.setJSON(rateKey, { lastAt }, { onlyIfMatch: claimed.etag });
      if (quota.blobs.length >= PHASE_QUOTA) {
        await rollbackRate();
        throw new HttpError(429, "phase_quota");
      }

      // Flags: any message introduces the agent (its role shows on the team
      // screen after the first exchange), and an unlock code written to the
      // agent that needs it unlocks its knowledge.
      const code = detectUnlockCode(game, text);
      const codeForAgent = code && agent.knowledge.some((item) => item.when?.unlock === code) ? code : null;
      const needsFlags = !(storedFlags?.introduced ?? []).includes(agent.id) || (codeForAgent && !(storedFlags?.unlocks ?? []).includes(codeForAgent));
      const typingKey = k.typing(g, t, agent.id);
      let typingCleared = false;
      const [asked, flags, records, fetched] = await Promise.all([
        writeMessage(g, t, { kind: "user", agent: agent.id, by: player.prenom, text, ...(clientId ? { clientId } : {}) }, nowMs),
        needsFlags
          ? update(
              k.flags(g, t),
              (f) => {
                const introduced = f.introduced.includes(agent.id) ? f.introduced : [...f.introduced, agent.id];
                const unlocks = codeForAgent && !f.unlocks.includes(codeForAgent) ? [...f.unlocks, codeForAgent] : f.unlocks;
                return introduced === f.introduced && unlocks === f.unlocks ? null : { ...f, introduced, unlocks };
              },
              EMPTY_FLAGS,
            )
          : Promise.resolve(storedFlags ?? EMPTY_FLAGS),
        readRecords(g, t),
        // the last keys are enough: buildPrompt keeps 20 turns once hints are dropped
        store.list({ prefix: k.agentMsgs(g, t, agent.id) }).then(({ blobs }) =>
          Promise.all(blobs.map((b) => b.key).sort().slice(-(HISTORY_LIMIT + 10)).map(getJSON)),
        ),
        store.setJSON(typingKey, { until: nowMs + TYPING_MS }),
      ]);
      try {
        const unlocks = activeUnlocks({ game, flags, records, state: view, nowMs });
        const knowledge = knowledgeFor({ agent, unlocks, records });
        // the question was written in parallel: add it if the listing missed it
        const history = [...fetched.filter((m) => m && m.id !== asked.id), asked].sort((x, y) => (x.id < y.id ? -1 : x.id > y.id ? 1 : 0));
        const prompt = buildPrompt({ game, agent, knowledge, history });

        let parsed = null;
        let failure = null;
        const usages = [];
        for (let attempt = 0; attempt < 2 && !parsed; attempt++) {
          const budgetMs = llmEndAt - llmClock();
          if (attempt > 0 && budgetMs < LLM_MIN_CALL_MS) break; // keep failure = "invalid_json"
          try {
            const out = await llm.complete({ ...prompt, maxTokens: MAX_TOKENS, userId: await opaqueId(g, t), budgetMs });
            usages.push(out.usage);
            parsed = parseAgentOutput(out.text);
            if (!parsed) failure = "invalid_json";
          } catch (err) {
            if (!(err instanceof LlmError)) throw err;
            failure = err.code;
            break; // the adapter already retried
          }
        }

        const fallbackText = () => game.fallbacks[Math.floor(Math.random() * game.fallbacks.length)];
        let reply;
        if (!parsed) {
          console.warn("[gameday-api] llm", failure);
          await Promise.all([addEvent(g, { type: "llm_error", teamId: t, agent: agent.id, text: `${agent.name} : ${failure}` }), rollbackRate()]);
          reply = { kind: "fallback", agent: agent.id, text: fallbackText() };
        } else {
          // Earlier steps stay unguarded even while catch-up is open: gated
          // knowledge already keeps their answers with their holders, and
          // guarding common words ("espresso", "Gina") all game would mute
          // every agent for a team that is behind.
          const leak = leakedStep({ game, text: parsed.reply, agentId: agent.id, records, phase: view.phase });
          if (leak) {
            await addEvent(g, { type: "leak", teamId: t, agent: agent.id, stepId: leak, text: `Fuite bloquée chez ${agent.name}` });
            reply = { kind: "fallback", agent: agent.id, text: fallbackText() };
          } else {
            reply = { kind: "agent", agent: agent.id, text: parsed.reply, table: renderTable(game, knowledge.datasets, parsed.table) };
          }
        }
        typingCleared = true;
        const [stored] = await Promise.all([
          // strictly after the question, so the pair keeps its order even within one millisecond
          writeMessage(g, t, reply, Math.max(now(), Date.parse(asked.at) + 1)),
          store.setJSON(k.count(g, t, view.phase, keySuffix(now())), {}),
          usages.length ? addCost(g, usages) : null,
          store.delete(typingKey),
        ]);
        // the question too, so the sender's screen shows the pair at once
        return { message: publicMessage(stored), asked: publicMessage(asked) };
      } finally {
        if (!typingCleared) await store.delete(typingKey);
      }
    },

    async "GET screen-state"({ g, game }) {
      const [state, board, events] = await Promise.all([readState(g, game, { checkDone: true }), getJSON(k.board(g)), readEvents(g, 40)]);
      // in a self-paced block, the chapter each team is in (not while the board is frozen)
      let chapters = {};
      if (blockOf(game, state.phase) && state.frozenBoard === null) {
        const teams = await readTeams(g);
        const flags = await Promise.all(teams.map((t) => getJSON(k.flags(g, t.id))));
        chapters = Object.fromEntries(teams.map((t, i) => [t.id, teamView(game, state, flags[i]).phase]));
      }
      return {
        state: publicState(state, now()),
        chapters,
        ceremony: await ceremonyOf(g, game, state, board ?? []),
        board: state.frozenBoard ?? board ?? [],
        // only score events: leaks and LLM errors are for the host; while
        // frozen, later points would give the hidden ranking away
        events: events
          .filter((e) => e.type === "validated" || e.type === "chapter" || e.type === "finished")
          .filter((e) => state.frozenBoard === null || Date.parse(e.at) < (state.frozenAt ?? 0))
          .slice(-EVENTS_ON_SCREEN)
          .map(({ at, type, teamId, points, text }) => ({ at, type, teamId, points, text })),
      };
    },

    async "GET host-state"({ g, game, req, url }) {
      requireHost(req);
      const nowMs = now();
      const [state, teams, players, snapshot, cost, counts, events] = await Promise.all([
        readState(g, game, { checkDone: true }),
        readTeams(g),
        readAll(k.players(g)),
        getJSON(k.board(g)),
        readCost(g),
        messageCounts(g),
        readEvents(g, 20),
      ]);
      const [records, flags] = await Promise.all([
        Promise.all(teams.map((t) => readRecords(g, t.id))),
        Promise.all(teams.map((t) => getJSON(k.flags(g, t.id)))),
      ]);
      const scores = Object.fromEntries(teams.map((t, i) => [t.id, teamScore(game, records[i])]));
      const board = buildBoard(teams, scores);
      // Self-healing snapshot: a lost board write is repaired by the next host poll.
      if (JSON.stringify(board) !== JSON.stringify(snapshot)) await store.setJSON(k.board(g), board);

      let conversation = null;
      const convTeam = url.searchParams.get("team");
      const convAgent = url.searchParams.get("agent");
      if (convTeam && convAgent && TEAM_RE.test(convTeam) && (convAgent === "*" || game.agents.includes(convAgent))) {
        // "*": every agent of the team, merged in time order
        const ids = convAgent === "*" ? game.agents : [convAgent];
        const lists = await Promise.all(ids.map((a) => readAll(k.agentMsgs(g, convTeam, a))));
        conversation = lists
          .flat()
          .map((r) => r.value)
          .sort((x, y) => (x.at < y.at ? -1 : x.at > y.at ? 1 : 0));
      }

      const roster = players.map((p) => p.value).sort((a, b) => (a.joinedAt < b.joinedAt ? -1 : 1));
      return {
        state: { ...publicState(state, nowMs), ...state },
        teams: teams.map((t, i) => ({
          ...t,
          players: roster.filter((p) => p.teamId === t.id).map(({ pid, prenom, joinedAt }) => ({ pid, prenom, joinedAt })),
          // where the team is: its chapter in a self-paced block, else the phase
          chapter: teamView(game, state, flags[i]).phase,
        })),
        unassigned: roster.filter((p) => !teams.some((t) => t.id === p.teamId)).map(({ pid, prenom, teamId }) => ({ pid, prenom, teamId })),
        steps: game.steps,
        unlockDefs: game.unlocks ?? {},
        teamPresets: game.teamPresets ?? [],
        teamSize: teamSizeOf(game),
        maxTeams: maxTeamsOf(game),
        agents: game.agents.map(content.agent).filter(Boolean).map(({ id, name, mood, color, availableFrom }) => ({ id, name, mood, color, availableFrom })),
        records: Object.fromEntries(teams.map((t, i) => [t.id, records[i]])),
        unlocks: Object.fromEntries(
          teams.map((t, i) => [t.id, [...activeUnlocks({ game, flags: flags[i], records: records[i], state: teamView(game, state, flags[i]), nowMs })]]),
        ),
        board,
        toHelp: helpList({ game, state, teams, records, flags, nowMs }),
        messages: counts.perTeam,
        conversation,
        events,
        cost,
      };
    },

    async "POST host"({ g, game, req }) {
      requireHost(req);
      const body = await readBody(req);
      const action = Object.hasOwn(actions, body.action) ? actions[body.action] : null;
      if (!action) throw new HttpError(400, "invalid_action");
      return action({ g, game, body, state: await readState(g, game) });
    },

    async "GET export"({ g, game, req }) {
      requireHost(req);
      const [teams, cost, counts] = await Promise.all([readTeams(g), readCost(g), messageCounts(g)]);
      const records = await Promise.all(teams.map((t) => readRecords(g, t.id)));
      const rows = teams.map((t, i) => ({
        name: t.name,
        score: teamScore(game, records[i]),
        validated: game.steps.filter((s) => records[i][s.id]?.status === "validated").map((s) => s.id),
      }));
      return { game: g, date: new Date(now()).toISOString().slice(0, 10), teams: rows, messagesPerAgent: counts.perAgent, cost };
    },
  };

  return async function handle(req) {
    try {
      const url = new URL(req.url);
      const route = url.pathname.replace(/^\/api\/gameday\/?/, "").replace(/\/$/, "");
      const handler = routes[`${req.method} ${route}`];
      if (!handler) {
        const known = Object.keys(routes).some((key) => key.endsWith(` ${route}`));
        throw known ? new HttpError(405, "method_not_allowed") : new HttpError(404, "not_found");
      }
      const g = url.searchParams.get("g") ?? "";
      const game = content.getGame(g);
      if (!game) throw new HttpError(404, "unknown_game");
      return json(await handler({ g, game, req, url }));
    } catch (err) {
      if (err instanceof HttpError) return json({ error: err.code, ...err.extra }, err.status);
      console.error("[gameday-api]", err);
      return json({ error: "internal" }, 500);
    }
  };
}
