# NEXUS AI Engine — missions en brouillon

## Accès et sécurité

- L'accès NEXUS AI est réservé aux comptes ayant le rôle exact `admin`.
- La session est vérifiée côté serveur avec le mécanisme existant de 221Cloud.
- Les mutations API sont également soumises à la protection CSRF et à la limitation générale de débit de 221Cloud.
- Les réponses NEXUS AI utilisent `Cache-Control: no-store`.
- Les champs fournis par l'administrateur sont limités et validés côté serveur.

## Interface autonome hébergée sur 221 Cloud

- L'interface NEXUS AI est publiée comme un espace séparé sous `/nexus-ai/`.
- Adresse prévue : `https://221cloud-platform.elhadjidame-sall.workers.dev/nexus-ai/`.
- Elle possède son propre écran de connexion, sa navigation, son catalogue d'agents et ses missions ; elle ne charge pas le tableau de bord principal de 221 Cloud.
- Les fichiers HTML, CSS, JavaScript, manifeste PWA, icône et service worker sont servis par les assets Cloudflare du même Worker.
- La session est ouverte via `POST /api/login` et le cookie sécurisé existant de 221 Cloud ; les routes NEXUS AI restent réservées aux administrateurs.
- Le manifeste et le service worker permettent l'installation de l'interface comme application web progressive (PWA), sans service payant.
- L'application Android ouvre uniquement le chemin `/nexus-ai/` sur le Worker hébergé ; les navigations hors de cet espace sont bloquées. Elle ne charge pas la page d'accueil du tableau de bord.
- L'APK utilise une icône NEXUS AI dédiée, un écran de démarrage Android et le même service hébergé pour les données.
- L'interface et le client Android sont préparés sur la branche de fonctionnalité. Ils ne sont pas disponibles sur l'adresse publique avant intégration et déploiement approuvés.

## Premier agent spécialisé : Mission vidéo

La définition est stockée dans `src/nexus-ai-agents.js`.

- Identifiant : `mission-video`.
- Langue : français.
- Objectif : préparer une vidéo courte à partir d'un brief.
- Étapes : planification, script scène par scène, vérifications avant publication, validation humaine.
- Entrées attendues : sujet/objectif, public, durée/plateforme, ton et contraintes.
- Livrables : plan de mission, script, checklist et points à faire valider.
- Aucun modèle n'est configuré (`model: null`).
- L'exécution est désactivée (`executionEnabled: false`).

L'agent est donc une définition prête à être branchée ultérieurement, pas encore un agent qui génère du contenu. Aucun appel IA, aucune dépense et aucune publication ne sont déclenchés.

## Routes disponibles

### Session

- `GET /api/nexus-ai/session`
- Répond `401` sans session valide, `403` si le rôle n'est pas administrateur, et `200` pour un administrateur connecté.
- Les autres méthodes répondent `405`.

### Catalogue des agents

- `GET /api/nexus-ai/agents` : renvoie les définitions publiques des agents préparés.
- Route réservée aux administrateurs et accessible en lecture seule.

### Préparation d'une fiche de mission (sans IA)

- `POST /api/nexus-ai/missions/:id/prepare` : renvoie une fiche structurée à partir d'une mission existante.
- La fiche contient un plan, une trame de script à compléter, une checklist et un rappel de validation humaine.
- Le résultat est un gabarit déterministe : il ne prétend pas être un script rédigé par une IA.
- Aucun contenu n'est enregistré par cette route ; la fiche est affichée dans l'interface après la demande.
- La route est réservée aux administrateurs, répond `404` si la mission n'existe pas et `405` si la méthode n'est pas `POST`.
- Aucun modèle, Workers AI, API externe, crédit ou paiement n'est utilisé.

### Missions

- `GET /api/nexus-ai/missions` : liste les 100 missions les plus récentes.
- `POST /api/nexus-ai/missions` : crée un brouillon.
- Le titre doit contenir de 1 à 120 caractères.
- La description doit contenir de 1 à 2 000 caractères.
- Le corps JSON est limité à 8 Ko.
- Toute mission créée reçoit le statut `draft` et l'identifiant de l'administrateur créateur.
- Les autres rôles reçoivent `403`; les méthodes non prises en charge reçoivent `405`.

La table `nexus_ai_missions` et son index sont créés à la demande avec `CREATE TABLE IF NOT EXISTS` et `CREATE INDEX IF NOT EXISTS`. Aucune migration destructive ni modification des tables de comptes n'est réalisée.

## Limites de cette étape

- Création et consultation de missions brouillons, avec aperçu d'une fiche de préparation déterministe sans IA.
- Aucun appel à Workers AI ou à une API IA externe.
- Aucun lancement d'agent, aucune planification automatique et aucune publication.
- Pas encore de modification, suppression ou exécution IA des missions.
- Aucun changement des rôles ou permissions existants.
- Aucun secret ajouté au dépôt.
- Aucun déploiement.

Les protections globales de 221Cloud peuvent mettre à jour les expirations de session et les compteurs de limitation de débit dans D1. La fonctionnalité missions ajoute uniquement ses propres lignes de brouillon dans `nexus_ai_missions`.

## Configuration locale isolée

Utiliser exclusivement `wrangler.nexus-local.jsonc` pour les essais locaux, et non `wrangler.jsonc`.

Cette configuration utilise :
- un nom de Worker local distinct ;
- une base D1 locale nommée `nexus-ai-local` et un identifiant fictif ;
- aucun déclencheur cron ;
- aucune liaison Workers AI.

Depuis la racine du dépôt, dans une fenêtre CMD, initialiser la base locale avec les comptes fictifs :

```bat
npx wrangler d1 execute nexus-ai-local --local --persist-to .wrangler/nexus-ai-local-state --config wrangler.nexus-local.jsonc --file=./tests/fixtures/nexus-ai-local-seed.sql
```

Démarrer ensuite le Worker local :

```bat
npx wrangler dev --config wrangler.nexus-local.jsonc --persist-to .wrangler/nexus-ai-local-state
```

Les tests HTTP doivent utiliser l'adresse locale affichée par Wrangler. Ne jamais ajouter `--remote` et ne pas lancer `wrangler deploy`.

Les jetons du fichier SQL sont fictifs et réservés à cette base locale. Ne pas les réutiliser dans un environnement réel. Le dossier `.wrangler/` est ignoré par Git.
