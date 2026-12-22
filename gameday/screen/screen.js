// GameDay public screen (« Pièces à conviction » charter), shared in Meet: phase, clock,
// board with progress, the latest event in the spotlight, the live feed and
// the host note. Keeps polling in a background tab (Meet may hide it) and
// never idles out. On a phone the top three stand on a podium.
import { pacedLoop } from "../../quiz/lib/pacing.js";
import { api } from "../lib/api.js";
import { GAMEDAY_DELAYS, clockText, createCountdown, everySecond } from "../lib/clock.js";
import { cupLogo, errorText, h, replace, setClock, teamPicto, tokenColor } from "../lib/dom.js";
import { fireworks, prefersReducedMotion } from "../lib/fireworks.js";
import { themeToggle } from "../lib/theme.js";

const g = new URLSearchParams(location.search).get("g") ?? "07";
const app = document.getElementById("app");
let game = null;
let data = null;
const countdown = createCountdown();
let lastRanks = new Map(); // teamId → rank at the previous change
let moves = new Map(); // teamId → "up" | "down"
const ui = {};
const BLOCK_TITLE = "Enquête : chaque équipe à son rythme";
const CAFE_ALT = "La façade du Café Licorne le soir : enseigne au néon, store rayé, vitrines éclairées sur la salle et, sur la porte à la licorne, la pancarte « Bientôt ouvert »";
const short = (label) => (label ?? "").split(" : ")[0];
const EVENT_STAMP = { validated: "Étape validée", chapter: "Challenge ouvert", finished: "Nova ramenée" };

function renderClock() {
  if (!data) return;
  const sec = countdown.seconds();
  setClock(ui.clock, clockText(data.state.status, sec) || "--:--");
  ui.clockBox.classList.toggle("gd-clock--low", sec !== null && sec <= 120);
}

/** How far a team is in the self-paced block: its chapter among the block's. */
function progressOf(teamId) {
  const block = game.phases.filter((p) => p.selfPaced);
  const at = block.findIndex((p) => p.id === data.chapters?.[teamId]);
  return at < 0 ? null : { share: (at + 1) / block.length, label: short(block[at].label) };
}

// `i` is the row's place in the board; ties share a rank, so the medal colour
// follows the rank and the podium (phones) the first three places.
function boardRow(r, i, colorOf) {
  const p = progressOf(r.teamId);
  const move = moves.get(r.teamId);
  return h(
    "li",
    { class: `gd-board__row${i < 3 ? " gd-board__row--top" : ""}${r.rank <= 3 ? ` gd-board__row--${r.rank}` : ""}`, style: `--team:${tokenColor(colorOf[r.teamId])}` },
    h("span", { class: "gd-board__rank" }, String(r.rank)),
    teamPicto(colorOf[r.teamId], { size: 22 }),
    h(
      "span",
      { class: "gd-board__team" },
      h("span", { class: "gd-board__name" }, r.name),
      p ? h("span", { class: "gd-board__progress" }, h("span", { class: "gd-bar-meter" }, h("i", { style: `width:${Math.round(p.share * 100)}%` })), h("span", { class: "gd-board__where" }, p.label)) : null,
    ),
    h(
      "span",
      { class: "gd-board__score" },
      String(r.score),
      move ? h("span", { class: `gd-move gd-move--${move}`, "aria-label": move === "up" ? "remonte" : "recule" }, move === "up" ? "▲" : "▼") : null,
    ),
  );
}

function podium(rows, colorOf) {
  if (rows.length < 2) return null;
  const top = [rows[1], rows[0], rows[2]].filter(Boolean);
  return h(
    "ol",
    { class: "gd-podium", "aria-label": "Podium" },
    top.map((r) =>
      h(
        "li",
        { class: `gd-podium__step${r === rows[0] ? " gd-podium__step--first" : ""} gd-podium__step--${Math.min(r.rank, 3)}` },
        h("span", { class: "gd-podium__medal" }, String(r.rank)),
        teamPicto(colorOf[r.teamId], { size: 18 }),
        h("span", { class: "gd-podium__name" }, r.name),
        h("span", { class: "gd-podium__score" }, String(r.score)),
      ),
    ),
  );
}

// ---------- podium ceremony: 3rd, 2nd, a drum roll, then the winners ----------

// When each part of the reveal shows, in ms from the start.
const REVEAL = Object.freeze({ third: 1500, second: 4500, suspense: 7500, winner: 10_500 });
const WINNER_SHOW_MS = 14_000; // the big show, then a quieter ambient sky
let cer = null; // { id, sig, root, timers, show }

const playedKey = (id) => `aic-gameday-ceremony-${g}-${id}`;
function wasPlayed(id) {
  try {
    return sessionStorage.getItem(playedKey(id)) === "1";
  } catch {
    return false;
  }
}
function markPlayed(id) {
  try {
    sessionStorage.setItem(playedKey(id), "1");
  } catch {
    /* storage blocked: a reload plays it again */
  }
}

function teardownCeremony() {
  document.body.classList.remove("gd-has-cer");
  if (!cer) return;
  for (const t of cer.timers) clearTimeout(t);
  cer.show?.stop();
  cer.root.remove();
  cer = null;
}

/** « A », « A et B », « A, B et C » */
const frenchList = (items) => (items.length < 2 ? (items[0] ?? "") : `${items.slice(0, -1).join(", ")} et ${items.at(-1)}`);

/** « 1re équipe à ramener Nova », « 2e équipe… » */
const arrival = (n) => `🏁 ${n === 1 ? "1re" : `${n}e`} équipe à ramener Nova`;

function ceremonyTeam(p, colorOf) {
  return h(
    "li",
    { class: "gd-cer__team", style: `--team:${tokenColor(colorOf[p.teamId])}` },
    teamPicto(colorOf[p.teamId], { size: p.rank === 1 ? 64 : 44 }),
    h("span", { class: "gd-cer__name" }, p.name),
    h("span", { class: "gd-cer__score" }, `${p.score} pts`),
    p.players.length ? h("span", { class: "gd-cer__players" }, p.players.join(" · ")) : null,
    p.finished ? h("span", { class: "gd-cer__arrival" }, arrival(p.finished)) : null,
  );
}

/**
 * Builds the ceremony overlay. The podium reads 2nd | 1st | 3rd (only the
 * places that exist: two teams make two steps, a tie for first one step);
 * tied teams share their step. `revealed` shows it all at once (replay off,
 * a reload, reduced motion).
 */
function buildCeremony(c, colorOf, revealed) {
  // tied teams: the first to bring Nova back comes first
  const group = (rank) => c.podium.filter((p) => p.rank === rank).sort((x, y) => (x.finished ?? Infinity) - (y.finished ?? Infinity));
  const steps = [2, 1, 3].filter((rank) => group(rank).length);
  const winners = group(1);
  const stage = {};
  const podium = h(
    "ol",
    { class: "gd-cer__podium", style: `--steps:${steps.length}`, "aria-label": "Podium" },
    steps.map((rank) => {
      const el = h(
        "li",
        // --n: tied teams share the step, which widens with them
        { class: `gd-cer__step gd-cer__step--${rank}${revealed ? "" : " gd-cer__step--hidden"}`, style: `--n:${group(rank).length}` },
        h("ol", { class: "gd-cer__teams" }, group(rank).map((p) => ceremonyTeam(p, colorOf))),
        h("div", { class: "gd-cer__plinth" }, h("span", { class: "gd-cer__medal" }, rank === 1 ? "1er" : `${rank}e`)),
      );
      stage[rank] = el;
      return el;
    }),
  );
  const suspense = h("p", { class: "gd-cer__suspense", "aria-live": "polite" });
  const others = c.others.length
    ? h(
        "ol",
        { class: `gd-cer__others${revealed ? "" : " gd-cer__step--hidden"}`, "aria-label": "Suite du classement" },
        c.others.map((r) => h("li", {}, h("span", { class: "gd-cer__others-rank" }, `${r.rank}e`), teamPicto(colorOf[r.teamId], { size: 20 }), h("span", {}, r.name), h("span", { class: "gd-cer__others-score" }, `${r.score} pts`))),
      )
    : null;
  const plural = winners.length > 1;
  const names = frenchList(winners.map((w) => w.name));
  const drum = plural ? "Et les équipes gagnantes sont…" : "Et l’équipe gagnante est…";
  const title = `${plural ? "Les équipes gagnantes" : "L’équipe gagnante"}\u00a0: ${names}`;
  const root = h(
    "section",
    {
      class: `gd-cer${revealed ? " gd-cer--won" : ""}`,
      "aria-label": "Podium du GameDay",
      style: `--team:${tokenColor(colorOf[winners[0]?.teamId])}`,
    },
    h("canvas", { class: "gd-cer__sky", "aria-hidden": "true" }),
    h("div", { class: "gd-cer__spot", "aria-hidden": "true" }),
    h(
      "div",
      { class: "gd-cer__inner" },
      h(
        "header",
        { class: "gd-cer__head" },
        cupLogo({ size: 56 }),
        h("div", {}, h("p", { class: "gd-kicker" }, `AI Coffee · ${game.title} · Podium`), h("h2", { class: "gd-cer__title" }, "Nova est de retour au Café Licorne")),
        h("figure", { class: "gd-cer__lulu" }, h("img", { src: "../media/lulu.svg", alt: "", width: 200, height: 200 }), h("figcaption", { class: "gd-hand" }, "Bravo à toutes les équipes\u00a0!")),
      ),
      suspense,
      podium,
      others,
    ),
  );
  return { root, stage, suspense, others, title, drum };
}

function startShow(root, durationMs) {
  const colors = ["var(--team)", "var(--gd-c-accent)", "var(--gd-agent)", "var(--gd-lav)", "var(--gd-ok)"];
  return fireworks(root.querySelector(".gd-cer__sky"), { colors, durationMs, ambient: true });
}

function renderCeremony(colorOf) {
  const c = data.ceremony;
  if (!c) return teardownCeremony();
  const sig = JSON.stringify(c);
  if (cer?.id === c.id && cer.sig === sig) return;
  // same ceremony, new data (a late rename): redraw it revealed, no replay
  const replay = cer?.id !== c.id && !wasPlayed(c.id) && !prefersReducedMotion();
  const keepShow = cer?.id === c.id ? cer.show : null;
  if (keepShow) cer.show = null; // carried over to the redrawn overlay below
  teardownCeremony();
  const built = buildCeremony(c, colorOf, !replay);
  document.body.append(built.root);
  document.body.classList.add("gd-has-cer");
  cer = { id: c.id, sig, root: built.root, timers: [], show: keepShow };
  markPlayed(c.id);
  if (!replay) {
    built.suspense.textContent = built.title;
    if (!cer.show && !prefersReducedMotion()) cer.show = startShow(built.root, 0);
    return;
  }
  const reveal = (el) => el?.classList.remove("gd-cer__step--hidden");
  const at = (ms, fn) => cer.timers.push(setTimeout(fn, ms));
  // the lower places, in order: with no 3rd place, the 2nd shows first
  const lower = [3, 2].filter((rank) => built.stage[rank]);
  lower.forEach((rank, i) =>
    at(i === 0 ? REVEAL.third : REVEAL.second, () => {
      built.suspense.textContent = `${rank}e place`;
      reveal(built.stage[rank]);
    }),
  );
  at(REVEAL.suspense, () => {
    built.suspense.textContent = built.drum;
    built.root.classList.add("gd-cer--drum");
  });
  at(REVEAL.winner, () => {
    built.suspense.textContent = built.title;
    built.root.classList.remove("gd-cer--drum");
    built.root.classList.add("gd-cer--won");
    reveal(built.stage[1]);
    reveal(built.others);
    cer.show = startShow(built.root, WINNER_SHOW_MS);
  });
}

function render() {
  const st = data.state;
  const colorOf = Object.fromEntries(game.teams.map((t) => [t.id, t.color]));
  const phase = game.phases.find((p) => p.id === st.phase);
  // a self-paced block has no common phase: each team is on its own chapter
  ui.phase.textContent = !st.phase ? "La partie va commencer" : phase?.selfPaced ? BLOCK_TITLE : (phase?.label ?? "");
  ui.note.textContent = st.hostNote ?? "";
  ui.note.hidden = !st.hostNote;
  renderClock();
  renderCeremony(colorOf);

  // before the « Prise en main »: no empty board, the café front fills the screen
  const before = st.status === "lobby" || !st.phase || st.phase === game.phases[0]?.id;
  app.classList.toggle("gd-screen--lobby", before);
  if (before) {
    const n = data.board.length;
    ui.heroCount.textContent = n ? `${n} équipe${n > 1 ? "s" : ""} à table` : "";
    return;
  }

  // rank moves since the last change of the board
  const ranks = new Map(data.board.map((r) => [r.teamId, r.rank]));
  if ([...ranks].some(([id, r]) => lastRanks.has(id) && lastRanks.get(id) !== r)) {
    moves = new Map([...ranks].filter(([id, r]) => lastRanks.has(id) && lastRanks.get(id) !== r).map(([id, r]) => [id, r < lastRanks.get(id) ? "up" : "down"]));
  }
  lastRanks = ranks;
  replace(
    ui.board,
    h("h2", { class: "gd-screen__h2" }, "Classement"),
    st.frozen ? h("p", { class: "gd-frozen" }, "Classement gelé jusqu’au podium") : null,
    podium(data.board, colorOf),
    data.board.length
      ? h("ol", { class: "gd-board" }, data.board.map((r, i) => boardRow(r, i, colorOf)))
      : h("p", { class: "gd-small" }, "Les équipes apparaîtront ici."),
  );

  const events = [...data.events].reverse();
  const [latest] = events;
  replace(
    ui.feed,
    // same title, same place as « Classement »: the two columns start level
    h("h2", { class: "gd-screen__h2" }, "En direct du café"),
    latest
      ? h(
          "article",
          { class: "gd-spot", "aria-live": "polite" },
          h("span", { class: "gd-stamp gd-stamp--ok" }, EVENT_STAMP[latest.type] ?? "Nouveau"),
          teamPicto(colorOf[latest.teamId], { size: 28 }),
          h("p", { class: "gd-spot__text" }, latest.text),
        )
      : null,
    h(
      "section",
      { class: "gd-live", "aria-label": "Dernières validations" },
      events.length
        ? h("ol", { class: "gd-live__list" }, events.slice(0, 8).map((e) => h("li", { class: `gd-live__item gd-live__item--${e.type}` }, h("span", {}, e.text))))
        : h("p", { class: "gd-small" }, "Les validations s’afficheront ici."),
    ),
  );
}

async function tick() {
  const sentAt = Date.now();
  data = await api.screenState(g);
  countdown.sync(data.state, sentAt);
  // teams can be created during the session: refresh their colours
  if (data.board.some((r) => !game.teams.some((t) => t.id === r.teamId))) game = await api.game(g);
  render();
}

async function boot() {
  document.body.append(themeToggle({ floating: true }));
  try {
    game = await api.game(g);
  } catch (err) {
    replace(app, h("p", { class: "gd-lead" }, errorText(err)));
    return;
  }
  Object.assign(ui, {
    phase: h("p", { class: "gd-screen__phase" }),
    clock: h("span", { class: "gd-screen__time" }),
    note: h("p", { class: "gd-postit gd-screen__note", hidden: true }),
    board: h("section", { class: "gd-screen__board", "aria-label": "Classement" }),
    feed: h("section", { class: "gd-screen__feed", "aria-label": "En direct" }),
    heroCount: h("p", { class: "gd-hero__count" }),
  });
  ui.hero = h(
    "figure",
    { class: "gd-hero" },
    h("img", { class: "gd-hero__img", src: "../media/cafe-facade.svg", alt: CAFE_ALT, width: 960, height: 560 }),
    h("figcaption", {}, h("p", { class: "gd-hand gd-hero__caption" }, "Le café ouvre bientôt… Nova, elle, n’est toujours pas rentrée."), ui.heroCount),
  );
  ui.clockBox = h("div", { class: "gd-screen__clock", "aria-label": "Temps restant" }, ui.phase, ui.clock);
  replace(
    app,
    h(
      "header",
      { class: "gd-screen__head" },
      h("div", { class: "gd-screen__brand" }, cupLogo({ size: 56 }), h("div", {}, h("h1", { class: "gd-screen__title" }, game.title), h("p", { class: "gd-hand" }, "Enquête au Café Licorne"))),
      ui.clockBox,
      h("p", { class: "gd-kicker gd-screen__kicker" }, "AI Coffee · GameDay"),
    ),
    ui.hero,
    ui.board,
    h("div", { class: "gd-screen__side" }, ui.feed, ui.note, h("figure", { class: "gd-screen__lulu" }, h("img", { src: "../media/lulu.svg", alt: "", width: 200, height: 200 }), h("figcaption", { class: "gd-hand" }, "Qui ramènera Nova ?"))),
  );
  pacedLoop({
    role: "screen",
    table: GAMEDAY_DELAYS,
    idleLimitMs: Infinity,
    pauseWhenHidden: false,
    tick,
    status: () => data?.state.status ?? "lobby",
    signature: () => JSON.stringify(data),
  });
  everySecond(countdown, renderClock);
}

boot();
