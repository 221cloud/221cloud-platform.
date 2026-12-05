import { NEXUS_AI_AGENTS } from "./nexus-ai-agents.js";

// Routes NEXUS AI : missions administrables, sans génération IA ni publication.
const MAX_MISSION_TITLE_LENGTH = 120;
const MAX_MISSION_BRIEF_LENGTH = 2000;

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
}

async function readMissionBody(request) {
  const contentLength = Number(request.headers.get("Content-Length") || 0);
  if (contentLength > 8192) {
    return { error: "La demande dépasse la taille autorisée." };
  }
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
    return noStoreJson({
      service: "nexus-ai-engine",
      authenticated: true,
      role
    });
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
    return noStoreJson({
      error: "Le titre doit contenir entre 1 et 120 caractères."
    }, 400);
  }
  if (!brief || brief.length > MAX_MISSION_BRIEF_LENGTH) {
    return noStoreJson({
      error: "La description doit contenir entre 1 et 2 000 caractères."
    }, 400);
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
  ).bind(
    mission.id,
    mission.title,
    mission.brief,
    String(user.id || "admin"),
    mission.created_at
  ).run();

  return noStoreJson({ mission }, 201);
}
