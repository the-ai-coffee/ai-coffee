// Team ranking. Equal scores share a rank (1, 1, 3) and are listed by name.

/**
 * @param {{ id: string, name: string }[]} teams
 * @param {Record<string, number>} scores
 * @returns {{ teamId: string, name: string, score: number, rank: number }[]}
 */
export function buildBoard(teams, scores) {
  const rows = teams
    .map((t) => ({ teamId: t.id, name: t.name, score: Number(scores?.[t.id]) || 0 }))
    .sort((a, b) => b.score - a.score || a.name.localeCompare(b.name, "fr"));
  return rows.map((row) => ({ ...row, rank: 1 + rows.filter((o) => o.score > row.score).length }));
}
