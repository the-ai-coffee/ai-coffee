// The host's « Lancer » button. While a phase is running or paused, launching
// the next one ends the current phase for every team: the button then steps
// back (secondary style, after Pause) and asks for a second click, like the
// paid hint. Before the game and between phases it stays a one-click primary.

/** Milliseconds a first click keeps the button armed. */
export const LAUNCH_CONFIRM_MS = 5000;

/**
 * @param {{ status: string, autoAdvance: boolean, armed: boolean, nextLabel: string }} o
 * @returns {{ confirm: boolean, primary: boolean, label: string }}
 */
export function launchButton({ status, autoAdvance, armed, nextLabel }) {
  const live = status === "running" || status === "paused";
  if (!live) return { confirm: false, primary: true, label: `Lancer : ${nextLabel}` };
  if (armed) return { confirm: true, primary: false, label: `Confirmer : terminer la phase et lancer ${nextLabel}` };
  const verb = autoAdvance && status === "running" ? "Lancer maintenant" : "Lancer";
  return { confirm: true, primary: false, label: `${verb} : ${nextLabel}` };
}
