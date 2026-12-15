// GameDay public screen, shared in Meet: phase, clock, board, host note and
// the live feed. Keeps polling in a background tab (Meet may hide it) and
// never idles out.
import { pacedLoop } from "../../quiz/lib/pacing.js";
import { api } from "../lib/api.js";
import { GAMEDAY_DELAYS, clockText } from "../lib/clock.js";
import { errorText, h, replace, tokenColor } from "../lib/dom.js";
import { themeToggle } from "../lib/theme.js";

const g = new URLSearchParams(location.search).get("g") ?? "07";
const app = document.getElementById("app");
let game = null;
let data = null;
let polledAt = 0;
let lastRanks = new Map(); // teamId → rank at the previous change
let moves = new Map(); // teamId → "▲" | "▼"
const ui = {};
const BLOCK_TITLE = "Enquête : chaque équipe à son rythme";
const short = (label) => (label ?? "").split(" : ")[0];

function remaining() {
  const st = data.state;
  if (st.remainingSec === null) return null;
  return st.status === "running" ? Math.max(0, st.remainingSec - (Date.now() - polledAt) / 1000) : st.remainingSec;
}

function renderClock() {
  if (!data) return;
  const sec = remaining();
  ui.clock.textContent = clockText(data.state.status, sec);
  ui.clock.classList.toggle("gd-clock--low", sec !== null && sec <= 120);
}

function render() {
  const st = data.state;
  const colorOf = Object.fromEntries(game.teams.map((t) => [t.id, t.color]));
  const phase = game.phases.find((p) => p.id === st.phase);
  // a self-paced block has no common phase: each team is on its own chapter
  ui.phase.textContent = !st.phase ? "La partie va commencer" : phase?.selfPaced ? BLOCK_TITLE : (phase?.label ?? "");
  const chapterOf = data.chapters ?? {};
  ui.note.textContent = st.hostNote ?? "";
  ui.note.hidden = !st.hostNote;
  renderClock();

  // rank moves since the last change of the board
  const ranks = new Map(data.board.map((r) => [r.teamId, r.rank]));
  if ([...ranks].some(([id, r]) => lastRanks.has(id) && lastRanks.get(id) !== r)) {
    moves = new Map([...ranks].filter(([id, r]) => lastRanks.has(id) && lastRanks.get(id) !== r).map(([id, r]) => [id, r < lastRanks.get(id) ? "▲" : "▼"]));
  }
  lastRanks = ranks;
  replace(
    ui.board,
    st.frozen ? h("p", { class: "gd-frozen" }, "❄ Classement gelé jusqu'au podium") : null,
    h(
      "ol",
      { class: "gd-board" },
      data.board.map((r) =>
        h(
          "li",
          { class: r.rank === 1 ? "gd-board__first" : null },
          h("span", { class: "gd-board__rank" }, String(r.rank)),
          h("span", {}, h("span", { class: "gd-dot", style: `background:${tokenColor(colorOf[r.teamId])};margin-right:0.6rem` }), r.name, moves.get(r.teamId) ? h("span", { class: "gd-small", style: "margin-left:0.6rem;font-size:1.2rem" }, moves.get(r.teamId)) : null),
          h(
            "span",
            { class: "gd-board__score" },
            chapterOf[r.teamId] ? h("span", { class: "gd-small", style: "font-size:1.1rem;margin-right:0.8rem" }, short(game.phases.find((p) => p.id === chapterOf[r.teamId])?.label)) : null,
            `${r.score}`,
          ),
        ),
      ),
    ),
  );
  if (st.status === "lobby" || !st.phase || st.phase === game.phases[0]?.id) {
    // before the « Prise en main »: the café front instead of an empty feed
    if (!ui.feed.querySelector(".gd-cafe")) {
      replace(ui.feed, h("img", { class: "gd-cafe gd-cafe--screen", src: "../media/cafe-licorne.svg", alt: "La devanture du Café Licorne, porte entrouverte, avec une pancarte « Bientôt »", width: 800, height: 500 }));
    }
    return;
  }
  replace(
    ui.feed,
    h("h2", { class: "gd-screen__phase", style: "font-size:2rem;margin-top:2rem" }, "En direct"),
    data.events.length
      ? h("ul", { class: "gd-feed", style: "font-size:1.5rem" }, [...data.events].reverse().map((e) => h("li", {}, `${new Date(e.at).toLocaleTimeString("fr-FR", { hour: "2-digit", minute: "2-digit" })} · ${e.text}`)))
      : h("p", { class: "gd-small", style: "font-size:1.5rem" }, "Les validations s'afficheront ici."),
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
    phase: h("h1", { class: "gd-screen__phase" }),
    clock: h("p", { class: "gd-screen__clock", "aria-label": "Temps restant" }),
    note: h("p", { class: "gd-screen__note", hidden: true }),
    board: h("section", { "aria-label": "Classement" }),
    feed: h("section", { "aria-label": "En direct" }),
  });
  replace(
    app,
    h("div", {}, h("p", { class: "gd-muted", style: "font-size:1.5rem;margin:0" }, `AI Coffee · GameDay · ${game.title}`), ui.phase, ui.clock, ui.note, ui.feed),
    h("div", {}, h("h2", { class: "gd-screen__phase", style: "font-size:2.4rem;margin-bottom:1rem" }, "Classement"), ui.board),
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
