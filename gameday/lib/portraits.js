// Agent portraits, faceted like identity photos (investigation charter). Each agent is drawn from
// one shared 64×64 SVG template and a small palette; the markup is built only
// from the constants below (never from player or LLM text), then parsed as SVG.

const BASE = Object.freeze({ human: 1, mystery: 0, bun: 0, cap: 0, curly: 0, short: 0, part: 0, hood: 0, phones: 0, glasses: 0, tie: 0, pin: 0, acc: "#D0621E" });

const PALETTES = Object.freeze({
  lea: { bg: "#8A5A3C", skin: "#E3B08A", hair: "#3A2018", shirt: "#D8DEDB", bun: 1, pin: 1, acc: "#E5533D" },
  marc: { bg: "#3C5F58", skin: "#8D5B3C", hair: "#1B262B", shirt: "#22323A", cap: 1 },
  sam: { bg: "#7D7440", skin: "#C98E63", hair: "#1F1815", shirt: "#4C7F8C", curly: 1, phones: 1, acc: "#E5533D" },
  okafor: { bg: "#57636A", skin: "#6E4128", hair: "#120E0D", shirt: "#1D262A", short: 1, glasses: 1, tie: 1, acc: "#D0621E" },
  paul: { bg: "#4A678A", skin: "#E6BE9C", hair: "#75604A", shirt: "#C9D2D6", part: 1, glasses: 1 },
  robusta: { bg: "#5B4668", skin: "#C08E6C", hair: "#2B2035", shirt: "#1C1524", hood: 1 },
  nova: { bg: "#17365F", skin: "#B7D2FA", hair: "#5E97EA", shirt: "#5E97EA", short: 1, pin: 1, acc: "#F2F5F4" },
  mystery: { bg: "#2C393E", human: 0, mystery: 1 },
  // an agent added to the content later, before it gets its own drawing
  other: { bg: "#4E5C61", skin: "#D0A080", hair: "#1F1815", shirt: "#B9C4C4", short: 1 },
});

/** Ids that have a drawing of their own. */
export const PORTRAIT_IDS = Object.freeze(Object.keys(PALETTES).filter((k) => k !== "other"));

const HEX = /^#[0-9A-Fa-f]{6}$/;

function markup(p) {
  // every value interpolated below is a number or a #RRGGBB constant
  for (const v of Object.values(p)) if (typeof v === "string" && !HEX.test(v)) throw new Error("portrait palette must hold hex colours");
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64" aria-hidden="true" focusable="false">
<rect width="64" height="64" fill="${p.bg}"/>
<path d="M0 12h64M0 24h64M0 36h64M0 48h64" stroke="#ffffff" stroke-opacity="0.13"/>
<g opacity="${p.human}">
<path d="M4 64 9 53 25 47h14l16 6 5 11z" fill="${p.shirt}"/>
<path d="M32 47h7l16 6 5 11H32z" fill="#000000" opacity="0.2"/>
<path d="M26 38h12v10l-6 5-6-5z" fill="${p.skin}"/>
<path d="M26 42l6 4 6-4v6l-6 5-6-5z" fill="#000000" opacity="0.28"/>
<path d="M20.5 19h23v15l-5 9h-13l-5-9z" fill="${p.skin}"/>
<path d="M32 19h11.5v15l-5 9H32z" fill="#000000" opacity="0.16"/>
<g fill="${p.hair}">
<g opacity="${p.bun}"><path d="M27 4h10v8H27z"/><path d="M18 34V18l6-7h16l6 7v16h-3V23H28l-7 5v6z"/></g>
<g opacity="${p.cap}"><path d="M19 22v-7l5-5h16l5 5v7z"/><path d="M15 21h32v4H15z"/><path d="M29 14h6v4h-6z" fill="#E6ECEA"/></g>
<g opacity="${p.curly}"><path d="M16 29V17h4v-5h5V8h14v4h5v5h4v12h-4v-7H20v7z"/></g>
<g opacity="${p.short}"><path d="M19 27V15l5-5h16l5 5v12h-2l-2-7H23l-2 7z"/></g>
<g opacity="${p.part}"><path d="M19 28V15l5-5h17l4 6v12h-2l-2-7-11-4-9 6v5z"/></g>
<g opacity="${p.hood}"><path d="M12 50V20L23 6h18l11 14v30l-8-5V24l-5-7H25l-5 7v21z"/></g>
</g>
<path d="M20.5 19h23v14h-23z" fill="#000000" opacity="${p.hood ? 0.5 : 0}"/>
<path d="M25.6 30h3.6M34.8 30h3.6" stroke="${p.hood ? "#E79E6B" : "#11181A"}" stroke-width="3.4"/>
<path d="M29 38h6" stroke="#11181A" stroke-width="1.5"/>
<g opacity="${p.phones}"><path d="M18 30V13l5-6h18l5 6v17" fill="none" stroke="#11181A" stroke-width="2.6"/><path d="M14 26h6v11h-6zM44 26h6v11h-6z" fill="${p.acc}"/></g>
<g opacity="${p.glasses}"><path d="M23 26.5h8v7h-8zM33 26.5h8v7h-8zM31 29h2" fill="#ffffff" fill-opacity="0.18" stroke="#11181A" stroke-width="1.6"/></g>
<g opacity="${p.tie}"><path d="M30 51h4l2 10-4 3-4-3z" fill="${p.acc}"/></g>
<g opacity="${p.pin}"><path d="M15 54h7v5h-7z" fill="${p.acc}"/></g>
</g>
<g opacity="${p.mystery}">
<path d="M4 64 9 53 25 47v-4l-5-9V15l5-6h14l5 6v19l-5 9v4l16 6 5 11z" fill="#0B1012"/>
<path d="M27 22h10v7l-3 2v3h-4v-5l3-2v-2h-6zM30 36h4v4h-4z" fill="#E79E6B"/>
</g>
</svg>`;
}

const cache = new Map(); // id → parsed <svg>, cloned for each use

/**
 * A portrait as an inline <svg> wrapped in a square frame.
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
