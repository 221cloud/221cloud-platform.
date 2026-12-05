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
  return {
    missions,
    DB: {
      prepare(sql) {
        return {
          run: async () => ({ success: true }),
          bind(...values) {
            return {
              run: async () => {
                if (sql.startsWith("INSERT INTO nexus_ai_missions")) {
                  missions.push({
                    id: values[0],
                    title: values[1],
                    brief: values[2],
                    status: "draft",
                    created_by: values[3],
                    created_at: values[4]
                  });
                }
                return { success: true };
              },
              first: async () => {
                const id = values[0];
                return missions.find(mission => mission.id === id) || null;
              }
            };
          },
          all: async () => ({
            results: [...missions].sort((a, b) => b.created_at.localeCompare(a.created_at)).slice(0, 100)
          })
        };
      }
    }
  };
}

test("la route ignore les chemins qui ne lui appartiennent pas", async () => {
  const response = await handleNexusAiRequest(
    makeRequest("/api/autre-route"),
    "/api/autre-route",
    { role: "admin" },
    makeEnv()
  );
  assert.equal(response, null);
});

test("un administrateur reçoit une réponse de session sans cache", async () => {
  const response = await handleNexusAiRequest(
    makeRequest(),
    "/api/nexus-ai/session",
    { role: "admin" },
    makeEnv()
  );
  assert.equal(response.status, 200);
  assert.equal(response.headers.get("Cache-Control"), "no-store");
  assert.deepEqual(await response.json(), {
    service: "nexus-ai-engine",
    authenticated: true,
    role: "admin"
  });
});

test("le rôle admin est normalisé sans élargir les permissions", async () => {
  const response = await handleNexusAiRequest(
    makeRequest(),
    "/api/nexus-ai/session",
    { role: " ADMIN " },
    makeEnv()
  );
  assert.equal(response.status, 200);
  assert.equal((await response.json()).role, "admin");
});

for (const role of ["client", "editor", "reader", "unknown", ""]) {
  test(`le rôle ${String(role)} est refusé`, async () => {
    const response = await handleNexusAiRequest(
      makeRequest(),
      "/api/nexus-ai/session",
      { role },
      makeEnv()
    );
    assert.equal(response.status, 403);
    assert.equal(response.headers.get("Cache-Control"), "no-store");
  });
}

test("une session absente est refusée avec 401", async () => {
  const response = await handleNexusAiRequest(
    makeRequest(),
    "/api/nexus-ai/session",
    null,
    makeEnv()
  );
  assert.equal(response.status, 401);
  assert.equal(response.headers.get("Cache-Control"), "no-store");
});

test("une méthode autre que GET est refusée sur la session", async () => {
  const response = await handleNexusAiRequest(
    makeRequest("/api/nexus-ai/session", "POST"),
    "/api/nexus-ai/session",
    { role: "admin" },
    makeEnv()
  );
  assert.equal(response.status, 405);
  assert.equal(response.headers.get("Cache-Control"), "no-store");
});

test("un administrateur peut consulter la liste des missions", async () => {
  const env = makeEnv();
  env.missions.push({
    id: "mission-1",
    title: "Préparer une vidéo",
    brief: "Présenter le service",
    status: "draft",
    created_at: "2026-12-05T10:00:00.000Z"
  });
  const response = await handleNexusAiRequest(
    makeRequest("/api/nexus-ai/missions"),
    "/api/nexus-ai/missions",
    { id: "admin-1", role: "admin" },
    env
  );
  assert.equal(response.status, 200);
  assert.equal((await response.json()).missions.length, 1);
});

test("un administrateur peut préparer une fiche de mission sans appel IA", async () => {
  const env = makeEnv();
  env.missions.push({
    id: "mission-123",
    title: "Préparer une vidéo",
    brief: "Présenter le service sans inventer de chiffres.",
    status: "draft",
    created_at: "2026-12-05T10:00:00.000Z"
  });
  const response = await handleNexusAiRequest(
    makeRequest("/api/nexus-ai/missions/mission-123/prepare", "POST", {}),
    "/api/nexus-ai/missions/mission-123/prepare",
    { id: "admin-1", role: "admin" },
    env
  );
  const data = await response.json();
  assert.equal(response.status, 200);
  assert.equal(data.preparation.mode, "template_without_ai");
  assert.equal(data.preparation.mission.id, "mission-123");
  assert.equal(data.preparation.scriptTemplate.length, 3);
  assert.equal(data.preparation.humanValidationRequired, true);
});

test("la préparation d'une mission inconnue renvoie 404", async () => {
  const response = await handleNexusAiRequest(
    makeRequest("/api/nexus-ai/missions/missing/prepare", "POST", {}),
    "/api/nexus-ai/missions/missing/prepare",
    { id: "admin-1", role: "admin" },
    makeEnv()
  );
  assert.equal(response.status, 404);
});

test("un utilisateur non administrateur ne peut pas préparer une mission", async () => {
  const response = await handleNexusAiRequest(
    makeRequest("/api/nexus-ai/missions/mission-123/prepare", "POST", {}),
    "/api/nexus-ai/missions/mission-123/prepare",
    { id: "client-1", role: "client" },
    makeEnv()
  );
  assert.equal(response.status, 403);
});

test("un administrateur peut enregistrer une mission en brouillon", async () => {
  const env = makeEnv();
  const response = await handleNexusAiRequest(
    makeRequest("/api/nexus-ai/missions", "POST", {
      title: "  Préparer une vidéo  ",
      brief: " Présenter le service "
    }),
    "/api/nexus-ai/missions",
    { id: "admin-1", role: "admin" },
    env
  );
  const data = await response.json();
  assert.equal(response.status, 201);
  assert.equal(data.mission.title, "Préparer une vidéo");
  assert.equal(data.mission.brief, "Présenter le service");
  assert.equal(data.mission.status, "draft");
  assert.equal(env.missions.length, 1);
});

test("une mission sans titre valide est refusée sans insertion", async () => {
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

test("les rôles non administrateurs ne peuvent pas consulter les missions", async () => {
  const response = await handleNexusAiRequest(
    makeRequest("/api/nexus-ai/missions"),
    "/api/nexus-ai/missions",
    { id: "client-1", role: "client" },
    makeEnv()
  );
  assert.equal(response.status, 403);
});

test("les méthodes non prises en charge sont refusées sur les missions", async () => {
  const response = await handleNexusAiRequest(
    makeRequest("/api/nexus-ai/missions", "DELETE"),
    "/api/nexus-ai/missions",
    { id: "admin-1", role: "admin" },
    makeEnv()
  );
  assert.equal(response.status, 405);
});

test("un corps JSON null est refusé", async () => {
  const env = makeEnv();
  const request = new Request("https://221cloud.test/api/nexus-ai/missions", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: "null"
  });
  const response = await handleNexusAiRequest(
    request,
    "/api/nexus-ai/missions",
    { id: "admin-1", role: "admin" },
    env
  );
  assert.equal(response.status, 400);
  assert.equal(env.missions.length, 0);
});

test("un administrateur peut consulter le catalogue des agents préparés", async () => {
  const response = await handleNexusAiRequest(
    makeRequest("/api/nexus-ai/agents"),
    "/api/nexus-ai/agents",
    { id: "admin-1", role: "admin" },
    makeEnv()
  );
  const data = await response.json();
  assert.equal(response.status, 200);
  assert.equal(data.agents.length, 1);
  assert.equal(data.agents[0].id, "mission-video");
  assert.equal(data.agents[0].executionEnabled, false);
  assert.equal(data.agents[0].model, null);
  assert.equal(data.agents[0].workflow.length, 4);
});

test("un utilisateur non administrateur ne peut pas consulter le catalogue des agents", async () => {
  const response = await handleNexusAiRequest(
    makeRequest("/api/nexus-ai/agents"),
    "/api/nexus-ai/agents",
    { id: "client-1", role: "client" },
    makeEnv()
  );
  assert.equal(response.status, 403);
});

test("le catalogue des agents refuse les méthodes autres que GET", async () => {
  const response = await handleNexusAiRequest(
    makeRequest("/api/nexus-ai/agents", "POST", {}),
    "/api/nexus-ai/agents",
    { id: "admin-1", role: "admin" },
    makeEnv()
  );
  assert.equal(response.status, 405);
});
