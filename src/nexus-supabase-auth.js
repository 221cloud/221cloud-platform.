import {
  NexusSupabaseError,
  nexusSupabaseSignIn,
  nexusSupabaseSignOut,
  nexusSupabaseGetUser,
  nexusSupabaseGetProfile
} from "./nexus-supabase.js";

const ACCESS_COOKIE = "nexus_supabase_access";
const REFRESH_COOKIE = "nexus_supabase_refresh";
const COOKIE_PATH = "/api/nexus-ai/";

function cookieValue(request, name) {
  const cookies = request.headers.get("Cookie") || "";
  const item = cookies.split(";").map(value => value.trim()).find(value => value.startsWith(name + "="));
  return item ? item.slice(name.length + 1) : "";
}

function setSessionCookies(session) {
  const accessAge = Math.max(60, Math.min(Number(session.expires_in) || 3600, 86400));
  const refreshAge = 60 * 86400;
  return [
    ACCESS_COOKIE + "=" + encodeURIComponent(session.access_token) + "; HttpOnly; Secure; SameSite=Lax; Path=" + COOKIE_PATH + "; Max-Age=" + accessAge,
    REFRESH_COOKIE + "=" + encodeURIComponent(session.refresh_token) + "; HttpOnly; Secure; SameSite=Lax; Path=" + COOKIE_PATH + "; Max-Age=" + refreshAge
  ];
}

export function appendNexusSessionCookies(response, cookies = []) {
  if (!cookies.length) return response;
  const headers = new Headers(response.headers);
  for (const cookie of cookies) headers.append("Set-Cookie", cookie);
  return new Response(response.body, { status: response.status, statusText: response.statusText, headers });
}

function clearSessionCookies() {
  return [
    ACCESS_COOKIE + "=; HttpOnly; Secure; SameSite=Lax; Path=" + COOKIE_PATH + "; Max-Age=0",
    REFRESH_COOKIE + "=; HttpOnly; Secure; SameSite=Lax; Path=" + COOKIE_PATH + "; Max-Age=0"
  ];
}

function json(data, status = 200, cookies = []) {
  const headers = new Headers({ "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" });
  for (const cookie of cookies) headers.append("Set-Cookie", cookie);
  return new Response(JSON.stringify(data), { status, headers });
}

async function readLoginBody(request) {
  const length = Number(request.headers.get("Content-Length") || 0);
  if (length > 8192) throw new NexusSupabaseError("La demande dépasse la taille autorisée.", 413);
  const body = await request.json();
  if (!body || typeof body !== "object" || Array.isArray(body)) throw new NexusSupabaseError("Données de connexion invalides.", 400);
  return body;
}

export async function handleNexusSupabaseAuthRequest(request, path, env) {
  if (path === "/api/nexus-ai/auth/login" && request.method === "POST") {
    try {
      const body = await readLoginBody(request);
      const session = await nexusSupabaseSignIn(env, body.email, body.password);
      const profile = await nexusSupabaseGetProfile(env, session.access_token, session.user.id);
      return json({
        authenticated: true,
        user: { id: session.user.id, email: session.user.email || body.email },
        role: profile.role === "editor" ? "editeur" : profile.role
      }, 200, setSessionCookies(session));
    } catch (error) {
      const status = Number(error?.status) || 500;
      return json({ error: status >= 500 ? (error?.message || "Connexion Supabase indisponible.") : error.message }, status);
    }
  }

  if (path === "/api/nexus-ai/auth/logout" && request.method === "POST") {
    const access = decodeURIComponent(cookieValue(request, ACCESS_COOKIE));
    await nexusSupabaseSignOut(env, access);
    return json({ authenticated: false }, 200, clearSessionCookies());
  }
  return null;
}

export async function getNexusSupabaseContext(request, env) {
  let accessToken = decodeURIComponent(cookieValue(request, ACCESS_COOKIE));
  const refreshToken = decodeURIComponent(cookieValue(request, REFRESH_COOKIE));
  if (!accessToken && !refreshToken) return null;

  let refreshedCookies = [];
  let authUser;
  try {
    if (!accessToken) throw new NexusSupabaseError("Session expirée.", 401);
    authUser = await nexusSupabaseGetUser(env, accessToken);
  } catch (error) {
    if (Number(error?.status) !== 401 || !refreshToken) return null;
    const { nexusSupabaseRefresh } = await import("./nexus-supabase.js");
    const session = await nexusSupabaseRefresh(env, refreshToken);
    accessToken = session.access_token;
    refreshedCookies = setSessionCookies(session);
    authUser = session.user || await nexusSupabaseGetUser(env, accessToken);
  }

  if (!authUser?.id) return null;
  const profile = await nexusSupabaseGetProfile(env, accessToken, authUser.id);
  return {
    accessToken,
    cookies: refreshedCookies,
    user: {
      id: authUser.id,
      email: authUser.email || "",
      role: profile.role === "editor" ? "editeur" : profile.role
    }
  };
}
