// GameDay public screen (Café Licorne charter), shared in Meet: phase, clock,
// board with progress, the latest event in the spotlight, the live feed and
// the host note. Keeps polling in a background tab (Meet may hide it) and
// never idles out. On a phone the top three stand on a podium.
import { pacedLoop } from "../../quiz/lib/pacing.js";
import { api } from "../lib/api.js";
import { GAMEDAY_DELAYS, clockText } from "../lib/clock.js";
import { cupLogo, errorText, h, replace, teamPicto, tokenColor } from "../lib/dom.js";
import { themeToggle } from "../lib/theme.js";

const g = new URLSearchParams(location.search).get("g") ?? "07";
const app = document.getElementById("app");
let game = null;
let data = null;
let polledAt = 0;
let lastRanks = new Map(); // teamId → rank at the previous change
let moves = new Map(); // teamId → "up" | "down"
const ui = {};
const BLOCK_TITLE = "Enquête : chaque équipe à son rythme";
const CAFE_ALT = "La devanture du Café Licorne la nuit : enseigne, store rayé, vitrine éclairée et un avis de recherche « Nova ?! »";
const short = (label) => (label ?? "").split(" : ")[0];
const timeOf = (iso) => new Date(iso).toLocaleTimeString("fr-FR", { hour: "2-digit", minute: "2-digit" });
const EVENT_STAMP = { validated: "Étape validée", chapter: "Challenge ouvert" };

function remaining() {
  const st = data.state;
  if (st.remainingSec === null) return null;
  return st.status === "running" ? Math.max(0, st.remainingSec - (Date.now() - polledAt) / 1000) : st.remainingSec;
}

function renderClock() {
  if (!data) return;
  const sec = remaining();
  ui.clock.textContent = clockText(data.state.status, sec) || "--:--";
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

function render() {
  const st = data.state;
  const colorOf = Object.fromEntries(game.teams.map((t) => [t.id, t.color]));
  const phase = game.phases.find((p) => p.id === st.phase);
  // a self-paced block has no common phase: each team is on its own chapter
  ui.phase.textContent = !st.phase ? "La partie va commencer" : phase?.selfPaced ? BLOCK_TITLE : (phase?.label ?? "");
  ui.note.textContent = st.hostNote ?? "";
  ui.note.hidden = !st.hostNote;
  renderClock();

  // rank moves since the last change of the board
  const ranks = new Map(data.board.map((r) => [r.teamId, r.rank]));
  if ([...ranks].some(([id, r]) => lastRanks.has(id) && lastRanks.get(id) !== r)) {
    moves = new Map([...ranks].filter(([id, r]) => lastRanks.has(id) && lastRanks.get(id) !== r).map(([id, r]) => [id, r < lastRanks.get(id) ? "up" : "down"]));
  }
  lastRanks = ranks;
  replace(
    ui.board,
    h("h2", { class: "gd-screen__h2" }, "Classement"),
    st.frozen ? h("p", { class: "gd-frozen" }, "Classement gelé jusqu'au podium") : null,
    podium(data.board, colorOf),
    data.board.length
      ? h("ol", { class: "gd-board" }, data.board.map((r, i) => boardRow(r, i, colorOf)))
      : h("p", { class: "gd-small" }, "Les équipes apparaîtront ici."),
  );

  if (st.status === "lobby" || !st.phase || st.phase === game.phases[0]?.id) {
    // before the « Prise en main »: the café front instead of an empty feed
    if (!ui.feed.querySelector(".gd-front")) {
      replace(ui.feed, h("figure", { class: "gd-front gd-front--screen" }, h("img", { class: "gd-front__shop", src: "../media/cafe-licorne.svg", alt: CAFE_ALT, width: 400, height: 340 })));
    }
    return;
  }
  const events = [...data.events].reverse();
  const [latest] = events;
  replace(
    ui.feed,
    latest
      ? h(
          "article",
          { class: "gd-spot", "aria-live": "polite" },
          h("span", { class: "gd-stamp gd-stamp--ok" }, EVENT_STAMP[latest.type] ?? "Nouveau"),
          teamPicto(colorOf[latest.teamId], { size: 28 }),
          h("p", { class: "gd-spot__text" }, latest.text),
          h("p", { class: "gd-spot__time" }, timeOf(latest.at)),
        )
      : null,
    h(
      "section",
      { class: "gd-live" },
      h("h2", { class: "gd-screen__h2" }, "En direct du café"),
      events.length
        ? h("ol", { class: "gd-live__list" }, events.slice(0, 8).map((e) => h("li", { class: `gd-live__item gd-live__item--${e.type}` }, h("time", {}, timeOf(e.at)), h("span", {}, e.text))))
        : h("p", { class: "gd-small" }, "Les validations s'afficheront ici."),
    ),
  );
}

async function tick() {
  data = await api.screenState(g);
  polledAt = Date.now();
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
  });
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
  setInterval(renderClock, 1000);
}

boot();
