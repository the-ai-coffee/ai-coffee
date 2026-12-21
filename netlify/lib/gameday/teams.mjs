// Automatic team assignment. Players only give their first name: the server
// places them, opens a new team with a generated name once every team is
// full, and the host can rebalance everyone before the game starts. Pure
// functions: the API reads players and teams, calls these, and writes the
// result under a conditional write (see assignSeat in api.mjs).

import { normalizeAnswer } from "../../../gameday/lib/normalize.js";

/** Players per team before a new team opens, unless the game sets `teamSize`. */
export const TEAM_SIZE = 2;
/** Teams the server opens at most, unless the game sets `maxTeams`. */
export const MAX_TEAMS = 8;
/** Colour tokens a team can take, in turn (same list as the host editor): one per team up to MAX_TEAMS. */
export const TEAM_COLORS = Object.freeze(["accent", "espresso", "ink-2", "accent-soft", "ink", "ink-3", "rose", "olive"]);

// « Les <nom> <adjectif> »: every word masculine plural, so any pair agrees.
export const NAME_NOUNS = Object.freeze([
  "Grains", "Moulins", "Baristas", "Expressos", "Arômes", "Filtres", "Percolateurs", "Cappuccinos",
  "Macchiatos", "Cafetiers", "Sucriers", "Mokas", "Lattes", "Torréfacteurs", "Ristrettos",
]);
export const NAME_ADJECTIVES = Object.freeze([
  "Rusés", "Masqués", "Intrépides", "Curieux", "Tenaces", "Futés", "Discrets", "Serrés",
  "Corsés", "Noctambules", "Survoltés", "Malins", "Audacieux", "Vifs", "Insomniaques",
]);

const TEAM_ID_MAX = 40;

/** Team size of a game: its `teamSize` when valid, else TEAM_SIZE. */
export const teamSizeOf = (game) => (Number.isInteger(game?.teamSize) && game.teamSize >= 1 ? game.teamSize : TEAM_SIZE);

/** Team cap of a game: its `maxTeams` when valid, else MAX_TEAMS. */
export const maxTeamsOf = (game) => (Number.isInteger(game?.maxTeams) && game.maxTeams >= 1 ? game.maxTeams : MAX_TEAMS);

/** Random integer in [0, n), from an injectable source in [0, 1). */
const pick = (rng, n) => Math.min(n - 1, Math.floor(rng() * n));

/**
 * A team name not in `takenNames` (compared folded). Prefers a noun no team
 * uses yet, so names stay easy to tell apart; falls back to « Équipe N ».
 * @param {Iterable<string>} takenNames
 * @param {() => number} rng
 */
export function generateTeamName(takenNames, rng = Math.random) {
  const taken = new Set([...takenNames].map(normalizeAnswer));
  const usedNouns = new Set(NAME_NOUNS.filter((n) => [...taken].some((t) => t.startsWith(normalizeAnswer(`Les ${n}`)))));
  const all = NAME_NOUNS.flatMap((n) => NAME_ADJECTIVES.map((a) => ({ n, name: `Les ${n} ${a}` }))).filter((x) => !taken.has(normalizeAnswer(x.name)));
  const fresh = all.filter((x) => !usedNouns.has(x.n));
  const pool = fresh.length ? fresh : all;
  if (pool.length) return pool[pick(rng, pool.length)].name;
  for (let i = 1; ; i++) if (!taken.has(normalizeAnswer(`Équipe ${i}`))) return `Équipe ${i}`;
}

/** A team id from a name: folded, cut to the id limit, made unique. */
export function teamIdFor(name, takenIds) {
  const taken = new Set(takenIds);
  const base = normalizeAnswer(name).slice(0, TEAM_ID_MAX - 3) || "equipe";
  let id = base;
  for (let n = 2; taken.has(id); n++) id = `${base}-${n}`;
  return id;
}

/** A new team with a generated name and the next colour in turn. */
export function newTeam(teams, rng = Math.random) {
  const name = generateTeamName(teams.map((t) => t.name), rng);
  return { id: teamIdFor(name, teams.map((t) => t.id)), name, color: TEAM_COLORS[teams.length % TEAM_COLORS.length], roster: [] };
}

/** The team whose roster lists this first name (folded), or undefined. */
export const rosterTeamOf = (teams, prenom) => {
  const wanted = normalizeAnswer(prenom);
  return wanted ? teams.find((t) => (t.roster ?? []).some((p) => normalizeAnswer(p) === wanted)) : undefined;
};

/**
 * Where a joining player goes.
 * - A first name on a team's roster joins that team, full or not.
 * - Otherwise the least occupied team with a free seat; a seat counts as
 *   taken by a player, or by a roster name still expected.
 * - When every team is full, a new team (returned in `create`), unless
 *   `maxTeams` teams exist: then the least occupied team, which grows past
 *   `size` (teams of 3, then 4…).
 * `recent` holds the seats given in the last moments, whose player or team
 * blob may not be readable yet: they count as taken, their teams as existing.
 * @returns {{ teamId: string, create: object | null }}
 */
export function chooseTeam({ teams, players, recent = [], prenom, size, maxTeams = MAX_TEAMS, rng = Math.random }) {
  const all = [...teams];
  for (const r of recent) if (r.team && !all.some((t) => t.id === r.team.id)) all.push(r.team);
  const rosterTeam = rosterTeamOf(all, prenom);
  if (rosterTeam) return { teamId: rosterTeam.id, create: null };

  const seated = [...players];
  for (const r of recent) if (!seated.some((p) => p.pid === r.pid)) seated.push({ pid: r.pid, prenom: r.prenom ?? "", teamId: r.teamId });
  const occupancy = (t) => {
    const members = seated.filter((p) => p.teamId === t.id);
    const here = new Set(members.map((p) => normalizeAnswer(p.prenom)));
    const expected = (t.roster ?? []).filter((n) => !here.has(normalizeAnswer(n))).length;
    return members.length + expected;
  };
  const byOccupancy = all
    .map((t) => ({ t, n: occupancy(t) }))
    .sort((x, y) => x.n - y.n || x.t.name.localeCompare(y.t.name, "fr"));
  const open = byOccupancy.filter((x) => x.n < size);
  if (open.length) return { teamId: open[0].t.id, create: null };
  if (all.length >= maxTeams) return { teamId: byOccupancy[0].t.id, create: null };
  const create = newTeam(all, rng);
  return { teamId: create.id, create };
}

/** Fisher-Yates on a copy. */
function shuffled(list, rng) {
  const out = [...list];
  for (let i = out.length - 1; i > 0; i--) {
    const j = pick(rng, i + 1);
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}

/**
 * Redistributes every player evenly into ⌊players ÷ size⌋ teams (at least
 * one, at most `maxTeams`), so no one is left alone when it can be helped:
 * 7 players → 3 teams (3, 2, 2); 25 players → 8 teams (4, 3, 3, 3, 3, 3, 3, 3).
 * Players on a roster stay with their roster team; the others are shuffled
 * and dealt to the least filled team. Existing teams are reused first
 * (those with players or a roster before the others); missing teams are
 * created; existing teams left without players nor roster are removed.
 * @returns {{ moves: { pid: string, teamId: string }[], create: object[], remove: string[], teams: { id: string, pids: string[] }[] }}
 */
export function rebalancePlan({ teams, players, size, maxTeams = MAX_TEAMS, rng = Math.random }) {
  const fixed = new Map(); // pid → teamId
  for (const p of players) {
    const t = rosterTeamOf(teams, p.prenom);
    if (t) fixed.set(p.pid, t.id);
  }
  const fixedTeams = new Set(fixed.values());
  const wanted = Math.min(maxTeams, Math.max(1, Math.floor(players.length / size)));
  const target = players.length ? Math.max(wanted, fixedTeams.size) : 0;
  const rank = (t) => (fixedTeams.has(t.id) ? 0 : (t.roster ?? []).length ? 1 : players.some((p) => p.teamId === t.id) ? 2 : 3);
  const ordered = [...teams].sort((x, y) => rank(x) - rank(y) || x.name.localeCompare(y.name, "fr"));
  // teams holding roster players are always kept, even past the target
  const chosen = ordered.filter((t, i) => fixedTeams.has(t.id) || i < target).slice(0, Math.max(target, fixedTeams.size));
  const create = [];
  while (chosen.length < target) {
    const t = newTeam([...teams, ...create], rng);
    create.push(t);
    chosen.push(t);
  }
  const members = new Map(chosen.map((t) => [t.id, []]));
  for (const [pid, teamId] of fixed) members.get(teamId).push(pid);
  for (const p of shuffled(players.filter((x) => !fixed.has(x.pid)), rng)) {
    const [teamId] = [...members.entries()].sort((x, y) => x[1].length - y[1].length)[0];
    members.get(teamId).push(p.pid);
  }
  const placed = new Map([...members.entries()].flatMap(([teamId, pids]) => pids.map((pid) => [pid, teamId])));
  const moves = players.filter((p) => placed.get(p.pid) !== p.teamId).map((p) => ({ pid: p.pid, teamId: placed.get(p.pid) }));
  const remove = teams.filter((t) => !members.has(t.id) && !(t.roster ?? []).length).map((t) => t.id);
  return { moves, create, remove, teams: [...members.entries()].map(([id, pids]) => ({ id, pids })) };
}
