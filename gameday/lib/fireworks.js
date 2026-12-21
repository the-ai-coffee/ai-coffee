// Fireworks on a transparent <canvas>, for the team that brings Nova back and
// for the podium ceremony. No library: rockets rise, burst into sparks that
// fall with gravity and drag, and old frames fade out with `destination-out`,
// so the page shows through in both themes. In the dark theme sparks add up
// (`lighter`) and glow; in the light theme they are painted over the cream
// background with darker, saturated colours, which stay readable.
//
// Time is game time: each frame advances it by at most 50 ms, so a hidden tab
// (no animation frames) pauses the show instead of firing it all at once.
// With prefers-reduced-motion nothing is drawn: callers show a still card.

const GRAVITY = 140; // px/s² at 1× scale
const DRAG = 0.985; // velocity kept per 1/60 s
const MAX_SPARKS = 1800;
const MAX_DT = 0.05;

const REDUCE_QUERY = "(prefers-reduced-motion: reduce)";

/** True when the visitor asked for less motion (or the browser cannot tell). */
export function prefersReducedMotion() {
  try {
    return globalThis.matchMedia?.(REDUCE_QUERY).matches ?? false;
  } catch {
    return false;
  }
}

/**
 * Resolves CSS colours (custom properties included) to rgb strings the canvas
 * understands, against `el`. Unresolvable entries are dropped.
 */
export function resolveColors(el, colors) {
  const probe = el.ownerDocument.createElement("span");
  probe.style.display = "none";
  el.append(probe);
  const out = [];
  for (const c of colors) {
    probe.style.color = "";
    probe.style.color = c;
    const value = probe.style.color ? getComputedStyle(probe).color : "";
    if (value) out.push(value);
  }
  probe.remove();
  return out;
}

/**
 * The launch plan of a show of `durationMs`: an opening salvo, waves that
 * grow denser, then a finale in the last 3.5 s. Returns [{ at (s), x (0..1), kind }], sorted.
 * Exported for tests; `rng` makes it deterministic.
 */
export function showPlan(durationMs, rng = Math.random) {
  const total = Math.max(4, durationMs / 1000);
  const finaleAt = total - 3.5;
  // an opening salvo, so the sky lights up the moment the show starts
  const plan = [0.1, 0.35, 0.6, 0.85].map((at, i) => ({ at, x: [0.3, 0.7, 0.5, 0.18 + rng() * 0.64][i], kind: i === 2 ? "ring" : pickKind(rng) }));
  let t = 1.6;
  while (t < finaleAt) {
    const progress = t / finaleAt;
    const salvo = progress > 0.6 && rng() < 0.45 ? 2 : 1;
    for (let i = 0; i < salvo; i++) plan.push({ at: t + i * 0.12, x: 0.15 + rng() * 0.7, kind: pickKind(rng) });
    t += 0.95 - progress * 0.45 + rng() * 0.25; // ~1 s apart at first, ~0.5 s near the end
  }
  for (let i = 0; i < 16; i++) plan.push({ at: finaleAt + i * 0.17 + rng() * 0.08, x: 0.1 + rng() * 0.8, kind: i % 4 === 3 ? "ring" : pickKind(rng) });
  return plan.sort((a, b) => a.at - b.at);
}

function pickKind(rng) {
  const r = rng();
  return r < 0.5 ? "peony" : r < 0.75 ? "ring" : "willow";
}

/**
 * Starts a show on `canvas` (sized to its CSS box). Options:
 * - colors: CSS colours, team colour first (it is used most);
 * - durationMs: length of the planned show (default 20 s);
 * - ambient: after the plan (or with no plan, durationMs 0), keep firing a
 *   rocket every ~1.4 s until stop();
 * - theme: "dark" | "light" (default: read from <html data-theme>).
 * Returns { stop(), finished } where finished resolves when the sky is empty.
 * With reduced motion it draws nothing and resolves at once.
 */
export function fireworks(canvas, { colors = [], durationMs = 20_000, ambient = false, theme, rng = Math.random } = {}) {
  const noop = { stop() {}, finished: Promise.resolve() };
  const ctx = canvas.getContext?.("2d");
  if (!ctx || prefersReducedMotion()) return noop;

  const doc = canvas.ownerDocument;
  const win = doc.defaultView;
  const palette = resolveColors(canvas.parentElement ?? doc.body, colors);
  if (!palette.length) palette.push("rgb(233, 166, 76)");
  const isLight = () => (theme ?? doc.documentElement.dataset.theme) === "light";

  const plan = durationMs > 0 ? showPlan(durationMs, rng) : [];
  const rockets = [];
  const sparks = [];
  let time = 0;
  let next = 0; // index in plan
  let ambientAt = plan.length ? Infinity : 0.3;
  let last = null;
  let raf = 0;
  let stopped = false;
  let scale = 1;
  let resolveFinished;
  const finished = new Promise((r) => (resolveFinished = r));

  function resize() {
    const dpr = Math.min(win.devicePixelRatio || 1, 2);
    const w = Math.max(1, Math.round(canvas.clientWidth * dpr));
    const h = Math.max(1, Math.round(canvas.clientHeight * dpr));
    if (canvas.width !== w || canvas.height !== h) {
      canvas.width = w;
      canvas.height = h;
    }
    // sizes are authored for a ~1000 px tall sky
    scale = Math.max(0.6, Math.min(2.2, h / 900));
  }

  const color = () => (rng() < 0.45 ? palette[0] : palette[Math.floor(rng() * palette.length)]);

  function launch(x, kind) {
    const W = canvas.width;
    const H = canvas.height;
    const apex = H * (0.18 + rng() * 0.3);
    // initial speed to reach the apex under gravity: v = sqrt(2 g d)
    const vy = -Math.sqrt(2 * GRAVITY * scale * (H - apex));
    rockets.push({ x: x * W, y: H + 4, vx: (rng() - 0.5) * 40 * scale, vy, kind, color: color() });
  }

  function burst(r) {
    const n = Math.min(r.kind === "ring" ? 80 : r.kind === "willow" ? 100 : 130, MAX_SPARKS - sparks.length);
    const speed = (r.kind === "willow" ? 190 : 300) * scale * (0.85 + rng() * 0.3);
    const second = rng() < 0.35 ? color() : r.color;
    for (let i = 0; i < n; i++) {
      const a = (i / n) * Math.PI * 2 + rng() * 0.08;
      const v = r.kind === "ring" ? speed : speed * Math.sqrt(rng());
      sparks.push({
        x: r.x,
        y: r.y,
        vx: Math.cos(a) * v + r.vx * 0.3,
        vy: Math.sin(a) * v,
        life: 0,
        ttl: (r.kind === "willow" ? 2.6 : 1.6) * (0.75 + rng() * 0.5),
        color: i % 3 === 0 ? second : r.color,
        size: (r.kind === "willow" ? 2.4 : 3) * scale,
        heavy: r.kind === "willow",
      });
    }
  }

  function step(dt) {
    const k = DRAG ** (dt * 60);
    const g = GRAVITY * scale * dt;
    for (let i = rockets.length - 1; i >= 0; i--) {
      const r = rockets[i];
      r.vy += g;
      r.x += r.vx * dt;
      r.y += r.vy * dt;
      if (r.vy >= -20 * scale) {
        rockets.splice(i, 1);
        burst(r);
      }
    }
    for (let i = sparks.length - 1; i >= 0; i--) {
      const s = sparks[i];
      s.life += dt;
      if (s.life >= s.ttl) {
        sparks.splice(i, 1);
        continue;
      }
      s.vx *= s.heavy ? k * k : k;
      s.vy = s.vy * (s.heavy ? k * k : k) + g * (s.heavy ? 0.6 : 1);
      s.x += s.vx * dt;
      s.y += s.vy * dt;
    }
  }

  function draw() {
    const light = isLight();
    // fade the previous frame: the trails
    ctx.globalCompositeOperation = "destination-out";
    ctx.fillStyle = `rgba(0, 0, 0, ${light ? 0.24 : 0.16})`;
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.globalCompositeOperation = light ? "source-over" : "lighter";
    for (const r of rockets) {
      ctx.globalAlpha = 1;
      ctx.fillStyle = r.color;
      ctx.beginPath();
      ctx.arc(r.x, r.y, 2.4 * scale, 0, Math.PI * 2);
      ctx.fill();
    }
    for (const s of sparks) {
      const left = 1 - s.life / s.ttl;
      const alpha = Math.max(0, Math.min(1, left * 1.4));
      const radius = s.size * (0.5 + left * 0.5);
      ctx.fillStyle = s.color;
      // a soft halo first (cheaper than shadowBlur), then the bright core
      ctx.globalAlpha = alpha * (light ? 0.18 : 0.22);
      ctx.beginPath();
      ctx.arc(s.x, s.y, radius * 2.6, 0, Math.PI * 2);
      ctx.fill();
      ctx.globalAlpha = alpha;
      ctx.beginPath();
      ctx.arc(s.x, s.y, radius, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.globalAlpha = 1;
    ctx.globalCompositeOperation = "source-over";
  }

  function frame(ts) {
    if (stopped) return;
    const dt = last === null ? 0 : Math.min(MAX_DT, (ts - last) / 1000);
    last = ts;
    time += dt;
    resize();
    while (next < plan.length && plan[next].at <= time) {
      launch(plan[next].x, plan[next].kind);
      next += 1;
    }
    if (ambient && next >= plan.length) {
      if (ambientAt === Infinity) ambientAt = time + 1.2;
      if (time >= ambientAt) {
        launch(0.12 + rng() * 0.76, pickKind(rng));
        ambientAt = time + 1.1 + rng() * 0.8;
      }
    }
    step(dt);
    draw();
    if (!ambient && next >= plan.length && !rockets.length && !sparks.length) return end();
    raf = win.requestAnimationFrame(frame);
  }

  function end() {
    stopped = true;
    win.cancelAnimationFrame(raf);
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    media?.removeEventListener?.("change", onMotion);
    resolveFinished();
  }

  // the visitor turns reduced motion on mid-show: stop at once
  const media = win.matchMedia?.(REDUCE_QUERY);
  const onMotion = (e) => e.matches && end();
  media?.addEventListener?.("change", onMotion);

  raf = win.requestAnimationFrame(frame);
  return {
    stop() {
      if (!stopped) end();
    },
    finished,
  };
}
