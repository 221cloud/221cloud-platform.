// Point d'entrée minimal de NEXUS AI Engine.
// Cette première étape vérifie uniquement la session 221Cloud.
// Aucun appel IA, aucune écriture en base et aucune publication.
export async function handleNexusAiRequest(request, path, user) {
  if (path !== "/api/nexus-ai/session") return null;

  if (request.method !== "GET") {
    return Response.json(
      { error: "Méthode non autorisée." },
      { status: 405, headers: { "Cache-Control": "no-store" } }
    );
  }

  return Response.json(
    {
      service: "nexus-ai-engine",
      authenticated: true,
      role: String(user?.role || "unknown")
    },
    { status: 200, headers: { "Cache-Control": "no-store" } }
  );
}
