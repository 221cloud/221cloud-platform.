# NEXUS AI Engine — première étape

## Objectif

Cette première étape ajoute un point de contrôle minimal pour préparer l'intégration de NEXUS AI à 221Cloud.

## Route

- `GET /api/nexus-ai/session`
- Utilise la session existante `221cloud_session` et la fonction `currentUser` de 221Cloud.
- Répond avec `401` si aucune session valide n'est présente.
- Répond avec `403` si le compte connecté n'a pas le rôle exact `admin`.
- Répond avec le nom du service, l'état authentifié et le rôle si l'administrateur est connecté.
- Les autres méthodes répondent `405`.
- Le contrôle de rôle est effectué côté serveur ; l'interface ne peut pas le contourner.

## Limites volontaires de cette étape

- L'accès à NEXUS AI est réservé aux administrateurs jusqu'à validation explicite d'une politique pour les autres rôles.
- Aucun appel à Workers AI.
- Aucune lecture ou écriture de données métier dans D1 ou Supabase par la route NEXUS AI.
- Aucun changement de rôle ou de permission dans les comptes 221Cloud.
- Aucune publication ni automatisation déclenchée par la route NEXUS AI.
- Aucun secret ajouté au dépôt.
- Aucun déploiement.

La route reste soumise aux protections API générales déjà présentes dans le Worker (limitation de débit et contrôle d'origine pour les mutations). Ces protections peuvent écrire leurs compteurs dans D1.

## Test local isolé

Utiliser exclusivement le fichier `wrangler.nexus-local.jsonc` pour ce test, et non `wrangler.jsonc`.

Cette configuration :
- utilise un nom de Worker local distinct ;
- lie `DB` à une base locale nommée `nexus-ai-local`, avec un identifiant fictif qui ne correspond à aucune base Cloudflare ;
- ne contient pas de déclencheur cron ;
- ne déclare pas de liaison Workers AI ;
- ne modifie pas la configuration normale de 221Cloud.

Wrangler utilise un stockage local pour D1 en mode de développement local. Ne jamais ajouter `--remote` à ces commandes. Ne pas lancer `wrangler deploy`.

Depuis la racine du dépôt, dans une première fenêtre CMD, initialiser la base locale avec les comptes fictifs :

```bat
npx wrangler d1 execute nexus-ai-local --local --persist-to .wrangler/nexus-ai-local-state --config wrangler.nexus-local.jsonc --file=./tests/fixtures/nexus-ai-local-seed.sql
```

Démarrer ensuite le Worker local dans cette même configuration, avec la même zone de persistance :

```bat
npx wrangler dev --config wrangler.nexus-local.jsonc --persist-to .wrangler/nexus-ai-local-state
```

Wrangler affiche l'adresse locale, normalement `http://127.0.0.1:8787`. Dans une deuxième fenêtre CMD, tester les réponses :

```bat
REM Sans cookie : doit répondre 401
curl.exe -i http://127.0.0.1:8787/api/nexus-ai/session

REM Compte client fictif : doit répondre 403
curl.exe -i -H "Cookie: 221cloud_session=nexus-local-client-token" http://127.0.0.1:8787/api/nexus-ai/session

REM Compte administrateur fictif : doit répondre 200
curl.exe -i -H "Cookie: 221cloud_session=nexus-local-admin-token" http://127.0.0.1:8787/api/nexus-ai/session

REM Méthode POST : doit répondre 405
curl.exe -i -X POST -H "Origin: http://127.0.0.1:8787" -H "Cookie: 221cloud_session=nexus-local-admin-token" http://127.0.0.1:8787/api/nexus-ai/session
```

Les deux jetons ci-dessus sont des valeurs de test publiques et fictives, valables uniquement avec la base locale préparée par le fichier SQL. Ne pas les réutiliser dans un environnement réel.

Le dossier `.wrangler/` est ignoré par Git : il contient les données locales du test.

## Suite envisagée

Après vérification de cette route en local, tester les réponses `401`, `403`, `200` et `405` avant d'ajouter les fonctions de missions ou de génération.
