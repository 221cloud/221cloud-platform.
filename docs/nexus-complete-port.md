# NEXUS AI — inventaire du portage complet

Branche de travail : `feature/nexus-complete-port`

## Source fonctionnelle

Le dépôt `221cloud/nexus-ai-agent` contient une application métier complète, pas seulement un agent :
- Mission Vidéo : dossier de production, script scène par scène, contrôles éditoriaux et validation humaine.
- Mission FutPulse : actualité, avant-match, après-match et script vidéo.
- Une recherche Tavily basic par mission (jusqu'à six résultats) et un appel OpenRouter par génération.
- Historique de missions partagées, statuts « En préparation », « À vérifier », « Validée ».
- Trois rôles : administrateur, éditeur, lecteur.
- Prompts métier complets et règles anti-invention / anti-fausse validation.

Les prompts source ont été copiés sans réécriture dans :
- `prompts/nexus/mission-video.md`
- `prompts/nexus/mission-futpulse.md`

## Plateforme cible

221Cloud est un Cloudflare Worker JavaScript avec D1, sessions propriétaires et un client Android WebView déjà présent. Le portage doit rester dans cette architecture : aucun Docker, Streamlit ou serveur Python autonome ne doit être supposé disponible derrière `workers.dev`.

Le Worker authentifie déjà les utilisateurs par cookie `221cloud_session`, joint `sessions` à `users`, et expose `id`, `email`, `full_name`, `role`. La route NEXUS actuelle reçoit cet utilisateur authentifié ; elle ne doit ni demander un deuxième mot de passe, ni créer une seconde base d'identités.

## Écarts confirmés dans l'intégration existante

1. L'API NEXUS refuse tout rôle autre que `admin`. Elle ne permet donc pas à un éditeur de créer ou gérer une mission.
2. Le catalogue NEXUS ne déclare que Mission Vidéo.
3. Les missions ne distinguent pas les types `video` et `futpulse`.
4. Les statuts actuels (`draft`) ne reprennent pas les trois statuts métier source.
5. Le gabarit `prepare` est un placeholder et ne remplace pas le générateur source.
6. L'exécution utilise Workers AI directement, sans recherche Tavily et sans moteur OpenRouter. C'est un écart fonctionnel à traiter explicitement, pas une fusion complète.
7. Les missions sont actuellement accessibles dans une seule zone admin ; les règles multi-rôles et les validations doivent être reprises.

## Modèle cible des autorisations

- Administrateur : accès complet, gestion des rôles NEXUS et des missions.
- Éditeur : création et modification des missions, lancement des deux agents, sans administration des comptes.
- Lecteur : consultation des missions et de leurs résultats, sans mutation ni génération.

Conserver `users` et `sessions` de 221Cloud comme source d'identité. Les rôles NEXUS doivent être rattachés aux identifiants `users.id`, avec une migration additive D1. Ne pas copier les mots de passe, les cookies ou les sessions dans une nouvelle table d'authentification. Les comptes déjà existants doivent être conservés ; les rôles doivent être rapprochés et vérifiés avant toute migration de données.

## Schéma fonctionnel D1 à porter

Une table de missions doit contenir au minimum : identifiant, type (`video` ou `futpulse`), titre, brief, contenu généré, statut métier, créateur, dates de création et de mise à jour.

Une table d'exécutions doit conserver : identifiant, mission, agent, modèle, résultat, références Tavily réellement retournées, créateur et date. Les références ne doivent jamais être inventées par le modèle.

Une table de rôles NEXUS dédiée peut relier `user_id` à `administrateur`, `editeur` ou `lecteur`, si les rôles globaux de 221Cloud ne permettent pas de représenter fidèlement les rôles métier. Toute attribution de rôle doit être réservée à l'administrateur et contrôlée côté Worker.

## Moteur IA et secrets

Le comportement source à reproduire est : une recherche Tavily ciblée, puis un appel OpenRouter avec le prompt métier correspondant et les extraits/liens de recherche. Les clés Tavily et OpenRouter restent dans les secrets Cloudflare côté serveur. Aucune clé ne doit être livrée au navigateur ou à l'APK.

Workers AI peut rester un moteur de repli uniquement si l'utilisateur valide cette différence ; il ne doit pas être présenté comme équivalent fonctionnel à OpenRouter + Tavily.

## Contrôles de recette obligatoires

- Connexion avec les comptes 221Cloud existants, sans deuxième écran d'authentification NEXUS.
- Matrice de tests administrateur / éditeur / lecteur sur chaque route API.
- Mission Vidéo et FutPulse, avec leurs prompts exacts.
- Vérification des références Tavily et marquage `[À VÉRIFIER]`.
- Historique partagé, transitions de statut et conservation après reconnexion.
- Aucune publication automatique.
- PWA, APK Android et vérification qu'aucun secret n'est inclus dans le client.

## État

Les deux prompts sources ont été copiés dans cette branche. Ce document constitue l'inventaire de référence pour la suite du portage. Aucun déploiement de production ni fusion dans `main` n'est effectué à ce stade.


## Implémentation portée dans la branche

- Les prompts métier exacts sont servis depuis `public/nexus-ai/prompts/` par les assets Cloudflare.
- Le module `src/nexus-ai-generator.js` effectue une recherche Tavily basic unique (maximum six résultats), puis appelle OpenRouter. Les URL retournées sont filtrées pour ne conserver que celles réellement présentes dans la recherche.
- `src/nexus-ai-routes.js` assure les migrations D1 additives, la création/consultation des missions, les exécutions, les statuts et les contrôles de rôles.
- L'administrateur peut consulter les comptes 221Cloud actifs et leur attribuer un rôle NEXUS depuis l'interface. Les rôles globaux `admin`, `editor` et `client` sont mappés respectivement sur administrateur, éditeur et lecteur, sauf attribution NEXUS explicite.
- Les tests automatisés couvrent les deux agents, la simulation des appels Tavily/OpenRouter, les permissions, les statuts et l'administration des rôles.

## Résultats CI / Android

- Workflow NEXUS AI tests : succès sur la branche de portage.
- Workflow Android : APK debug compilé et artifact `nexus-ai-android-debug` téléversé. Il s'agit d'un APK debug de validation, pas encore d'une version signée de distribution Play Store.
- Aucun déploiement Cloudflare production n'a été lancé.

## Actions requises avant activation en production

1. Ajouter `TAVILY_API_KEY` et `OPENROUTER_API_KEY` comme secrets Cloudflare Worker.
2. Contrôler dans l'écran Administration NEXUS que chaque compte existant possède le bon rôle.
3. Si les anciennes missions Supabase doivent être conservées dans 221Cloud, exporter ces données depuis le projet Supabase source et réaliser une migration contrôlée vers D1. Le dépôt seul ne donne pas accès aux données privées hébergées.
4. Effectuer une recette sur l'URL de préproduction, puis déployer après validation.


## Préparation de la distribution Android

Le pipeline debug reste destiné aux essais. Un workflow manuel `NEXUS AI Android signed release` a été ajouté pour produire un APK et un AAB signés avec un keystore fourni via les secrets GitHub. La procédure de création et de conservation de la clé est décrite dans `docs/nexus-android-release.md`. Aucun secret ni keystore n'est inclus dans le dépôt.


Le contrôle qualité automatique du générateur Mission Vidéo a également été porté : il signale les scènes sans lien Tavily correspondant, les éléments répétés, les écarts de nombre demandé et les dates futures explicites. Ces contrôles sont des alertes automatiques et ne remplacent pas la vérification humaine des faits et des pages sources.
