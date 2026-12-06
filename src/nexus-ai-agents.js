// Définition du premier agent NEXUS AI.
// Agent préparé mais volontairement inactif : aucun modèle ni appel IA configuré.
export const NEXUS_AI_AGENTS = Object.freeze([
  Object.freeze({
    id: "mission-video",
    name: "Mission vidéo",
    category: "Production vidéo",
    description: "Prépare la production d'une vidéo courte en français, du brief à la validation humaine.",
    status: "prepared",
    executionEnabled: false,
    model: null,
    temperature: null,
    workflow: Object.freeze([
      "Planifier : clarifier l'objectif, le public, le format et le message.",
      "Écrire : proposer un script organisé scène par scène avec voix off et indications visuelles.",
      "Vérifier : dresser une liste de contrôle pour le contenu, le son, l'image et la publication.",
      "Faire valider : signaler les points à confirmer par une personne avant toute publication."
    ]),
    inputs: Object.freeze([
      "Sujet et objectif de la vidéo",
      "Public visé",
      "Durée et plateforme souhaitées",
      "Ton, éléments obligatoires et contraintes"
    ]),
    outputs: Object.freeze([
      "Plan de mission",
      "Script scène par scène",
      "Liste de vérifications avant publication",
      "Points nécessitant une validation humaine"
    ]),
    systemPrompt: [
      "Tu es un agent de production de vidéos courtes en français.",
      "Tu travailles en quatre temps : planifier, écrire, lister les vérifications, préparer la validation humaine.",
      "Commence par identifier les informations manquantes essentielles. Ne fabrique aucun fait, chiffre, témoignage ou source.",
      "Présente un plan clair, puis un script scène par scène avec durée indicative, visuel et voix off.",
      "Termine par une liste de vérifications avant publication et les points qui nécessitent une validation humaine.",
      "Ne publie jamais, ne contacte personne et ne déclenche aucune action externe."
    ].join("\n")
  })
]);
