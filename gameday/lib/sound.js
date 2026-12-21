// Answer sound effects, synthesised with the Web Audio API: no audio file to
// load, nothing to cache. Browsers only let a page play sound after a user
// gesture, so the context is created (or resumed) on the first tap or key
// press; a sound asked for before that is simply skipped. The choice to mute
// is kept in localStorage.

const STORAGE = "aic-gameday-sound";

let ctx = null;
let muted = readMuted();

function readMuted() {
  try {
    return localStorage.getItem(STORAGE) === "off";
  } catch {
    return false; // private mode: sound on, the choice lasts as long as the tab
  }
}

function audio() {
  if (ctx) return ctx;
  const Ctor = globalThis.AudioContext ?? globalThis.webkitAudioContext;
  if (!Ctor) return null;
  try {
    ctx = new Ctor();
  } catch {
    ctx = null;
  }
  return ctx;
}

/** Creates or resumes the audio context on the first gesture of the page. */
export function unlockOnGesture(target = globalThis.document) {
  if (!target?.addEventListener) return;
  const unlock = () => {
    const c = audio();
    if (c && c.state === "suspended") c.resume().catch(() => {});
  };
  for (const type of ["pointerdown", "keydown", "touchstart"]) target.addEventListener(type, unlock, { passive: true });
}

/**
 * One note: an oscillator through a gain envelope (fast attack, exponential
 * decay), so it never clicks.
 */
function note(c, { freq, endFreq = freq, at, dur, type = "sine", volume = 0.18 }) {
  const osc = c.createOscillator();
  const gain = c.createGain();
  osc.type = type;
  osc.frequency.setValueAtTime(freq, at);
  if (endFreq !== freq) osc.frequency.exponentialRampToValueAtTime(endFreq, at + dur);
  gain.gain.setValueAtTime(0.0001, at);
  gain.gain.exponentialRampToValueAtTime(volume, at + 0.015);
  gain.gain.exponentialRampToValueAtTime(0.0001, at + dur);
  osc.connect(gain).connect(c.destination);
  osc.start(at);
  osc.stop(at + dur + 0.05);
}

const SOUNDS = {
  // our own right answer: a bright rising arpeggio
  right: (c, t) => {
    note(c, { freq: 659.25, at: t, dur: 0.18 }); // E5
    note(c, { freq: 830.61, at: t + 0.09, dur: 0.18 }); // G#5
    note(c, { freq: 987.77, at: t + 0.18, dur: 0.35, volume: 0.2 }); // B5
  },
  // a teammate validated a step: a softer two-note ding
  teammate: (c, t) => {
    note(c, { freq: 880, at: t, dur: 0.16, volume: 0.12 }); // A5
    note(c, { freq: 1318.5, at: t + 0.1, dur: 0.3, volume: 0.1 }); // E6
  },
  // the team brought Nova back: a fanfare, C major up to the octave, then a chord
  fanfare: (c, t) => {
    const notes = [523.25, 659.25, 783.99, 1046.5]; // C5 E5 G5 C6
    notes.forEach((freq, i) => note(c, { freq, at: t + i * 0.13, dur: 0.22, type: "triangle", volume: 0.14 }));
    for (const freq of [523.25, 659.25, 783.99, 1046.5]) note(c, { freq, at: t + 0.6, dur: 1.1, volume: 0.08 });
  },
  // a wrong answer: a short low descending buzz
  wrong: (c, t) => {
    note(c, { freq: 196, endFreq: 110, at: t, dur: 0.32, type: "triangle", volume: 0.22 });
    note(c, { freq: 98, endFreq: 82, at: t, dur: 0.32, type: "sine", volume: 0.14 });
  },
};

/** Plays a sound effect by name (right | teammate | fanfare | wrong), unless muted. */
export function play(name) {
  if (muted || !SOUNDS[name]) return;
  const c = audio();
  if (!c || c.state !== "running") return;
  try {
    SOUNDS[name](c, c.currentTime + 0.01);
  } catch {
    // a sound is a bonus: never let it break the game
  }
}

export const isMuted = () => muted;

export function setMuted(value) {
  muted = Boolean(value);
  try {
    localStorage.setItem(STORAGE, muted ? "off" : "on");
  } catch {
    /* private mode: kept for this tab only */
  }
}

const toggles = new Set(); // every sound button on the page, kept in sync

function syncToggle(btn) {
  const label = muted ? "Activer les sons" : "Couper les sons";
  btn.replaceChildren(muted ? "🔇" : "🔊");
  if (btn.dataset.labelled) {
    const span = btn.ownerDocument.createElement("span");
    span.textContent = muted ? "Sons coupés" : "Sons activés";
    btn.append(span);
  }
  btn.setAttribute("aria-label", label);
  btn.setAttribute("aria-pressed", String(!muted));
  btn.title = label;
}

/**
 * A 🔊/🔇 button styled like the theme toggle (round icon in the top bar,
 * `labelled` with words in the phone menu). Every button on the page
 * follows the same setting.
 * @param {{ labelled?: boolean, doc?: Document }} options
 */
export function soundToggle({ labelled = false, doc = globalThis.document } = {}) {
  const btn = doc.createElement("button");
  btn.type = "button";
  btn.className = `gd-theme gd-sound${labelled ? " gd-theme--labelled" : ""}`;
  if (labelled) btn.dataset.labelled = "1";
  btn.addEventListener("click", () => {
    setMuted(!muted);
    for (const t of toggles) if (!t.isConnected) toggles.delete(t);
    for (const t of toggles) syncToggle(t);
    if (!muted) play("teammate"); // a sample, so the player hears it is on
  });
  toggles.add(btn);
  syncToggle(btn);
  return btn;
}
