import { NEXUS_AI_AGENTS } from "./nexus-ai-agents.js";

// API NEXUS AI : missions persistées dans D1 et exécution via le binding Workers AI.
const MAX_MISSION_TITLE_LENGTH = 120;
const MAX_MISSION_BRIEF_LENGTH = 2000;
const MAX_AI_RUNS_PER_HOUR = 10;

async function ensureNexusAiSchema(env) {
  await env.DB.prepare(`
    CREATE TABLE IF NOT EXISTS nexus_ai_missions (
      id TEXT PRIMARY KEY,
      title TEXT NOT NULL,
      brief TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'draft',
      created_by TEXT NOT NULL,
      created_at TEXT NOT NULL
    )
  `).run();
  await env.DB.prepare(
    "CREATE INDEX IF NOT EXISTS idx_nexus_ai_missions_created ON nexus_ai_missions(created_at DESC)"
  ).run();
  await env.DB.prepare(`
    CREATE TABLE IF NOT EXISTS nexus_ai_runs (
      id TEXT PRIMARY KEY,
      mission_id TEXT NOT NULL,
      created_by TEXT NOT NULL,
      model TEXT NOT NULL,
      output TEXT NOT NULL,
      created_at TEXT NOT NULL
    )
  `).run();
  await env.DB.prepare(
    "CREATE INDEX IF NOT EXISTS idx_nexus_ai_runs_owner_created ON nexus_ai_runs(created_by, created_at DESC)"
  ).run();
}

async function readMissionBody(request) {
  const contentLength = Number(request.headers.get("Content-Length") || 0);
  if (contentLength > 8192) return { error: "La demande dépasse la taille autorisée." };
  if (!request.body) return { error: "Le contenu JSON est invalide." };

  const reader = request.body.getReader();
  const chunks = [];
  let total = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > 8192) {
        await reader.cancel();
        return { error: "La demande dépasse la taille autorisée." };
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }

  const bytes = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  try {
    return JSON.parse(new TextDecoder().decode(bytes));
  } catch {
    return { error: "Le contenu JSON est invalide." };
  }
}

function noStoreJson(data, status = 200) {
  return Response.json(data, {
    status,
    headers: { "Cache-Control": "no-store" }
  });
}

export async function handleNexusAiRequest(request, path, user, env) {
  if (!path.startsWith("/api/nexus-ai/")) return null;

  const role = String(user?.role || "").trim().toLowerCase();
  if (role !== "admin") {
    return noStoreJson(
      { error: "Accès réservé aux administrateurs." },
      user ? 403 : 401
    );
  }

  if (path === "/api/nexus-ai/session") {
    if (request.method !== "GET") {
      return noStoreJson({ error: "Méthode non autorisée." }, 405);
    }
    return noStoreJson({ service: "nexus-ai-engine", authenticated: true, role });
  }

  if (path === "/api/nexus-ai/agents") {
    if (request.method !== "GET") {
      return noStoreJson({ error: "Méthode non autorisée." }, 405);
    }
    const agents = NEXUS_AI_AGENTS.map((agent) => ({
      id: agent.id,
      name: agent.name,
      category: agent.category,
      description: agent.description,
      status: agent.status,
      executionEnabled: agent.executionEnabled,
      model: agent.model,
      workflow: agent.workflow,
      inputs: agent.inputs,
      outputs: agent.outputs
    }));
    return noStoreJson({ agents });
  }

  const runMatch = path.match(/^\\/api\\/nexus-ai\\/missions\\/([a-zA-Z0-9-]{1,64})\\/run$/);
  if (runMatch) {
    if (request.method !== "POST") {
      return noStoreJson({ error: "Méthode non autorisée." }, 405);
    }
    await ensureNexusAiSchema(env);
    const mission = await env.DB.prepare(
      "SELECT id, title, brief, status, created_at FROM nexus_ai_missions WHERE id = ? LIMIT 1"
    ).bind(runMatch[1]).first();
    if (!mission) return noStoreJson({ error: "Mission introuvable." }, 404);

    const agent = NEXUS_AI_AGENTS.find(item => item.id === "mission-video" && item.executionEnabled);
    if (!agent) return noStoreJson({ error: "Cet agent n'est pas activé." }, 503);
    if (!env.AI || typeof env.AI.run !== "function") {
      return noStoreJson({
        error: "Le service Workers AI n'est pas relié à cet environnement. Vérifiez la liaison AI dans Cloudflare."
      }, 503);
    }

    const userId = String(user.id || "admin");
    const usage = await env.DB.prepare(
      "SELECT COUNT(*) AS total FROM nexus_ai_runs WHERE created_by = ? AND created_at >= datetime('now', '-1 hour')"
    ).bind(userId).first();
    if (Number(usage?.total || 0) >= MAX_AI_RUNS_PER_HOUR) {
      return noStoreJson({
        error: "Limite de sécurité atteinte : 10 générations par heure pour ce compte. Réessayez plus tard."
      }, 429);
    }

    const model = String(env.NEXUS_AI_MODEL || agent.model);
    let generated;
    try {
      generated = await env.AI.run(model, {
        messages: [
          { role: "system", content: agent.systemPrompt },
          {
            role: "user",
            content: [
              "Prépare cette mission vidéo à partir des informations ci-dessous.",
              "Titre : " + mission.title,
              "Brief : " + mission.brief,
              "Rédige un résultat concret, précis et structuré selon tes quatre parties."
            ].join("\\n\\n")
          }
        ],
        temperature: agent.temperature,
        max_tokens: 1800
      });
    } catch (error) {
      console.error("NEXUS AI generation failed:", error?.message || error);
      return noStoreJson({
        error: "La génération IA a échoué. Vérifiez le service Workers AI et réessayez."
      }, 502);
    }

    const output = typeof generated?.response === "string"
      ? generated.response.trim()
      : "";
    if (!output) {
      return noStoreJson({ error: "Le modèle IA n'a pas renvoyé de texte. Réessayez." }, 502);
    }

    const run = {
      id: crypto.randomUUID(),
      mission_id: mission.id,
      model,
      output,
      created_at: new Date().toISOString()
    };
    await env.DB.prepare(
      "INSERT INTO nexus_ai_runs (id, mission_id, created_by, model, output, created_at) VALUES (?, ?, ?, ?, ?, ?)"
    ).bind(run.id, run.mission_id, userId, run.model, run.output, run.created_at).run();

    return noStoreJson({
      run,
      humanValidationRequired: true,
      notice: "Contenu généré par IA. Vérifiez les faits, les droits et le script avant toute utilisation ou publication."
    }, 200);
  }

  const prepareMatch = path.match(/^\\/api\\/nexus-ai\\/missions\\/([a-zA-Z0-9-]{1,64})\\/prepare$/);
  if (prepareMatch) {
    if (request.method !== "POST") {
      return noStoreJson({ error: "Méthode non autorisée." }, 405);
    }
    await ensureNexusAiSchema(env);
    const mission = await env.DB.prepare(
      "SELECT id, title, brief, status, created_at FROM nexus_ai_missions WHERE id = ? LIMIT 1"
    ).bind(prepareMatch[1]).first();
    if (!mission) return noStoreJson({ error: "Mission introuvable." }, 404);
    return noStoreJson({
      preparation: {
        mode: "template_without_ai",
        label: "Fiche de préparation — sans IA",
        mission,
        plan: [
          "Objectif : reprendre le résultat attendu dans le brief et le préciser avant production.",
          "Public et format : à confirmer à partir des informations de la mission.",
          "Message principal : à définir avec le responsable de la mission."
        ],
        scriptTemplate: [
          { scene: 1, role: "Accroche", duration: "À définir", visual: "Décrire l'image d'ouverture.", voiceover: "Rédiger une phrase qui présente le sujet." },
          { scene: 2, role: "Message principal", duration: "À définir", visual: "Prévoir les images qui illustrent le brief.", voiceover: "Expliquer le point essentiel sans ajouter de faits non vérifiés." },
          { scene: 3, role: "Conclusion", duration: "À définir", visual: "Prévoir une image de clôture.", voiceover: "Résumer le message et ajouter un appel à l'action seulement s'il est validé." }
        ],
        checklist: [
          "Vérifier les faits, chiffres, noms et sources.",
          "Confirmer le public, la durée et la plateforme.",
          "Vérifier les droits sur les images, musiques et éléments utilisés.",
          "Relire le texte et contrôler le son et l'image.",
          "Obtenir une validation humaine avant toute publication."
        ],
        humanValidationRequired: true,
        notice: "Cette fiche est un gabarit déterministe construit à partir de la mission. Aucun contenu IA n'a été généré et les champs à compléter restent volontairement des indications."
      }
    });
  }

  if (path !== "/api/nexus-ai/missions") {
    return noStoreJson({ error: "Route NEXUS AI introuvable." }, 404);
  }
  if (!["GET", "POST"].includes(request.method)) {
    return noStoreJson({ error: "Méthode non autorisée." }, 405);
  }

  await ensureNexusAiSchema(env);
  if (request.method === "GET") {
    const result = await env.DB.prepare(
      "SELECT id, title, brief, status, created_at FROM nexus_ai_missions ORDER BY created_at DESC LIMIT 100"
    ).all();
    return noStoreJson({ missions: result.results || [] });
  }

  const body = await readMissionBody(request);
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    return noStoreJson({ error: "Le contenu JSON doit être un objet." }, 400);
  }
  if (body.error) return noStoreJson({ error: body.error }, 400);

  const title = typeof body.title === "string" ? body.title.trim() : "";
  const brief = typeof body.brief === "string" ? body.brief.trim() : "";
  if (!title || title.length > MAX_MISSION_TITLE_LENGTH) {
    return noStoreJson({ error: "Le titre doit contenir entre 1 et 120 caractères." }, 400);
  }
  if (!brief || brief.length > MAX_MISSION_BRIEF_LENGTH) {
    return noStoreJson({ error: "La description doit contenir entre 1 et 2 000 caractères." }, 400);
  }

  const mission = {
    id: crypto.randomUUID(),
    title,
    brief,
    status: "draft",
    created_at: new Date().toISOString()
  };
  await env.DB.prepare(
    "INSERT INTO nexus_ai_missions (id, title, brief, status, created_by, created_at) VALUES (?, ?, ?, 'draft', ?, ?)"
  ).bind(mission.id, mission.title, mission.brief, String(user.id || "admin"), mission.created_at).run();

  return noStoreJson({ mission }, 201);
}
