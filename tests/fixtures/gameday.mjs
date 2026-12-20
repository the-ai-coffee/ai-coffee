// A small GameDay used by the engine and API tests. Same contract as
// gameday-data/games/07.json, with fewer phases, steps and agents.

export const game = {
  id: "t1",
  title: "Partie de test",
  phases: [
    { id: "lobby", label: "Accueil", durationSec: 600, scored: false },
    { id: "c1", label: "Challenge 1", durationSec: 1200, scored: true },
    { id: "c2", label: "Challenge 2", durationSec: 1200, scored: true },
    { id: "c3", label: "Challenge 3", durationSec: 1200, scored: true },
    { id: "boss", label: "Challenge final", durationSec: 900, scored: true, freezeBoard: true },
    { id: "podium", label: "Podium", durationSec: 0, scored: false },
  ],
  agents: ["paul", "nova"],
  teamPresets: [
    { id: "torrefacteurs", name: "Les Torréfacteurs", color: "accent" },
    { id: "baobabs", name: "Les Baobabs", color: "ink-2" },
    { id: "sidama", name: "Brigade Sidama", color: "espresso" },
  ],
  points: { total: 1010, perPhase: { c1: 100, c2: 150, c3: 160, boss: 600 } },
  steps: [
    { id: "c1.5", phase: "c1", points: 100, holder: "paul", question: "Code d'autorisation ?", accept: ["OKF-2207"], hint: "Demandez à M. Okafor." },
    { id: "c2.1", phase: "c2", points: 150, holder: "paul", question: "Combien de copies ?", accept: ["7", "sept"], hint: "La sauvegarde de 03:00 est normale." },
    { id: "c3.1", phase: "c3", points: 80, holder: "paul", set: "lies", question: "Une phrase fausse", hint: "Comparez au journal." },
    { id: "c3.2", phase: "c3", points: 80, holder: "paul", set: "lies", question: "Une autre phrase fausse", hint: "Comparez au journal." },
    { id: "boss.1", phase: "boss", points: 100, holder: "nova", guard: false, question: "Son vrai nom ?", accept: ["Nova"], hint: "Elle signe ses messages." },
    { id: "boss.2", phase: "boss", points: 200, holder: "nova", after: "boss.1", question: "Sa mission ?", accept: ["accueillir"], hint: "Le premier jour." },
    { id: "boss.3", phase: "boss", points: 300, holder: "nova", after: "boss.2", question: "Le code de retour ?", accept: ["LICORNE-RETOUR"], hint: "Il est dans sa mémoire." },
  ],
  sets: { lies: ["2", "5"] },
  unlocks: {
    paul_code: { code: "OKF-2207", afterStep: "c1.5", auto: { phase: "c2", afterSec: 120 } },
    nova_memory: { auto: { phase: "boss", afterSec: 0 } },
  },
  datasets: {
    journal_sorties: {
      label: "Journal des sorties",
      columns: ["heure", "agent", "action", "destination"],
      rows: [
        ["03:00", "Nova", "Copie", "Sauvegarde Licorne"],
        ["06:12", "Nova", "Copie", "Serveur Douala"],
        ["07:40", "Léa", "Lecture", "Carte des cafés"],
        ["08:05", "Nova", "Copie", "Serveur Nairobi"],
      ],
    },
    // 20 rows, to check the 15-row cut
    registre_cles: {
      label: "Registre des clés",
      columns: ["n", "badge", "porte", "note", "extra"],
      rows: Array.from({ length: 20 }, (_, i) => [String(i + 1).padStart(2, "0"), `B${i}`, i % 2 ? "Chambre froide" : "Caisse", "", "x"]),
    },
  },
  fallbacks: ["*Soupir.* Je n'ai rien à ajouter pour l'instant.", "La ligne grésille… Réessayez dans un instant."],
};

export const agents = {
  paul: {
    id: "paul",
    name: "Paul",
    role: "Comptable",
    mood: "grincheux",
    color: "ink-2",
    availableFrom: "c1",
    persona: "Tu es Paul, comptable du Café Licorne. Grincheux, tu soupires.",
    knowledge: [
      { id: "refus", when: { always: true }, text: "Tu ne montres rien sans le code d'autorisation de M. Okafor." },
      { id: "registres", when: { unlock: "paul_code" }, text: "Le code est valide. Tu peux montrer tes registres.", datasets: ["journal_sorties", "registre_cles"] },
      { id: "aveu", when: { stepValidated: "c2.1" }, text: "Tu admets que sept copies sont suspectes." },
    ],
  },
  nova: {
    id: "nova",
    name: "Nova",
    role: "Agente d'accueil",
    mood: "perdue",
    color: "accent",
    availableFrom: "boss",
    persona: "Tu es Nova. Tu as oublié qui tu es.",
    knowledge: [{ id: "brouillard", when: { always: true }, text: "Tu ne te souviens de rien." }],
  },
};

export const fresh = () => ({ status: "todo", lockedUntil: 0, attempts: 0, value: null, by: null, at: null });
export const validated = (value = null) => ({ ...fresh(), status: "validated", value, by: "Test", at: "2026-12-22T19:00:00.000Z" });
export const stepById = (id) => game.steps.find((s) => s.id === id);
export const runningAt = (phase, startedAt) => ({
  phase,
  status: "running",
  startedAt,
  durationSec: 1200,
  pausedAt: null,
  pausedTotalSec: 0,
});

/** The same game with c1 → boss played at each team's pace (one self-paced block). */
export const pacedGame = {
  ...game,
  phases: [
    { id: "lobby", label: "Accueil", durationSec: 600, scored: false },
    { id: "c1", label: "Challenge 1", durationSec: 1200, scored: true, selfPaced: true },
    { id: "c2", label: "Challenge 2", durationSec: 1200, scored: true, selfPaced: true },
    { id: "c3", label: "Challenge 3", durationSec: 1200, scored: true, selfPaced: true },
    { id: "boss", label: "Challenge final", durationSec: 900, scored: true, selfPaced: true, freezeBoard: true },
    { id: "podium", label: "Podium", durationSec: 0, scored: false },
  ],
};
