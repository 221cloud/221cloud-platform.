import test from "node:test";
import assert from "node:assert/strict";
import { handleNexusAiRequest } from "../src/nexus-ai-routes.js";

const SUPABASE_URL = "https://nexus-test.supabase.co";

function makeRequest(path = "/api/nexus-ai/session", method = "GET", body) {
  return new Request("https://221cloud.test" + path, {
    method,
    headers: body === undefined ? {} : { "Content-Type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body)
  });
}

function makeEnv() {
  return {
    SUPABASE_URL,
    SUPABASE_ANON_KEY: "sb_publishable_test_key",
    TAVILY_API_KEY: "test-tavily-key",
    OPENROUTER_API_KEY: "test-openrouter-key",
    ASSETS: { fetch: async () => new Response("Prompt métier NEXUS", { status: 200 }) }
  };
}

function withFetch(callback, generatedContent = [
  "## 1. Résumé",
  "Brouillon sourcé. [Source officielle](https://example.org/source)",
  "",
  "## 2. Contenu",
  "À vérifier.",
  "",
  "## 3. Sources",
  "Source officielle.",
  "",
  "## 4. Publication",
  "Texte de publication.",
  "",
  "## 5. Validation",
  "Validation humaine obligatoire."
].join("\n")) {
  const originalFetch = globalThis.fetch;
  const missions = [];
  const runs = [];
  const roles = new Map([["admin-1", "administrateur"], ["editor-1", "editeur"], ["reader-1", "lecteur"]]);
  const users = [
    { id: "admin-1", email: "admin@example.org", full_name: "Admin", role: "administrateur" },
    { id: "editor-1", email: "editor@example.org", full_name: "Editor", role: "editeur" },
    { id: "reader-1", email: "reader@example.org", full_name: "Reader", role: "lecteur" }
  ];
  const calls = [];

  globalThis.fetch = async (url, options = {}) => {
    const target = String(url);
    calls.push({ url: target, options });
    if (target.startsWith(SUPABASE_URL)) {
      assert.equal(new Headers(options.headers).get("apikey"), "sb_publishable_test_key");
      assert.equal(new Headers(options.headers).get("Authorization"), "Bearer access-token");
      const parsed = new URL(target);
      const path = parsed.pathname;
      const body = options.body ? JSON.parse(options.body) : null;

      if (path === "/rest/v1/missions" && options.method === "POST") {
        const row = { id: body.id || crypto.randomUUID(), ...body, created_at: body.created_at || new Date().toISOString(), updated_at: new Date().toISOString() };
        missions.push(row);
        return Response.json([row]);
      }
      if (path === "/rest/v1/missions" && options.method === "GET") {
        const id = parsed.searchParams.get("id");
        const rows = id ? missions.filter(row => row.id === id.slice(3)) : missions;
        return Response.json(rows);
      }
      if (path === "/rest/v1/missions" && options.method === "PATCH") {
        const id = parsed.searchParams.get("id")?.slice(3);
        const row = missions.find(item => item.id === id);
        if (!row) return Response.json([]);
        Object.assign(row, body, { updated_at: new Date().toISOString() });
        return Response.json([row]);
      }
      if (path === "/rest/v1/mission_runs" && options.method === "GET") {
        const owner = parsed.searchParams.get("created_by")?.slice(3);
        return Response.json(runs.filter(run => run.created_by === owner).slice(0, 11).map(run => ({ id: run.id })));
      }
      if (path === "/rest/v1/mission_runs" && options.method === "POST") {
        runs.push(body);
        return Response.json([body]);
      }
      if (path === "/rest/v1/rpc/list_nexus_members") {
        return Response.json(users.map(user => ({ ...user, role: roles.get(user.id) })));
      }
      if (path === "/rest/v1/rpc/set_nexus_member_role") {
        roles.set(body.target_id, body.next_role);
        return Response.json({ success: true, user_id: body.target_id, role: body.next_role });
      }
      throw new Error("Route Supabase inattendue : " + options.method + " " + target);
    }
    if (target.includes("api.tavily.com/search")) {
      return Response.json({ results: [
        { title: "Source officielle", url: "https://example.org/source", published_date: "2026-12-06", content: "Extrait factuel vérifiable." }
      ] });
    }
    if (target.includes("openrouter.ai/api/v1/chat/completions")) {
      return Response.json({ model: "openrouter/test-model", choices: [{ message: { content: generatedContent } }] });
    }
    throw new Error("URL externe inattendue : " + target);
  };

  return Promise.resolve().then(() => callback({ missions, runs, roles, calls }))
    .finally(() => { globalThis.fetch = originalFetch; });
}

const admin = { id: "admin-1", role: "administrateur" };
const editor = { id: "editor-1", role: "editeur" };
const reader = { id: "reader-1", role: "lecteur" };
const token = "access-token";

test("la route ignore les chemins qui ne lui appartiennent pas", async () => {
  assert.equal(await handleNexusAiRequest(makeRequest("/api/autre-route"), "/api/autre-route", admin, makeEnv(), token), null);
});

test("une session Supabase absente est refusée", async () => {
  const response = await handleNexusAiRequest(makeRequest(), "/api/nexus-ai/session", null, makeEnv(), token);
  assert.equal(response.status, 401);
});

test("le lecteur consulte les agents mais ne peut pas créer ou lancer", async () => {
  await withFetch(async () => {
    const agents = await handleNexusAiRequest(makeRequest("/api/nexus-ai/agents"), "/api/nexus-ai/agents", reader, makeEnv(), token);
    assert.equal(agents.status, 200);
    const create = await handleNexusAiRequest(makeRequest("/api/nexus-ai/missions", "POST", { title: "Test", brief: "Brief" }), "/api/nexus-ai/missions", reader, makeEnv(), token);
    assert.equal(create.status, 403);
  });
});

test("un éditeur crée une mission vidéo, génère un dossier et conserve l'historique Supabase", async () => {
  await withFetch(async ({ missions, runs, calls }) => {
    const env = makeEnv();
    const created = await handleNexusAiRequest(
      makeRequest("/api/nexus-ai/missions", "POST", {
        mission_type: "video", title: "Vidéo NEXUS", brief: "Présenter le projet",
        metadata: { topic: "NEXUS", audience: "Public francophone", duration: 3, platform: "YouTube" }
      }),
      "/api/nexus-ai/missions", editor, env, token
    );
    assert.equal(created.status, 201);
    const mission = (await created.json()).mission;
    assert.equal(mission.mission_type, "video");
    assert.equal(mission.brief, "Présenter le projet");
    const response = await handleNexusAiRequest(
      makeRequest("/api/nexus-ai/missions/" + mission.id + "/run", "POST", {}),
      "/api/nexus-ai/missions/" + mission.id + "/run", editor, env, token
    );
    const data = await response.json();
    assert.equal(response.status, 200);
    assert.equal(data.run.agent_id, "mission-video");
    assert.equal(data.humanValidationRequired, true);
    assert.equal(data.run.sources[0].url, "https://example.org/source");
    assert.equal(calls.filter(call => call.url.includes("api.tavily.com")).length, 1);
    assert.equal(calls.filter(call => call.url.includes("openrouter.ai")).length, 1);
    assert.equal(runs.length, 1);
    assert.equal(missions[0].status, "À vérifier");
    assert.match(missions[0].content, /Brouillon sourcé/);
  });
});

test("FutPulse utilise son agent dédié", async () => {
  await withFetch(async ({ missions }) => {
    const env = makeEnv();
    const created = await handleNexusAiRequest(
      makeRequest("/api/nexus-ai/missions", "POST", {
        mission_type: "futpulse", title: "FutPulse - Sénégal", brief: "Actualité football",
        metadata: { topic: "Équipe nationale du Sénégal", content_type: "ACTUALITÉ" }
      }),
      "/api/nexus-ai/missions", editor, env, token
    );
    const mission = (await created.json()).mission;
    assert.equal(mission.mission_type, "futpulse");
    const response = await handleNexusAiRequest(
      makeRequest("/api/nexus-ai/missions/" + mission.id + "/run", "POST", {}),
      "/api/nexus-ai/missions/" + mission.id + "/run", editor, env, token
    );
    assert.equal(response.status, 200);
    assert.equal((await response.json()).run.agent_id, "mission-futpulse");
    assert.equal(missions.length, 1);
  });
});

test("seul l'administrateur peut consulter et modifier les rôles Supabase", async () => {
  await withFetch(async ({ roles }) => {
    const env = makeEnv();
    const listed = await handleNexusAiRequest(makeRequest("/api/nexus-ai/roles"), "/api/nexus-ai/roles", admin, env, token);
    assert.equal(listed.status, 200);
    assert.equal((await listed.json()).members.length, 3);
    const changed = await handleNexusAiRequest(
      makeRequest("/api/nexus-ai/roles/00000000-0000-4000-8000-000000000003", "PUT", { role: "editeur" }),
      "/api/nexus-ai/roles/00000000-0000-4000-8000-000000000003", admin, env, token
    );
    assert.equal(changed.status, 200);
    assert.equal(roles.get("00000000-0000-4000-8000-000000000003"), "editeur");
    const denied = await handleNexusAiRequest(makeRequest("/api/nexus-ai/roles"), "/api/nexus-ai/roles", reader, env, token);
    assert.equal(denied.status, 403);
  });
});

test("un éditeur peut modifier un statut mais un lecteur ne le peut pas", async () => {
  await withFetch(async ({ missions }) => {
    const env = makeEnv();
    const created = await handleNexusAiRequest(
      makeRequest("/api/nexus-ai/missions", "POST", { title: "Mission test", brief: "Brief" }),
      "/api/nexus-ai/missions", editor, env, token
    );
    const mission = (await created.json()).mission;
    const updated = await handleNexusAiRequest(
      makeRequest("/api/nexus-ai/missions/" + mission.id + "/status", "PATCH", { status: "Validée" }),
      "/api/nexus-ai/missions/" + mission.id + "/status", editor, env, token
    );
    assert.equal(updated.status, 200);
    assert.equal(missions[0].status, "Validée");
    const denied = await handleNexusAiRequest(
      makeRequest("/api/nexus-ai/missions/" + mission.id + "/status", "PATCH", { status: "À vérifier" }),
      "/api/nexus-ai/missions/" + mission.id + "/status", reader, env, token
    );
    assert.equal(denied.status, 403);
  });
});

test("les statuts invalides sont rejetés", async () => {
  const response = await handleNexusAiRequest(
    makeRequest("/api/nexus-ai/missions/00000000-0000-4000-8000-000000000001/status", "PATCH", { status: "published" }),
    "/api/nexus-ai/missions/00000000-0000-4000-8000-000000000001/status", editor, makeEnv(), token
  );
  assert.equal(response.status, 400);
});

test("la limite de dix générations par heure est appliquée", async () => {
  await withFetch(async ({ missions, runs }) => {
    const env = makeEnv();
    const id = "00000000-0000-4000-8000-000000000001";
    missions.push({ id, title: "Vidéo", brief: "Présentation", metadata: {}, status: "En préparation", mission_type: "video", created_by: editor.id, created_at: new Date().toISOString(), content: "" });
    runs.push(...Array.from({ length: 10 }, (_, index) => ({ id: String(index), created_by: editor.id })));
    const response = await handleNexusAiRequest(
      makeRequest("/api/nexus-ai/missions/" + id + "/run", "POST", {}),
      "/api/nexus-ai/missions/" + id + "/run", editor, env, token
    );
    assert.equal(response.status, 429);
  });
});

test("le catalogue expose les deux agents métier", async () => {
  const response = await handleNexusAiRequest(makeRequest("/api/nexus-ai/agents"), "/api/nexus-ai/agents", admin, makeEnv(), token);
  const data = await response.json();
  assert.equal(response.status, 200);
  assert.deepEqual(data.agents.map(agent => agent.id), ["mission-video", "mission-futpulse"]);
  assert.ok(data.agents.every(agent => agent.executionEnabled));
});
