# NEXUS AI — intégration native Cloudflare

## Architecture retenue

NEXUS AI est hébergé directement dans le Worker JavaScript de 221Cloud. Il n'utilise ni Docker, ni Streamlit, ni serveur Python séparé.

- Interface web/PWA : Cloudflare Worker Assets sous `/nexus-ai/`.
- API : routes sécurisées `/api/nexus-ai/*` dans `src/nexus-ai-routes.js`.
- Données : Cloudflare D1 via la liaison `DB` déjà configurée.
- Modèle IA : Cloudflare Workers AI via la liaison `AI` déjà présente dans `wrangler.jsonc`.
- Application Android : client WebView ouvrant exclusivement l'espace NEXUS AI hébergé.
- Modèle initial : `@cf/meta/llama-3.3-70b-instruct-fp8-fast`.

Cette architecture évite un deuxième hébergeur, une API key IA stockée dans l'application et une duplication de l'authentification. Le Worker appelle le modèle côté serveur ; le navigateur et l'APK ne reçoivent jamais d'identifiant de fournisseur IA.

## Agent actif

Le premier agent activé est **Mission vidéo**. Il répond en français et produit :
1. Un plan de mission : objectif, public, angle, format et durée.
2. Un script scène par scène : durée, visuel, texte à l'écran et voix off.
3. Une checklist éditoriale, factuelle, technique et juridique.
4. Les éléments à confirmer par une personne avant tournage et publication.

L'agent ne publie rien et ne déclenche aucune action externe. La validation humaine reste obligatoire. Les faits, chiffres, témoignages et sources non fournis ne doivent pas être inventés.

## API et protections

- `GET /api/nexus-ai/session` : vérifie la session existante 221Cloud.
- `GET /api/nexus-ai/agents` : catalogue des agents.
- `GET /api/nexus-ai/missions` : liste les 100 missions récentes.
- `POST /api/nexus-ai/missions` : crée une mission brouillon.
- `POST /api/nexus-ai/missions/:id/run` : exécute l'agent vidéo avec Workers AI et enregistre le résultat.
- `POST /api/nexus-ai/missions/:id/prepare` : conserve l'ancien gabarit déterministe sans IA.

Les routes sont réservées au rôle `admin`, utilisent les cookies de session existants et répondent avec `Cache-Control: no-store`. Les titres sont limités à 120 caractères, les briefs à 2 000 caractères et les corps JSON à 8 Ko. Un compte est limité à 10 générations IA par heure. Les résultats sont enregistrés dans `nexus_ai_runs`, créée à la demande avec `CREATE TABLE IF NOT EXISTS`. Les missions restent dans `nexus_ai_missions`.

## Configuration Cloudflare

Le fichier `wrangler.jsonc` contient déjà :

```jsonc
"ai": {
  "binding": "AI"
}
```

Aucune clé API n'est requise dans le code pour utiliser cette liaison. Si le binding n'est pas activé sur l'environnement Cloudflare déployé, l'API renvoie une erreur explicite `503` et indique de vérifier la liaison AI. Le modèle peut être remplacé par la variable d'environnement Worker `NEXUS_AI_MODEL`, sans modifier le code.

Workers AI est facturé selon le modèle et l'usage du compte Cloudflare. La limite applicative de 10 générations par heure réduit les abus mais ne constitue pas un plafond monétaire. Pour une production publique, configurer également des limites de dépenses/usage au niveau du compte ou d'AI Gateway.

## Tests

Exécuter les tests NEXUS depuis la racine du dépôt :

```bash
npm ci
npm run test:nexus-ai
node --check src/nexus-ai-routes.js
node --check public/nexus-ai/app.js
```

Le workflow GitHub Actions `.github/workflows/nexus-ai-tests.yml` exécute ces contrôles sur les pushes de la branche de fonctionnalité et sur les PR vers `main`.

## Publication

Le déploiement de production reste volontairement manuel via le workflow `Deploy 221Cloud production`. Il nécessite les secrets GitHub `CLOUDFLARE_API_TOKEN` et `CLOUDFLARE_ACCOUNT_ID`. Ne jamais coller ces secrets dans une conversation ni les ajouter au dépôt.

Après fusion dans `main`, exécuter le workflow de déploiement depuis GitHub Actions. Vérifier ensuite l'adresse `https://221cloud-platform.elhadjidame-sall.workers.dev/nexus-ai/`, la connexion administrateur, la création d'une mission et une génération IA réelle.

Le workflow Android compile un APK debug et le publie comme artefact GitHub Actions. Un APK debug n'est pas une version signée pour distribution publique. La signature de production exige un keystore privé et des secrets de signature, qui ne doivent jamais être commis dans le dépôt.
