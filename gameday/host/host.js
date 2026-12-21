// GameDay host console (« Pièces à conviction » charter): phase control, team cards,
// room progress, live board, help list, conversations and cost. Reads
// host-state with the host key every 2 s. On a phone, four tabs split it.
import { pacedLoop } from "../../quiz/lib/pacing.js";
import { api } from "../lib/api.js";
import { messageNode } from "../lib/chat.js";
import { GAMEDAY_DELAYS, clockText } from "../lib/clock.js";
import { cupLogo, errorText, h, icon, replace, teamPicto, tokenColor } from "../lib/dom.js";
import { portrait } from "../lib/portraits.js";
import { LAUNCH_CONFIRM_MS, launchButton } from "../lib/launch.js";
import { themeToggle } from "../lib/theme.js";

const g = new URLSearchParams(location.search).get("g") ?? "07";
const KEY_STORAGE = "aic-gameday-hostkey";
const COLORS = ["accent", "accent-soft", "espresso", "ink", "ink-2", "ink-3", "rose", "olive"];
const STATUS_LABEL = { lobby: "avant la partie", running: "en cours", paused: "en pause", ended: "terminée" };
const app = document.getElementById("app");

// The key arrives once in the URL fragment (never sent to servers or logs),
// is remembered in this browser, and removed from the address bar.
function readHostKey() {
  const match = location.hash.match(/(?:^#|&)key=([^&]+)/);
  if (match) {
    let key = match[1];
    try {
      key = decodeURIComponent(key);
    } catch {
      /* keep the raw value */
    }
    try {
      localStorage.setItem(KEY_STORAGE, key);
    } catch {
      /* not remembered: the fragment must be passed again next time */
    }
    history.replaceState(null, "", location.pathname + location.search);
    return key.trim();
  }
  try {
    return localStorage.getItem(KEY_STORAGE)?.trim() || null;
  } catch {
    return null;
  }
}

const key = readHostKey();
let game = null; // public game; its agents are filled from host-state
let data = null;
let polledAt = 0;
let busy = false;
let projection = false;
let conv = { team: "", agent: "" };
let loop = null;
const ui = {};

const phaseOf = (id) => game.phases.find((p) => p.id === id);
const BLOCK_TITLE = "Enquête : chaque équipe à son rythme";
const short = (label) => (label ?? "").split(" : ")[0];
const agentName = (id) => game.agents.find((a) => a.id === id)?.name ?? id;
const teamName = (id) => data?.teams.find((t) => t.id === id)?.name ?? id;

// What the host sees once an action went through: every click gets a visible answer.
const DONE = {
  start_phase: "Phase lancée",
  pause: "Partie en pause",
  resume: "Partie relancée",
  extend: "Chrono modifié",
  freeze: "Classement gelé",
  unfreeze: "Classement dégelé",
  replay_ceremony: "Révélation du podium relancée sur l’écran public",
  unlock: "Code donné à l’équipe",
  hint: "Coup de pouce publié",
  note: "Mot des animateurs publié",
  team_upsert: "Équipe enregistrée",
  team_delete: "Équipe supprimée",
  teams_setup: "Équipes créées et joueurs répartis",
  lock_teams: "Verrouillage mis à jour",
  move_player: "Joueur déplacé",
  rename_player: "Joueur renommé",
  remove_player: "Joueur retiré de la partie",
  rebalance: "Joueurs répartis à nouveau",
  auto_advance: "Enchaînement automatique mis à jour",
  reset: "Partie réinitialisée",
};

let toastBox = null;
/** A short confirmation in the corner; « ok » or « error ». */
function toast(text, kind = "ok") {
  if (!toastBox) {
    toastBox = h("div", { class: "gd-toasts", role: "status", "aria-live": "polite" });
    document.body.append(toastBox);
  }
  const item = h("p", { class: `gd-toast gd-toast--${kind}` }, `${kind === "ok" ? "✓" : "✗"} ${text}`);
  toastBox.append(item);
  setTimeout(() => item.classList.add("gd-toast--out"), 2600);
  setTimeout(() => item.remove(), 3000);
}

/** Runs a host action. Resolves true when the server accepted it. */
async function act(action, extra = {}) {
  if (busy) {
    toast("Une action est déjà en cours, réessayez.", "error");
    return false;
  }
  busy = true;
  ui.status.textContent = "…";
  let ok = false;
  try {
    await api.host(g, key, action, extra);
    ui.status.textContent = "";
    ok = true;
    toast(action === "note" && !extra.text ? "Mot des animateurs effacé" : (DONE[action] ?? "Fait"));
  } catch (err) {
    const text = err.code === "unauthorized" ? "Clé animateur invalide." : `Action refusée : ${errorText(err)}`;
    ui.status.textContent = text;
    toast(text, "error");
  } finally {
    busy = false;
    await refresh();
  }
  return ok;
}

// ---------- header ----------

function remaining() {
  const st = data.state;
  if (st.remainingSec === null) return null;
  return st.status === "running" ? Math.max(0, st.remainingSec - (Date.now() - polledAt) / 1000) : st.remainingSec;
}

// Replacing an open native <select> closes it: leave a region alone while
// the host is picking in one of its menus.
const pickingIn = (region) => region.contains(document.activeElement) && document.activeElement.tagName === "SELECT";

function renderHead() {
  if (pickingIn(ui.head)) return;
  const st = data.state;
  let idx = game.phases.findIndex((p) => p.id === st.phase);
  // a self-paced block hands over to the phase after its last chapter
  if (game.phases[idx]?.selfPaced) while (game.phases[idx + 1]?.selfPaced) idx += 1;
  const next = game.phases[idx + 1];
  const auto = st.autoAdvance !== false;
  const phasePick = h(
    "select",
    { class: "gd-select", "aria-label": "Lancer une autre phase", style: "width:auto" },
    h("option", { value: "" }, "Autre phase…"),
    game.phases.map((p) => h("option", { value: p.id }, p.label)),
  );
  phasePick.addEventListener("change", () => {
    if (phasePick.value && confirm(`Lancer « ${phaseOf(phasePick.value).label} » ?`)) act("start_phase", { phase: phasePick.value });
    phasePick.value = "";
  });
  const title = st.phase ? (phaseOf(st.phase)?.selfPaced ? BLOCK_TITLE : phaseOf(st.phase)?.label) : "Avant la partie";
  const live = st.status === "running" || st.status === "paused";
  const more = h(
    "button",
    { class: "gd-btn gd-btn--small gd-host__more-toggle", type: "button", "aria-expanded": String(moreOpen), "aria-controls": "gd-host-more", "aria-label": "Autres commandes", title: "Autres commandes", onclick: () => ((moreOpen = !moreOpen), renderHead()) },
    icon("more", { size: 18 }),
  );
  replace(
    ui.head,
    h(
      "div",
      { class: "gd-brand" },
      cupLogo(),
      h("div", {}, h("p", { class: "gd-kicker" }, `${game.title} · GameDay`), h("h1", { class: "gd-brand__title" }, "Console animateur")),
    ),
    h("p", { class: "gd-host__phase" }, h("span", { class: `gd-stamp gd-stamp--${st.status === "running" ? "ok" : st.status === "paused" ? "honey" : "muted"}` }, STATUS_LABEL[st.status] ?? st.status), h("span", {}, title)),
    // the game itself: clock and the commands that act on it, side by side
    h(
      "div",
      { class: "gd-host__run" },
      live ? h("p", { class: "gd-clock gd-clock--host", "aria-label": "Temps restant" }, h("span", { class: "gd-clock__label" }, "Chrono"), ui.clock) : null,
      h(
        "div",
        { class: "gd-row-actions gd-controls" },
        st.status === "running" ? h("button", { class: "gd-btn gd-btn--primary", onclick: () => act("pause") }, icon("pause", { size: 16 }), "Pause") : null,
        st.status === "paused" ? h("button", { class: "gd-btn gd-btn--primary", onclick: () => act("resume") }, icon("play", { size: 16 }), "Reprendre") : null,
        next ? launchControl(st, next, auto) : null,
        // the podium ceremony plays on the public screen once the board is unfrozen
        st.phase === game.phases.at(-1)?.id && !st.frozen
          ? h("button", { class: "gd-btn", title: "L’écran public rejoue la révélation : 3e, 2e, puis l’équipe gagnante", onclick: () => act("replay_ceremony") }, "Rejouer la révélation")
          : null,
        live ? [h("button", { class: "gd-btn", onclick: () => act("extend", { deltaSec: 120 }) }, "+2 min"), h("button", { class: "gd-btn", onclick: () => act("extend", { deltaSec: -60 }) }, "−1 min")] : null,
      ),
      more,
    ),
    // settings: one line on a computer, behind « ⋯ » on a phone
    h(
      "div",
      { class: `gd-row-actions gd-host__more${moreOpen ? " gd-host__more--open" : ""}`, id: "gd-host-more" },
      h(
        "div",
        { class: "gd-row-actions gd-controls" },
        st.frozen ? h("button", { class: "gd-btn gd-btn--armed", onclick: () => act("unfreeze") }, "Dégeler le classement") : h("button", { class: "gd-btn", onclick: () => act("freeze") }, "Geler le classement"),
        phasePick,
        h(
          "button",
          { class: `gd-btn gd-btn--small${auto ? " gd-btn--armed" : ""}`, "aria-pressed": String(auto), title: "Une phase passe toute seule à la suivante à la fin de son chrono ; la prise en main, quand toutes les équipes ont validé", onclick: () => act("auto_advance", { on: !auto }) },
          auto ? "Enchaînement auto : activé" : "Enchaînement auto : désactivé",
        ),
        themeToggle(),
      ),
      // outside .gd-controls, which projection hides: the way out stays visible
      h(
        "button",
        { class: `gd-btn gd-btn--small${projection ? " gd-btn--armed" : ""}`, "aria-pressed": String(projection), title: projection ? "Ou touche Échap" : "Masque réponses et boutons avant de partager l’écran", onclick: () => toggleProjection() },
        projection ? "✕ Quitter la projection" : "Mode projection",
      ),
      auto && next && st.status === "running" ? h("p", { class: "gd-small gd-host__next" }, `Ensuite : ${next.label}, automatiquement`) : null,
    ),
    ui.status,
  );
  renderClock();
}

// « Lancer » during a phase ends it for every team: a first click arms the
// button (see lib/launch.js), a second one launches. The armed phase id lives
// outside the render, so the 2 s poll does not disarm it.
let launchArmed = { phase: null, until: 0 };
let moreOpen = false; // phone: the « ⋯ » settings row is open
function launchControl(st, next, auto) {
  const armed = launchArmed.phase === next.id && launchArmed.until > Date.now();
  const b = launchButton({ status: st.status, autoAdvance: auto, armed, nextLabel: next.label });
  const cls = `gd-btn${b.primary ? " gd-btn--primary" : ""}${armed ? " gd-btn--armed" : ""}`;
  return h(
    "button",
    {
      class: cls,
      type: "button",
      onclick: () => {
        if (b.confirm && !armed) {
          launchArmed = { phase: next.id, until: Date.now() + LAUNCH_CONFIRM_MS };
          renderHead();
          setTimeout(() => data && renderHead(), LAUNCH_CONFIRM_MS + 50);
          return;
        }
        launchArmed = { phase: null, until: 0 };
        act("start_phase", { phase: next.id });
      },
    },
    icon("play", { size: 16 }),
    b.label,
  );
}

function renderClock() {
  if (!data) return;
  const sec = remaining();
  ui.clock.textContent = clockText(data.state.status, sec);
}

// Échap quits projection, so the host never gets stuck with hidden controls.
document.addEventListener("keydown", (e) => {
  if (e.key === "Escape" && projection) toggleProjection();
});

function toggleProjection() {
  projection = !projection;
  app.classList.toggle("gd-projection", projection);
  renderHead();
}

// ---------- team cards and room progress ----------

// A team's state in one word: blocked (in the help list), ahead (first with
// points) or playing. The word is always shown, never the colour alone.
function teamStatus(teamId, rank, score) {
  // the game's own state first: no team is « en cours » before it starts
  const { status, phase } = data.state;
  const idx = game.phases.findIndex((p) => p.id === phase);
  const first = game.phases.findIndex((p) => p.selfPaced);
  const last = game.phases.findLastIndex((p) => p.selfPaced);
  if (status === "lobby" || idx < 0 || (first >= 0 && idx < first)) return { word: "En attente", kind: "muted" };
  if (status === "ended" || (last >= 0 && idx > last)) return { word: "Terminée", kind: "muted" };
  const help = data.toHelp.filter((x) => x.teamId === teamId);
  if (help.length) return { word: help.some((x) => x.reason === "stuck") ? "Bloquée" : "Code manquant", kind: "ko" };
  if (rank === 1 && score > 0) return { word: "En avance", kind: "ok" };
  return { word: "En cours", kind: "honey" };
}

function blockSteps() {
  const block = game.phases.filter((p) => p.selfPaced).map((p) => p.id);
  return data.steps.filter((s) => block.includes(s.phase));
}

function renderCards() {
  const all = blockSteps();
  const teams = data.board.map((row) => {
    const team = data.teams.find((t) => t.id === row.teamId);
    const rec = data.records[row.teamId] ?? {};
    const done = all.filter((s) => rec[s.id]?.status === "validated").length;
    const chapter = team?.chapter ? phaseOf(team.chapter) : null;
    const status = teamStatus(row.teamId, row.rank, row.score);
    return h(
      "li",
      {},
      h(
        "button",
        {
          type: "button",
          class: `gd-tcard${conv.team === row.teamId ? " gd-tcard--open" : ""}`,
          style: `--team:${tokenColor(team?.color)}`,
          title: "Voir ses conversations",
          onclick: () => openTeam(row.teamId),
        },
        h("span", { class: "gd-tcard__rank" }, String(row.rank ?? "–")),
        h("span", { class: "gd-tcard__name" }, teamPicto(team?.color), row.name),
        h("span", { class: "gd-tcard__score" }, String(row.score)),
        h("span", { class: "gd-bar-meter", role: "img", "aria-label": `${done} étapes sur ${all.length}` }, h("i", { style: `width:${all.length ? Math.round((done / all.length) * 100) : 0}%` })),
        h("span", { class: "gd-tcard__where" }, chapter ? phaseShort(chapter.label) : `${done}/${all.length} étapes`),
        h("span", { class: `gd-stamp gd-stamp--${status.kind}` }, status.word),
      ),
    );
  });
  replace(ui.cards, data.board.length ? h("ul", { class: "gd-tcards" }, teams) : h("p", { class: "gd-small" }, "Aucune équipe : créez-les dans l’onglet Équipes."));
}

const phaseShort = (label) => (label ?? "").split(" : ")[0];

/** Share of the room's steps validated, chapter by chapter, as circular gauges. */
function renderProgress() {
  const chapters = game.phases.filter((p) => p.selfPaced);
  const teams = data.teams.length;
  if (!chapters.length || !teams) return void replace(ui.progress);
  let done = 0;
  let total = 0;
  const gauges = chapters.map((c) => {
    const steps = data.steps.filter((s) => s.phase === c.id);
    const n = data.teams.reduce((a, t) => a + steps.filter((s) => data.records[t.id]?.[s.id]?.status === "validated").length, 0);
    const max = steps.length * teams;
    done += n;
    total += max;
    const pct = max ? Math.round((n / max) * 100) : 0;
    return h(
      "li",
      { class: `gd-gauge${pct === 100 ? " gd-gauge--done" : pct ? " gd-gauge--live" : ""}`, style: `--p:${pct}` },
      h("span", { class: "gd-gauge__ring" }, h("b", {}, `${pct} %`)),
      h("span", { class: "gd-gauge__label" }, phaseTitle(c.label)),
    );
  });
  replace(
    ui.progress,
    h("div", { class: "gd-panel__head" }, h("h2", {}, "Avancement de la salle"), h("span", { class: "gd-small" }, `${done} étapes validées sur ${total} · ${total ? Math.round((done / total) * 100) : 0} %`)),
    h("ul", { class: "gd-gauges" }, gauges),
  );
}

const phaseTitle = (label) => {
  const parts = (label ?? "").split(" : ");
  return parts.length > 1 ? parts.slice(1).join(" : ") : parts[0];
};

/** A team card opens that team's conversations. */
function openTeam(teamId) {
  conv = { team: teamId, agent: "*" };
  ui.convTeam.value = teamId;
  ui.convAgent.value = "*";
  replace(ui.convBox, h("p", { class: "gd-small" }, "Chargement…"));
  setPane("conv");
  ui.conv.scrollIntoView({ behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth", block: "start" });
  refresh();
}

// ---------- phone tabs ----------

const PANES = [
  ["teams", "Équipes", "users"],
  ["conv", "Conversations", "chat"],
  ["feed", "Événements", "star"],
  ["tools", "Outils", "folder"],
];
let pane = "teams";

function setPane(id) {
  pane = id;
  app.dataset.pane = id;
  renderPaneTabs();
}

function renderPaneTabs() {
  replace(
    ui.paneTabs,
    PANES.map(([id, label, ico]) => h("button", { type: "button", role: "tab", "aria-selected": String(pane === id), onclick: () => setPane(id) }, icon(ico, { size: 20 }), label)),
  );
}

// ---------- board ----------

// Self-paced block: each team is in its own chapter, so one row per team
// shows that chapter and its steps; the answers of every chapter sit below.
function renderPacedBoard() {
  const st = data.state;
  const rankOf = Object.fromEntries(data.board.map((r) => [r.teamId, r]));
  const block = game.phases.filter((p) => p.selfPaced).map((p) => p.id);
  const blockSteps = data.steps.filter((s) => block.includes(s.phase));
  const mark = (r) => (r?.status === "validated" ? "✓" : r?.attempts ? "✗" : "·") + (r?.hintUsed ? "💡" : "");
  const rows = data.board.map((row) => {
    const team = data.teams.find((t) => t.id === row.teamId);
    const rec = data.records[row.teamId] ?? {};
    const chapter = team?.chapter;
    const steps = data.steps.filter((s) => s.phase === chapter);
    const done = steps.filter((s) => rec[s.id]?.status === "validated").length;
    const total = blockSteps.filter((s) => rec[s.id]?.status === "validated").length;
    const help = data.toHelp.filter((x) => x.teamId === row.teamId);
    const open = steps.find((s) => rec[s.id]?.status !== "validated" && (!s.after || rec[s.after]?.status === "validated"));
    const unlocked = data.unlocks[row.teamId] ?? [];
    return h(
      "tr",
      {},
      h("td", {}, String(rankOf[row.teamId]?.rank ?? "–")),
      h("td", {}, h("span", { class: "gd-dot", style: `background:${tokenColor(team?.color)}` }), " ", row.name),
      h("td", {}, String(row.score)),
      h("td", {}, short(phaseOf(chapter)?.label)),
      h(
        "td",
        { class: "gd-marks" },
        steps.map((s) => {
          const r = rec[s.id];
          const base = r?.status === "validated" ? `${r.by ?? ""} · ${r.value ?? ""}` : r?.attempts ? `${r.attempts} essai(s)` : "à faire";
          return h("span", { class: r?.status === "validated" ? "gd-cell-ok" : "gd-cell-todo", title: `${s.id} : ${s.question} (${base})` }, mark(r));
        }),
        ` ${done}/${steps.length}`,
      ),
      h("td", {}, `${total}/${blockSteps.length}`, help.length ? h("span", { class: "gd-help" }, ` · à aider (${help.map((x) => (x.reason === "stuck" ? "bloquée" : "code manquant")).join(", ")})`) : null),
      h(
        "td",
        { class: "gd-controls" },
        teamActions(row, unlocked, open),
      ),
    );
  });
  const head = h("tr", {}, ["Rang", "Équipe", "Score", "Challenge", "Ses étapes", "Enquête"].map((t) => h("th", {}, t)), h("th", { class: "gd-controls" }, "Actions"));
  const answers = h(
    "details",
    { class: "gd-secret", style: "margin-top:0.5rem" },
    h("summary", {}, "Réponses de l’enquête"),
    h(
      "ul",
      { class: "gd-feed" },
      blockSteps.map((s) => h("li", {}, h("b", {}, `${s.id} `), `${s.question} → `, s.accept ? s.accept[0] : `ensemble ${s.set}`)),
    ),
  );
  replace(ui.board, h("h2", {}, st.frozen ? "Classement live (gelé pour les joueurs)" : "Classement live"), h("table", { class: "gd-table" }, h("thead", {}, head), h("tbody", {}, rows)), answers);
}

// Per-team actions (give a code, a hint) folded behind a « ⋯ » button, so
// the board stays readable. The open menu survives the board's rebuilds.
let actionsOpen = null; // team id whose menu is open
function teamActions(row, unlocked, open) {
  const items = [
    ...Object.entries(data.unlockDefs)
      .filter(([id, u]) => u.code && !unlocked.includes(id))
      .map(([id, u]) => ["unlock", { teamId: row.teamId, unlockId: id }, `Donner le code ${u.code}`]),
    ...(open ? [["hint", { teamId: row.teamId, stepId: open.id }, `Coup de pouce ${open.id}`]] : []),
  ];
  if (!items.length) return h("span", { class: "gd-small" }, "–");
  const menu = h(
    "details",
    { class: "gd-actions", open: actionsOpen === row.teamId },
    h("summary", { class: "gd-btn gd-btn--small", "aria-label": `Actions pour ${row.name}`, title: "Actions", style: "list-style:none;cursor:pointer" }, "⋯"),
    h(
      "div",
      { class: "gd-row-actions", style: "margin-top:0.4rem;flex-direction:column;align-items:stretch" },
      items.map(([action, extra, label]) =>
        h("button", { class: "gd-btn gd-btn--small", type: "button", onclick: () => ((actionsOpen = null), act(action, extra)) }, label),
      ),
    ),
  );
  menu.addEventListener("toggle", () => {
    if (menu.open) actionsOpen = row.teamId;
    else if (actionsOpen === row.teamId) actionsOpen = null;
  });
  return menu;
}

function renderBoard() {
  if (pickingIn(ui.board)) return;
  const st = data.state;
  if (phaseOf(st.phase)?.selfPaced) return renderPacedBoard();
  const steps = data.steps.filter((s) => s.phase === st.phase);
  const rankOf = Object.fromEntries(data.board.map((r) => [r.teamId, r]));
  const helpOf = (teamId) => data.toHelp.filter((x) => x.teamId === teamId);
  const firstOpenStep = (teamId) => steps.find((s) => data.records[teamId]?.[s.id]?.status !== "validated" && (!s.after || data.records[teamId]?.[s.after]?.status === "validated"));
  const head = h(
    "tr",
    {},
    h("th", {}, "Rang"),
    h("th", {}, "Équipe"),
    h("th", {}, "Score"),
    steps.map((s) => h("th", { title: s.question }, s.id)),
    h("th", {}, "Où elle en est"),
    h("th", { class: "gd-controls" }, "Actions"),
  );
  // a phase without steps (lobby, talks, podium): count the investigation,
  // like the team cards, rather than an empty « 0/0 »
  const block = blockSteps();
  const counted = steps.length ? steps : block;
  const rows = data.board.map((row) => {
    const rec = data.records[row.teamId] ?? {};
    const done = counted.filter((s) => rec[s.id]?.status === "validated").length;
    const help = helpOf(row.teamId);
    const open = firstOpenStep(row.teamId);
    const unlocked = data.unlocks[row.teamId] ?? [];
    return h(
      "tr",
      {},
      h("td", {}, String(rankOf[row.teamId]?.rank ?? "–")),
      h("td", {}, h("span", { class: "gd-dot", style: `background:${tokenColor(data.teams.find((t) => t.id === row.teamId)?.color)}` }), " ", row.name),
      h("td", {}, String(row.score)),
      steps.map((s) => {
        const r = rec[s.id];
        const mark = (r?.status === "validated" ? "✓" : r?.attempts ? "✗" : "·") + (r?.hintUsed ? "💡" : "");
        const base = r?.status === "validated" ? `${r.by ?? ""} · ${r.value ?? ""}` : r?.attempts ? `${r.attempts} essai(s)` : "à faire";
        const title = r?.hintUsed ? `${base} · indice acheté` : base;
        return h("td", { class: r?.status === "validated" ? "gd-cell-ok" : "gd-cell-todo", title }, mark);
      }),
      h("td", {}, steps.length ? `${done}/${steps.length}` : `${done}/${block.length} étapes`, help.length ? h("span", { class: "gd-help" }, ` · à aider (${help.map((x) => (x.reason === "stuck" ? "bloquée" : "code manquant")).join(", ")})`) : null),
      h(
        "td",
        { class: "gd-controls" },
        teamActions(row, unlocked, open),
      ),
    );
  });
  const answers = steps.length
    ? h("tr", { class: "gd-secret" }, h("td", {}, ""), h("td", {}, "Réponses"), h("td", {}, ""), steps.map((s) => h("td", { class: "gd-small" }, s.accept ? s.accept[0] : `ensemble ${s.set}`)), h("td", {}), h("td", {}))
    : null;
  replace(ui.board, h("h2", {}, st.frozen ? "Classement live (gelé pour les joueurs)" : "Classement live"), h("table", { class: "gd-table" }, h("thead", {}, head), h("tbody", {}, rows, answers)));
}

// ---------- side panels ----------

const FEED_KIND = { validated: "Étape validée", chapter: "Challenge ouvert", llm_error: "Agent en panne", leak: "Fuite bloquée" };

function renderFeed() {
  const items = [...data.events].reverse().slice(0, 15);
  replace(
    ui.feed,
    h("h2", {}, "Événements"),
    items.length
      ? h(
          "ol",
          { class: "gd-timeline" },
          items.map((e) =>
            h(
              "li",
              { class: `gd-timeline__item gd-timeline__item--${e.type === "validated" || e.type === "chapter" ? e.type : "alert"}` },
              h("p", { class: "gd-timeline__meta" }, new Date(e.at).toLocaleTimeString("fr-FR", { hour: "2-digit", minute: "2-digit" }), " · ", FEED_KIND[e.type] ?? "À voir"),
              h("p", { class: "gd-timeline__text" }, e.type === "validated" || e.type === "chapter" ? e.text : `${teamName(e.teamId)} : ${e.text}${e.stepId ? ` (${e.stepId})` : ""}`),
            ),
          ),
        )
      : h("p", { class: "gd-small" }, "Rien pour l’instant."),
  );
}

function renderStats() {
  const c = data.cost;
  const counts = data.messages;
  replace(
    ui.stats,
    h("h2", {}, "Messages et coût"),
    h(
      "div",
      { class: "gd-table-scroll" },
      h(
        "table",
        { class: "gd-table gd-table--sticky" },
        h("thead", {}, h("tr", {}, h("th", {}, "Équipe"), game.agents.map((a) => h("th", {}, a.name)))),
        h(
          "tbody",
          {},
          data.teams.map((t) => h("tr", {}, h("td", {}, t.name), game.agents.map((a) => h("td", {}, String(counts[t.id]?.[a.id] ?? 0))))),
        ),
      ),
    ),
    h("p", { class: "gd-small gd-secret" }, `Appels LLM : ${c.calls} · ${c.hitTokens} tokens en cache, ${c.missTokens} hors cache, ${c.outputTokens} en sortie · ≈ ${c.usd.toFixed(3)} $ (tarif heures creuses)`),
  );
}

function buildNote() {
  const area = h("textarea", { class: "gd-textarea", maxlength: 200, rows: 2, "aria-label": "Le mot des animateurs" });
  ui.noteArea = area;
  replace(
    ui.note,
    h("h2", {}, "Le mot des animateurs"),
    area,
    h(
      "div",
      { class: "gd-row-actions", style: "margin-top:0.5rem" },
      h("button", { class: "gd-btn gd-btn--primary", onclick: () => act("note", { text: area.value }) }, "Publier"),
      h("button", { class: "gd-btn", onclick: () => ((area.value = ""), act("note", { text: "" })) }, "Effacer"),
    ),
  );
}

function renderNote() {
  if (document.activeElement !== ui.noteArea && ui.noteArea.value !== (data.state.hostNote ?? "")) ui.noteArea.value = data.state.hostNote ?? "";
}

// Teams panel: one compact row per team; « Modifier » opens its editor.
// Rebuilt only when nothing in it has focus and no editor holds unsaved
// edits, so typing is never lost.
let teamsSig = "";
const openTeams = new Set(); // team ids (or "new") whose editor is open
function renderTeams() {
  // never rebuild under the host typing or picking; a focused button is fine
  if (ui.teams.contains(document.activeElement) && ["INPUT", "TEXTAREA", "SELECT"].includes(document.activeElement.tagName)) return;
  // nor under unsaved edits: they would be lost
  if (ui.teams.querySelector(".gd-panel--dirty")) return;
  const sig = JSON.stringify([data.teams, data.unassigned, data.state.teamsLocked, [...openTeams]]);
  if (sig === teamsSig) return;
  teamsSig = sig;
  const rerender = () => {
    teamsSig = "";
    renderTeams();
  };
  const teamEditor = (t) => {
    const name = h("input", { class: "gd-input", value: t?.name ?? "", maxlength: 40, "aria-label": "Nom de l’équipe", placeholder: "Nom de l’équipe" });
    const color = h("select", { class: "gd-select", style: "width:auto", "aria-label": "Couleur" }, COLORS.map((c) => h("option", { value: c, selected: c === (t?.color ?? "accent") }, c)));
    const roster = h("textarea", { class: "gd-textarea", rows: 3, "aria-label": "Prénoms prévus, un par ligne", placeholder: "Prénoms prévus, un par ligne" });
    roster.value = (t?.roster ?? []).join("\n");
    const saveBtn = h("button", { class: "gd-btn gd-btn--primary gd-btn--small", type: "button" }, t ? "Enregistrer" : "Créer l’équipe");
    const panel = h("div", { class: "gd-teamedit" });
    // Unsaved edits pause the panel's refresh (see above); « Annuler » drops them.
    const dirty = h("span", { class: "gd-small gd-dirty", hidden: true }, "Modifications non enregistrées");
    const markDirty = () => {
      panel.classList.add("gd-panel--dirty");
      dirty.hidden = false;
    };
    for (const field of [name, color, roster]) field.addEventListener("input", markDirty);
    color.addEventListener("change", markDirty);
    const cancel = h("button", { class: "gd-btn gd-btn--small", type: "button" }, "Fermer");
    cancel.addEventListener("click", () => {
      panel.classList.remove("gd-panel--dirty");
      openTeams.delete(t?.id ?? "new");
      rerender();
    });
    saveBtn.addEventListener("click", async () => {
      saveBtn.disabled = true;
      saveBtn.textContent = "Enregistrement…";
      const ok = await act("team_upsert", { ...(t ? { id: t.id } : {}), name: name.value, color: color.value, roster: roster.value.split("\n") });
      if (ok) {
        panel.classList.remove("gd-panel--dirty");
        openTeams.delete(t?.id ?? "new");
        rerender();
      } else {
        saveBtn.disabled = false;
        saveBtn.textContent = t ? "Enregistrer" : "Créer l’équipe";
      }
    });
    // native append would print a null child as "null": drop the empty ones
    const parts = [
      h("div", { class: "gd-row-actions" }, name, color),
      roster,
      t?.players.length
        ? h("ul", { class: "gd-feed", style: "margin-top:0.4rem" }, t.players.map((p) => playerRow(p, t.id)))
        : null,
      h(
        "div",
        { class: "gd-row-actions", style: "margin-top:0.5rem;align-items:center" },
        saveBtn,
        cancel,
        t ? h("button", { class: "gd-btn gd-btn--small", type: "button", onclick: () => confirm(`Supprimer ${t.name} ?`) && act("team_delete", { id: t.id }) }, "Supprimer") : null,
        dirty,
      ),
    ];
    panel.append(...parts.filter(Boolean));
    return panel;
  };
  // a team of one with someone free to join it elsewhere: worth a rebalance
  const soloWarning = () => {
    const connected = data.teams.reduce((n, t) => n + t.players.length, 0);
    const solo = data.teams.filter((t) => t.players.length === 1 && !t.roster.length);
    if (!solo.length || connected < 2 || data.state.teamsLocked) return null;
    const names = solo.map((t) => `${t.name} (${t.players[0].prenom})`).join(", ");
    return h("p", { class: "gd-help" }, `Équipe d’un seul joueur : ${names}. Pensez à « Rééquilibrer » avant de lancer.`);
  };
  const teamRow = (t) => {
    const open = openTeams.has(t.id);
    const toggle = h("button", { class: "gd-btn gd-btn--small", type: "button", "aria-expanded": String(open) }, open ? "Fermer" : "Modifier");
    toggle.addEventListener("click", () => {
      if (open) openTeams.delete(t.id);
      else openTeams.add(t.id);
      rerender();
    });
    const expected = t.roster.filter((n) => !t.players.some((p) => p.prenom.toLowerCase() === n.toLowerCase()));
    return h(
      "li",
      { class: `gd-teamrow${open ? " gd-teamrow--open" : ""}` },
      h(
        "div",
        { class: "gd-teamrow__head" },
        h("span", { class: "gd-dot", style: `background:${tokenColor(t.color)}` }),
        h("b", {}, t.name),
        h("span", { class: "gd-small" }, `${t.players.length} connecté${t.players.length > 1 ? "s" : ""}`),
        toggle,
      ),
      h(
        "p",
        { class: "gd-chips" },
        t.players.map((p) => h("span", { class: "gd-chip" }, p.prenom)),
        expected.map((n) => h("span", { class: "gd-chip gd-chip--expected", title: "Prévu, pas encore connecté" }, n)),
        !t.players.length && !expected.length ? h("span", { class: "gd-small" }, "Personne pour l’instant") : null,
      ),
      open ? teamEditor(t) : null,
    );
  };
  const addOpen = openTeams.has("new");
  const addBtn = h("button", { class: "gd-btn gd-btn--small", type: "button" }, addOpen ? "Fermer" : "+ Nouvelle équipe");
  addBtn.addEventListener("click", () => {
    if (addOpen) openTeams.delete("new");
    else openTeams.add("new");
    rerender();
  });
  replace(
    ui.teams,
    h(
      "div",
      { class: "gd-panel__head" },
      h("h2", {}, `Équipes (${data.teams.length})`),
      h(
        "div",
        { class: "gd-row-actions" },
        h(
          "button",
          {
            class: "gd-btn gd-btn--small",
            type: "button",
            disabled: data.state.teamsLocked,
            title: data.state.teamsLocked ? "Déverrouillez les équipes pour répartir à nouveau" : "Répartir tous les joueurs à nouveau, équitablement",
            onclick: () => confirm("Répartir à nouveau tous les joueurs ? Les inscrits restent dans leur équipe prévue.") && act("rebalance").then(() => (teamsSig = "")),
          },
          icon("shuffle", { size: 16 }),
          "Rééquilibrer",
        ),
        h("button", { class: "gd-btn gd-btn--small", type: "button", onclick: () => act("lock_teams", { locked: !data.state.teamsLocked }) }, data.state.teamsLocked ? [icon("lock", { size: 16 }), "Déverrouiller"] : "Verrouiller"),
      ),
    ),
    h(
      "p",
      { class: "gd-small", style: "margin:0 0 0.5rem" },
      `Les joueurs sont placés automatiquement (${data.teamSize ?? 2} par équipe ; une équipe au nom généré s’ouvre quand toutes sont pleines, ${data.maxTeams ?? 8} équipes au plus, puis les équipes grandissent). « Modifier » une équipe pour renommer, déplacer ou retirer un joueur.`,
      data.state.teamsLocked ? " Équipes verrouillées : « Rééquilibrer » est désactivé." : " Les prénoms en pointillés sont prévus mais pas encore connectés.",
    ),
    data.unassigned.length ? h("p", { class: "gd-help" }, `Sans équipe : ${data.unassigned.map((p) => p.prenom).join(", ")}`) : null,
    soloWarning(),
    h("ul", { class: "gd-teamrows" }, data.teams.map(teamRow)),
    h("div", { class: "gd-row-actions", style: "margin-top:0.5rem" }, addBtn),
    addOpen ? teamEditor(null) : null,
    quickSetup(),
  );
}

// Quick setup: paste the registered first names, pick a number of teams,
// and the server creates the preset teams and deals the names out in turn.
function quickSetup() {
  const presets = data.teamPresets ?? [];
  if (!presets.length) return null;
  const names = h("textarea", { class: "gd-textarea", rows: 5, "aria-label": "Inscrits, un prénom par ligne", placeholder: "Inscrits, un prénom par ligne (ordre conservé)" });
  const count = h("select", { class: "gd-select", style: "width:auto", "aria-label": "Nombre d’équipes" }, presets.map((_, i) => h("option", { value: String(i + 1) }, `${i + 1} équipe${i ? "s" : ""}`)));
  const preview = h("p", { class: "gd-small", role: "status" });
  const list = () => names.value.split("\n").map((x) => x.trim()).filter(Boolean);
  let touched = false;
  const update = () => {
    const n = list().length;
    if (!touched) count.value = String(Math.min(presets.length, Math.max(1, Math.ceil(n / 4))));
    const c = Number(count.value);
    const low = Math.floor(n / c);
    const size = n === 0 ? "rosters vides" : low === Math.ceil(n / c) ? `${low} joueurs chacune` : `${low} à ${low + 1} joueurs`;
    preview.textContent = `${c} équipe${c > 1 ? "s" : ""}, ${size} : ${presets.slice(0, c).map((t) => t.name).join(", ")}.`;
  };
  names.addEventListener("input", update);
  count.addEventListener("change", () => {
    touched = true;
    update();
  });
  update();
  const go = h("button", { class: "gd-btn gd-btn--primary gd-btn--small", type: "button" }, "Créer les équipes et répartir");
  go.addEventListener("click", () => {
    if (data.teams.length && !confirm("Les listes de prénoms des équipes prédéfinies seront remplacées. Continuer ?")) return;
    act("teams_setup", { count: Number(count.value), names: list() }).then(() => {
      teamsSig = "";
      names.value = "";
      touched = false;
      update();
    });
  });
  return h(
    "details",
    { class: "gd-panel", style: "margin-bottom:0.75rem", open: data.teams.length === 0 },
    h("summary", {}, "Préparation rapide : équipes prédéfinies"),
    h("p", { class: "gd-small" }, "Collez les inscrits : ils sont répartis à tour de rôle, dans l’ordre collé. Ajustez ensuite chaque équipe ci-dessous."),
    names,
    h("div", { class: "gd-row-actions", style: "margin-top:0.5rem" }, count, go),
    preview,
  );
}

// One player in a team editor: move, rename, remove.
function playerRow(p, teamId) {
  const rename = h("button", { class: "gd-btn gd-btn--small", type: "button", "aria-label": `Renommer ${p.prenom}` }, "Renommer");
  rename.addEventListener("click", () => {
    const prenom = prompt(`Nouveau prénom pour ${p.prenom} :`, p.prenom);
    if (prenom === null || !prenom.trim() || prenom.trim() === p.prenom) return;
    act("rename_player", { pid: p.pid, prenom: prenom.trim() }).then(() => (teamsSig = ""));
  });
  const remove = h("button", { class: "gd-btn gd-btn--small", type: "button", "aria-label": `Retirer ${p.prenom}` }, "Retirer");
  remove.addEventListener("click", () => {
    if (!confirm(`Retirer ${p.prenom} de la partie ? Son écran revient à l’accueil.`)) return;
    act("remove_player", { pid: p.pid }).then(() => (teamsSig = ""));
  });
  return h("li", { class: "gd-row-actions", style: "align-items:center" }, h("span", { style: "min-width:6rem" }, p.prenom), moveSelect(p, teamId), rename, remove);
}

function moveSelect(player, current) {
  const sel = h("select", { class: "gd-select", style: "width:auto;min-height:32px", "aria-label": `Déplacer ${player.prenom}` }, data.teams.map((t) => h("option", { value: t.id, selected: t.id === current }, t.name)));
  sel.addEventListener("change", () => act("move_player", { pid: player.pid, teamId: sel.value }).then(() => (teamsSig = "")));
  return sel;
}

// Conversation viewer: the selects are built once and kept, so picking a
// team or an agent is never undone by the next refresh.
function buildConversation() {
  ui.convTeam = h("select", { class: "gd-select", style: "width:auto", "aria-label": "Équipe" });
  ui.convAgent = h("select", { class: "gd-select", style: "width:auto", "aria-label": "Agent" });
  ui.convBox = h("div", { class: "gd-msgs gd-conv__msgs" });
  const onChange = () => {
    conv = { team: ui.convTeam.value, agent: ui.convAgent.value };
    replace(ui.convBox, h("p", { class: "gd-small" }, "Chargement…"));
    refresh();
  };
  ui.convTeam.addEventListener("change", onChange);
  ui.convAgent.addEventListener("change", onChange);
  replace(ui.conv, h("div", { class: "gd-panel__head" }, h("h2", {}, "Conversations"), h("div", { class: "gd-row-actions" }, ui.convTeam, ui.convAgent)), ui.convBox);
}

let convOptionsSig = "";
function renderConversation() {
  // options: refreshed only when the lists change, never under an open menu
  const sig = JSON.stringify([data.teams.map((t) => [t.id, t.name]), game.agents.map((a) => a.id)]);
  if (sig !== convOptionsSig && document.activeElement !== ui.convTeam && document.activeElement !== ui.convAgent) {
    convOptionsSig = sig;
    if (!data.teams.some((t) => t.id === conv.team)) {
      // start on the busiest team: that is where something is happening
      const total = (id) => Object.values(data.messages?.[id] ?? {}).reduce((a, n) => a + n, 0);
      conv.team = [...data.teams].sort((x, y) => total(y.id) - total(x.id))[0]?.id ?? "";
    }
    if (!conv.agent) conv.agent = "*";
    replace(ui.convTeam, data.teams.length ? data.teams.map((t) => h("option", { value: t.id, selected: t.id === conv.team }, t.name)) : h("option", { value: "" }, "Aucune équipe"));
    replace(ui.convAgent, h("option", { value: "*", selected: conv.agent === "*" }, "Tous les agents"), game.agents.map((a) => h("option", { value: a.id, selected: a.id === conv.agent }, a.name)));
    ui.convTeam.value = conv.team;
    ui.convAgent.value = conv.agent;
    // the first refresh ran before a team was picked: fetch its messages now
    if (conv.team && !data.conversation) queueMicrotask(refresh);
  }
  const names = Object.fromEntries(game.agents.map((a) => [a.id, a.name]));
  const all = conv.agent === "*";
  // in « Tous les agents », a player's line says whom it was for
  const list = (data.conversation ?? []).map((m) => (all && m.kind === "user" ? { ...m, by: `${m.by ?? "?"} → ${names[m.agent] ?? m.agent}` } : m));
  const box = ui.convBox;
  const keep = { top: box.scrollTop, atBottom: box.scrollHeight - box.scrollTop - box.clientHeight < 40 };
  const bubble = (m) => {
    const node = messageNode(m, document, names);
    return m.kind === "agent" || m.kind === "fallback" ? h("div", { class: "msg-row" }, portrait(m.agent, { size: 28 }), node) : node;
  };
  replace(box, list.length ? list.map(bubble) : h("p", { class: "gd-small" }, conv.team ? "Aucun message pour l’instant." : "Créez une équipe pour suivre ses conversations."));
  box.scrollTop = keep.atBottom ? box.scrollHeight : keep.top;
}

function renderTools() {
  replace(
    ui.tools,
    h("h2", {}, "Fin de partie"),
    h(
      "div",
      { class: "gd-row-actions" },
      h(
        "button",
        {
          class: "gd-btn",
          onclick: async () => {
            const out = await api.exportGame(g, key).catch((err) => ({ error: err.code }));
            const blob = new Blob([JSON.stringify(out, null, 2)], { type: "application/json" });
            const a = h("a", { href: URL.createObjectURL(blob), download: `gameday-${g}-export.json` });
            a.click();
            URL.revokeObjectURL(a.href);
          },
        },
        "Exporter (JSON, sans prénoms)",
      ),
      h("button", { class: "gd-btn", onclick: () => confirm("Tout effacer : équipes, joueurs, messages, scores ?") && act("reset") }, "Réinitialiser la partie"),
    ),
  );
}

// ---------- loop ----------

async function refresh() {
  try {
    data = await api.hostState(g, key, conv.team && conv.agent ? conv : {});
    // the public game names no agent (players get them on arrival): the host's list comes from host-state
    game.agents = data.agents ?? [];
    polledAt = Date.now();
    renderHead();
    renderCards();
    renderProgress();
    renderBoard();
    renderFeed();
    renderStats();
    renderNote();
    renderTeams();
    renderConversation();
  } catch (err) {
    if (err.code === "unauthorized" || err.code === "host_key_not_configured") {
      loop?.stop();
      replace(
        app,
        h("p", { class: "gd-lead" }, err.code === "unauthorized" ? "Clé animateur invalide : rouvrez cette page avec …/gameday/host/?g=07#key=VOTRE_CLÉ." : "GAMEDAY_HOST_KEY n’est pas configurée sur Netlify."),
      );
      try {
        localStorage.removeItem(KEY_STORAGE);
      } catch {
        /* nothing stored */
      }
      return;
    }
    ui.status.textContent = errorText(err);
    throw err;
  }
}

async function boot() {
  if (!key) {
    replace(app, h("p", { class: "gd-lead" }, "Clé animateur manquante : ouvrez cette page avec …/gameday/host/?g=07#key=VOTRE_CLÉ."));
    return;
  }
  try {
    game = await api.game(g);
    game.agents = [];
  } catch (err) {
    replace(app, h("p", { class: "gd-lead" }, errorText(err)));
    return;
  }
  Object.assign(ui, {
    head: h("header", { class: "gd-host__top" }),
    clock: h("span", { class: "gd-clock__time" }),
    status: h("span", { class: "gd-error", role: "status" }),
    cards: h("section", { class: "gd-host__cards", "data-pane": "teams", "aria-label": "Équipes" }),
    progress: h("section", { class: "gd-panel", "data-pane": "teams" }),
    paneTabs: h("nav", { class: "gd-tabs gd-tabs--host", role: "tablist", "aria-label": "Vues" }),
    board: h("section", { class: "gd-panel", "data-pane": "teams" }),
    feed: h("section", { class: "gd-panel", "data-pane": "feed" }),
    stats: h("section", { class: "gd-panel", "data-pane": "tools" }),
    note: h("section", { class: "gd-panel gd-controls", "data-pane": "feed" }),
    teams: h("section", { class: "gd-panel gd-controls", "data-pane": "tools" }),
    conv: h("section", { class: "gd-panel gd-secret", "data-pane": "conv" }),
    tools: h("section", { class: "gd-panel gd-controls", "data-pane": "tools" }),
  });
  buildNote();
  buildConversation();
  renderTools();
  // main column: conversations then teams; side column: note, live feed, cost
  // cards and room progress first; then conversations and teams, with the
  // note, live feed and cost on the side; end-of-game tools last
  app.dataset.pane = pane;
  renderPaneTabs();
  replace(
    app,
    ui.head,
    ui.cards,
    h("div", { class: "gd-host__main" }, h("div", { class: "gd-host__col" }, ui.progress, ui.board, ui.conv, ui.teams), h("div", { class: "gd-host__col" }, ui.feed, ui.note, ui.stats)),
    ui.tools,
    ui.paneTabs,
  );
  loop = pacedLoop({
    role: "host",
    table: GAMEDAY_DELAYS,
    tick: refresh,
    status: () => data?.state.status ?? "lobby",
    signature: () => JSON.stringify([data?.state, data?.board, data?.events?.length]),
    onPause: () => (ui.status.textContent = "Rafraîchissement en pause : touchez la page pour reprendre."),
    onResume: () => (ui.status.textContent = ""),
  });
  setInterval(renderClock, 1000);
}

boot();
