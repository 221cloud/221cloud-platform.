import test from "node:test";
import assert from "node:assert/strict";
import { handleNexusAiRequest } from "../src/nexus-ai-routes.js";

function makeRequest(path = "/api/nexus-ai/session", method = "GET", body) {
  return new Request(`https://221cloud.test${path}`, {
    method,
    headers: body === undefined ? {} : { "Content-Type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body)
  });
}

function makeEnv() {
  const missions = [];
  const runs = [];
  return {
    missions,
    runs,
    AI: {
      run: async (model, input) => ({
        response: "PLAN DE MISSION\\nObjectif : présenter le sujet.\\n\\nSCRIPT\\nScène 1 : accroche."
      })
    },
    DB: {
      prepare(sql) {
        return {
          run: async () => ({ success: true }),
          bind(...values) {
            return {
              run: async () => {
                if (sql.startsWith("INSERT INTO nexus_ai_missions")) {
                  missions.push({ id: values[0], title: values[1], brief: values[2], status: "draft", created_by: values[3], created_at: values[4] });
                }
                if (sql.startsWith("INSERT INTO nexus_ai_runs")) {
                  runs.push({ id: values[0], mission_id: values[1], created_by: values[2], model: values[3], output: values[4], created_at: values[5] });
                }
                return { success: true };
              },
              first: async () => {
                if (sql.includes("COUNT(*) AS total")) return { total: runs.length };
                const id = values[0];
                return missions.find(mission => mission.id === id) || null;
              },
              all: async () => ({
                results: [...missions].sort((a, b) => b.created_at.localeCompare(a.created_at)).slice(0, 100)
              })
            };
          },
          all: async () => ({ results: missions })
        };
      }
    }
  };
}

test("la route ignore les chemins qui ne lui appartiennent pas", async () => {
  assert.equal(await handleNexusAiRequest(makeRequest("/api/autre-route"), "/api/autre-route", { role: "admin" }, makeEnv()), null);
});

test("un administrateur reçoit une réponse de session sans cache", async () => {
  const response = await handleNexusAiRequest(makeRequest(), "/api/nexus-ai/session", { role: "admin" }, makeEnv());
  assert.equal(response.status, 200);
  assert.equal(response.headers.get("Cache-Control"), "no-store");
  assert.deepEqual(await response.json(), { service: "nexus-ai-engine", authenticated: true, role: "admin" });
});

test("le rôle admin est normalisé sans élargir les permissions", async () => {
  const response = await handleNexusAiRequest(makeRequest(), "/api/nexus-ai/session", { role: " ADMIN " }, makeEnv());
  assert.equal(response.status, 200);
});

for (const role of ["client", "editor", "reader", "unknown", ""]) {
  test(`le rôle ${String(role)} est refusé`, async () => {
    const response = await handleNexusAiRequest(makeRequest(), "/api/nexus-ai/session", { role }, makeEnv());
    assert.equal(response.status, 403);
    assert.equal(response.headers.get("Cache-Control"), "no-store");
  });
}

test("une session absente est refusée avec 401", async () => {
  const response = await handleNexusAiRequest(makeRequest(), "/api/nexus-ai/session", null, makeEnv());
  assert.equal(response.status, 401);
});

test("une méthode autre que GET est refusée sur la session", async () => {
  const response = await handleNexusAiRequest(makeRequest("/api/nexus-ai/session", "POST"), "/api/nexus-ai/session", { role: "admin" }, makeEnv());
  assert.equal(response.status, 405);
});

test("un administrateur peut consulter la liste des missions", async () => {
  const env = makeEnv();
  env.missions.push({ id: "mission-1", title: "Préparer une vidéo", brief: "Présenter le service", status: "draft", created_at: "2026-12-05T10:00:00.000Z" });
  const response = await handleNexusAiRequest(makeRequest("/api/nexus-ai/missions"), "/api/nexus-ai/missions", { id: "admin-1", role: "admin" }, env);
  assert.equal(response.status, 200);
  assert.equal((await response.json()).missions.length, 1);
});

test("un administrateur peut créer et exécuter une mission avec Workers AI", async () => {
  const env = makeEnv();
  const created = await handleNexusAiRequest(
    makeRequest("/api/nexus-ai/missions", "POST", { title: "Vidéo de présentation", brief: "Présenter le service au public sénégalais." }),
    "/api/nexus-ai/missions",
    { id: "admin-1", role: "admin" },
    env
  );
  assert.equal(created.status, 201);
  const mission = (await created.json()).mission;
  const response = await handleNexusAiRequest(
    makeRequest(`/api/nexus-ai/missions/${mission.id}/run`, "POST", {}),
    `/api/nexus-ai/missions/${mission.id}/run`,
    { id: "admin-1", role: "admin" },
    env
  );
  const data = await response.json();
  assert.equal(response.status, 200);
  assert.equal(data.run.mission_id, mission.id);
  assert.match(data.run.output, /PLAN DE MISSION/);
  assert.equal(data.humanValidationRequired, true);
  assert.equal(env.runs.length, 1);
});

test("l'exécution IA échoue proprement si le binding n'est pas configuré", async () => {
  const env = makeEnv();
  env.missions.push({ id: "mission-123", title: "Vidéo", brief: "Présentation", status: "draft", created_at: "2026-12-05T10:00:00.000Z" });
  delete env.AI;
  const response = await handleNexusAiRequest(
    makeRequest("/api/nexus-ai/missions/mission-123/run", "POST", {}),
    "/api/nexus-ai/missions/mission-123/run",
    { id: "admin-1", role: "admin" },
    env
  );
  assert.equal(response.status, 503);
});

test("la limite de génération par heure est appliquée", async () => {
  const env = makeEnv();
  env.missions.push({ id: "mission-123", title: "Vidéo", brief: "Présentation", status: "draft", created_at: "2026-12-05T10:00:00.000Z" });
  env.runs.push(...Array.from({ length: 10 }, (_, i) => ({ id: String(i), created_by: "admin-1" })));
  const response = await handleNexusAiRequest(
    makeRequest("/api/nexus-ai/missions/mission-123/run", "POST", {}),
    "/api/nexus-ai/missions/mission-123/run",
    { id: "admin-1", role: "admin" },
    env
  );
  assert.equal(response.status, 429);
});

test("une mission inconnue ne peut pas être exécutée", async () => {
  const response = await handleNexusAiRequest(
    makeRequest("/api/nexus-ai/missions/missing/run", "POST", {}),
    "/api/nexus-ai/missions/missing/run",
    { id: "admin-1", role: "admin" },
    makeEnv()
  );
  assert.equal(response.status, 404);
});

test("un administrateur peut encore obtenir une fiche de préparation sans IA", async () => {
  const env = makeEnv();
  env.missions.push({ id: "mission-123", title: "Préparer une vidéo", brief: "Présenter le service sans inventer de chiffres.", status: "draft", created_at: "2026-12-05T10:00:00.000Z" });
  const response = await handleNexusAiRequest(
    makeRequest("/api/nexus-ai/missions/mission-123/prepare", "POST", {}),
    "/api/nexus-ai/missions/mission-123/prepare",
    { id: "admin-1", role: "admin" },
    env
  );
  const data = await response.json();
  assert.equal(response.status, 200);
  assert.equal(data.preparation.mode, "template_without_ai");
  assert.equal(data.preparation.scriptTemplate.length, 3);
});

test("les missions exigent un titre et un brief valides", async () => {
  const env = makeEnv();
  const response = await handleNexusAiRequest(
    makeRequest("/api/nexus-ai/missions", "POST", { title: " ", brief: "Description" }),
    "/api/nexus-ai/missions",
    { id: "admin-1", role: "admin" },
    env
  );
  assert.equal(response.status, 400);
  assert.equal(env.missions.length, 0);
});

test("les non-administrateurs ne peuvent pas consulter les missions ni les agents", async () => {
  for (const path of ["/api/nexus-ai/missions", "/api/nexus-ai/agents"]) {
    const response = await handleNexusAiRequest(makeRequest(path), path, { id: "client-1", role: "client" }, makeEnv());
    assert.equal(response.status, 403);
  }
});

test("le catalogue expose un agent vidéo activé sur Workers AI", async () => {
  const response = await handleNexusAiRequest(makeRequest("/api/nexus-ai/agents"), "/api/nexus-ai/agents", { id: "admin-1", role: "admin" }, makeEnv());
  const data = await response.json();
  assert.equal(response.status, 200);
  assert.equal(data.agents.length, 1);
  assert.equal(data.agents[0].id, "mission-video");
  assert.equal(data.agents[0].executionEnabled, true);
  assert.equal(data.agents[0].model, "@cf/meta/llama-3.3-70b-instruct-fp8-fast");
});
