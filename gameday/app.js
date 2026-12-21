// GameDay team screen (« Pièces à conviction » charter): join, then agents | chat |
// dossier on a computer, the same three as tabs on a phone. Polls team-state
// at the GAMEDAY_DELAYS cadence; the chat is kept per agent and only grows.
import { pacedLoop } from "../quiz/lib/pacing.js";
import { cleanPseudo } from "../quiz/lib/pseudo.js";
import { ApiError, api } from "./lib/api.js";
import { messageNode } from "./lib/chat.js";
import { createConversations, newClientId } from "./lib/conversations.js";
import { GAMEDAY_DELAYS, clockText } from "./lib/clock.js";
import { cupLogo, errorText, h, icon, ordinal, replace, teamPicto, tokenColor } from "./lib/dom.js";
import { fireworks, prefersReducedMotion } from "./lib/fireworks.js";
import { portrait } from "./lib/portraits.js";
import { themeToggle } from "./lib/theme.js";
import { play, soundToggle, unlockOnGesture } from "./lib/sound.js";

const params = new URLSearchParams(location.search);
const g = params.get("g") ?? "07";
const STORAGE = `aic-gameday-${g}`;
const INTRO_TEXT = "Qui es-tu ?";
const app = document.getElementById("app");

const store = {
  get: () => {
    try {
      return JSON.parse(localStorage.getItem(STORAGE) ?? "null");
    } catch {
      return null;
    }
  },
  set: (v) => {
    try {
      localStorage.setItem(STORAGE, JSON.stringify(v));
    } catch {
      /* private mode: the session lasts as long as the tab */
    }
  },
  clear: () => {
    try {
      localStorage.removeItem(STORAGE);
    } catch {
      /* nothing stored */
    }
  },
};

let game = null; // public game: title, phases, agents, teams
let me = store.get(); // { pid, prenom, teamId }
let ts = null; // last team-state
let cursor = "";
let polledAt = 0;
let selected = null; // agent id shown in the chat
let tab = "agents"; // phone tab: agents | chat | steps
let chapterTab = null; // chapter shown in the steps panel (self-paced block)
let lastChapter = null; // the team's current chapter at the previous poll
let sendBlockedUntil = 0;
let sending = false;
let sendingTo = null; // agent the pending message goes to: its « écrit… » shows at once
const conversations = createConversations(); // per agent, with the pending local bubbles
const unread = new Map(); // agent → count
const stepErrors = new Map(); // stepId → text
// Answer feedback animations. A card is rebuilt every second while it is
// locked, so the animation resumes where it was (negative delay) instead of
// replaying, and stops being applied once it is over.
const stepFlash = new Map(); // stepId → { kind: "wrong" | "right", at }
const FLASH_MS = 1500;
function flashAttrs(stepId) {
  const f = stepFlash.get(stepId);
  const elapsed = f ? Date.now() - f.at : Infinity;
  if (elapsed >= FLASH_MS) return { kind: null, style: "" };
  return { kind: f.kind, style: `animation-delay:-${Math.round(elapsed)}ms` };
}
const hintArmed = new Map(); // stepId → ms until which the hint button asks for confirmation
const HINT_CONFIRM_MS = 5000;
let loop = null;
let ui = null; // stable nodes of the game view (null while waiting)
let wait = null; // stable nodes of the waiting view (null in the game)

/** Before the « Prise en main » opens, players only see the café front. */
const isWaiting = (state) => state.status === "lobby" || !state.phase || state.phase === game.phases[0]?.id;

const phaseOf = (id) => game.phases.find((p) => p.id === id);
// Agents come from team-state only: one that has not arrived yet is a
// « mystery » entry with no name, so its arrival stays a surprise.
const agentInfo = (id) => ts?.agents.find((a) => a.id === id);
const knownNames = new Map(); // agent id → name, kept once seen
const names = () => Object.fromEntries(knownNames);
const arrivedAt = new Map(); // agent id → ms when it appeared during this visit
let seenAgents = null; // ids available at the previous poll (null before the first one)
let revealId = null; // agent shown in the « pousse la porte » panel
const dismissed = new Set(); // agents whose reveal panel was closed

// ---------- shared bits ----------

const phaseShort = (label) => (label ?? "").split(" : ")[0];
const phaseTitle = (label) => {
  const parts = (label ?? "").split(" : ");
  return parts.length > 1 ? parts.slice(1).join(" : ") : parts[0];
};
const phaseLine = (label) => (label ?? "").replace(" : ", " · ");

/** A state stamp: a word in a tilted frame, never a colour alone. */
const stamp = (text, kind = "") => h("span", { class: `gd-stamp${kind ? ` gd-stamp--${kind}` : ""}` }, text);

/** Numbered evidence markers standing on the café photo (decorative, wide screens only). */
const scene = () => h("div", { class: "gd-scene", "aria-hidden": "true" }, ["1", "2", "3"].map((n) => h("span", { class: `gd-scene__mark gd-scene__mark--${n}` }, n)));

/** The sign over the door: logo, house name and « Bientôt ouvert » (the game has not started). */
const sign = () =>
  h(
    "div",
    { class: "gd-sign" },
    cupLogo({ size: 36 }),
    h("p", { class: "gd-sign__name" }, h("b", {}, "Café Licorne"), h("span", {}, "AI Coffee · GameDay")),
    h("span", { class: "gd-sign__state" }, "Bientôt ouvert"),
  );

// ---------- join ----------

// Players only give their first name: the server places them in a team.
function renderJoin(error = "") {
  const prenom = h("input", { id: "prenom", class: "gd-input", maxlength: 30, autocomplete: "given-name", required: true, placeholder: "ex. Awa", value: me?.prenom ?? "" });
  const err = h("p", { class: "gd-error", role: "alert" }, error);
  const submit = h("button", { class: "gd-btn gd-btn--primary gd-btn--block", type: "submit" }, "Entrer dans le café");
  const form = h(
    "form",
    {
      class: "gd-join__form",
      onsubmit: async (e) => {
        e.preventDefault();
        const clean = cleanPseudo(prenom.value);
        if (!clean) return void (err.textContent = errorText({ code: "invalid_prenom" }));
        submit.disabled = true;
        try {
          me = await api.join(g, clean);
          store.set(me);
          startGame();
        } catch (ex) {
          err.textContent = errorText(ex);
          submit.disabled = false;
        }
      },
    },
    h("div", { class: "gd-field" }, h("label", { for: "prenom" }, "Votre prénom"), prenom, h("span", { class: "gd-small" }, "Votre équipe vous est attribuée automatiquement.")),
    err,
    submit,
  );
  replace(
    app,
    h(
      "section",
      { class: "gd-join" },
      scene(),
      h(
        "div",
        { class: "gd-join__card" },
        sign(),
        h("h1", { class: "gd-title" }, game.title),
        h("p", { class: "gd-lede" }, "Nova, l’agente qui fait tourner le Café Licorne, n’a pas ouvert ce matin. Les autres agents savent des choses. À votre équipe de les faire parler."),
        form,
      ),
    ),
    themeToggle({ floating: true }),
  );
  prenom.focus();
}

// ---------- waiting view ----------

function buildWaitView() {
  ui = null;
  wait = {
    team: h("p", { class: "gd-wait__team" }),
    clock: h("p", { class: "gd-wait__clock", "aria-label": "Ouverture dans" }),
    note: h("p", { class: "gd-postit", "aria-live": "polite" }),
    error: h("p", { class: "gd-error", role: "status" }),
  };
  replace(
    app,
    h(
      "section",
      { class: "gd-join gd-wait" },
      scene(),
      h(
        "div",
        { class: "gd-join__card" },
        sign(),
        h("h1", { class: "gd-title" }, game.title),
        wait.team,
        h("p", { class: "gd-wait__lead" }, "Le Café Licorne n’a pas encore ouvert ses portes."),
        h("p", { class: "gd-lede" }, "Restez dans la salle principale. Votre écran d’enquête s’ouvrira tout seul au lancement de la prise en main."),
        wait.clock,
        wait.note,
        wait.error,
      ),
    ),
    themeToggle({ floating: true }),
  );
}

function renderWait() {
  if (!wait) buildWaitView();
  const { team, state } = ts;
  replace(wait.team, teamPicto(team.color), h("b", {}, team.name), h("span", {}, ` · ${me.prenom}`));
  wait.note.textContent = state.hostNote ?? "";
  renderWaitClock();
}

function renderWaitClock() {
  if (!wait || !ts) return;
  const sec = remainingNow();
  wait.clock.textContent = Number.isFinite(sec) ? `Ouverture dans ${clockText(ts.state.status, sec)}` : "";
}

// ---------- game view ----------

function buildGameView() {
  wait = null;
  revealShown = null;
  ui = {
    team: h("div", { class: "gd-team" }),
    phase: h("p", { class: "gd-phase" }),
    score: h("p", { class: "gd-score" }),
    clockText: h("span", {}),
    clock: null,
    note: h("p", { class: "gd-postit gd-postit--bar", "aria-live": "polite" }),
    sideNote: h("p", { class: "gd-postit gd-postit--side" }),
    menu: h("div", { class: "gd-menu__panel", id: "gd-menu", hidden: true }),
    menuBtn: h("button", { class: "gd-iconbtn gd-menu__btn", type: "button", "aria-label": "Menu", "aria-expanded": "false", "aria-controls": "gd-menu" }, icon("menu")),
    agents: h("div", { class: "gd-agents__list" }),
    chatHead: h("div", { class: "gd-chat__head" }),
    msgs: h("div", { class: "gd-msgs", "aria-live": "polite", "aria-relevant": "additions" }),
    typing: h("div", { class: "gd-typing", "aria-hidden": "true" }),
    quick: h("div", { class: "gd-quick" }),
    input: h("textarea", { class: "gd-textarea", maxlength: 400, rows: 1, "aria-label": "Votre message", placeholder: "Écrivez à l’agent…" }),
    send: h("button", { class: "gd-btn gd-btn--agent", type: "submit" }),
    chatError: h("p", { class: "gd-error", role: "status" }),
    reveal: h("section", { class: "gd-reveal", "aria-live": "polite", hidden: true }),
    steps: h("section", { class: "gd-steps", "aria-label": "Dossier du challenge" }),
    layout: null,
    tabs: h("nav", { class: "gd-tabs", role: "tablist", "aria-label": "Vues" }),
  };
  ui.clock = h("p", { class: "gd-clock", "aria-label": "Temps restant" }, icon("clock"), ui.clockText);
  ui.input.addEventListener("keydown", (e) => {
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      sendMessage(ui.input.value, false);
    }
  });
  ui.menuBtn.addEventListener("click", () => setMenu(ui.menu.hidden));
  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape" && ui && !ui.menu.hidden) {
      setMenu(false);
      ui.menuBtn.focus();
    }
  });
  const compose = h(
    "form",
    {
      class: "gd-compose",
      onsubmit: (e) => {
        e.preventDefault();
        sendMessage(ui.input.value, false);
      },
    },
    ui.input,
    ui.send,
  );
  const chat = h(
    "section",
    { class: "gd-chat", "aria-label": "Conversation" },
    ui.chatHead,
    ui.msgs,
    ui.typing,
    h("div", { class: "gd-chat__foot" }, ui.quick, compose, h("p", { class: "gd-keys" }, "Entrée pour envoyer · Maj + Entrée pour aller à la ligne · 1 message toutes les 5 s"), ui.chatError),
    ui.reveal,
  );
  const agents = h("aside", { class: "gd-agents", "aria-label": "Agents" }, h("h2", { class: "gd-coltitle" }, "Les agents du café"), ui.agents, ui.sideNote);
  ui.layout = h("div", { class: "gd-layout", "data-tab": tab }, agents, chat, ui.steps, ui.reveal);
  const brand = h(
    "div",
    { class: "gd-brand" },
    cupLogo(),
    h("div", {}, h("p", { class: "gd-kicker" }, "AI Coffee · GameDay"), h("p", { class: "gd-brand__title" }, game.title)),
  );
  const bar = h(
    "header",
    { class: "gd-bar" },
    brand,
    ui.team,
    ui.phase,
    ui.score,
    ui.clock,
    h("div", { class: "gd-bar__theme" }, soundToggle(), themeToggle()),
    h("div", { class: "gd-menu" }, ui.menuBtn, ui.menu),
  );
  replace(app, bar, ui.note, ui.layout, ui.tabs);
  renderTabs();
}

function setMenu(open) {
  ui.menu.hidden = !open;
  ui.menuBtn.setAttribute("aria-expanded", String(open));
  if (open) renderMenu();
}

// phone menu: what the top bar has no room for
function renderMenu() {
  if (!ui || ui.menu.hidden || !ts) return;
  const { team, state } = ts;
  replace(
    ui.menu,
    h("p", { class: "gd-menu__team" }, teamPicto(team.color), h("b", {}, team.name), rankText()),
    h("p", { class: "gd-small" }, `${me.prenom} · ${phaseLine(currentPhaseLabel())}`),
    state.hostNote ? h("p", { class: "gd-postit" }, state.hostNote) : null,
    soundToggle({ labelled: true }),
    themeToggle({ labelled: true }),
  );
}

const TABS = [
  ["agents", "Agents", "users"],
  ["chat", "Conversation", "chat"],
  ["steps", "Challenge", "folder"],
];

// On a phone the « pousse la porte » panel covers every tab's content: moving
// to another tab counts as « Plus tard » (the agent keeps its « Nouveau » stamp).
function setTab(id) {
  if (revealId) closeReveal();
  tab = id;
  ui.layout.dataset.tab = id;
  renderTabs();
}

function renderTabs() {
  const unreadTotal = [...unread.entries()].filter(([id]) => id !== selected).reduce((a, [, n]) => a + n, 0);
  const pending = (ts?.steps ?? []).filter((s) => s.status !== "validated").length;
  replace(
    ui.tabs,
    TABS.map(([id, label, ico]) => {
      const count = id === "agents" ? unreadTotal : 0;
      return h(
        "button",
        { role: "tab", type: "button", "aria-selected": String(tab === id), onclick: () => setTab(id) },
        h("span", { class: "gd-tabs__ico" }, icon(ico, { size: 22 }), count ? h("span", { class: "gd-count", "aria-label": `${count} non lus` }, String(count)) : null),
        id === "steps" && pending ? `${label} (${pending})` : label,
      );
    }),
  );
}

function currentPhaseLabel() {
  const { state } = ts;
  if (ts.chapters) return phaseOf(ts.chapters.current)?.label ?? "";
  return state.phase ? (phaseOf(state.phase)?.label ?? "") : "Accueil : la partie va commencer";
}

function rankText() {
  const { team, state } = ts;
  if (state.frozen) return h("span", { class: "gd-team__rank" }, "classement gelé");
  if (!team.rank) return null;
  const n = team.of ?? game.teams.length; // teams open as players join: count from the last poll
  return h("span", { class: "gd-team__rank" }, n >= team.rank ? `${ordinal(team.rank)} sur ${n}` : ordinal(team.rank));
}

function renderHeader() {
  const { team, state } = ts;
  replace(ui.team, teamPicto(team.color), h("b", {}, team.name), rankText());
  ui.phase.textContent = phaseLine(currentPhaseLabel());
  replace(ui.score, h("b", {}, String(team.score)), " points");
  ui.note.textContent = state.hostNote ?? "";
  ui.sideNote.textContent = state.hostNote ?? "";
  renderClock();
  renderMenu();
}

function remainingNow() {
  if (!ts || ts.state.remainingSec === null) return null;
  if (ts.state.status !== "running") return ts.state.remainingSec;
  return Math.max(0, ts.state.remainingSec - (Date.now() - polledAt) / 1000);
}

function renderClock() {
  if (!ui || !ts) return;
  const sec = remainingNow();
  ui.clockText.textContent = clockText(ts.state.status, sec) || "--:--";
  ui.clock.classList.toggle("gd-clock--low", sec !== null && sec <= 120);
}

function agentLabel(a) {
  if (a.mystery || !a.available) {
    const from = phaseOf(a.availableFrom);
    return from ? `Arrive : ${phaseShort(from.label)}` : "Arrive plus tard";
  }
  if (a.typing) return "écrit…";
  return a.introduced ? (a.role ?? a.mood ?? "") : "? Demandez-lui qui il est";
}

/** Notes the agents that just arrived, for the « Nouveau » stamp and the reveal panel. */
function trackArrivals() {
  const now = ts.agents.filter((a) => a.available).map((a) => a.id);
  for (const a of ts.agents) if (a.name) knownNames.set(a.id, a.name);
  if (seenAgents) {
    for (const id of now) {
      if (seenAgents.has(id)) continue;
      arrivedAt.set(id, Date.now());
      // an agent arriving during the visit pushes the door: show it once
      if (!dismissed.has(id) && !conversations.size(id)) revealId = id;
    }
  }
  seenAgents = new Set(now);
}

const ARRIVAL_ANIM_MS = 1200;

function pickAgent(id) {
  selected = id;
  unread.set(id, 0);
  if (revealId === id) closeReveal();
  setTab("chat");
  renderAll();
  ui.input.focus();
}

function renderAgents() {
  if (!selected || !ts.agents.find((a) => a.id === selected)?.available) {
    selected = ts.agents.find((a) => a.available)?.id ?? selected ?? ts.agents[0]?.id ?? null;
  }
  replace(
    ui.agents,
    ts.agents.map((a) => {
      if (a.mystery) {
        return h(
          "button",
          { class: "gd-agent gd-agent--mystery", type: "button", disabled: true, "aria-label": `Agent mystère. ${agentLabel(a)}` },
          portrait("mystery", { size: 40 }),
          h("span", { class: "gd-agent__body" }, h("span", { class: "gd-agent__name" }, "Agent mystère"), h("span", { class: "gd-agent__sub" }, agentLabel(a))),
          stamp("Verrouillé", "muted"),
        );
      }
      const count = unread.get(a.id) ?? 0;
      const since = arrivedAt.has(a.id) ? Date.now() - arrivedAt.get(a.id) : Infinity;
      const fresh = arrivedAt.has(a.id) && a.id !== selected && !conversations.size(a.id);
      const current = a.id === selected;
      return h(
        "button",
        {
          class: `gd-agent${fresh ? " gd-agent--new" : ""}${since < ARRIVAL_ANIM_MS ? " gd-agent--arrived" : ""}`,
          type: "button",
          style: since < ARRIVAL_ANIM_MS ? `animation-delay:-${Math.round(since)}ms` : null,
          "aria-pressed": String(current),
          disabled: !a.available,
          onclick: () => pickAgent(a.id),
        },
        portrait(a.id, { size: 40 }),
        h(
          "span",
          { class: "gd-agent__body" },
          h("span", { class: "gd-agent__name" }, a.name, a.available ? h("span", { class: "gd-online", title: "en ligne" }, h("span", { class: "gd-sr" }, " en ligne")) : null),
          h("span", { class: `gd-agent__sub${a.typing ? " gd-agent__sub--typing" : ""}` }, agentLabel(a)),
        ),
        count && !current ? h("span", { class: "gd-count", "aria-label": `${count} nouveaux messages` }, String(count)) : null,
        fresh ? stamp("Nouveau", "lav") : null,
      );
    }),
  );
}

// ---------- the « pousse la porte » panel ----------

function closeReveal() {
  if (revealId) dismissed.add(revealId);
  revealId = null;
  if (ui) renderReveal();
}

let revealShown = null; // agent the panel is built for: never rebuilt (and re-animated) on a poll
function renderReveal() {
  const a = revealId ? ts.agents.find((x) => x.id === revealId && x.available) : null;
  ui.reveal.hidden = !a;
  if ((a?.id ?? null) === revealShown) return;
  revealShown = a?.id ?? null;
  if (!a) return void replace(ui.reveal);
  const talk = h("button", { class: "gd-btn gd-btn--agent", type: "button", onclick: () => pickAgent(a.id) }, `Parler à ${a.name}`);
  replace(
    ui.reveal,
    h("p", { class: "gd-reveal__tag" }, stamp("Nouveau dans le café", "lav")),
    h("div", { class: "gd-reveal__portrait" }, portrait(a.id, { size: 132 })),
    h("h2", { class: "gd-reveal__title" }, `${a.name} pousse la porte`),
    h("p", { class: "gd-lede" }, "Un nouvel agent vient d’entrer au Café Licorne. Il sait peut-être quelque chose : demandez-lui qui il est."),
    h("div", { class: "gd-reveal__actions" }, talk, h("button", { class: "gd-btn", type: "button", onclick: closeReveal }, "Plus tard")),
    h("p", { class: "gd-hand" }, "Méfiez-vous des clients trop aimables…"),
  );
}

// ---------- conversation ----------

let shownAgent = null; // agent whose messages are in ui.msgs
const shownIds = new Set();

/** A bubble; agent lines get the agent's portrait beside them. */
function bubble(m) {
  const node = messageNode(m, document, names());
  if (m.kind !== "agent" && m.kind !== "fallback") return node;
  return h("div", { class: "msg-row" }, portrait(m.agent, { size: 32 }), node);
}

// Appends only new bubbles, so screen readers announce each message once.
function renderMessages({ scroll = false } = {}) {
  const a = ts.agents.find((x) => x.id === selected);
  if (shownAgent !== selected) {
    shownAgent = selected;
    shownIds.clear();
    replace(ui.msgs);
    scroll = true;
  }
  const list = conversations.list(selected);
  const empty = ui.msgs.querySelector(".gd-empty");
  if (!list.length) {
    if (!empty) ui.msgs.append(h("p", { class: "gd-empty" }, a?.available ? "Commencez par lui demander « Qui es-tu ? »." : "Cet agent n’est pas encore disponible."));
    return;
  }
  empty?.remove();
  const atBottom = ui.msgs.scrollHeight - ui.msgs.scrollTop - ui.msgs.clientHeight < 40;
  // a message that sorts before one already shown (a teammate's question
  // arriving after the reply we got directly): rebuild in order
  const lastShown = [...shownIds].sort().at(-1);
  if (lastShown && list.some((m) => !shownIds.has(m.id) && m.id < lastShown)) {
    shownIds.clear();
    replace(ui.msgs);
  }
  for (const m of list) {
    if (shownIds.has(m.id)) continue;
    shownIds.add(m.id);
    ui.msgs.append(bubble(m));
  }
  if (scroll || atBottom) ui.msgs.scrollTop = ui.msgs.scrollHeight;
}

function renderCompose() {
  const found = ts.agents.find((x) => x.id === selected);
  const a = found?.mystery ? null : found;
  const count = conversations.size(selected);
  replace(
    ui.chatHead,
    a ? portrait(a.id, { size: 48 }) : null,
    h(
      "div",
      { class: "gd-chat__who" },
      h("h2", {}, a ? a.name : "Agents"),
      a ? h("p", { class: "gd-chat__sub" }, a.introduced ? `${a.role ?? ""} du Café Licorne` : "? Demandez-lui qui il est", " · ", h("span", { class: "gd-online-text" }, "en ligne")) : null,
    ),
    a ? h("p", { class: "gd-chat__count" }, `${count} message${count > 1 ? "s" : ""} de l’équipe`) : null,
  );
  if (a?.typing || (a && sending && sendingTo === a.id)) replace(ui.typing, portrait(a.id, { size: 32 }), h("p", { class: "gd-typing__bubble" }, `${a.name} écrit`, h("span", { class: "gd-dots" }, h("i"), h("i"), h("i"))));
  else replace(ui.typing);
  const open = ts.state.status === "running" && a?.available;
  const waitMs = sendBlockedUntil - Date.now();
  ui.send.disabled = !open || sending || waitMs > 0;
  ui.input.disabled = !open;
  ui.input.placeholder = a ? `Écrire à ${a.name}…` : "Écrivez à l’agent…";
  // always an icon: on a phone the button shows the icon only (gameday.css)
  const label = sending ? "Envoi…" : waitMs > 0 ? `Envoyer (${Math.ceil(waitMs / 1000)} s)` : "Envoyer";
  ui.send.setAttribute("aria-label", label);
  replace(ui.send, label, icon(waitMs > 0 && !sending ? "clock" : "send", { size: 16 }));
  const asked = a && (a.introduced || conversations.list(a.id).some((m) => m.kind === "user"));
  replace(ui.quick, open && !asked ? h("button", { class: "gd-btn gd-btn--chip", type: "button", disabled: sending || waitMs > 0, onclick: () => sendMessage(INTRO_TEXT, true) }, INTRO_TEXT) : null);
}

function renderChat(opts) {
  renderMessages(opts);
  renderCompose();
}

// ---------- the dossier: steps of the challenge ----------

// The points counter of a just-validated step counts up with CSS (@property
// --gd-n); the number is also in the text for screen readers.
function validatedBlock(s, flash) {
  const pop = flash.kind === "right";
  return h(
    "div",
    { class: `gd-step__done${pop ? " gd-step__done--pop" : ""}`, style: pop ? flash.style : null },
    stamp("Validé", "ok"),
    h("div", { class: "gd-step__done-body" }, h("p", { class: "gd-step__q" }, s.question), h("p", { class: "gd-step__value" }, s.value ?? "")),
    pop ? h("span", { class: "gd-plus", style: `--gd-to:${s.points};${flash.style}`, "aria-label": `+${s.points} points` }) : h("span", { class: "gd-step__pts" }, `+${s.points}`),
  );
}

function stepCard(s) {
  const now = Date.now();
  const locked = s.status !== "validated" && s.lockedUntil > now;
  const flash = flashAttrs(s.id);
  const cls = `gd-step${s.status === "validated" ? " gd-step--done" : locked ? " gd-step--locked" : ""}${flash.kind ? ` gd-step--${flash.kind}` : ""}`;
  if (s.status === "validated") {
    return h("article", { class: cls, style: flash.style }, validatedBlock(s, flash), s.hint ? h("p", { class: "gd-step__hint" }, icon("bulb", { size: 16 }), s.hint) : null);
  }
  const input = h("input", { class: "gd-input", maxlength: 200, "aria-label": `Réponse : ${s.question}`, placeholder: "Votre réponse", disabled: locked, autocomplete: "off" });
  const button = h("button", { class: "gd-btn gd-btn--primary", type: "submit", disabled: locked || ts.state.status !== "running" }, locked ? `${Math.ceil((s.lockedUntil - now) / 1000)} s` : "Valider");
  const form = h(
    "form",
    {
      class: "gd-step__form",
      onsubmit: async (e) => {
        e.preventDefault();
        const value = input.value.trim();
        if (!value) return;
        button.disabled = true;
        // instant feedback: the check takes a server round trip
        button.textContent = "Vérification…";
        input.readOnly = true;
        try {
          const r = await api.answer(g, me.pid, s.id, value);
          const shown = value.length > 40 ? `${value.slice(0, 40)}…` : value;
          if (r.result === "wrong") {
            stepErrors.set(s.id, `« ${shown} » : pas tout à fait.`);
            stepFlash.set(s.id, { kind: "wrong", at: Date.now() });
            play("wrong");
          } else if (r.result === "locked") {
            stepErrors.set(s.id, "Étape bloquée par une erreur récente.");
            stepFlash.set(s.id, { kind: "wrong", at: Date.now() });
            play("wrong");
          } else {
            stepErrors.set(s.id, "");
            stepFlash.set(s.id, { kind: "right", at: Date.now() });
            if (r.result === "validated") play("right");
          }
        } catch (ex) {
          stepErrors.set(s.id, errorText(ex));
        }
        input.blur();
        button.blur();
        if (ui) renderSteps();
        loop?.wake();
      },
    },
    input,
    button,
  );
  // the delay is the live countdown (the button shows the same number)
  const wait = locked ? `Réessayez dans ${Math.ceil((s.lockedUntil - now) / 1000)} s.` : "";
  const msg = [stepErrors.get(s.id), wait].filter(Boolean).join(" ");
  return h(
    "article",
    { class: cls, style: flash.style },
    h("p", { class: "gd-step__q" }, s.question),
    h("p", { class: "gd-step__meta" }, `${s.points} points`),
    form,
    h("p", { class: "gd-error", role: "status" }, msg),
    hintBlock(s),
  );
}

// A paid hint: the first click arms the button, the second one buys it, so
// nobody spends the team's points by accident.
function hintBlock(s) {
  if (s.hint) return h("p", { class: "gd-step__hint" }, icon("bulb", { size: 16 }), s.hint);
  if (s.hintCost === null || s.hintCost === undefined) return null;
  const free = s.hintCost === 0;
  const armed = free || (hintArmed.get(s.id) ?? 0) > Date.now();
  const label = free ? "Indice gratuit" : armed ? `Confirmer : −${s.hintCost} points pour l’équipe` : `Indice · −${s.hintCost} points`;
  const btn = h("button", { class: `gd-btn gd-btn--hint${armed && !free ? " gd-btn--armed" : ""}`, type: "button", disabled: ts.state.status !== "running" }, icon("bulb", { size: 16 }), label);
  btn.addEventListener("click", async () => {
    if (!armed) {
      hintArmed.set(s.id, Date.now() + HINT_CONFIRM_MS);
      renderSteps();
      setTimeout(() => ui && renderSteps(), HINT_CONFIRM_MS + 50);
      return;
    }
    hintArmed.delete(s.id);
    btn.disabled = true;
    try {
      await api.hint(g, me.pid, s.id);
      stepErrors.set(s.id, "");
    } catch (ex) {
      stepErrors.set(s.id, errorText(ex));
    }
    loop?.wake();
  });
  return btn;
}

/** One segment per step: validated, the next to find, still to come. */
function progressRail(steps) {
  const firstOpen = steps.findIndex((s) => s.status !== "validated");
  return h(
    "div",
    { class: "gd-seg", role: "img", "aria-label": `${steps.filter((s) => s.status === "validated").length} étape(s) validée(s) sur ${steps.length}` },
    steps.map((s, i) => h("i", { class: s.status === "validated" ? "gd-seg--done" : i === firstOpen ? "gd-seg--now" : "" })),
  );
}

function dossier({ index, total, label, steps, extra }) {
  const done = steps.filter((s) => s.status === "validated").length;
  const all = steps.length > 0 && done === steps.length;
  return h(
    "article",
    { class: "gd-dossier" },
    index ? h("p", { class: "gd-dossier__tab" }, `Dossier ${index} / ${total}`) : null,
    h("p", { class: "gd-dossier__meta" }, steps.length ? (all ? `${steps.length} étape${steps.length > 1 ? "s" : ""} sur ${steps.length}` : `Étape ${done + 1} sur ${steps.length}`) : "", all ? stamp("Terminé", "ok") : stamp("En cours", "honey")),
    h("h2", { class: "gd-dossier__title" }, phaseTitle(label)),
    steps.length ? progressRail(steps) : null,
    steps.map(stepCard),
    extra,
  );
}

function renderSteps() {
  // keep focus and typed text: never rebuild under a player typing an answer
  if (ui.steps.contains(document.activeElement) && document.activeElement.tagName === "INPUT") return;
  const { steps, state } = ts;
  if (state.status === "lobby" || !steps.length) {
    replace(
      ui.steps,
      h(
        "article",
        { class: "gd-dossier gd-dossier--empty" },
        h("h2", { class: "gd-dossier__title" }, state.status === "ended" ? "Partie terminée" : "Pas encore de dossier"),
        h("p", {}, state.status === "ended" ? "Regardez l’écran partagé pour le podium." : "Les étapes apparaissent au lancement de chaque challenge."),
      ),
    );
    return;
  }
  if (!ts.chapters) {
    replace(ui.steps, dossier({ label: phaseOf(state.phase)?.label ?? "Étapes", steps }));
    return;
  }
  // self-paced: one folder per chapter; the team plays any opened one
  const { list, current, next } = ts.chapters;
  if (!chapterTab || !list.some((c) => c.id === chapterTab && c.opened)) chapterTab = current;
  const tabs = h(
    "div",
    { class: "gd-chapters", role: "tablist", "aria-label": "Challenges" },
    list.map((c) =>
      h(
        "button",
        {
          role: "tab",
          type: "button",
          class: `gd-chapter${c.id === current ? " gd-chapter--current" : ""}${c.total && c.done === c.total ? " gd-chapter--done" : ""}`,
          "aria-selected": String(c.id === chapterTab),
          disabled: !c.opened,
          title: c.label,
          onclick: () => {
            chapterTab = c.id;
            renderSteps();
          },
        },
        c.opened ? null : icon("lock", { size: 12 }),
        h("span", {}, phaseShort(c.label)),
        c.opened ? h("span", { class: "gd-chapter__n" }, `${c.done}/${c.total}`) : null,
      ),
    ),
  );
  const index = list.findIndex((c) => c.id === chapterTab);
  const shown = list[index];
  const prevScroll = ui.steps.querySelector(".gd-chapters")?.scrollLeft ?? 0;
  replace(
    ui.steps,
    tabs,
    dossier({
      index: index + 1,
      total: list.length,
      label: shown.label,
      steps: steps.filter((s) => s.phase === chapterTab),
      extra: chapterTab === current && next ? advanceBlock(list.find((c) => c.id === next)) : null,
    }),
    chapterTab !== current ? h("p", { class: "gd-hand" }, "Challenge précédent : ses étapes rapportent toujours tous leurs points.") : null,
  );
  // the strip is rebuilt on every poll: keep where the player scrolled it,
  // and bring the selected chip into view only when the selection changes
  tabs.scrollLeft = prevScroll;
  if (chipsShownFor !== chapterTab) {
    chipsShownFor = chapterTab;
    keepChipInView(tabs);
  }
}

let chipsShownFor = null; // chapter whose chip was last scrolled into view

/** Scrolls the challenge strip (instantly) so its selected chip is fully visible. */
function keepChipInView(strip) {
  const chip = strip.querySelector('[aria-selected="true"]');
  if (!chip) return;
  const pad = 8;
  const left = chip.offsetLeft;
  const right = left + chip.offsetWidth;
  if (left < strip.scrollLeft) strip.scrollLeft = Math.max(0, left - pad);
  else if (right > strip.scrollLeft + strip.clientWidth) strip.scrollLeft = right - strip.clientWidth + pad;
}

// « Passer au suivant »: two clicks, like a paid hint, so nobody skips by accident.
let advanceArmedUntil = 0;
let advancing = false;
function advanceBlock(nextChapter) {
  const armed = advanceArmedUntil > Date.now();
  const btn = h(
    "button",
    { class: `gd-btn gd-btn--ghost${armed ? " gd-btn--armed" : ""}`, type: "button", disabled: advancing },
    armed ? `Confirmer : ouvrir « ${phaseShort(nextChapter.label)} »` : "Passer au challenge suivant",
  );
  btn.addEventListener("click", async () => {
    if (advanceArmedUntil <= Date.now()) {
      advanceArmedUntil = Date.now() + HINT_CONFIRM_MS;
      renderSteps();
      setTimeout(() => ui && renderSteps(), HINT_CONFIRM_MS + 50);
      return;
    }
    advanceArmedUntil = 0;
    advancing = true;
    try {
      await api.advance(g, me.pid, nextChapter.id);
    } catch (ex) {
      if (ex.code !== "stale_chapter") ui.chatError.textContent = errorText(ex);
    } finally {
      advancing = false;
      loop?.wake();
    }
  });
  return h(
    "div",
    { class: "gd-advance" },
    h("p", { class: "gd-advance__next" }, icon("lock", { size: 14 }), `Ensuite : ${phaseShort(nextChapter.label)}`),
    btn,
    h("p", { class: "gd-small" }, "Bloqués ? Ouvrez le challenge suivant : celui-ci reste ouvert et vous pourrez y revenir. Il s’ouvre aussi tout seul quand toutes ses étapes sont validées."),
  );
}

function renderAll(opts) {
  renderHeader();
  renderAgents();
  renderChat(opts);
  renderReveal();
  renderSteps();
  renderTabs();
}

// ---------- the team brought Nova back: a 20-second fireworks show ----------

const FETE_MS = 20_000;
let fete = null; // { root, show, restoreFocus, onKey }

/** Once per device and per finish (a restarted game can be finished again). */
function feteKey(finished) {
  return `${STORAGE}-fete-${ts.team.id}-${finished.at}`;
}

function seenFete(finished) {
  try {
    return localStorage.getItem(feteKey(finished)) === "1";
  } catch {
    return false;
  }
}

function rememberFete(finished) {
  try {
    localStorage.setItem(feteKey(finished), "1");
  } catch {
    /* private mode: it may play again after a reload */
  }
}

function closeFete() {
  if (!fete) return;
  const { root, show, restoreFocus, onKey } = fete;
  fete = null;
  show.stop();
  document.removeEventListener("keydown", onKey);
  root.classList.add("gd-fete--out");
  // the fade-out is 0.01 ms with reduced motion: remove right after it either way
  setTimeout(() => root.remove(), prefersReducedMotion() ? 0 : 400);
  if (restoreFocus?.isConnected) restoreFocus.focus();
}

/**
 * Full-screen fireworks over the game, with a card that names the team and
 * its arrival rank. The card stays until closed (button, Échap, or a click
 * outside it); the sky empties on its own after FETE_MS. Reduced motion:
 * the card alone, with a still golden halo.
 */
function celebrate(finished) {
  if (fete || seenFete(finished)) return;
  rememberFete(finished);
  const first = finished.rank === 1;
  const sky = h("canvas", { class: "gd-fete__sky", "aria-hidden": "true" });
  const close = h("button", { class: "gd-btn gd-btn--primary", type: "button" }, "Continuer l’enquête");
  const card = h(
    "div",
    { class: "gd-fete__card", role: "dialog", "aria-modal": "true", "aria-labelledby": "gd-fete-title", "aria-describedby": "gd-fete-text" },
    h("div", { class: "gd-fete__badge" }, teamPicto(ts.team.color, { size: 44 })),
    h("p", { class: "gd-kicker" }, `Mission accomplie · ${ts.team.name}`),
    h("h2", { class: "gd-fete__title", id: "gd-fete-title" }, "Nova est de retour\u00a0!"),
    h(
      "p",
      { class: "gd-fete__text", id: "gd-fete-text" },
      // team names are often plural (« Les Baobabs »): no verb to agree with them
      first ? "Vous êtes la première équipe à ramener Nova au Café Licorne." : `Vous êtes la ${finished.rank}e équipe à ramener Nova au Café Licorne.`,
    ),
    h("p", { class: "gd-fete__score" }, h("span", {}, String(ts.team.score)), " points"),
    h("p", { class: "gd-small" }, "Les challenges encore ouverts rapportent toujours des points. Rendez-vous sur l’écran partagé pour le podium."),
    close,
  );
  const root = h("div", { class: `gd-fete${first ? " gd-fete--first" : ""}`, style: `--team:${tokenColor(ts.team.color)}` }, sky, card);
  document.body.append(root);
  const onKey = (e) => {
    if (e.key === "Escape") closeFete();
    // keep Tab on the only control while the dialog is open
    if (e.key === "Tab") {
      e.preventDefault();
      close.focus();
    }
  };
  close.addEventListener("click", closeFete);
  root.addEventListener("click", (e) => e.target === root && closeFete());
  document.addEventListener("keydown", onKey);
  const show = fireworks(sky, {
    durationMs: FETE_MS,
    // the team's colour most, then the café's gold, turquoise, lavender and green
    colors: [tokenColor(ts.team.color), "var(--gd-c-accent)", "var(--gd-agent)", "var(--gd-lav)", "var(--gd-ok)"],
  });
  fete = { root, show, restoreFocus: document.activeElement, onKey };
  close.focus();
  play("fanfare");
}

// ---------- polling and actions ----------

/** Adds server messages; true when one was new or replaced a local bubble. */
function absorb(messages) {
  const { added, dropped } = conversations.absorb(messages);
  for (const agent of added) if (agent !== selected) unread.set(agent, (unread.get(agent) ?? 0) + 1);
  unshow(dropped);
  return added.length > 0 || dropped.length > 0;
}

async function tick() {
  try {
    let next = await api.teamState(g, me.pid, cursor);
    if (ts && next.team.id !== ts.team.id) {
      // The host moved this player: drop the old team's chat and load the
      // new team's whole history, which the old cursor would skip.
      conversations.clear();
      unread.clear();
      shownAgent = null;
      cursor = "";
      next = await api.teamState(g, me.pid, "");
    }
    polledAt = Date.now();
    if (ts && next.team.id === ts.team.id && teammateValidated(ts.steps, next.steps)) play("teammate");
    const added = absorb(next.messages);
    cursor = next.cursor || cursor;
    ts = next;
    trackArrivals();
    // a newly opened chapter takes the steps panel
    if (ts.chapters && ts.chapters.current !== lastChapter) {
      if (lastChapter !== null) chapterTab = ts.chapters.current;
      lastChapter = ts.chapters.current;
    }
    if (isWaiting(ts.state)) renderWait();
    else {
      if (!ui) buildGameView();
      renderAll({ scroll: added });
    }
    if (ts.team.finished) celebrate(ts.team.finished);
  } catch (err) {
    if (err instanceof ApiError && err.status === 404 && err.code === "unknown_player") {
      store.clear();
      me = null;
      loop?.stop();
      loop = null;
      renderJoin("Vous ne faites plus partie de la partie (session expirée ou retirée par les animateurs) : rejoignez-la à nouveau.");
      return;
    }
    if (ui) ui.chatError.textContent = errorText(err);
    if (wait) wait.error.textContent = errorText(err);
    throw err;
  }
}

/**
 * True when a step turned validated since the last poll without this player
 * answering it (their own answer already played its sound).
 */
function teammateValidated(before, after) {
  const was = new Map(before.map((s) => [s.id, s.status]));
  return after.some((s) => s.status === "validated" && was.has(s.id) && was.get(s.id) !== "validated" && stepFlash.get(s.id)?.kind !== "right");
}

// The question shows at once, before the server answers: the agent's reply
// takes seconds and a chat that shows nothing meanwhile feels frozen. "~"
// sorts after every real id, so the local bubble stays last until replaced.
// The server stores the question before asking the LLM, so a poll made while
// the agent writes already returns it: its clientId then replaces the local
// bubble (see lib/conversations.js) instead of showing a second copy.
let localSeq = 0;

/** Rebuilds the list when a removed bubble is on screen. */
function unshow(ids) {
  if (!ui || !ids.some((id) => shownIds.has(id))) return;
  shownIds.clear();
  replace(ui.msgs);
}

function dropLocal(clientId) {
  const id = conversations.dropPending(clientId);
  if (id) unshow([id]);
}

async function sendMessage(text, intro) {
  const value = text.trim();
  if (!selected || sending || (!value && !intro)) return;
  const agent = selected;
  const localId = `${agent}/~local-${++localSeq}`;
  const clientId = newClientId();
  sending = true;
  sendingTo = agent;
  ui.chatError.textContent = "";
  conversations.addPending({ id: localId, kind: "user", agent, by: me.prenom, text: value || INTRO_TEXT, table: null, at: new Date().toISOString() }, clientId);
  if (!intro) ui.input.value = "";
  renderChat({ scroll: true });
  try {
    const { message, asked } = await api.message(g, me.pid, agent, value, intro, clientId);
    absorb(asked ? [asked, message] : [message]);
    dropLocal(clientId); // a server that does not echo the clientId
    sendBlockedUntil = Date.now() + 5000;
  } catch (err) {
    dropLocal(clientId);
    if (!intro && !ui.input.value) ui.input.value = value; // give the text back to retry
    ui.chatError.textContent = errorText(err);
    if (err.code === "slow_down") sendBlockedUntil = Date.now() + (err.retryInMs ?? 5000);
  } finally {
    sending = false;
    sendingTo = null;
    renderChat({ scroll: true });
    loop?.wake();
  }
}

function startGame() {
  ui = null;
  wait = null;
  replace(app, h("p", { class: "gd-lead" }, "Chargement…"));
  loop = pacedLoop({
    role: "team",
    table: GAMEDAY_DELAYS,
    tick,
    status: () => (ts?.agents.some((a) => a.typing) ? "typing" : (ts?.state.status ?? "lobby")),
    signature: () => `${cursor}|${ts?.state.phase}|${ts?.chapters?.current}|${ts?.state.status}|${ts?.team.score}|${ts?.team.finished?.at ?? ""}`,
    onPause: () => {
      const line = ui?.chatError ?? wait?.error;
      if (line) line.textContent = "En pause faute d’activité : touchez l’écran pour reprendre.";
    },
    onResume: () => {
      const line = ui?.chatError ?? wait?.error;
      if (line) line.textContent = "";
    },
  });
}

// one-second refresh for the clock and the lock countdowns
setInterval(() => {
  if (wait) return void renderWaitClock();
  if (!ts || !ui) return;
  renderClock();
  const now = Date.now();
  if (ts.steps.some((s) => s.lockedUntil > now - 1000) || sendBlockedUntil > now - 1000) {
    renderCompose();
    renderSteps();
    renderAgents();
  }
}, 1000);

async function boot() {
  unlockOnGesture();
  try {
    game = await api.game(g);
  } catch (err) {
    replace(app, h("p", { class: "gd-lead" }, errorText(err)));
    return;
  }
  document.title = `${game.title} · GameDay AI Coffee`;
  if (me?.pid) startGame();
  else renderJoin();
}

boot();
