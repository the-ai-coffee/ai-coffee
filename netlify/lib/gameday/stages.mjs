// Self-paced play. A run of consecutive phases marked `selfPaced` forms one
// block: the game clock runs once for the whole block (the sum of their
// durations) and every team moves through those phases — its « chapters » —
// at its own pace. The global state stays on the block's first phase; a
// team's position lives in its flags (`chapters`), and `teamView` turns the
// two into the state that team-scoped code (steps, agents, timed unlocks,
// quotas, leak filter) already understands. Pure functions.

/** Ids of the self-paced block that contains `phaseId`, or null. */
export function blockOf(game, phaseId) {
  const i = game.phases.findIndex((p) => p.id === phaseId);
  if (i < 0 || !game.phases[i].selfPaced) return null;
  let start = i;
  while (start > 0 && game.phases[start - 1].selfPaced) start--;
  let end = i;
  while (end + 1 < game.phases.length && game.phases[end + 1].selfPaced) end++;
  return game.phases.slice(start, end + 1).map((p) => p.id);
}

/** The block's total length in seconds (the phase's own length outside a block). */
export function blockDurationSec(game, phaseId) {
  const ids = blockOf(game, phaseId);
  if (!ids) return game.phases.find((p) => p.id === phaseId)?.durationSec ?? null;
  return ids.reduce((sum, id) => sum + game.phases.find((p) => p.id === id).durationSec, 0);
}

/** What `flags.chapters[id]` stores when a team opens a chapter now. */
export function chapterOpening(state, nowMs) {
  return { block: state.startedAt, at: nowMs, paused: state.pausedTotalSec ?? 0 };
}

/**
 * The state as one team lives it, plus `opened` (chapters it can play, in
 * order) and `next` (the chapter it may open, or null). Outside a block it is
 * the global state. Chapter entries from an earlier run of the block (the
 * host restarted it) are ignored.
 */
export function teamView(game, state, flags) {
  const ids = state?.phase ? blockOf(game, state.phase) : null;
  if (!ids) return { ...state, opened: state?.phase ? [state.phase] : [], next: null };
  const entries = flags?.chapters ?? {};
  const opened = [ids[0]];
  for (const id of ids.slice(1)) {
    if (entries[id]?.block !== state.startedAt) break;
    opened.push(id);
  }
  const frontier = opened.at(-1);
  const entry = frontier === ids[0] ? { at: state.startedAt, paused: 0 } : entries[frontier];
  return {
    ...state,
    phase: frontier,
    startedAt: entry.at,
    pausedTotalSec: Math.max(0, (state.pausedTotalSec ?? 0) - entry.paused),
    opened,
    next: ids[opened.length] ?? null,
  };
}

/**
 * When the board freezes during a block: once the time left equals the
 * length of the phases from the first `freezeBoard` one to the end (so with a
 * 15-minute boss, 15 minutes before the end). Null without such a phase.
 */
export function freezeDueAt(game, state) {
  const ids = state?.phase ? blockOf(game, state.phase) : null;
  if (!ids || !Number.isFinite(state.startedAt)) return null;
  const phases = ids.map((id) => game.phases.find((p) => p.id === id));
  const first = phases.findIndex((p) => p.freezeBoard);
  if (first < 0) return null;
  const before = phases.slice(0, first).reduce((sum, p) => sum + p.durationSec, 0);
  return state.startedAt + (before + (state.pausedTotalSec ?? 0)) * 1000;
}
