const MODEL = "openrouter/free";

export const NEXUS_AI_AGENTS = Object.freeze([
  Object.freeze({
    id: "mission-video",
    missionType: "video",
    name: "Mission Vidéo",
    category: "Production vidéo",
    description: "Recherche des sources, prépare un dossier vidéo structuré, un script scène par scène et les contrôles qualité avant validation humaine.",
    status: "active",
    executionEnabled: true,
    model: MODEL,
    workflow: Object.freeze(["Planifier le sujet et le public", "Effectuer une recherche Tavily ciblée", "Rédiger le dossier et le script", "Contrôler les sources et faire valider par un humain"]),
    inputs: Object.freeze(["Sujet et objectif", "Public cible", "Durée souhaitée", "Plateforme et notes"]),
    outputs: Object.freeze(["Dossier de mission", "Script scène par scène", "Sources exactes", "Contrôles qualité et validation humaine"])
  }),
  Object.freeze({
    id: "mission-futpulse",
    missionType: "futpulse",
    name: "Mission FutPulse",
    category: "Actualité et contenu football",
    description: "Prépare des dossiers d'actualité, avant-match, après-match et scripts vidéo football avec sources et signalement des faits à vérifier.",
    status: "active",
    executionEnabled: true,
    model: MODEL,
    workflow: Object.freeze(["Identifier le format FutPulse", "Effectuer une recherche Tavily ciblée", "Rédiger le contenu selon les cinq sections", "Contrôler les faits, les sources et la validation humaine"]),
    inputs: Object.freeze(["Format : actualité, avant-match, après-match ou script vidéo", "Sujet football", "Public cible", "Plateforme et précisions"]),
    outputs: Object.freeze(["Dossier éditorial FutPulse", "Faits et sources", "Proposition de publication", "Contrôle humain obligatoire"])
  })
]);
