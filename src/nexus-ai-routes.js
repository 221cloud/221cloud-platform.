import { NEXUS_AI_AGENTS } from "./nexus-ai-agents.js";
import { generateNexusDraft } from "./nexus-ai-generator.js";

const MAX_MISSION_TITLE_LENGTH = 120;
const MAX_MISSION_BRIEF_LENGTH = 2000;
const MAX_AI_RUNS_PER_HOUR = 10;
const VALID_STATUSES = ["En préparation", "À vérifier", "Validée"];
const VALID_ROLES = ["administrateur", "editeur", "lecteur"];
const schemaReady = new WeakMap();

async function ensureColumn(env, table, column, definition) {
  const result = await env.DB.prepare("PRAGMA table_info(" + table + ")").all();
  const columns = result.results || [];
  if (!columns.some(item => item.name === column)) {
    await env.DB.prepare("ALTER TABLE " + table + " ADD COLUMN " + column + " " + definition).run();
  }
}

async function ensureNexusAiSchema(env) {
  if (schemaReady.has(env)) return schemaReady.get(env);
  const setup = (async () => {
  await env.DB.prepare(`
    CREATE TABLE IF NOT EXISTS nexus_ai_missions (
      id TEXT PRIMARY KEY,
      title TEXT NOT NULL,
      brief TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'En préparation',
      created_by TEXT NOT NULL,
      created_at TEXT NOT NULL
    )
  `).run();
  await ensureColumn(env, "nexus_ai_missions", "mission_type", "TEXT NOT NULL DEFAULT 'video'");
  await ensureColumn(env, "nexus_ai_missions", "metadata_json", "TEXT NOT NULL DEFAULT '{}'");
  await ensureColumn(env, "nexus_ai_missions", "content", "TEXT NOT NULL DEFAULT ''");
  await ensureColumn(env, "nexus_ai_missions", "updated_at", "TEXT");
  await env.DB.prepare("UPDATE nexus_ai_missions SET status = 'En préparation' WHERE status = 'draft' OR status IS NULL").run();
  await env.DB.prepare("CREATE INDEX IF NOT EXISTS idx_nexus_ai_missions_created ON nexus_ai_missions(created_at DESC)").run();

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
  await ensureColumn(env, "nexus_ai_runs", "agent_id", "TEXT NOT NULL DEFAULT 'mission-video'");
  await ensureColumn(env, "nexus_ai_runs", "sources_json", "TEXT NOT NULL DEFAULT '[]'");
  await ensureColumn(env, "nexus_ai_runs", "search_query", "TEXT NOT NULL DEFAULT ''");
  await env.DB.prepare("CREATE INDEX IF NOT EXISTS idx_nexus_ai_runs_owner_created ON nexus_ai_runs(created_by, created_at DESC)").run();

  await env.DB.prepare(`
    CREATE TABLE IF NOT EXISTS nexus_ai_user_roles (
      user_id TEXT PRIMARY KEY,
      role TEXT NOT NULL CHECK(role IN ('administrateur','editeur','lecteur')),
      updated_by TEXT NOT NULL,
      updated_at TEXT NOT NULL
    )
  `).run();
  })();
  schemaReady.set(env, setup);
  try { await setup; } catch (error) { schemaReady.delete(env); throw error; }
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
  } finally { reader.releaseLock(); }
  const bytes = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.byteLength; }
  try { return JSON.parse(new TextDecoder().decode(bytes)); }
  catch { return { error: "Le contenu JSON est invalide." }; }
}

function noStoreJson(data, status = 200) {
  return Response.json(data, { status, headers: { "Cache-Control": "no-store" } });
}

function roleFromPlatform(value) {
  const role = String(value || "").trim().toLowerCase();
  if (["admin", "administrateur"].includes(role)) return "administrateur";
  if (["editor", "editeur", "éditeur"].includes(role)) return "editeur";
  if (["client", "reader", "lecteur", "user", "member"].includes(role)) return "lecteur";
  return "";
}

async function resolveNexusRole(user, env) {
  if (!user?.id) return "";
  const platformRole = roleFromPlatform(user.role);
  const override = await env.DB.prepare("SELECT role FROM nexus_ai_user_roles WHERE user_id = ? LIMIT 1").bind(String(user.id)).first();
  return override?.role || platformRole;
}

async function requireNexusRole(user, env, allowed) {
  if (!user) return { role: "", response: noStoreJson({ error: "Authentification requise." }, 401) };
  const role = await resolveNexusRole(user, env);
  if (!role) return { role: "", response: noStoreJson({ error: "Le rôle de ce compte n'est pas configuré pour NEXUS AI." }, 403) };
  if (!allowed.includes(role)) return { role, response: noStoreJson({ error: "Cette action n'est pas autorisée pour votre rôle NEXUS AI." }, 403) };
  return { role, response: null };
}

function parseMetadata(value) {
  if (!value) return {};
  try { const parsed = JSON.parse(value); return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : {}; }
  catch { return {}; }
}

function publicMission(row) {
  return {
    id: row.id,
    title: row.title,
    brief: row.brief,
    mission_type: row.mission_type || "video",
    metadata: parseMetadata(row.metadata_json),
    content: row.content || "",
    status: row.status,
    created_by: row.created_by,
    created_at: row.created_at,
    updated_at: row.updated_at || row.created_at
  };
}

export async function handleNexusAiRequest(request, path, user, env) {
  if (!path.startsWith("/api/nexus-ai/")) return null;
  await ensureNexusAiSchema(env);

  const readAccess = await requireNexusRole(user, env, VALID_ROLES);
  if (readAccess.response) return readAccess.response;
  const role = readAccess.role;
  const canEdit = ["administrateur", "editeur"].includes(role);
  const isAdmin = role === "administrateur";

  if (path === "/api/nexus-ai/session") {
    if (request.method !== "GET") return noStoreJson({ error: "Méthode non autorisée." }, 405);
    return noStoreJson({ service: "nexus-ai-engine", authenticated: true, role, canEdit, isAdmin });
  }

  if (path === "/api/nexus-ai/agents") {
    if (request.method !== "GET") return noStoreJson({ error: "Méthode non autorisée." }, 405);
    const agents = NEXUS_AI_AGENTS.map(agent => ({
      id: agent.id, name: agent.name, category: agent.category,
      description: agent.description, status: agent.status,
      executionEnabled: agent.executionEnabled, model: agent.model,
      workflow: agent.workflow, inputs: agent.inputs, outputs: agent.outputs
    }));
    return noStoreJson({ agents, role, canEdit });
  }

  if (path === "/api/nexus-ai/roles") {
    if (!isAdmin) return noStoreJson({ error: "Seul l'administrateur peut consulter et gérer les rôles NEXUS." }, 403);
    if (request.method !== "GET") return noStoreJson({ error: "Méthode non autorisée." }, 405);
    const result = await env.DB.prepare(`
      SELECT users.id, users.email, users.full_name, users.role AS platform_role,
             nexus_ai_user_roles.role AS nexus_role
      FROM users
      LEFT JOIN nexus_ai_user_roles ON nexus_ai_user_roles.user_id = users.id
      WHERE users.status = 'active'
      ORDER BY users.full_name ASC
      LIMIT 200
    `).all();
    const members = (result.results || []).map(member => ({
      id: member.id,
      email: member.email || "",
      full_name: member.full_name || "",
      platform_role: member.platform_role || "",
      role: member.nexus_role || roleFromPlatform(member.platform_role) || "non_configure"
    }));
    return noStoreJson({ members });
  }

  const roleMatch = path.match(/^\/api\/nexus-ai\/roles\/([a-zA-Z0-9_-]{1,128})$/);
  if (roleMatch) {
    if (!isAdmin) return noStoreJson({ error: "Seul l'administrateur peut gérer les rôles NEXUS." }, 403);
    if (request.method !== "PUT") return noStoreJson({ error: "Méthode non autorisée." }, 405);
    const body = await readMissionBody(request);
    if (body.error) return noStoreJson({ error: body.error }, 400);
    const nextRole = String(body.role || "").trim().toLowerCase();
    if (!VALID_ROLES.includes(nextRole)) return noStoreJson({ error: "Rôle invalide." }, 400);
    if (String(user.id) === roleMatch[1] && nextRole !== "administrateur") return noStoreJson({ error: "Pour éviter de verrouiller l’espace, un administrateur ne peut pas retirer son propre rôle administrateur." }, 409);
    const target = await env.DB.prepare("SELECT id FROM users WHERE id = ? AND status = 'active' LIMIT 1").bind(roleMatch[1]).first();
    if (!target) return noStoreJson({ error: "Compte 221Cloud introuvable ou inactif." }, 404);
    const now = new Date().toISOString();
    await env.DB.prepare(`
      INSERT INTO nexus_ai_user_roles (user_id, role, updated_by, updated_at)
      VALUES (?, ?, ?, ?)
      ON CONFLICT(user_id) DO UPDATE SET role = excluded.role, updated_by = excluded.updated_by, updated_at = excluded.updated_at
    `).bind(roleMatch[1], nextRole, String(user.id), now).run();
    return noStoreJson({ success: true, user_id: roleMatch[1], role: nextRole, updated_at: now });
  }

  const statusMatch = path.match(/^\/api\/nexus-ai\/missions\/([a-zA-Z0-9-]{1,64})\/status$/);
  if (statusMatch) {
    if (!canEdit) return noStoreJson({ error: "Le rôle lecteur ne peut pas modifier le statut des missions." }, 403);
    if (request.method !== "PATCH") return noStoreJson({ error: "Méthode non autorisée." }, 405);
    const body = await readMissionBody(request);
    if (body.error) return noStoreJson({ error: body.error }, 400);
    if (!VALID_STATUSES.includes(body.status)) return noStoreJson({ error: "Statut de mission invalide." }, 400);
    const now = new Date().toISOString();
    const result = await env.DB.prepare("UPDATE nexus_ai_missions SET status = ?, updated_at = ? WHERE id = ?").bind(body.status, now, statusMatch[1]).run();
    if (result?.meta?.changes === 0) return noStoreJson({ error: "Mission introuvable." }, 404);
    return noStoreJson({ success: true, status: body.status, updated_at: now });
  }

  const runMatch = path.match(/^\/api\/nexus-ai\/missions\/([a-zA-Z0-9-]{1,64})\/run$/);
  if (runMatch) {
    if (!canEdit) return noStoreJson({ error: "Le rôle lecteur ne peut pas lancer les agents IA." }, 403);
    if (request.method !== "POST") return noStoreJson({ error: "Méthode non autorisée." }, 405);
    const missionRow = await env.DB.prepare(
      "SELECT id, title, brief, mission_type, metadata_json, status, created_by, created_at, content FROM nexus_ai_missions WHERE id = ? LIMIT 1"
    ).bind(runMatch[1]).first();
    if (!missionRow) return noStoreJson({ error: "Mission introuvable." }, 404);

    const mission = publicMission(missionRow);
    const agent = NEXUS_AI_AGENTS.find(item => item.missionType === mission.mission_type && item.executionEnabled);
    if (!agent) return noStoreJson({ error: "Cet agent n'est pas activé." }, 503);

    const userId = String(user.id);
    const usage = await env.DB.prepare(
      "SELECT COUNT(*) AS total FROM nexus_ai_runs WHERE created_by = ? AND julianday(created_at) >= julianday('now', '-1 hour')"
    ).bind(userId).first();
    if (Number(usage?.total || 0) >= MAX_AI_RUNS_PER_HOUR) {
      return noStoreJson({ error: "Limite de sécurité atteinte : 10 générations par heure pour ce compte. Réessayez plus tard." }, 429);
    }

    let generated;
    try {
      generated = await generateNexusDraft({ request, env, mission });
    } catch (error) {
      console.error("NEXUS AI generation failed:", error?.message || error);
      return noStoreJson({ error: error?.message || "La génération IA a échoué. Vérifiez les secrets Tavily et OpenRouter." }, 502);
    }

    const now = new Date().toISOString();
    const run = {
      id: crypto.randomUUID(),
      mission_id: mission.id,
      mission_title: mission.title,
      agent_id: agent.id,
      model: generated.model,
      output: generated.output,
      sources: generated.sources,
      created_at: now
    };
    await env.DB.prepare(
      "INSERT INTO nexus_ai_runs (id, mission_id, created_by, model, output, created_at, agent_id, sources_json, search_query) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)"
    ).bind(run.id, mission.id, userId, run.model, run.output, now, agent.id, JSON.stringify(generated.sources), generated.search_query).run();
    await env.DB.prepare("UPDATE nexus_ai_missions SET content = ?, status = 'À vérifier', updated_at = ? WHERE id = ?").bind(run.output, now, mission.id).run();

    return noStoreJson({
      run,
      humanValidationRequired: true,
      notice: "Brouillon généré avec une recherche Tavily et OpenRouter. Les extraits ne remplacent pas l'ouverture des sources. Vérifiez les faits, les droits et le script avant toute utilisation ou publication."
    });
  }

  const prepareMatch = path.match(/^\/api\/nexus-ai\/missions\/([a-zA-Z0-9-]{1,64})\/prepare$/);
  if (prepareMatch) {
    if (request.method !== "POST") return noStoreJson({ error: "Méthode non autorisée." }, 405);
    const missionRow = await env.DB.prepare("SELECT id, title, brief, mission_type, metadata_json, status, created_by, created_at, content FROM nexus_ai_missions WHERE id = ? LIMIT 1").bind(prepareMatch[1]).first();
    if (!missionRow) return noStoreJson({ error: "Mission introuvable." }, 404);
    return noStoreJson({ preparation: { mode: "saved_draft", mission: publicMission(missionRow), humanValidationRequired: true } });
  }

  if (path !== "/api/nexus-ai/missions") return noStoreJson({ error: "Route NEXUS AI introuvable." }, 404);
  if (request.method === "GET") {
    const result = await env.DB.prepare(
      "SELECT id, title, brief, mission_type, metadata_json, content, status, created_by, created_at, updated_at FROM nexus_ai_missions ORDER BY created_at DESC LIMIT 100"
    ).all();
    return noStoreJson({ missions: (result.results || []).map(publicMission), role, canEdit });
  }
  if (request.method !== "POST") return noStoreJson({ error: "Méthode non autorisée." }, 405);
  if (!canEdit) return noStoreJson({ error: "Le rôle lecteur ne peut pas créer de mission." }, 403);

  const body = await readMissionBody(request);
  if (!body || typeof body !== "object" || Array.isArray(body)) return noStoreJson({ error: "Le contenu JSON doit être un objet." }, 400);
  if (body.error) return noStoreJson({ error: body.error }, 400);

  const title = typeof body.title === "string" ? body.title.trim() : "";
  const brief = typeof body.brief === "string" ? body.brief.trim() : "";
  const missionType = body.mission_type === "futpulse" ? "futpulse" : body.mission_type === "video" || !body.mission_type ? "video" : "";
  if (!missionType) return noStoreJson({ error: "Type de mission invalide." }, 400);
  if (!title || title.length > MAX_MISSION_TITLE_LENGTH) return noStoreJson({ error: "Le titre doit contenir entre 1 et 120 caractères." }, 400);
  if (!brief || brief.length > MAX_MISSION_BRIEF_LENGTH) return noStoreJson({ error: "La description doit contenir entre 1 et 2 000 caractères." }, 400);
  const metadata = body.metadata && typeof body.metadata === "object" && !Array.isArray(body.metadata) ? body.metadata : {};
  const mission = {
    id: crypto.randomUUID(), title, brief, mission_type: missionType,
    metadata, status: "En préparation", created_by: String(user.id),
    created_at: new Date().toISOString()
  };
  await env.DB.prepare(
    "INSERT INTO nexus_ai_missions (id, title, brief, status, created_by, created_at, mission_type, metadata_json, content, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)"
  ).bind(mission.id, title, brief, mission.status, mission.created_by, mission.created_at, missionType, JSON.stringify(metadata), "", mission.created_at).run();
  return noStoreJson({ mission }, 201);
}
