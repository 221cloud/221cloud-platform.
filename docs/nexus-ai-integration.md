# NEXUS AI Engine — première étape

## Objectif

Cette première étape ajoute un point de contrôle minimal pour préparer l'intégration de NEXUS AI à 221Cloud.

## Route

- `GET /api/nexus-ai/session`
- Utilise la session existante `221cloud_session` et la fonction `currentUser` de 221Cloud.
- Répond avec `401` si aucune session valide n'est présente.
- Répond avec le nom du service, l'état authentifié et le rôle de l'utilisateur si la session est valide.
- Les autres méthodes répondent `405`.

## Limites volontaires de cette étape

- Aucun appel à Workers AI.
- Aucune lecture ou écriture de données métier dans D1 ou Supabase.
- Aucun changement de rôle ou de permission.
- Aucune publication ni automatisation.
- Aucun secret ajouté au dépôt.
- Aucun déploiement.

La route reste soumise aux protections API générales déjà présentes dans le Worker (limitation de débit et contrôle d'origine pour les mutations).

## Suite envisagée

Après vérification de cette route sur la branche, définir les règles de rôle et la stratégie de données avant d'ajouter les fonctions de missions ou de génération.
