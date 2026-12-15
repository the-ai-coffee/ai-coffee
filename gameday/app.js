// GameDay team screen: join, then agents | chat | steps. Polls team-state at
// the GAMEDAY_DELAYS cadence; the chat is kept per agent and only grows.
import { pacedLoop } from "../quiz/lib/pacing.js";
import { cleanPseudo } from "../quiz/lib/pseudo.js";
import { ApiError, api } from "./lib/api.js";
import { messageNode } from "./lib/chat.js";
import { GAMEDAY_DELAYS, clockText } from "./lib/clock.js";
import { errorText, h, replace, tokenColor } from "./lib/dom.js";
import { themeToggle } from "./lib/theme.js";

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
let tab = "chat";
let chapterTab = null; // chapter shown in the steps panel (self-paced block)
let lastChapter = null; // the team's current chapter at the previous poll
let sendBlockedUntil = 0;
let sending = false;
const conversations = new Map(); // agent → Map(id → message)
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
const CAFE_IMAGE = "media/cafe-licorne.svg";
const CAFE_ALT = "La devanture du Café Licorne, porte entrouverte, avec une pancarte « Bientôt »";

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
const initial = (name) => (name ?? "?").replace(/^M\.\s*/, "").charAt(0).toUpperCase();

// ---------- join ----------

// The join form refreshes the team list: the host often creates the teams
// after players have opened the page.
const JOIN_REFRESH_MS = 3000;
let joinTimer = null;

function stopJoinRefresh() {
  clearInterval(joinTimer);
  joinTimer = null;
}

function renderJoin(error = "") {
  stopJoinRefresh();
  const prenom = h("input", { id: "prenom", class: "gd-input", maxlength: 30, autocomplete: "given-name", required: true, value: me?.prenom ?? "" });
  const team = h("select", { id: "team", class: "gd-select" });
  const noTeams = h("p", { class: "gd-small", role: "status" });
  const fillTeams = (teams) => {
    const picked = team.value;
    replace(team, h("option", { value: "" }, "L'équipe prévue pour moi"), teams.map((t) => h("option", { value: t.id }, t.name)));
    if (teams.some((t) => t.id === picked)) team.value = picked;
    noTeams.textContent = teams.length ? "" : "Aucune équipe pour l'instant : les animateurs les créent. La liste se met à jour toute seule.";
  };
  fillTeams(game.teams);
  joinTimer = setInterval(async () => {
    try {
      game = await api.game(g);
      if (document.activeElement !== team) fillTeams(game.teams);
    } catch {
      // keep the current list; the next refresh tries again
    }
  }, JOIN_REFRESH_MS);
  const err = h("p", { class: "gd-error", role: "alert" }, error);
  const submit = h("button", { class: "gd-btn gd-btn--primary", type: "submit" }, "Rejoindre");
  const form = h(
    "form",
    {
      class: "gd-join",
      onsubmit: async (e) => {
        e.preventDefault();
        const clean = cleanPseudo(prenom.value);
        if (!clean) return void (err.textContent = errorText({ code: "invalid_prenom" }));
        submit.disabled = true;
        try {
          me = await api.join(g, clean, team.value || undefined);
          stopJoinRefresh();
          store.set(me);
          startGame();
        } catch (ex) {
          err.textContent = errorText(ex);
          if (ex.code === "unknown_team") team.focus();
          submit.disabled = false;
        }
      },
    },
    h("img", { class: "gd-cafe gd-cafe--join", src: CAFE_IMAGE, alt: CAFE_ALT, width: 800, height: 500 }),
    h("p", { class: "gd-kicker" }, "AI Coffee · GameDay"),
    h("h1", { class: "gd-title gd-title--glitch", "data-text": game.title }, game.title),
    h("p", { class: "gd-alert" }, "Alerte : Nova, l'agent IA du Café Licorne, ne répond plus"),
    h("p", { class: "gd-muted" }, "Nova, l'agent qui orchestre le Café Licorne, a disparu. Votre équipe enquête en interrogeant les autres agents."),
    h("div", { class: "gd-field" }, h("label", { for: "prenom" }, "Votre prénom"), prenom),
    h(
      "div",
      { class: "gd-field" },
      h("label", { for: "team" }, "Votre équipe"),
      team,
      noTeams,
      h("span", { class: "gd-small" }, "Laissez « L'équipe prévue » si vous vous êtes inscrit : on vous place automatiquement."),
    ),
    h("p", { class: "gd-notice" }, "Vos messages sont envoyés à une IA (DeepSeek). N'y mettez aucune information personnelle."),
    err,
    submit,
  );
  replace(app, form, themeToggle({ floating: true }));
  prenom.focus();
}

// ---------- waiting view ----------

function buildWaitView() {
  ui = null;
  wait = {
    team: h("p", { class: "gd-wait__team" }),
    clock: h("p", { class: "gd-wait__clock", "aria-label": "Ouverture dans" }),
    note: h("p", { class: "gd-note", "aria-live": "polite" }),
    error: h("p", { class: "gd-error", role: "status" }),
  };
  replace(
    app,
    h(
      "section",
      { class: "gd-wait" },
      h("img", { class: "gd-cafe", src: CAFE_IMAGE, alt: CAFE_ALT, width: 800, height: 500 }),
      h("p", { class: "gd-kicker" }, "AI Coffee · GameDay"),
      h("h1", { class: "gd-title gd-title--glitch", "data-text": game.title }, game.title),
    h("p", { class: "gd-alert" }, "Alerte : Nova, l'agent IA du Café Licorne, ne répond plus"),
      wait.team,
      h("p", { class: "gd-wait__lead" }, "Le Café Licorne n'a pas encore ouvert ses portes."),
      h("p", { class: "gd-muted" }, "Restez dans la salle principale. Votre écran d'enquête s'ouvrira tout seul au lancement de la prise en main."),
      wait.clock,
      wait.note,
      wait.error,
    ),
    themeToggle({ floating: true }),
  );
}

function renderWait() {
  if (!wait) buildWaitView();
  const { team, state } = ts;
  replace(wait.team, h("span", { class: "gd-dot", style: `background:${tokenColor(team.color)}` }), `${me.prenom} · ${team.name}`);
  wait.note.textContent = state.hostNote ?? "";
  renderWaitClock();
}

function renderWaitClock() {
  if (!wait || !ts) return;
  const sec = remainingNow();
  wait.clock.textContent = Number.isFinite(sec) ? `Ouverture prévue dans ${clockText(ts.state.status, sec)}` : "";
}

// ---------- game view ----------

function buildGameView() {
  wait = null;
  ui = {
    team: h("div", { class: "gd-team" }),
    rank: h("div", { class: "gd-stat" }),
    score: h("div", { class: "gd-stat" }),
    phase: h("div", { class: "gd-phase" }),
    clock: h("div", { class: "gd-clock", "aria-label": "Temps restant" }),
    note: h("p", { class: "gd-note", "aria-live": "polite" }),
    agents: h("nav", { class: "gd-agents", "aria-label": "Agents" }),
    chatTitle: h("h2", {}),
    chatSub: h("p", { class: "gd-small" }),
    msgs: h("div", { class: "gd-msgs", "aria-live": "polite", "aria-relevant": "additions" }),
    typing: h("p", { class: "gd-typing" }),
    quick: h("div", { class: "gd-quick" }),
    input: h("textarea", { class: "gd-textarea", maxlength: 400, rows: 2, "aria-label": "Votre message", placeholder: "Écrivez à l'agent…" }),
    send: h("button", { class: "gd-btn gd-btn--primary", type: "submit" }, "Envoyer"),
    chatError: h("p", { class: "gd-error", role: "status" }),
    steps: h("section", { class: "gd-steps", "aria-label": "Étapes" }),
    layout: null,
    tabs: h("nav", { class: "gd-tabs", role: "tablist" }),
  };
  ui.input.addEventListener("keydown", (e) => {
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      sendMessage(ui.input.value, false);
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
    h("div", { class: "gd-chat__head" }, ui.chatTitle, ui.chatSub),
    ui.msgs,
    ui.typing,
    ui.quick,
    compose,
    h("div", { class: "gd-quick" }, ui.chatError),
  );
  ui.layout = h("div", { class: "gd-layout", "data-tab": tab }, ui.agents, chat, ui.steps);
  const bar = h("header", { class: "gd-bar" }, ui.team, ui.rank, ui.score, ui.phase, ui.clock, themeToggle(), ui.note);
  replace(app, bar, ui.layout, ui.tabs);
  renderTabs();
}

function renderTabs() {
  const button = (id, label) =>
    h(
      "button",
      {
        role: "tab",
        "aria-selected": String(tab === id),
        onclick: () => {
          tab = id;
          ui.layout.dataset.tab = id;
          renderTabs();
        },
      },
      label,
    );
  const pending = (ts?.steps ?? []).filter((s) => s.status !== "validated").length;
  replace(ui.tabs, button("chat", "Chat"), button("steps", pending ? `Étapes (${pending})` : "Étapes"));
}

function renderHeader() {
  const { team, state } = ts;
  replace(ui.team, h("span", { class: "gd-dot", style: `background:${tokenColor(team.color)}` }), team.name);
  replace(ui.rank, h("b", {}, state.frozen ? "gelé" : team.rank ? `${team.rank}${team.rank === 1 ? "er" : "e"}` : "–"), h("span", {}, "rang"));
  replace(ui.score, h("b", {}, String(team.score)), h("span", {}, "points"));
  ui.phase.textContent = ts.chapters
    ? `${phaseOf(ts.chapters.current)?.label ?? ""} · à votre rythme`
    : state.phase
      ? (phaseOf(state.phase)?.label ?? "")
      : "Accueil : la partie va commencer";
  ui.note.textContent = state.hostNote ?? "";
  renderClock();
}

function remainingNow() {
  if (!ts || ts.state.remainingSec === null) return null;
  if (ts.state.status !== "running") return ts.state.remainingSec;
  return Math.max(0, ts.state.remainingSec - (Date.now() - polledAt) / 1000);
}

function renderClock() {
  if (!ui || !ts) return;
  const sec = remainingNow();
  ui.clock.textContent = clockText(ts.state.status, sec) || "--:--";
  ui.clock.classList.toggle("gd-clock--low", sec !== null && sec <= 120);
}

function agentLabel(a, info) {
  const now = Date.now();
  if (a.mystery) {
    const from = phaseOf(a.availableFrom);
    return from ? `Arrive : ${from.label.split(" : ")[0]}` : "Arrive plus tard";
  }
  if (!a.available) {
    const from = phaseOf(info?.availableFrom);
    return from ? `Arrive : ${from.label.split(" : ")[0]}` : "Pas encore là";
  }
  if (a.mutedUntil && a.mutedUntil > now) return `Muet encore ${Math.ceil((a.mutedUntil - now) / 1000)} s`;
  if (a.typing) return "écrit…";
  return a.introduced ? (a.role ?? info?.mood ?? "") : "? Demandez-lui qui il est";
}

/** Notes the agents that just arrived, for the « Nouveau » badge and the reveal animation. */
function trackArrivals() {
  const now = ts.agents.filter((a) => a.available).map((a) => a.id);
  for (const a of ts.agents) if (a.name) knownNames.set(a.id, a.name);
  if (seenAgents) for (const id of now) if (!seenAgents.has(id)) arrivedAt.set(id, Date.now());
  seenAgents = new Set(now);
}

const ARRIVAL_ANIM_MS = 1200;

function renderAgents() {
  if (!selected || !ts.agents.find((a) => a.id === selected)?.available) {
    selected = ts.agents.find((a) => a.available)?.id ?? selected ?? ts.agents[0]?.id ?? null;
  }
  replace(
    ui.agents,
    ts.agents.map((a) => {
      const info = a;
      if (a.mystery) {
        return h(
          "button",
          { class: "gd-agent gd-agent--mystery", disabled: true, "aria-label": `Agent mystère. ${agentLabel(a, info)}` },
          h("span", { class: "gd-avatar", "aria-hidden": "true" }, "?"),
          h("span", { class: "gd-agent__name" }, "Agent mystère"),
          h("span", { class: "gd-agent__sub" }, agentLabel(a, info)),
        );
      }
      const muted = a.mutedUntil && a.mutedUntil > Date.now();
      const count = unread.get(a.id) ?? 0;
      const since = arrivedAt.has(a.id) ? Date.now() - arrivedAt.get(a.id) : Infinity;
      const fresh = arrivedAt.has(a.id) && a.id !== selected && !conversations.get(a.id)?.size;
      return h(
        "button",
        {
          class: `gd-agent${since < ARRIVAL_ANIM_MS ? " gd-agent--arrived" : ""}`,
          style: since < ARRIVAL_ANIM_MS ? `animation-delay:-${Math.round(since)}ms` : null,
          "aria-pressed": String(a.id === selected),
          disabled: !a.available,
          onclick: () => {
            selected = a.id;
            unread.set(a.id, 0);
            tab = "chat";
            ui.layout.dataset.tab = "chat";
            renderAll();
            ui.input.focus();
          },
        },
        h("span", { class: "gd-avatar", style: `background:${tokenColor(info?.color)}`, "aria-hidden": "true" }, a.introduced ? initial(a.name) : "?"),
        h(
          "span",
          { class: "gd-agent__name" },
          a.name,
          count && a.id !== selected ? h("span", { class: "gd-badge", "aria-label": `${count} nouveaux` }, String(count)) : null,
          fresh ? h("span", { class: "gd-new" }, "Nouveau") : null,
        ),
        h("span", { class: "gd-agent__sub" }, muted ? `🔇 ${agentLabel(a, info)}` : agentLabel(a, info)),
      );
    }),
  );
}

let shownAgent = null; // agent whose messages are in ui.msgs
const shownIds = new Set();

// Appends only new bubbles, so screen readers announce each message once.
function renderMessages({ scroll = false } = {}) {
  const a = ts.agents.find((x) => x.id === selected);
  if (shownAgent !== selected) {
    shownAgent = selected;
    shownIds.clear();
    replace(ui.msgs);
    scroll = true;
  }
  const list = [...(conversations.get(selected)?.values() ?? [])].sort((x, y) => (x.id < y.id ? -1 : 1));
  const empty = ui.msgs.querySelector(".gd-empty");
  if (!list.length) {
    if (!empty) ui.msgs.append(h("p", { class: "gd-small gd-empty" }, a?.available ? "Commencez par lui demander « Qui es-tu ? »." : "Cet agent n'est pas encore disponible."));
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
    ui.msgs.append(messageNode(m, document, names()));
  }
  if (scroll || atBottom) ui.msgs.scrollTop = ui.msgs.scrollHeight;
}

function renderCompose() {
  const found = ts.agents.find((x) => x.id === selected);
  const a = found?.mystery ? null : found;
  ui.chatTitle.textContent = a ? a.name : "Agents";
  ui.chatSub.textContent = a ? agentLabel(a, agentInfo(selected)) : "";
  ui.typing.textContent = a?.typing ? `${a.name} écrit…` : "";
  const muted = a?.mutedUntil && a.mutedUntil > Date.now();
  const open = ts.state.status === "running" && a?.available && !muted;
  const waitMs = sendBlockedUntil - Date.now();
  ui.send.disabled = !open || sending || waitMs > 0;
  ui.input.disabled = !open;
  ui.send.textContent = sending ? "Envoi…" : waitMs > 0 ? `Envoyer (${Math.ceil(waitMs / 1000)} s)` : "Envoyer";
  replace(ui.quick, open ? h("button", { class: "gd-btn gd-btn--small", type: "button", disabled: sending || waitMs > 0, onclick: () => sendMessage(INTRO_TEXT, true) }, INTRO_TEXT) : null);
}

function renderChat(opts) {
  renderMessages(opts);
  renderCompose();
}

function stepCard(s) {
  const now = Date.now();
  const locked = s.status !== "validated" && s.lockedUntil > now;
  const flash = flashAttrs(s.id);
  const cls = `gd-card${s.status === "validated" ? " gd-card--done" : locked ? " gd-card--locked" : ""}${flash.kind ? ` gd-card--${flash.kind}` : ""}`;
  const head = [
    h("span", { class: "gd-card__pts" }, `${s.points} pts`),
    h("p", { class: "gd-card__q" }, s.question),
  ];
  if (s.status === "validated") {
    return h("article", { class: cls, style: flash.style }, head, h("p", { class: "gd-card__ok" }, `✓ Validée : ${s.value ?? ""}`), s.hint ? h("p", { class: "gd-card__hint" }, `💡 ${s.hint}`) : null);
  }
  const input = h("input", { class: "gd-input", maxlength: 200, "aria-label": `Réponse : ${s.question}`, disabled: locked, autocomplete: "off" });
  const button = h("button", { class: "gd-btn gd-btn--accent", type: "submit", disabled: locked || ts.state.status !== "running" }, locked ? `${Math.ceil((s.lockedUntil - now) / 1000)} s` : "Valider");
  const form = h(
    "form",
    {
      onsubmit: async (e) => {
        e.preventDefault();
        const value = input.value.trim();
        if (!value) return;
        button.disabled = true;
        try {
          const r = await api.answer(g, me.pid, s.id, value);
          const shown = value.length > 40 ? `${value.slice(0, 40)}…` : value;
          if (r.result === "wrong") {
            stepErrors.set(s.id, `✗ « ${shown} » : mauvaise réponse. Réessayez dans 15 s.`);
            stepFlash.set(s.id, { kind: "wrong", at: Date.now() });
          } else if (r.result === "locked") {
            stepErrors.set(s.id, "Étape bloquée par une erreur récente.");
            stepFlash.set(s.id, { kind: "wrong", at: Date.now() });
          } else {
            stepErrors.set(s.id, "✓ Bonne réponse !");
            stepFlash.set(s.id, { kind: "right", at: Date.now() });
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
  const msg = stepErrors.get(s.id) || (locked ? `Bloquée : réessayer dans ${Math.ceil((s.lockedUntil - now) / 1000)} s` : "");
  return h("article", { class: cls, style: flash.style }, head, form, hintBlock(s), h("p", { class: "gd-error", role: "status" }, msg));
}

// A paid hint: the first click arms the button, the second one buys it, so
// nobody spends the team's points by accident.
function hintBlock(s) {
  if (s.hint) return h("p", { class: "gd-card__hint" }, `💡 ${s.hint}`);
  if (s.hintCost === null || s.hintCost === undefined) return null;
  const free = s.hintCost === 0;
  const armed = free || (hintArmed.get(s.id) ?? 0) > Date.now();
  const label = free ? "💡 Indice (gratuit)" : armed ? `Confirmer : −${s.hintCost} pts pour l'équipe` : `💡 Indice (−${s.hintCost} pts)`;
  const btn = h("button", { class: `gd-btn gd-btn--hint${armed && !free ? " gd-btn--armed" : ""}`, type: "button", disabled: ts.state.status !== "running" }, label);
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
  return h("div", { class: "gd-card__hintbar" }, btn);
}

function renderSteps() {
  // keep focus and typed text: never rebuild under a player typing an answer
  if (ui.steps.contains(document.activeElement) && document.activeElement.tagName === "INPUT") return;
  const { steps, state } = ts;
  const title = h("h2", {}, "Étapes");
  if (state.status === "lobby" || !steps.length) {
    replace(ui.steps, title, h("p", { class: "gd-small" }, state.status === "ended" ? "Partie terminée : regardez l'écran partagé pour le podium." : "Les étapes apparaissent au lancement de chaque challenge."));
    return;
  }
  if (!ts.chapters) return void replace(ui.steps, title, steps.map(stepCard));
  // self-paced: one tab per chapter; the team plays any opened one
  const { list, current, next } = ts.chapters;
  if (!chapterTab || !list.some((c) => c.id === chapterTab && c.opened)) chapterTab = current;
  const short = (label) => label.split(" : ")[0];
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
          style: `--p:${c.total ? c.done / c.total : 0}`,
          onclick: () => {
            chapterTab = c.id;
            renderSteps();
          },
        },
        h("span", { class: "gd-chapter__name" }, c.opened ? `${short(c.label)} ${c.done}/${c.total}` : `🔒 ${short(c.label)}`),
      ),
    ),
  );
  const shown = list.find((c) => c.id === chapterTab);
  replace(
    ui.steps,
    title,
    tabs,
    h("p", { class: "gd-chapter__label" }, shown.label),
    steps.filter((s) => s.phase === chapterTab).map(stepCard),
    chapterTab === current && next ? advanceBlock(list.find((c) => c.id === next)) : null,
    chapterTab !== current ? h("p", { class: "gd-small" }, "Challenge précédent : ses étapes rapportent toujours tous leurs points.") : null,
  );
}

// « Passer au suivant »: two clicks, like a paid hint, so nobody skips by accident.
let advanceArmedUntil = 0;
let advancing = false;
function advanceBlock(nextChapter) {
  const armed = advanceArmedUntil > Date.now();
  const btn = h("button", { class: `gd-btn gd-btn--small${armed ? " gd-btn--armed" : ""}`, type: "button", disabled: advancing }, armed ? `Confirmer : ouvrir « ${nextChapter.label.split(" : ")[0]} »` : `Passer au challenge suivant`);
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
    btn,
    h("p", { class: "gd-small" }, "Bloqués ? Ouvrez le challenge suivant : celui-ci reste ouvert et vous pourrez y revenir. Il s'ouvre aussi tout seul quand toutes ses étapes sont validées."),
  );
}

function renderAll(opts) {
  renderHeader();
  renderAgents();
  renderChat(opts);
  renderSteps();
  renderTabs();
}

// ---------- polling and actions ----------

function absorb(messages) {
  let added = false;
  for (const m of messages) {
    const conv = conversations.get(m.agent) ?? new Map();
    if (!conv.has(m.id)) {
      added = true;
      if (m.agent !== selected) unread.set(m.agent, (unread.get(m.agent) ?? 0) + 1);
    }
    conv.set(m.id, m);
    conversations.set(m.agent, conv);
  }
  return added;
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
  } catch (err) {
    if (err instanceof ApiError && err.status === 404 && err.code === "unknown_player") {
      store.clear();
      me = null;
      loop?.stop();
      loop = null;
      renderJoin("Votre session a expiré : rejoignez à nouveau la partie.");
      return;
    }
    if (ui) ui.chatError.textContent = errorText(err);
    if (wait) wait.error.textContent = errorText(err);
    throw err;
  }
}

async function sendMessage(text, intro) {
  const value = text.trim();
  if (!selected || sending || (!value && !intro)) return;
  sending = true;
  ui.chatError.textContent = "";
  renderChat();
  try {
    const { message } = await api.message(g, me.pid, selected, value, intro);
    absorb([message]);
    if (!intro) ui.input.value = "";
    sendBlockedUntil = Date.now() + 5000;
  } catch (err) {
    ui.chatError.textContent = errorText(err);
    if (err.code === "slow_down") sendBlockedUntil = Date.now() + (err.retryInMs ?? 5000);
  } finally {
    sending = false;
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
    signature: () => `${cursor}|${ts?.state.phase}|${ts?.chapters?.current}|${ts?.state.status}|${ts?.team.score}`,
    onPause: () => {
      const line = ui?.chatError ?? wait?.error;
      if (line) line.textContent = "En pause faute d'activité : touchez l'écran pour reprendre.";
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
  if (ts.steps.some((s) => s.lockedUntil > now - 1000) || sendBlockedUntil > now - 1000 || ts.agents.some((a) => a.mutedUntil)) {
    renderCompose();
    renderSteps();
    renderAgents();
  }
}, 1000);

async function boot() {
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
