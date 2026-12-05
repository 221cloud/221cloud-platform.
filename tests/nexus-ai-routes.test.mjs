import test from "node:test";
import assert from "node:assert/strict";
import { handleNexusAiRequest } from "../src/nexus-ai-routes.js";

function makeRequest(path = "/api/nexus-ai/session", method = "GET") {
  return new Request(`https://221cloud.test${path}`, { method });
}

test("la route ignore les chemins qui ne lui appartiennent pas", async () => {
  const response = await handleNexusAiRequest(
    makeRequest("/api/autre-route"),
    "/api/autre-route",
    { role: "admin" }
  );
  assert.equal(response, null);
});

test("un administrateur reçoit une réponse de session sans cache", async () => {
  const response = await handleNexusAiRequest(
    makeRequest(),
    "/api/nexus-ai/session",
    { role: "admin" }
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
    { role: " ADMIN " }
  );
  assert.equal(response.status, 200);
  assert.equal((await response.json()).role, "admin");
});

for (const role of ["client", "editor", "reader", "unknown", "", null]) {
  test(`le rôle ${String(role)} est refusé`, async () => {
    const response = await handleNexusAiRequest(
      makeRequest(),
      "/api/nexus-ai/session",
      role === null ? null : { role }
    );
    assert.equal(response.status, 403);
    assert.equal(response.headers.get("Cache-Control"), "no-store");
  });
}

test("une méthode autre que GET est refusée même à un administrateur", async () => {
  const response = await handleNexusAiRequest(
    makeRequest("/api/nexus-ai/session", "POST"),
    "/api/nexus-ai/session",
    { role: "admin" }
  );
  assert.equal(response.status, 405);
  assert.equal(response.headers.get("Cache-Control"), "no-store");
});
