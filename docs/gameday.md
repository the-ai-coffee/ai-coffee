# 🕵️ GameDay #07 « L'agent disparu » : runbook animateur

> Préparer, animer et exporter le GameDay en ligne (Google Meet, salles de sous-groupe). Spec : [`superpowers/specs/2026-12-13-gameday-agent-disparu-design.md`](superpowers/specs/2026-12-13-gameday-agent-disparu-design.md).

------

## 🧭 Les trois écrans

| Écran | URL | Qui |
|---|---|---|
| Jeu d'équipe | `/gameday/?g=07` | chaque joueur, dans sa salle Meet |
| Dashboard animateur | `/gameday/host/?g=07#key=<GAMEDAY_HOST_KEY>` | Michael et Xavier |
| Écran public | `/gameday/screen/?g=07` | partagé dans la salle principale Meet |

La clé animateur passe une seule fois dans le fragment `#key=…` (jamais envoyé au serveur ni aux logs), puis reste dans le navigateur. Une clé fausse affiche « Clé animateur invalide ».

------

## ⚙️ Mise en place (une fois)

1. **Variables Netlify** (Site configuration → Environment variables), scope *Functions* :

   | Variable | Valeur |
   |---|---|
   | `GAMEDAY_HOST_KEY` | longue chaîne aléatoire (`openssl rand -hex 24`) |
   | `DEEPSEEK_API_KEY` | clé du compte DeepSeek (solde prépayé = plafond de dépense) |
   | `GAMEDAY_MODEL` | laisser vide pour `deepseek-flash` (défaut, ~4× moins cher) ; `deepseek-v4-pro` si les agents manquent de finesse |
   | `GAMEDAY_REASONING` | `none` (défaut : réflexion désactivée, réponses rapides) ou `low` si les agents manquent de finesse (plusieurs secondes de plus par réponse) |
   | `GAMEDAY_LLM` | laisser vide en production ; `fake` pour jouer sans IA (aperçus, tests) |

   Sans `DEEPSEEK_API_KEY`, tout marche sauf les messages aux agents (`503 llm_not_configured`).

2. **Redéployer**, puis vérifier que le contenu privé n'est pas servi :

   ```bash
   curl -s -o /dev/null -w "%{http_code}\n" https://<site>/gameday-data/games/07.json   # → 404
   ```

3. **Contenu** : `gameday-data/` (partie, agents, jeux de données de Paul). Après toute modification :

   ```bash
   pnpm gameday:validate   # ✅ games/07.json
   pnpm test
   ```

4. **Répétition des agents** (payante, quelques centimes) : mettre `DEEPSEEK_API_KEY` dans `.env`, puis

   ```bash
   pnpm gameday:rehearse            # scénarios + 60 injections, latence et coût
   pnpm gameday:rehearse -- --dry-run   # sans appel : taille des prompts
   ```

   Ajuster les fiches `gameday-data/agents/*.json` jusqu'à 100 % de réussite, puis relancer `pnpm gameday:validate`.

------

## 👥 Préparer les équipes (avant le 22)

Le roster des inscrits **n'est jamais commité** : il se saisit dans le dashboard, qui l'enregistre dans Netlify Blobs.

0. **Préparation rapide** (le plus simple, quelques minutes avant l'événement) : dashboard → **Équipes** → « Préparation rapide : équipes prédéfinies ». Coller les inscrits, un prénom par ligne ; le nombre d'équipes est proposé automatiquement (modifiable). « Créer les équipes et répartir » crée Les Torréfacteurs, Les Baobabs, Brigade Sidama, Cellule Kilimandjaro (selon le nombre choisi) et distribue les prénoms à tour de rôle dans l'ordre collé. Relancer réécrit les rosters sans perdre les joueurs déjà connectés. La liste n'est jamais enregistrée dans le repo.
1. Ou à la main : ouvrir le dashboard → panneau **Équipes** (une ligne compacte par équipe : joueurs connectés en plein, prénoms prévus en pointillés) → « + Nouvelle équipe » ou « Modifier » pour ouvrir la fiche : nom, couleur, prénoms prévus (un par ligne). Des équipes de 2 joueurs (voir `teamSize`).
2. **Affectation automatique** : le joueur ne saisit que son prénom. Un prénom du roster rejoint son équipe prévue ; les autres prennent la place libre de l'équipe la moins remplie (`teamSize` dans `games/07.json`, 2 joueurs par équipe ; un prénom prévu compte comme une place prise). Quand toutes les équipes sont pleines, une nouvelle équipe s'ouvre avec un nom généré (« Les Grains Rusés », « Les Mokas Noctambules »…). Au plus 8 équipes (`maxTeams`) : au-delà de 16 joueurs, chaque nouveau joueur rejoint l'équipe la moins remplie (équipes de 3, puis 4…). « Rééquilibrer » refait ⌊joueurs ÷ 2⌋ équipes, 8 au plus, de tailles égales à un joueur près (7 joueurs → 3, 2, 2 ; 25 joueurs → 8 équipes). Le dashboard signale une équipe d'un seul joueur : rééquilibrez avant de lancer. Aucune préparation n'est donc obligatoire : sans équipe créée, les joueurs se répartissent seuls.
3. Les 5 minutes d'ajustement : **⚖ Rééquilibrer** redistribue tous les joueurs équitablement (les inscrits restent dans leur équipe prévue, les équipes vidées sans roster disparaissent). « Modifier » une équipe pour, à côté de chaque prénom, **déplacer** le joueur (menu), le **renommer** ou le **retirer** de la partie (son écran revient à l'accueil). Supprimer une équipe n'est possible que si elle est vide.
4. Lancer la prise en main **verrouille** les équipes : « Rééquilibrer » se désactive (bouton « Déverrouiller » si besoin), déplacer, renommer et retirer restent possibles. Un retardataire est toujours placé automatiquement. Les messages déjà envoyés restent dans l'ancienne équipe.

------

## 🎬 Déroulé du 22 décembre (20:00, heures creuses DeepSeek)

**Enchaînement automatique** (activé par défaut, bouton dans l'en-tête du dashboard) : à la fin de son chrono, une phase passe toute seule à la suivante. La prise en main, sans chrono, se termine dès que chaque équipe qui a des joueurs a validé. « Lancer maintenant » avance plus tôt ; Pause arrête aussi l'enchaînement. Il suffit donc de lancer l'Accueil à 20:00.

**Enquête à son rythme** : de l'Échauffement au Challenge final, chaque équipe avance seule, sous un chrono commun de 1 h 50. Le challenge suivant s'ouvre tout seul quand toutes ses étapes sont validées, ou quand l'équipe clique « Passer au challenge suivant » (deux clics). Les challenges déjà ouverts restent jouables dans leurs onglets, pour tous leurs points. Un agent mystère apparaît quand l'équipe ouvre son challenge, et un code automatique (OKF-2207) arrive 2 min après que l'équipe a ouvert le Challenge 2. Le dashboard montre le challenge de chaque équipe ; l'écran public aussi. Le classement se **gèle** pour tout le monde 15 min avant la fin de l'enquête.

| Heure | Phase (automatique, ou « Lancer maintenant ») | Meet | À faire |
|---|---|---|---|
| 20:00 | Accueil | salle principale | partager l'écran public, faire rejoindre `/gameday/?g=07`, ajuster les équipes |
| 20:14 | Prise en main (sans chrono, 100 pts) | salle principale | l'écran d'enquête s'ouvre pour tous ; chaque équipe demande « Qui es-tu ? » à Léa et saisit son mot de passe ; l'indice est gratuit. La phase se termine seule quand chaque équipe a validé. Une équipe sans ✓ a un souci de connexion, la dépanner d'abord |
| ~20:15 | Enquête : Échauffement, Challenges 1 à 4, Challenge final, chaque équipe à son rythme | ouvrir les salles de sous-groupe | rappeler « Qui es-tu ? » ; surveiller la colonne « Challenge » et « à aider » (6 min sans étape) ; « Donner le code » si une équipe le réclame ; passer dans les salles des équipes en retard |
| ~21:50 | (gel du classement) | salles | le classement se gèle seul |
| ~22:05 | Présentations et vote | salle principale | — |
| ~22:17 | Podium | salle principale | « Dégeler le classement » : l'écran public lance la cérémonie (3e, 2e, roulement, puis l'équipe gagnante sous un feu d'artifice). « Rejouer la révélation » la relance. Puis exporter |

Les joueurs sont en salle de sous-groupe et ne voient pas l'écran partagé : le chrono, leur rang et « Le mot des animateurs » s'affichent aussi sur leur écran d'équipe.

**Fin du jeu** : une équipe qui valide toutes les étapes du dernier challenge (« Ramener Nova ») a fini. Son écran joue un feu d'artifice de 20 s avec son rang d'arrivée (1re, 2e… équipe à ramener Nova), une seule fois par appareil ; le fil « En direct » l'annonce (masqué pendant le gel, comme les autres événements). Avec « réduire les animations » activé sur l'appareil, seule la carte s'affiche, sans particules.

**Indices payants** : chaque carte d'étape propose son indice contre 30 % de ses points (arrondis à la dizaine), confirmé en deux clics et visible par toute l'équipe. Le coût est retiré du score, même si l'étape n'est pas validée ensuite. Le dashboard marque 💡 les indices achetés. « Coup de pouce » reste gratuit : c'est le geste de l'animateur.

**Conversations** : le panneau principal suit l'équipe la plus active, tous agents confondus (« Mike → Paul » indique à qui parle le joueur) ; choisir une équipe ou un seul agent dans les menus.

**Boutons utiles** : Pause / Reprendre (le chrono s'arrête vraiment), +2 min / −1 min, « Coup de pouce » (publie l'indice de l'étape ouverte dans le chat de l'équipe, signé « Animateurs »), Mode projection (masque réponses et boutons avant de partager le dashboard).

------

## 🧯 Dépannage

| Symptôme | Cause probable | Action |
|---|---|---|
| Les agents répondent « La ligne grésille… » | DeepSeek lent ou indisponible (réplique de repli ; le message ne compte pas dans la limite de 5 s) | regarder « En direct » (`llm_error`) ; donner les infos à la main avec « Coup de pouce » et « Donner le code » |
| « Fuite bloquée chez … » dans le fil | un agent a tenté de citer une réponse verrouillée | rien à faire : la réponse a été remplacée |
| « Les agents ne sont pas encore branchés » | `DEEPSEEK_API_KEY` absente | l'ajouter dans Netlify puis redéployer |
| « L'agent fait une pause café » | 150 messages de l'équipe dans le challenge | normal ; repart quand l'équipe ouvre le challenge suivant |
| Un joueur a perdu sa session | navigateur changé ou stockage effacé | il rejoint à nouveau avec le même prénom ; son historique d'équipe revient |
| Classement écran ≠ dashboard | classement gelé (voulu) ou instantané en retard | le dashboard corrige l'instantané à chaque rafraîchissement |

------

## 📦 Après la partie

1. Dashboard → **Exporter** : JSON avec scores, étapes validées, messages par agent et coût, **sans prénoms**.
2. Puis **Réinitialiser la partie** (efface équipes, joueurs, messages, scores de `g=07`).
