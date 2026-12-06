/**
 * NEXUS AI Supabase REST adapter.
 * Uses the publishable/anon key and the authenticated user's access token.
 * Never use a service-role key in this Worker.
 */
const ROLE_VALUES = new Set(["administrateur", "editeur", "editor", "lecteur"]);
const STATUS_VALUES = new Set(["En préparation", "À vérifier", "Validée"]);

export class NexusSupabaseError extends Error {
  constructor(message, status = 502) {
    super(message);
    this.name = "NexusSupabaseError";
    this.status = status;
  }
}

function config(env) {
  const url = String(env?.SUPABASE_URL || "").trim().replace(/\/+$/, "");
  const key = String(env?.SUPABASE_ANON_KEY || env?.SUPABASE_PUBLISHABLE_KEY || "").trim();
  if (!url || !key) {
    throw new NexusSupabaseError("Configuration Supabase manquante. Ajoutez SUPABASE_URL et SUPABASE_ANON_KEY (ou SUPABASE_PUBLISHABLE_KEY) aux secrets du Worker.", 503);
  }
  let parsed;
  try { parsed = new URL(url); } catch { throw new NexusSupabaseError("SUPABASE_URL est invalide.", 503); }
  if (parsed.protocol !== "https:") throw new NexusSupabaseError("SUPABASE_URL doit utiliser HTTPS.", 503);
  return { url, key };
}

async function request(env, path, options = {}) {
  const { url, key } = config(env);
  const headers = new Headers(options.headers || {});
  headers.set("apikey", key);
  headers.set("Accept", "application/json");
  if (options.accessToken) headers.set("Authorization", "Bearer " + options.accessToken);
  if (options.body !== undefined) headers.set("Content-Type", "application/json");
  if (options.prefer) headers.set("Prefer", options.prefer);

  let response;
  try {
    response = await fetch(url + path, {
      method: options.method || "GET",
      headers,
      body: options.body === undefined ? undefined : JSON.stringify(options.body),
      signal: AbortSignal.timeout(12000)
    });
  } catch {
    throw new NexusSupabaseError("Supabase est momentanément inaccessible. Réessayez.", 503);
  }

  const raw = await response.text();
  let data = null;
  if (raw) {
    try { data = JSON.parse(raw); }
    catch { throw new NexusSupabaseError("Réponse Supabase illisible.", 502); }
  }
  if (!response.ok) {
    const status = response.status === 401 ? 401 : response.status === 403 ? 403 : 502;
    const message = data?.msg || data?.message || data?.error_description || data?.hint;
    throw new NexusSupabaseError(
      status === 401 ? "Session Supabase expirée ou invalide." :
      status === 403 ? "Supabase a refusé cette opération. Vérifiez les droits et les règles RLS." :
      (typeof message === "string" ? message.slice(0, 350) : "Une opération Supabase a échoué."),
      status
    );
  }
  return data;
}

export async function nexusSupabaseSignIn(env, email, password) {
  if (typeof email !== "string" || typeof password !== "string" ||
      !email.trim() || !password || email.length > 320 || password.length > 1024) {
    throw new NexusSupabaseError("Adresse e-mail ou mot de passe invalide.", 400);
  }
  const session = await request(env, "/auth/v1/token?grant_type=password", {
    method: "POST",
    body: { email: email.trim().toLowerCase(), password }
  });
  if (!session?.access_token || !session?.refresh_token || !session?.user?.id) {
    throw new NexusSupabaseError("Supabase n'a pas fourni une session valide.", 502);
  }
  return session;
}

export async function nexusSupabaseRefresh(env, refreshToken) {
  if (typeof refreshToken !== "string" || !refreshToken) {
    throw new NexusSupabaseError("Session Supabase expirée. Reconnectez-vous.", 401);
  }
  const session = await request(env, "/auth/v1/token?grant_type=refresh_token", {
    method: "POST",
    body: { refresh_token: refreshToken }
  });
  if (!session?.access_token || !session?.refresh_token || !session?.user?.id) {
    throw new NexusSupabaseError("Impossible de renouveler la session Supabase.", 401);
  }
  return session;
}

export async function nexusSupabaseGetUser(env, accessToken) {
  if (!accessToken) throw new NexusSupabaseError("Authentification requise.", 401);
  return request(env, "/auth/v1/user", { accessToken });
}

export async function nexusSupabaseGetProfile(env, accessToken, userId) {
  const id = encodeURIComponent(String(userId || ""));
  if (!id) throw new NexusSupabaseError("Identifiant de compte invalide.", 400);
  const rows = await request(env, "/rest/v1/profiles?select=id,role&id=eq." + id + "&limit=1", { accessToken });
  const profile = Array.isArray(rows) ? rows[0] : null;
  if (!profile || !ROLE_VALUES.has(profile.role)) {
    throw new NexusSupabaseError("Profil ou rôle NEXUS introuvable pour ce compte.", 403);
  }
  return { ...profile, role: profile.role === "editor" ? "editeur" : profile.role };
}

export async function nexusSupabaseListMissions(env, accessToken) {
  const rows = await request(env, "/rest/v1/missions?select=id,mission_type,title,brief,metadata,content,status,created_by,created_at,updated_at&order=created_at.desc&limit=100", { accessToken });
  return Array.isArray(rows) ? rows.map(row => ({ ...row, brief: row.brief || "", metadata: row.metadata && typeof row.metadata === "object" ? row.metadata : {} })) : [];
}

export async function nexusSupabaseCreateMission(env, accessToken, mission) {
  const missionType = mission?.mission_type;
  const title = typeof mission?.title === "string" ? mission.title.trim() : "";
  const brief = typeof mission?.brief === "string" ? mission.brief.trim() : "";
  if (!["video", "futpulse"].includes(missionType)) throw new NexusSupabaseError("Type de mission invalide.", 400);
  if (!title || title.length > 250 || !brief || brief.length > 2000) throw new NexusSupabaseError("Le titre ou le brief de la mission est invalide.", 400);
  // The original Supabase schema stores the mission brief in the content column.
  const rows = await request(env, "/rest/v1/missions", {
    method: "POST", accessToken, prefer: "return=representation",
    body: { mission_type: missionType, title, brief, metadata: mission.metadata || {}, content: "", status: "En préparation", created_by: mission.created_by }
  });
  if (!Array.isArray(rows) || !rows[0]) throw new NexusSupabaseError("Supabase n'a pas confirmé la création de la mission.", 502);
  return { ...rows[0], brief: rows[0].brief || "", metadata: rows[0].metadata || {} };
}

export async function nexusSupabaseUpdateMissionStatus(env, accessToken, missionId, status) {
  if (!STATUS_VALUES.has(status)) throw new NexusSupabaseError("Statut de mission invalide.", 400);
  const id = encodeURIComponent(String(missionId || ""));
  if (!id) throw new NexusSupabaseError("Identifiant de mission invalide.", 400);
  const rows = await request(env, "/rest/v1/missions?id=eq." + id + "&select=id,status,updated_at", {
    method: "PATCH", accessToken, prefer: "return=representation", body: { status }
  });
  if (!Array.isArray(rows) || !rows[0]) throw new NexusSupabaseError("Aucune mission n'a été modifiée. Vérifiez les droits et l'identifiant.", 404);
  return rows[0];
}

export async function nexusSupabaseSaveGeneratedContent(env, accessToken, missionId, content) {
  const id = encodeURIComponent(String(missionId || ""));
  if (!id || typeof content !== "string" || !content.trim()) throw new NexusSupabaseError("Résultat de génération invalide.", 400);
  const rows = await request(env, "/rest/v1/missions?id=eq." + id + "&select=id,status,updated_at", {
    method: "PATCH", accessToken, prefer: "return=representation", body: { content, status: "À vérifier" }
  });
  if (!Array.isArray(rows) || !rows[0]) throw new NexusSupabaseError("Le dossier a été généré mais son enregistrement Supabase a échoué.", 502);
  return rows[0];
}


export async function nexusSupabaseSignOut(env, accessToken) {
  if (!accessToken) return;
  await request(env, "/auth/v1/logout", { method: "POST", accessToken }).catch(() => null);
}

export async function nexusSupabaseListMembers(env, accessToken) {
  const rows = await request(env, "/rest/v1/rpc/list_nexus_members", {
    method: "POST", accessToken, body: {}
  });
  return Array.isArray(rows) ? rows.map(row => ({
    ...row, role: row.role === "editor" ? "editeur" : row.role
  })) : [];
}

export async function nexusSupabaseSetMemberRole(env, accessToken, userId, role) {
  if (!["administrateur", "editeur", "lecteur"].includes(role)) {
    throw new NexusSupabaseError("Rôle invalide.", 400);
  }
  return request(env, "/rest/v1/rpc/set_nexus_member_role", {
    method: "POST", accessToken, body: { target_id: userId, next_role: role }
  });
}

export async function nexusSupabaseGetMission(env, accessToken, missionId) {
  const id = encodeURIComponent(String(missionId || ""));
  const rows = await request(env, "/rest/v1/missions?select=id,mission_type,title,brief,metadata,content,status,created_by,created_at,updated_at&id=eq." + id + "&limit=1", { accessToken });
  return Array.isArray(rows) && rows[0] ? { ...rows[0], brief: rows[0].brief || "", metadata: rows[0].metadata || {} } : null;
}

export async function nexusSupabaseCountRecentRuns(env, accessToken, userId) {
  const id = encodeURIComponent(String(userId || ""));
  const since = encodeURIComponent(new Date(Date.now() - 3600000).toISOString());
  const rows = await request(env, "/rest/v1/mission_runs?select=id&created_by=eq." + id + "&created_at=gte." + since + "&limit=11", { accessToken });
  return Array.isArray(rows) ? rows.length : 0;
}

export async function nexusSupabaseInsertRun(env, accessToken, run, userId) {
  const rows = await request(env, "/rest/v1/mission_runs", {
    method: "POST", accessToken, prefer: "return=representation",
    body: {
      id: run.id, mission_id: run.mission_id, created_by: userId,
      agent_id: run.agent_id, model: run.model, output: run.output,
      sources: run.sources || [], search_query: run.search_query || "",
      created_at: run.created_at
    }
  });
  if (!Array.isArray(rows) || !rows[0]) throw new NexusSupabaseError("Supabase n'a pas confirmé l'enregistrement de l'historique.", 502);
  return rows[0];
}
