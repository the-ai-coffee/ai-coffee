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

/**
 * True when the answer's normalised form equals one of the accepted forms.
 * An answer that normalises to "" never matches.
 * @param {unknown} value
 * @param {string[]} accept
 * @returns {boolean}
 */
export function matchesAccept(value, accept) {
  const answer = normalizeAnswer(value);
  if (!answer || !Array.isArray(accept)) return false;
  return accept.some((candidate) => normalizeAnswer(candidate) === answer);
}
