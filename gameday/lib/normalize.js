// Answer normalisation shared by the API (validation) and the team page
// (local echo). Pure: no DOM, no Node APIs, so both sides import it as is.

/**
 * Folds an answer to a comparable form: accents removed, lowercase,
 * only [a-z0-9] kept. Anything that is not a string becomes "".
 * @param {unknown} input
 * @returns {string}
 */
export function normalizeAnswer(input) {
  if (typeof input !== "string") return "";
  return input
    .normalize("NFD")
    .replace(/\p{Diacritic}/gu, "")
    .toLowerCase()
    .replace(/[^a-z0-9]/g, "");
}

// Typo tolerance: only for answers made of letters (names, words), never for
// codes or numbers, where one character changes the answer (OKF-2207, 06:12).
export const FUZZY_MIN_LEN = 5; // shorter words must be exact (Marc, Sam, Gina)
export const FUZZY_LONG_LEN = 9; // from this length, two typos are forgiven
const LETTERS_RE = /^[a-z]+$/;

/** Typos forgiven for an accepted (normalised) form: 0, 1 or 2. */
export function typoBudget(form) {
  if (!LETTERS_RE.test(form) || form.length < FUZZY_MIN_LEN) return 0;
  return form.length >= FUZZY_LONG_LEN ? 2 : 1;
}

/**
 * Optimal string alignment distance (Levenshtein plus adjacent swaps),
 * stopped early once it exceeds `max`. Returns max + 1 when it does.
 * @param {string} a
 * @param {string} b
 * @param {number} max
 */
export function editDistance(a, b, max) {
  if (Math.abs(a.length - b.length) > max) return max + 1;
  let prev2 = null;
  let prev = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    const row = [i];
    let best = i;
    for (let j = 1; j <= b.length; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      let d = Math.min(prev[j] + 1, row[j - 1] + 1, prev[j - 1] + cost);
      if (prev2 && i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) d = Math.min(d, prev2[j - 2] + 1);
      row.push(d);
      if (d < best) best = d;
    }
    if (best > max) return max + 1;
    prev2 = prev;
    prev = row;
  }
  return prev[b.length];
}

/**
 * The accepted form an answer matches, normalised, or null. An exact match
 * wins; otherwise a letters-only form within its typo budget (see
 * typoBudget). When two different forms are equally close, the answer is
 * ambiguous and matches nothing.
 * @param {unknown} value
 * @param {string[]} accept
 * @returns {string | null}
 */
export function matchAccept(value, accept) {
  const answer = normalizeAnswer(value);
  if (!answer || !Array.isArray(accept)) return null;
  const forms = [...new Set(accept.map(normalizeAnswer).filter(Boolean))];
  if (forms.includes(answer)) return answer;
  if (!LETTERS_RE.test(answer)) return null;
  let best = null;
  let bestDist = Infinity;
  let tie = false;
  for (const form of forms) {
    const budget = typoBudget(form);
    if (!budget) continue;
    const d = editDistance(answer, form, budget);
    if (d > budget) continue;
    if (d < bestDist) {
      best = form;
      bestDist = d;
      tie = false;
    } else if (d === bestDist && form !== best) tie = true;
  }
  return tie ? null : best;
}

/**
 * True when the answer matches one of the accepted forms (see matchAccept).
 * An answer that normalises to "" never matches.
 * @param {unknown} value
 * @param {string[]} accept
 * @returns {boolean}
 */
export function matchesAccept(value, accept) {
  return matchAccept(value, accept) !== null;
}
