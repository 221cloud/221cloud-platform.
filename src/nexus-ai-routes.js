import { NEXUS_AI_AGENTS } from "./nexus-ai-agents.js";
import { generateNexusDraft } from "./nexus-ai-generator.js";
import {
  nexusSupabaseListMembers,
  nexusSupabaseSetMemberRole,
  nexusSupabaseListMissions,
  nexusSupabaseCreateMission,
  nexusSupabaseGetMission,
  nexusSupabaseUpdateMissionStatus,
  nexusSupabaseCountRecentRuns,
  nexusSupabaseInsertRun,
  nexusSupabaseSaveGeneratedContent
} from "./nexus-supabase.js";

const MAX_MISSION_TITLE_LENGTH = 120;
const MAX_MISSION_BRIEF_LENGTH = 2000;
const MAX_AI_RUNS_PER_HOUR = 10;
const VALID_STATUSES = ["En préparation", "À vérifier", "Validée"];
const VALID_ROLES = ["administrateur", "editeur", "lecteur"];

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

function normalizeRole(value) {
  const role = String(value || "").trim().toLowerCase();
  if (role === "editor" || role === "éditeur") return "editeur";
  return VALID_ROLES.includes(role) ? role : "";
}

function publicMission(row) {
  return {
    id: row.id,
    title: row.title,
    brief: row.brief || "",
    mission_type: row.mission_type || "video",
    metadata: row.metadata && typeof row.metadata === "object" ? row.metadata : {},
    content: row.content || "",
    status: row.status,
    created_by: row.created_by,
    created_at: row.created_at,
    updated_at: row.updated_at || row.created_at
  };
}

function errorResponse(error) {
  const status = Number(error?.status);
  return noStoreJson({
    error: status >= 400 && status < 600
      ? (error.message || "Une opération Supabase a échoué.")
      : "Le service NEXUS AI est temporairement indisponible."
  }, status >= 400 && status < 600 ? status : 502);
}

export async function handleNexusAiRequest(request, path, user, env, accessToken) {
  if (!path.startsWith("/api/nexus-ai/")) return null;
  if (!user?.id || !accessToken) return noStoreJson({ error: "Authentification Supabase requise." }, 401);

  const role = normalizeRole(user.role);
  if (!role) return noStoreJson({ error: "Le rôle de ce compte n'est pas configuré pour NEXUS AI." }, 403);
  const canEdit = ["administrateur", "editeur"].includes(role);
  const isAdmin = role === "administrateur";

  try {
    if (path === "/api/nexus-ai/session") {
      if (request.method !== "GET") return noStoreJson({ error: "Méthode non autorisée." }, 405);
      return noStoreJson({ service: "nexus-ai-engine", authenticated: true, role, canEdit, isAdmin, email: user.email || "" });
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
      const members = await nexusSupabaseListMembers(env, accessToken);
      return noStoreJson({ members: members.map(member => ({
        id: member.id, email: member.email || "", full_name: member.full_name || "",
        platform_role: "supabase", role: normalizeRole(member.role) || "non_configure"
      })) });
    }

    const roleMatch = path.match(/^\/api\/nexus-ai\/roles\/([a-f0-9-]{36})$/i);
    if (roleMatch) {
      if (!isAdmin) return noStoreJson({ error: "Seul l'administrateur peut gérer les rôles NEXUS." }, 403);
      if (request.method !== "PUT") return noStoreJson({ error: "Méthode non autorisée." }, 405);
      const body = await readMissionBody(request);
      if (!body || body.error) return noStoreJson({ error: body?.error || "Données invalides." }, 400);
      const nextRole = normalizeRole(body.role);
      if (!nextRole) return noStoreJson({ error: "Rôle invalide." }, 400);
      const result = await nexusSupabaseSetMemberRole(env, accessToken, roleMatch[1], nextRole);
      return noStoreJson({ success: true, user_id: roleMatch[1], role: nextRole, result });
    }

    const statusMatch = path.match(/^\/api\/nexus-ai\/missions\/([a-f0-9-]{36})\/status$/i);
    if (statusMatch) {
      if (!canEdit) return noStoreJson({ error: "Le rôle lecteur ne peut pas modifier le statut des missions." }, 403);
      if (request.method !== "PATCH") return noStoreJson({ error: "Méthode non autorisée." }, 405);
      const body = await readMissionBody(request);
      if (!body || body.error) return noStoreJson({ error: body?.error || "Données invalides." }, 400);
      if (!VALID_STATUSES.includes(body.status)) return noStoreJson({ error: "Statut de mission invalide." }, 400);
      const updated = await nexusSupabaseUpdateMissionStatus(env, accessToken, statusMatch[1], body.status);
      return noStoreJson({ success: true, status: updated.status, updated_at: updated.updated_at });
    }

    const runMatch = path.match(/^\/api\/nexus-ai\/missions\/([a-f0-9-]{36})\/run$/i);
    if (runMatch) {
      if (!canEdit) return noStoreJson({ error: "Le rôle lecteur ne peut pas lancer les agents IA." }, 403);
      if (request.method !== "POST") return noStoreJson({ error: "Méthode non autorisée." }, 405);
      const missionRow = await nexusSupabaseGetMission(env, accessToken, runMatch[1]);
      if (!missionRow) return noStoreJson({ error: "Mission introuvable." }, 404);
      const mission = publicMission(missionRow);
      const agent = NEXUS_AI_AGENTS.find(item => item.missionType === mission.mission_type && item.executionEnabled);
      if (!agent) return noStoreJson({ error: "Cet agent n'est pas activé." }, 503);

      const usage = await nexusSupabaseCountRecentRuns(env, accessToken, user.id);
      if (usage >= MAX_AI_RUNS_PER_HOUR) {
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
        id: crypto.randomUUID(), mission_id: mission.id, mission_title: mission.title,
        agent_id: agent.id, model: generated.model, output: generated.output,
        sources: generated.sources, search_query: generated.search_query, created_at: now
      };
      await nexusSupabaseInsertRun(env, accessToken, run, user.id);
      await nexusSupabaseSaveGeneratedContent(env, accessToken, mission.id, generated.output);
      return noStoreJson({
        run, humanValidationRequired: true,
        notice: "Brouillon généré avec une recherche Tavily et OpenRouter. Les extraits ne remplacent pas l'ouverture des sources. Vérifiez les faits, les droits et le script avant toute utilisation ou publication."
      });
    }

    const prepareMatch = path.match(/^\/api\/nexus-ai\/missions\/([a-f0-9-]{36})\/prepare$/i);
    if (prepareMatch) {
      if (request.method !== "POST") return noStoreJson({ error: "Méthode non autorisée." }, 405);
      const missionRow = await nexusSupabaseGetMission(env, accessToken, prepareMatch[1]);
      if (!missionRow) return noStoreJson({ error: "Mission introuvable." }, 404);
      return noStoreJson({ preparation: { mode: "saved_draft", mission: publicMission(missionRow), humanValidationRequired: true } });
    }

    if (path !== "/api/nexus-ai/missions") return noStoreJson({ error: "Route NEXUS AI introuvable." }, 404);
    if (request.method === "GET") {
      const missions = await nexusSupabaseListMissions(env, accessToken);
      return noStoreJson({ missions: missions.map(publicMission), role, canEdit });
    }
    if (request.method !== "POST") return noStoreJson({ error: "Méthode non autorisée." }, 405);
    if (!canEdit) return noStoreJson({ error: "Le rôle lecteur ne peut pas créer de mission." }, 403);

    const body = await readMissionBody(request);
    if (!body || typeof body !== "object" || Array.isArray(body) || body.error) {
      return noStoreJson({ error: body?.error || "Le contenu JSON doit être un objet." }, 400);
    }
    const title = typeof body.title === "string" ? body.title.trim() : "";
    const brief = typeof body.brief === "string" ? body.brief.trim() : "";
    const missionType = body.mission_type === "futpulse" ? "futpulse" : body.mission_type === "video" || !body.mission_type ? "video" : "";
    if (!missionType) return noStoreJson({ error: "Type de mission invalide." }, 400);
    if (!title || title.length > MAX_MISSION_TITLE_LENGTH) return noStoreJson({ error: "Le titre doit contenir entre 1 et 120 caractères." }, 400);
    if (!brief || brief.length > MAX_MISSION_BRIEF_LENGTH) return noStoreJson({ error: "La description doit contenir entre 1 et 2 000 caractères." }, 400);
    const metadata = body.metadata && typeof body.metadata === "object" && !Array.isArray(body.metadata) ? body.metadata : {};
    const mission = await nexusSupabaseCreateMission(env, accessToken, {
      title, brief, mission_type: missionType, metadata, created_by: user.id
    });
    return noStoreJson({ mission: publicMission(mission) }, 201);
  } catch (error) {
    console.error("NEXUS Supabase request failed:", error?.message || error);
    return errorResponse(error);
  }
}
