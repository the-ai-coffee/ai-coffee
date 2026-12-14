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
   | `GAMEDAY_REASONING` | `low` (défaut) ou `none` si la latence mesurée est trop forte |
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
1. Ou à la main : ouvrir le dashboard → panneau **Équipes** (une ligne compacte par équipe : joueurs connectés en plein, prénoms prévus en pointillés) → « + Nouvelle équipe » ou « Modifier » pour ouvrir la fiche : nom, couleur, prénoms prévus (un par ligne). 3 à 4 équipes de 3 à 5 joueurs.
2. À l'arrivée, un joueur qui tape un prénom du roster rejoint son équipe automatiquement (« L'équipe prévue pour moi »). Sinon il choisit dans la liste.
3. Les 5 minutes d'ajustement : « Modifier » l'équipe, puis déplacer un joueur avec le menu à côté de son prénom, créer ou renommer une équipe. Supprimer n'est possible que pour une équipe vide.
4. Lancer la prise en main **verrouille** les équipes (bouton « Déverrouiller » si besoin). Les messages déjà envoyés restent dans l'ancienne équipe.

------

## 🎬 Déroulé du 22 décembre (20:00, heures creuses DeepSeek)

**Enchaînement automatique** (activé par défaut, bouton dans l'en-tête du dashboard) : à la fin de son chrono, chaque phase passe toute seule à la suivante, pour toutes les équipes en même temps. La prise en main, sans chrono, se termine dès que chaque équipe qui a des joueurs a validé. « Lancer maintenant » avance plus tôt ; Pause arrête aussi l'enchaînement. Il suffit donc de lancer l'Accueil à 20:00.

**Rattrapage** : les étapes non terminées des challenges précédents restent ouvertes jusqu'au boss (`catchUpUntil`), pour tous leurs points, dans une section « À rattraper » sous le challenge en cours. Au boss, seules les étapes du boss restent.

| Heure | Phase (automatique, ou « Lancer maintenant ») | Meet | À faire |
|---|---|---|---|
| 20:00 | Accueil | salle principale | partager l'écran public, faire rejoindre `/gameday/?g=07`, ajuster les équipes |
| 20:14 | Prise en main (sans chrono, 100 pts) | salle principale | l'écran d'enquête s'ouvre pour tous ; chaque équipe demande « Qui es-tu ? » à Léa et saisit son mot de passe ; l'indice est gratuit. Pas de chrono : la phase reste ouverte jusqu'à « Lancer » l'Échauffement. Attendre le ✓ de chaque équipe ; une équipe sans ✓ a un souci de connexion, la dépanner d'abord |
| 20:15 | Échauffement | ouvrir les salles de sous-groupe | rappeler « Qui es-tu ? » ; publier un mot des animateurs |
| 20:30 | Challenge 1 | salles | surveiller « à aider » (6 min sans étape) |
| 20:50 | Challenge 2 | salles | le code OKF-2207 arrive seul après 2 min ; sinon « Donner le code » |
| 21:10 | Pause et classement | salle principale | commenter le classement |
| 21:15 | Challenge 3 | salles | Sam publie son rapport quand on le lui demande |
| 21:35 | Challenge 4 | salles | Robusta apparaît |
| 21:55 | Boss final | salles | le classement se **gèle** automatiquement ; option Chaos sur l'équipe en tête |
| 22:10 | Présentations et vote | salle principale | — |
| 22:22 | Podium | salle principale | « Dégeler le classement », puis exporter |

Les joueurs sont en salle de sous-groupe et ne voient pas l'écran partagé : le chrono, leur rang et « Le mot des animateurs » s'affichent aussi sur leur écran d'équipe.

**Indices payants** : chaque carte d'étape propose son indice contre 30 % de ses points (arrondis à la dizaine), confirmé en deux clics et visible par toute l'équipe. Le coût est retiré du score, même si l'étape n'est pas validée ensuite. Le dashboard marque 💡 les indices achetés. « Coup de pouce » reste gratuit : c'est le geste de l'animateur.

**Conversations** : le panneau principal suit l'équipe la plus active, tous agents confondus (« Mike → Paul » indique à qui parle le joueur) ; choisir une équipe ou un seul agent dans les menus.

**Boutons utiles** : Pause / Reprendre (le chrono s'arrête vraiment), +2 min / −1 min, « Coup de pouce » (publie l'indice de l'étape ouverte dans le chat de l'équipe, signé « Animateurs »), Chaos (agent muet 3 min pour une équipe), Mode projection (masque réponses et boutons avant de partager le dashboard).

------

## 🧯 Dépannage

| Symptôme | Cause probable | Action |
|---|---|---|
| Les agents répondent « La ligne grésille… » | DeepSeek lent ou indisponible (réplique de repli ; le message ne compte pas dans la limite de 5 s) | regarder « En direct » (`llm_error`) ; donner les infos à la main avec « Coup de pouce » et « Donner le code » |
| « Fuite bloquée chez … » dans le fil | un agent a tenté de citer une réponse verrouillée | rien à faire : la réponse a été remplacée |
| « Les agents ne sont pas encore branchés » | `DEEPSEEK_API_KEY` absente | l'ajouter dans Netlify puis redéployer |
| « L'agent fait une pause café » | 150 messages de l'équipe dans la phase | normal ; repart à la phase suivante |
| Un joueur a perdu sa session | navigateur changé ou stockage effacé | il rejoint à nouveau avec le même prénom ; son historique d'équipe revient |
| Classement écran ≠ dashboard | classement gelé (voulu) ou instantané en retard | le dashboard corrige l'instantané à chaque rafraîchissement |

------

## 📦 Après la partie

1. Dashboard → **Exporter** : JSON avec scores, étapes validées, messages par agent et coût, **sans prénoms**.
2. Puis **Réinitialiser la partie** (efface équipes, joueurs, messages, scores de `g=07`).
