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
- Aucune lecture ou écriture de données métier dans D1 ou Supabase.
- Aucun changement de rôle ou de permission dans les comptes 221Cloud.
- Aucune publication ni automatisation.
- Aucun secret ajouté au dépôt.
- Aucun déploiement.

La route reste soumise aux protections API générales déjà présentes dans le Worker (limitation de débit et contrôle d'origine pour les mutations).

## Suite envisagée

Après vérification de cette route sur la branche, tester les réponses `401`, `403`, `200` et `405` dans un environnement autorisé avant d'ajouter les fonctions de missions ou de génération.
