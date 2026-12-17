// Illustrated agent portraits (Café Licorne charter). Each agent is drawn from
// one shared 64×64 SVG template and a small palette; the markup is built only
// from the constants below (never from player or LLM text), then parsed as SVG.

const BASE = Object.freeze({ human: 1, mystery: 0, bun: 0, cap: 0, curly: 0, short: 0, part: 0, hood: 0, phones: 0, glasses: 0, tie: 0, pin: 0, acc: "#D99A45" });

const PALETTES = Object.freeze({
  lea: { bg: "#E9A64C", skin: "#E8B48C", hair: "#5A2E1A", shirt: "#F1DFC1", bun: 1, pin: 1, acc: "#D56B5E" },
  marc: { bg: "#3F6E5B", skin: "#8D5B3C", hair: "#22303A", shirt: "#22303A", cap: 1 },
  sam: { bg: "#D9C26A", skin: "#C98E63", hair: "#2A1D16", shirt: "#55BFC0", curly: 1, phones: 1, acc: "#D56B5E" },
  okafor: { bg: "#6B4A3A", skin: "#6E4128", hair: "#1C1310", shirt: "#30231D", short: 1, glasses: 1, tie: 1, acc: "#D99A45" },
  paul: { bg: "#7FA7C9", skin: "#EAC2A0", hair: "#8A6A4A", shirt: "#F1DFC1", part: 1, glasses: 1 },
  robusta: { bg: "#4A3560", skin: "#D9A27A", hair: "#9B79B8", shirt: "#2E2140", hood: 1 },
  nova: { bg: "#1E4D50", skin: "#BFE7E6", hair: "#55BFC0", shirt: "#55BFC0", short: 1, pin: 1, acc: "#F1DFC1" },
  mystery: { bg: "#2B2035", human: 0, mystery: 1 },
  // an agent added to the content later, before it gets its own drawing
  other: { bg: "#5A4232", skin: "#D9A27A", hair: "#2A1D16", shirt: "#D99A45", short: 1 },
});

/** Ids that have a drawing of their own. */
export const PORTRAIT_IDS = Object.freeze(Object.keys(PALETTES).filter((k) => k !== "other"));

const HEX = /^#[0-9A-Fa-f]{6}$/;

function markup(p) {
  // every value interpolated below is a number or a #RRGGBB constant
  for (const v of Object.values(p)) if (typeof v === "string" && !HEX.test(v)) throw new Error("portrait palette must hold hex colours");
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64" aria-hidden="true" focusable="false">
<rect width="64" height="64" fill="${p.bg}"/>
<circle cx="50" cy="12" r="18" fill="#ffffff" opacity="0.08"/>
<g opacity="${p.human}">
<path d="M8 66c2-13 11-19 24-19s22 6 24 19z" fill="${p.shirt}"/>
<path d="M27 40h10v9a5 5 0 0 1-10 0z" fill="${p.skin}"/>
<circle cx="32" cy="30" r="12.5" fill="${p.skin}"/>
<g fill="${p.hair}">
<g opacity="${p.bun}"><circle cx="32" cy="12.5" r="5.5"/><path d="M19.5 30c-1-10 5-15.5 12.5-15.5S45.5 20 44.5 30c-3-6-7.5-8-12.5-8s-9.5 2-12.5 8z"/></g>
<g opacity="${p.cap}"><path d="M19 26c1-8 6-12.5 13-12.5S44 18 45 26z"/><rect x="16" y="24" width="32" height="3.4" rx="1.7"/><rect x="29" y="16.5" width="6" height="4" rx="1" fill="#F1DFC1"/></g>
<g opacity="${p.curly}"><circle cx="23" cy="22" r="5"/><circle cx="29" cy="18" r="5.5"/><circle cx="36" cy="18" r="5.5"/><circle cx="42" cy="22.5" r="5"/></g>
<g opacity="${p.short}"><path d="M19.5 28c0-9 5.5-13.5 12.5-13.5S44.5 19 44.5 28c-2-4-4-6-6-6.5-4 2.5-12 2.5-15 0-2 1-3 3-4 6.5z"/></g>
<g opacity="${p.part}"><path d="M19.5 29c-.5-9 5-14.5 13-14.5 6 0 11.5 4 12 12-5-1-9-4-11-8-2 5-7 9-14 10.5z"/></g>
<g opacity="${p.hood}"><path d="M15 44c-2-20 6-32 17-32s19 12 17 32c-3-6-6-9-6-14 0-7-5-11-11-11s-11 4-11 11c0 5-3 8-6 14z"/></g>
</g>
<g opacity="${p.phones}"><path d="M18.5 31a13.5 13.5 0 0 1 27 0" fill="none" stroke="#2A1D16" stroke-width="2.4"/><rect x="15.5" y="28" width="6" height="9" rx="3" fill="${p.acc}"/><rect x="42.5" y="28" width="6" height="9" rx="3" fill="${p.acc}"/></g>
<g opacity="${p.glasses}" fill="none" stroke="#2A1D16" stroke-width="1.6"><circle cx="27" cy="31" r="3.6"/><circle cx="37" cy="31" r="3.6"/><path d="M30.6 31h2.8"/></g>
<circle cx="27.3" cy="31" r="1.4" fill="#2A1D16"/><circle cx="36.7" cy="31" r="1.4" fill="#2A1D16"/>
<path d="M28.5 36.2c2 1.6 5 1.6 7 0" fill="none" stroke="#2A1D16" stroke-width="1.4" stroke-linecap="round"/>
<g opacity="${p.tie}"><path d="M30.5 48h3l1.2 9-2.7 3-2.7-3z" fill="${p.acc}"/></g>
<g opacity="${p.pin}"><circle cx="22" cy="54" r="2.6" fill="${p.acc}"/></g>
</g>
<g opacity="${p.mystery}">
<path d="M8 66c2-13 11-19 24-19s22 6 24 19z" fill="#0E0B0A"/>
<circle cx="32" cy="30" r="13" fill="#0E0B0A"/>
<rect x="25.5" y="31" width="13" height="10" rx="2" fill="#9B79B8"/>
<path d="M28 31v-3a4 4 0 0 1 8 0v3" fill="none" stroke="#9B79B8" stroke-width="2.2"/>
<circle cx="32" cy="35.5" r="1.6" fill="#0E0B0A"/>
</g>
</svg>`;
}

const cache = new Map(); // id → parsed <svg>, cloned for each use

/**
 * A portrait as an inline <svg> wrapped in a round frame.
 * `id` is an agent id; "mystery" draws the locked silhouette.
 * `size` is in CSS pixels; the frame carries class gd-portrait.
 */
export function portrait(id, { size = 40, doc = document, className = "" } = {}) {
  const key = Object.hasOwn(PALETTES, id) ? id : "other";
  if (!cache.has(key)) {
    const parsed = new DOMParser().parseFromString(markup({ ...BASE, ...PALETTES[key] }), "image/svg+xml").documentElement;
    cache.set(key, parsed);
  }
  const frame = doc.createElement("span");
  frame.className = `gd-portrait${key === "mystery" ? " gd-portrait--mystery" : ""}${className ? ` ${className}` : ""}`;
  frame.style.setProperty("--size", `${size}px`);
  frame.setAttribute("aria-hidden", "true");
  frame.append(doc.importNode(cache.get(key), true));
  return frame;
}
