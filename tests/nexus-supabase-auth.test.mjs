import test from "node:test";
import assert from "node:assert/strict";
import {
  handleNexusSupabaseAuthRequest,
  getNexusSupabaseContext
} from "../src/nexus-supabase-auth.js";

const env = { SUPABASE_URL: "https://nexus-test.supabase.co", SUPABASE_ANON_KEY: "sb_publishable_test_key" };
const userId = "00000000-0000-4000-8000-000000000001";

function withFetch(handler, callback) {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = handler;
  return Promise.resolve().then(callback).finally(() => { globalThis.fetch = originalFetch; });
}

test("la connexion NEXUS utilise Supabase Auth et crée des cookies HttpOnly", async () => {
  await withFetch(async (url, options = {}) => {
    const target = String(url);
    assert.equal(new Headers(options.headers).get("apikey"), env.SUPABASE_ANON_KEY);
    if (target.includes("/auth/v1/token?grant_type=password")) {
      assert.deepEqual(JSON.parse(options.body), { email: "admin@example.org", password: "secret-test" });
      return Response.json({
        access_token: "access-token", refresh_token: "refresh-token", expires_in: 3600,
        user: { id: userId, email: "admin@example.org" }
      });
    }
    if (target.includes("/rest/v1/profiles?")) return Response.json([{ id: userId, role: "editor" }]);
    throw new Error("URL inattendue " + target);
  }, async () => {
    const request = new Request("https://221cloud.test/api/nexus-ai/auth/login", {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email: "admin@example.org", password: "secret-test" })
    });
    const response = await handleNexusSupabaseAuthRequest(request, "/api/nexus-ai/auth/login", env);
    assert.equal(response.status, 200);
    assert.equal((await response.json()).role, "editeur");
    const cookies = response.headers.getSetCookie();
    assert.equal(cookies.length, 2);
    assert.ok(cookies.every(cookie => cookie.includes("HttpOnly") && cookie.includes("Secure") && cookie.includes("SameSite=Lax")));
    assert.ok(cookies.some(cookie => cookie.startsWith("nexus_supabase_access=")));
    assert.ok(cookies.some(cookie => cookie.startsWith("nexus_supabase_refresh=")));
  });
});

test("la session vérifie le jeton Supabase et lit le rôle du profil", async () => {
  await withFetch(async (url, options = {}) => {
    const target = String(url);
    if (target.includes("/auth/v1/user")) {
      assert.equal(new Headers(options.headers).get("Authorization"), "Bearer access-token");
      return Response.json({ id: userId, email: "editor@example.org" });
    }
    if (target.includes("/rest/v1/profiles?")) return Response.json([{ id: userId, role: "editeur" }]);
    throw new Error("URL inattendue " + target);
  }, async () => {
    const request = new Request("https://221cloud.test/api/nexus-ai/session", {
      headers: { Cookie: "nexus_supabase_access=access-token; nexus_supabase_refresh=refresh-token" }
    });
    const context = await getNexusSupabaseContext(request, env);
    assert.equal(context.user.id, userId);
    assert.equal(context.user.role, "editeur");
    assert.equal(context.accessToken, "access-token");
    assert.deepEqual(context.cookies, []);
  });
});

test("une session expirée est renouvelée avec le refresh token rotatif", async () => {
  await withFetch(async (url, options = {}) => {
    const target = String(url);
    if (target.includes("/auth/v1/user")) return Response.json({ message: "Invalid JWT" }, { status: 401 });
    if (target.includes("/auth/v1/token?grant_type=refresh_token")) {
      assert.deepEqual(JSON.parse(options.body), { refresh_token: "old-refresh" });
      return Response.json({
        access_token: "new-access", refresh_token: "new-refresh", expires_in: 3600,
        user: { id: userId, email: "editor@example.org" }
      });
    }
    if (target.includes("/rest/v1/profiles?")) return Response.json([{ id: userId, role: "editeur" }]);
    throw new Error("URL inattendue " + target);
  }, async () => {
    const request = new Request("https://221cloud.test/api/nexus-ai/session", {
      headers: { Cookie: "nexus_supabase_access=expired-access; nexus_supabase_refresh=old-refresh" }
    });
    const context = await getNexusSupabaseContext(request, env);
    assert.equal(context.accessToken, "new-access");
    assert.equal(context.cookies.length, 2);
    assert.ok(context.cookies.some(cookie => cookie.startsWith("nexus_supabase_refresh=new-refresh")));
  });
});

test("la déconnexion efface les deux cookies de session", async () => {
  await withFetch(async (url, options = {}) => {
    assert.ok(String(url).includes("/auth/v1/logout"));
    assert.equal(new Headers(options.headers).get("Authorization"), "Bearer access-token");
    return new Response(null, { status: 204 });
  }, async () => {
    const request = new Request("https://221cloud.test/api/nexus-ai/auth/logout", {
      method: "POST", headers: { Cookie: "nexus_supabase_access=access-token; nexus_supabase_refresh=refresh-token" }
    });
    const response = await handleNexusSupabaseAuthRequest(request, "/api/nexus-ai/auth/logout", env);
    assert.equal(response.status, 200);
    assert.equal((await response.json()).authenticated, false);
    assert.equal(response.headers.getSetCookie().length, 2);
    assert.ok(response.headers.getSetCookie().every(cookie => cookie.includes("Max-Age=0")));
  });
});
