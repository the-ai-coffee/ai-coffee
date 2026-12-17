// Server-side tables. The model never writes rows itself: it asks for a
// dataset (with an optional filter and sort) and the server renders it from
// the private content, so figures can't be invented or altered.

import { normalizeAnswer } from "../../../gameday/lib/normalize.js";

export const MAX_COLS = 4;
export const MAX_ROWS = 15;

const compare = (a, b) => String(a).localeCompare(String(b), "fr", { numeric: true });

/**
 * @param {object} game
 * @param {string[]} allowed dataset ids the agent may show right now
 * @param {{ dataset: string, where?: { column: string, equals: string }, sortBy?: string, order?: "asc" | "desc" } | null} spec
 * @returns {{ label: string, columns: string[], rows: string[][], total: number } | null}
 */
export function renderTable(game, allowed, spec) {
  if (!spec || typeof spec.dataset !== "string" || !allowed.includes(spec.dataset)) return null;
  const data = game.datasets?.[spec.dataset];
  if (!data) return null;

  let rows = data.rows.map((r) => r.map((cell) => String(cell ?? "")));
  const whereCol = data.columns.indexOf(spec.where?.column);
  if (whereCol >= 0) {
    const wanted = normalizeAnswer(String(spec.where.equals ?? ""));
    rows = rows.filter((r) => normalizeAnswer(r[whereCol]) === wanted);
  }
  const sortCol = data.columns.indexOf(spec.sortBy);
  if (sortCol >= 0) {
    const sign = spec.order === "desc" ? -1 : 1;
    rows.sort((a, b) => sign * compare(a[sortCol], b[sortCol]));
  }
  return {
    label: data.label,
    columns: data.columns.slice(0, MAX_COLS),
    rows: rows.slice(0, MAX_ROWS).map((r) => r.slice(0, MAX_COLS)),
    total: rows.length,
  };
}
