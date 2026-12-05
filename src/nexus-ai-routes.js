// Point d'entrée minimal de NEXUS AI Engine.
// Cette première étape vérifie la session 221Cloud et réserve l'accès à l'administration.
// Aucun appel IA, aucune écriture en base et aucune publication.
export async function handleNexusAiRequest(request, path, user) {
  if (path !== "/api/nexus-ai/session") return null;

  if (request.method !== "GET") {
    return Response.json(
      { error: "Méthode non autorisée." },
      { status: 405, headers: { "Cache-Control": "no-store" } }
    );
  }

  const role = String(user?.role || "").trim().toLowerCase();
  if (role !== "admin") {
    return Response.json(
      { error: "Accès réservé aux administrateurs." },
      { status: 403, headers: { "Cache-Control": "no-store" } }
    );
  }

  return Response.json(
    {
      service: "nexus-ai-engine",
      authenticated: true,
      role
    },
    { status: 200, headers: { "Cache-Control": "no-store" } }
  );
}
