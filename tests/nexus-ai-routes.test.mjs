import test from "node:test";
import assert from "node:assert/strict";
import { handleNexusAiRequest } from "../src/nexus-ai-routes.js";

function makeRequest(path = "/api/nexus-ai/session", method = "GET", body) {
  return new Request("https://221cloud.test" + path, {
    method,
    headers: body === undefined ? {} : { "Content-Type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body)
  });
}

function makeEnv() {
  const missions = [];
  const runs = [];
  const roles = new Map();
  const users = new Set(["admin-1", "editor-1", "reader-1"]);
  const columns = {
    nexus_ai_missions: ["id","title","brief","status","created_by","created_at","mission_type","metadata_json","content","updated_at"],
    nexus_ai_runs: ["id","mission_id","created_by","model","output","created_at","agent_id","sources_json","search_query"]
  };
  return {
    missions, runs, roles, users,
    TAVILY_API_KEY: "test-tavily-key",
    OPENROUTER_API_KEY: "test-openrouter-key",
    ASSETS: { fetch: async request => new Response("Prompt métier NEXUS", { status: 200 }) },
    DB: {
      prepare(sql) {
        return {
          bind(...values) {
            return {
              all: async () => {
                if (sql.startsWith("PRAGMA table_info(")) {
                  const table = sql.match(/PRAGMA table_info\(([^)]+)\)/)?.[1];
                  return { results: (columns[table] || []).map(name => ({ name })) };
                }
                if (sql.includes("FROM nexus_ai_missions")) return { results: [...missions] };
                return { results: [] };
              },
              first: async () => {
                if (sql.includes("FROM nexus_ai_user_roles")) return roles.has(values[0]) ? { role: roles.get(values[0]) } : null;
                if (sql.includes("COUNT(*) AS total")) return { total: runs.filter(run => run.created_by === values[0]).length };
                if (sql.includes("FROM users")) return users.has(values[0]) ? { id: values[0] } : null;
                if (sql.includes("FROM nexus_ai_missions")) return missions.find(mission => mission.id === values[0]) || null;
                return null;
              },
              run: async () => {
                if (sql.startsWith("INSERT INTO nexus_ai_missions")) {
                  missions.push({
                    id: values[0], title: values[1], brief: values[2], status: values[3],
                    created_by: values[4], created_at: values[5], mission_type: values[6],
                    metadata_json: values[7], content: values[8], updated_at: values[9]
                  });
                } else if (sql.startsWith("INSERT INTO nexus_ai_runs")) {
                  runs.push({
                    id: values[0], mission_id: values[1], created_by: values[2], model: values[3],
                    output: values[4], created_at: values[5], agent_id: values[6],
                    sources_json: values[7], search_query: values[8]
                  });
                } else if (sql.startsWith("UPDATE nexus_ai_missions SET content")) {
                  const mission = missions.find(item => item.id === values[2]);
                  if (mission) { mission.content = values[0]; mission.status = "À vérifier"; mission.updated_at = values[1]; }
                } else if (sql.startsWith("UPDATE nexus_ai_missions SET status")) {
                  const mission = missions.find(item => item.id === values[2]);
                  if (mission) { mission.status = values[0]; mission.updated_at = values[1]; }
                } else if (sql.includes("INSERT INTO nexus_ai_user_roles")) {
                  roles.set(values[0], values[1]);
                }
                return { success: true, meta: { changes: 1 } };
              }
            };
          },
          all: async () => {
            if (sql.startsWith("PRAGMA table_info(")) {
              const table = sql.match(/PRAGMA table_info\(([^)]+)\)/)?.[1];
              return { results: (columns[table] || []).map(name => ({ name })) };
            }
            if (sql.includes("FROM nexus_ai_missions")) return { results: [...missions] };
            return { results: [] };
          },
          run: async () => ({ success: true })
        };
      }
    }
  };
}

async function withExternalApis(callback, generatedContent = "## 1. Résumé\\nBrouillon sourcé. [Source officielle](https://example.org/source)\\n\\n## 2. Contenu\\nÀ vérifier.\\n\\n## 3. Sources\\nSource officielle.\\n\\n## 4. Publication\\nTexte de publication.\\n\\n## 5. Validation\\nValidation humaine obligatoire.") {
  const originalFetch = globalThis.fetch;
  const calls = [];
  globalThis.fetch = async (url, options = {}) => {
    const target = String(url);
    calls.push({ url: target, options });
    if (target.includes("api.tavily.com/search")) {
      return Response.json({ results: [
        { title: "Source officielle", url: "https://example.org/source", published_date: "2026-12-06", content: "Extrait factuel vérifiable." }
      ] });
    }
    if (target.includes("openrouter.ai/api/v1/chat/completions")) {
      return Response.json({ model: "openrouter/test-model", choices: [{ message: { content: "## 1. Résumé\nBrouillon sourcé. [Source officielle](https://example.org/source)\n\n## 2. Contenu\nÀ vérifier.\n\n## 3. Sources\nSource officielle.\n\n## 4. Publication\nTexte de publication.\n\n## 5. Validation\nValidation humaine obligatoire." } }] });
    }
    throw new Error("URL externe inattendue : " + target);
  };
  try { await callback(calls); }
  finally { globalThis.fetch = originalFetch; }
}

test("la route ignore les chemins qui ne lui appartiennent pas", async () => {
  assert.equal(await handleNexusAiRequest(makeRequest("/api/autre-route"), "/api/autre-route", { id: "a", role: "admin" }, makeEnv()), null);
});

test("les rôles plateforme sont convertis en rôles NEXUS sans second compte", async () => {
  const env = makeEnv();
  for (const [platformRole, expected] of [["admin","administrateur"],["editor","editeur"],["client","lecteur"]]) {
    const response = await handleNexusAiRequest(makeRequest(), "/api/nexus-ai/session", { id: "u-" + platformRole, role: platformRole }, env);
    assert.equal(response.status, 200);
    assert.equal((await response.json()).role, expected);
  }
});

test("une session absente est refusée", async () => {
  const response = await handleNexusAiRequest(makeRequest(), "/api/nexus-ai/session", null, makeEnv());
  assert.equal(response.status, 401);
});

test("le lecteur consulte les agents et les missions mais ne peut pas créer ou lancer", async () => {
  const env = makeEnv();
  const agents = await handleNexusAiRequest(makeRequest("/api/nexus-ai/agents"), "/api/nexus-ai/agents", { id: "reader-1", role: "client" }, env);
  assert.equal(agents.status, 200);
  const create = await handleNexusAiRequest(makeRequest("/api/nexus-ai/missions", "POST", { title: "Test", brief: "Brief" }), "/api/nexus-ai/missions", { id: "reader-1", role: "client" }, env);
  assert.equal(create.status, 403);
  const run = await handleNexusAiRequest(makeRequest("/api/nexus-ai/missions/missing/run", "POST", {}), "/api/nexus-ai/missions/missing/run", { id: "reader-1", role: "client" }, env);
  assert.equal(run.status, 403);
});

test("un éditeur crée une mission vidéo puis la génération appelle Tavily et OpenRouter", async () => {
  const env = makeEnv();
  const created = await handleNexusAiRequest(
    makeRequest("/api/nexus-ai/missions", "POST", {
      mission_type: "video", title: "Vidéo NEXUS", brief: "Présenter le projet",
      metadata: { topic: "NEXUS", audience: "Public francophone", duration: 3, platform: "YouTube" }
    }),
    "/api/nexus-ai/missions", { id: "editor-1", role: "editor" }, env
  );
  assert.equal(created.status, 201);
  const mission = (await created.json()).mission;
  assert.equal(mission.mission_type, "video");
  await withExternalApis(async calls => {
    const response = await handleNexusAiRequest(
      makeRequest("/api/nexus-ai/missions/" + mission.id + "/run", "POST", {}),
      "/api/nexus-ai/missions/" + mission.id + "/run", { id: "editor-1", role: "editor" }, env
    );
    const data = await response.json();
    assert.equal(response.status, 200);
    assert.equal(data.run.agent_id, "mission-video");
    assert.equal(data.humanValidationRequired, true);
    assert.equal(data.run.sources[0].url, "https://example.org/source");
    assert.equal(calls.length, 2);
    assert.match(calls[0].url, /tavily/);
    assert.match(calls[1].url, /openrouter/);
  });
  assert.equal(env.runs.length, 1);
  assert.equal(env.missions[0].status, "À vérifier");
  assert.match(env.missions[0].content, /Brouillon sourcé/);
});

test("le contrôle qualité vidéo détecte les scènes sans source et les listes incomplètes", async () => {
  const env = makeEnv();
  const created = await handleNexusAiRequest(
    makeRequest("/api/nexus-ai/missions", "POST", {
      mission_type: "video", title: "Jeunes talents", brief: "Préparer un classement",
      metadata: { topic: "Top 3 jeunes talents", audience: "Supporters", duration: 2 }
    }),
    "/api/nexus-ai/missions", { id: "editor-1", role: "editor" }, env
  );
  const mission = (await created.json()).mission;
  const generated = "## Scène 1 — Joueur A\\nVoix off : présentation du joueur.\\n\\n## 3. Liste de vérifications\\nÀ vérifier.";
  await withExternalApis(async () => {
    const response = await handleNexusAiRequest(
      makeRequest("/api/nexus-ai/missions/" + mission.id + "/run", "POST", {}),
      "/api/nexus-ai/missions/" + mission.id + "/run", { id: "editor-1", role: "editor" }, env
    );
    const data = await response.json();
    assert.equal(response.status, 200);
    assert.match(data.run.output, /Scènes sans référence Tavily correspondante : ALERTE/);
    assert.match(data.run.output, /1 détecté\\(s\\), 3 demandé\\(s\\)/);
  }, generated);
});

test("FutPulse utilise son agent dédié et le format fourni", async () => {
  const env = makeEnv();
  const created = await handleNexusAiRequest(
    makeRequest("/api/nexus-ai/missions", "POST", {
      mission_type: "futpulse", title: "FutPulse - Sénégal", brief: "Actualité football",
      metadata: { topic: "Équipe nationale du Sénégal", content_type: "ACTUALITÉ" }
    }),
    "/api/nexus-ai/missions", { id: "editor-1", role: "editor" }, env
  );
  const mission = (await created.json()).mission;
  await withExternalApis(async () => {
    const response = await handleNexusAiRequest(
      makeRequest("/api/nexus-ai/missions/" + mission.id + "/run", "POST", {}),
      "/api/nexus-ai/missions/" + mission.id + "/run", { id: "editor-1", role: "editor" }, env
    );
    const data = await response.json();
    assert.equal(response.status, 200);
    assert.equal(data.run.agent_id, "mission-futpulse");
  });
});

test("l'administrateur peut attribuer un rôle NEXUS à un compte 221Cloud existant", async () => {
  const env = makeEnv();
  const response = await handleNexusAiRequest(
    makeRequest("/api/nexus-ai/roles/reader-1", "PUT", { role: "editeur" }),
    "/api/nexus-ai/roles/reader-1", { id: "admin-1", role: "admin" }, env
  );
  assert.equal(response.status, 200);
  assert.equal(env.roles.get("reader-1"), "editeur");
});

test("seul l'administrateur peut consulter la liste des comptes et rôles", async () => {
  const env = makeEnv();
  const admin = await handleNexusAiRequest(makeRequest("/api/nexus-ai/roles"), "/api/nexus-ai/roles", { id: "admin-1", role: "admin" }, env);
  assert.equal(admin.status, 200);
  const reader = await handleNexusAiRequest(makeRequest("/api/nexus-ai/roles"), "/api/nexus-ai/roles", { id: "reader-1", role: "client" }, env);
  assert.equal(reader.status, 403);
});

test("un administrateur ne peut pas retirer son propre rôle administrateur", async () => {
  const response = await handleNexusAiRequest(
    makeRequest("/api/nexus-ai/roles/admin-1", "PUT", { role: "lecteur" }),
    "/api/nexus-ai/roles/admin-1", { id: "admin-1", role: "admin" }, makeEnv()
  );
  assert.equal(response.status, 409);
});

test("un éditeur ne peut pas attribuer les rôles", async () => {
  const response = await handleNexusAiRequest(
    makeRequest("/api/nexus-ai/roles/reader-1", "PUT", { role: "editeur" }),
    "/api/nexus-ai/roles/reader-1", { id: "editor-1", role: "editor" }, makeEnv()
  );
  assert.equal(response.status, 403);
});

test("un éditeur peut modifier un statut mais un lecteur ne le peut pas", async () => {
  const env = makeEnv();
  env.missions.push({ id: "mission-123", title: "Test", brief: "Brief", status: "En préparation", mission_type: "video", metadata_json: "{}", created_by: "editor-1", created_at: "2026-12-06T10:00:00.000Z" });
  const updated = await handleNexusAiRequest(
    makeRequest("/api/nexus-ai/missions/mission-123/status", "PATCH", { status: "Validée" }),
    "/api/nexus-ai/missions/mission-123/status", { id: "editor-1", role: "editor" }, env
  );
  assert.equal(updated.status, 200);
  const denied = await handleNexusAiRequest(
    makeRequest("/api/nexus-ai/missions/mission-123/status", "PATCH", { status: "Validée" }),
    "/api/nexus-ai/missions/mission-123/status", { id: "reader-1", role: "client" }, env
  );
  assert.equal(denied.status, 403);
});

test("les statuts invalides sont rejetés", async () => {
  const response = await handleNexusAiRequest(
    makeRequest("/api/nexus-ai/missions/mission-123/status", "PATCH", { status: "published" }),
    "/api/nexus-ai/missions/mission-123/status", { id: "editor-1", role: "editor" }, makeEnv()
  );
  assert.equal(response.status, 400);
});

test("la limite de dix générations par heure est appliquée", async () => {
  const env = makeEnv();
  env.missions.push({ id: "mission-123", title: "Vidéo", brief: "Présentation", status: "En préparation", mission_type: "video", metadata_json: "{}", created_at: "2026-12-06T10:00:00.000Z" });
  env.runs.push(...Array.from({ length: 10 }, (_, index) => ({ id: String(index), created_by: "editor-1" })));
  const response = await handleNexusAiRequest(
    makeRequest("/api/nexus-ai/missions/mission-123/run", "POST", {}),
    "/api/nexus-ai/missions/mission-123/run", { id: "editor-1", role: "editor" }, env
  );
  assert.equal(response.status, 429);
});

test("le catalogue expose les deux agents métier", async () => {
  const response = await handleNexusAiRequest(makeRequest("/api/nexus-ai/agents"), "/api/nexus-ai/agents", { id: "admin-1", role: "admin" }, makeEnv());
  const data = await response.json();
  assert.equal(response.status, 200);
  assert.deepEqual(data.agents.map(agent => agent.id), ["mission-video", "mission-futpulse"]);
  assert.ok(data.agents.every(agent => agent.executionEnabled));
});
