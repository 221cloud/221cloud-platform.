# Distribution Android de NEXUS AI

Le dépôt fournit deux pipelines distincts :

- **NEXUS AI Android APK** : compilation debug automatique pour les essais. Ce fichier n'est pas destiné à une distribution publique.
- **NEXUS AI Android signed release** : compilation manuelle d'un APK signé et d'un Android App Bundle (AAB) signé. Ce pipeline nécessite une clé de signature durable.

## 1. Créer le keystore de publication

Sur un ordinateur de confiance disposant de Java, exécuter :

```bash
keytool -genkeypair -v -keystore nexus-release.jks -alias nexus-ai -keyalg RSA -keysize 4096 -validity 10000
```

Conserver le fichier `nexus-release.jks` et les mots de passe dans un gestionnaire de secrets avec une sauvegarde chiffrée hors ligne. **Ne jamais commiter le keystore dans Git.** Si la clé est perdue, les mises à jour signées avec cette identité ne pourront plus être installées comme mises à jour de l'application existante.

## 2. Configurer les secrets GitHub

Dans les paramètres du dépôt GitHub, ouvrir **Settings → Secrets and variables → Actions**, puis créer les secrets suivants :

- `ANDROID_KEYSTORE_BASE64` : contenu Base64 du fichier `nexus-release.jks` (sur Linux : `base64 -w 0 nexus-release.jks`).
- `ANDROID_KEYSTORE_PASSWORD` : mot de passe du keystore.
- `ANDROID_KEY_ALIAS` : alias utilisé à la création (ici `nexus-ai`).
- `ANDROID_KEY_PASSWORD` : mot de passe de la clé.

Ne pas transmettre ces valeurs dans une issue, une PR ou une conversation.

## 3. Construire les livrables signés

Après fusion et validation du déploiement, ouvrir **Actions → NEXUS AI Android signed release → Run workflow**, sélectionner `main`, puis lancer le workflow.

L'artifact `nexus-ai-android-release` contiendra :

- `app-release.apk` : installation directe sur les appareils Android compatibles.
- `app-release.aab` : format de publication pour Google Play.

La compilation ne publie rien automatiquement sur Google Play. La publication sur le Play Store nécessite encore la fiche développeur, les informations légales/confidentialité, les captures, la classification du contenu et la validation Google Play.

## 4. Conditions avant distribution

- Déployer et tester la version HTTPS de NEXUS sur 221Cloud.
- Vérifier que l'URL intégrée à l'application est bien l'URL publique définitive.
- Tester connexion, déconnexion, navigation et téléchargement sur plusieurs appareils Android.
- Vérifier qu'aucune clé Tavily, OpenRouter ou autre secret n'est incluse dans l'APK/AAB.
- Conserver le même keystore pour toutes les versions futures.
- Incrémenter `versionCode` à chaque mise à jour distribuée.

L'APK debug reste uniquement un outil de recette. La version distribuable est celle produite par le workflow signé après configuration des secrets.
