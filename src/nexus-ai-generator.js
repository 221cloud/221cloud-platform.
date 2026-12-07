const TAVILY_URL = "https://api.tavily.com/search";
const OPENROUTER_URL = "https://openrouter.ai/api/v1/chat/completions";
const DEFAULT_MODEL = "openrouter/free";

function safeText(value, max = 500) {
  return typeof value === "string" ? value.trim().slice(0, max) : "";
}

async function postJson(url, payload, headers = {}, service = "EXTERNAL") {
  const startedAt = Date.now();
  console.info("[NEXUS] " + service + "_START");
  try {
    const response = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json", ...headers },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(55000)
    });
    const raw = await response.text();
    let data;
    try { data = raw ? JSON.parse(raw) : {}; }
    catch { throw new Error(service + "_INVALID_RESPONSE: réponse JSON illisible."); }
    if (!response.ok) {
      const detail = safeText(data?.error?.message || data?.message || raw, 500);
      throw new Error(service + "_HTTP_" + response.status + ": " + detail);
    }
    console.info("[NEXUS] " + service + "_SUCCESS", { elapsedMs: Date.now() - startedAt, status: response.status });
    return data;
  } catch (error) {
    const originalMessage = safeText(error?.message || "échec externe", 300);
    const timedOut = error?.name === "TimeoutError" ||
      error?.name === "AbortError" ||
      /timed? ?out|timeout|aborted due to timeout|operation was aborted/i.test(originalMessage);
    const alreadyClassified = originalMessage.startsWith(service + "_");
    const classifiedMessage = alreadyClassified
      ? originalMessage
      : timedOut
        ? service + "_TIMEOUT: délai de 55 secondes dépassé."
        : service + "_ERROR: " + originalMessage;
    console.error("[NEXUS] " + service + "_FAILED", {
      elapsedMs: Date.now() - startedAt,
      errorName: safeText(error?.name || "Error", 80),
      error: classifiedMessage
    });
    if (alreadyClassified) throw error;
    throw new Error(classifiedMessage);
  }
}

async function readPrompt(env, request, type) {
  const path = type === "futpulse"
    ? "/nexus-ai/prompts/mission-futpulse.md"
    : "/nexus-ai/prompts/mission-video.md";
  if (!env.ASSETS || typeof env.ASSETS.fetch !== "function") {
    throw new Error("Les prompts métier NEXUS ne sont pas accessibles dans les assets de cet environnement.");
  }
  const response = await env.ASSETS.fetch(new Request(new URL(path, request.url)));
  if (!response.ok) throw new Error("Le prompt métier NEXUS est introuvable (" + type + ").");
  return response.text();
}

function formatSearchResults(results) {
  return results.map((item, index) => [
    "Source " + (index + 1),
    "Titre : " + safeText(item.title, 300),
    "URL : " + safeText(item.url, 1500),
    "Date : " + (safeText(item.published_date, 80) || "Non précisée"),
    "Extrait : " + safeText(item.content, 1800)
  ].join("\n")).join("\n\n");
}

function sourceLinks(text, results) {
  const allowed = new Set(results.map(item => item.url));
  const links = [];
  const pattern = /\[([^\]]+)\]\((https?:\/\/[^)\s]+)\)/g;
  for (const match of text.matchAll(pattern)) {
    if (allowed.has(match[2]) && !links.some(item => item.url === match[2])) {
      links.push({ title: match[1].slice(0, 300), url: match[2] });
    }
  }
  return links.length ? links : results.map(item => ({ title: safeText(item.title, 300), url: item.url }));
}


function buildVideoQualitySection(text, referenceDate, results, topic) {
  const allowed = new Set(results.map(item => item.url));
  const headings = [...text.matchAll(/^[ \t]*(?:#{1,6}[ \t]*)?(?:scène|scene)[ \t]+(\d+)[ \t]*[–—:-][ \t]*(.+?)[ \t]*$/gim)];
  const rows = text.split(/\r?\n/)
    .filter(line => /^\s*\|/.test(line))
    .map(line => line.trim().replace(/^\|+|\|+$/g, "").split("|").map(cell => cell.trim()))
    .filter(cells => cells.length >= 2 && /^\d+$/.test(cells[0]));
  const subjects = headings.length ? headings.map(match => match[2]) : rows.map(row => row[1]);
  const normalize = value => String(value || "").normalize("NFKD")
    .replace(/\p{Diacritic}/gu, "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
  const seen = new Set();
  const duplicates = [];
  for (const subject of subjects) {
    const key = normalize(subject.replace(/\([^)]*\)/g, ""));
    if (key && seen.has(key) && !duplicates.includes(subject)) duplicates.push(subject);
    if (key) seen.add(key);
  }
  const hasAllowedLink = block => [...block.matchAll(/\[[^\]]+\]\((https?:\/\/[^)\s]+)\)/gi)]
    .some(match => allowed.has(match[1]));
  const missing = [];
  if (headings.length) {
    for (let i = 0; i < headings.length; i++) {
      const start = headings[i].index;
      const end = i + 1 < headings.length ? headings[i + 1].index : text.length;
      if (!hasAllowedLink(text.slice(start, end))) {
        missing.push("Scène " + headings[i][1] + " — " + headings[i][2]);
      }
    }
  } else {
    for (const row of rows) {
      if (!hasAllowedLink(row[row.length - 1])) missing.push("Scène " + row[0] + " — " + row[1]);
    }
  }
  const countMatch = String(topic || "").match(/\b(?:top\s*)?(\d{1,2})\s+(?:jeunes?\s+)?(?:talents?|joueurs?|joueuses?|personnes|raisons|conseils|étapes|idées)\b/i);
  const expected = countMatch ? Number(countMatch[1]) : null;
  const actual = subjects.length ? new Set(subjects.map(normalize).filter(Boolean)).size : null;
  const future = [...text.matchAll(/\b(\d{4}-\d{2}-\d{2})\b/g)]
    .map(match => match[1]).filter(date => date > referenceDate);
  const months = { janvier:1, février:2, fevrier:2, mars:3, avril:4, mai:5, juin:6, juillet:7, août:8, aout:8, septembre:9, octobre:10, novembre:11, décembre:12, decembre:12 };
  for (const match of text.matchAll(/\b(\d{1,2})\s+(janvier|février|fevrier|mars|avril|mai|juin|juillet|août|aout|septembre|octobre|novembre|décembre|decembre)\s+(\d{4})\b/gi)) {
    const value = new Date(Date.UTC(Number(match[3]), months[match[2].toLowerCase()] - 1, Number(match[1])));
    if (!Number.isNaN(value.getTime()) && value.toISOString().slice(0, 10) > referenceDate) future.push(match[0]);
  }
  return [
    "## Contrôle qualité automatique NEXUS",
    "",
    "- Sources de recherche autorisées : " + (allowed.size ? "présentes" : "aucune — BLOQUANT"),
    "- Scènes sans référence Tavily correspondante : " + (missing.length ? "ALERTE — " + missing.join(", ") : headings.length || rows.length ? "aucune détectée" : "non déterminable automatiquement"),
    "- Nombre d'éléments : " + (expected !== null && actual !== null && expected !== actual ? "ALERTE — " + actual + " détecté(s), " + expected + " demandé(s)" : "cohérent ou non déterminable automatiquement"),
    "- Éléments répétés : " + (duplicates.length ? "ALERTE — " + duplicates.join(", ") : "aucun doublon détecté"),
    "- Dates futures explicites : " + (future.length ? "ALERTE — " + [...new Set(future)].join(", ") : "aucune détectée"),
    "- Exactitude des faits : contrôle humain obligatoire avec ouverture des sources.",
    ""
  ].join("\n");
}

export async function generateNexusDraft({ request, env, mission }) {
  const tavilyKey = safeText(env.TAVILY_API_KEY, 500);
  const openrouterKey = safeText(env.OPENROUTER_API_KEY, 500);
  if (!tavilyKey || !openrouterKey) {
    throw new Error("Configuration serveur manquante : les secrets TAVILY_API_KEY et OPENROUTER_API_KEY doivent être configurés dans Cloudflare.");
  }

  const type = mission.mission_type === "futpulse" ? "futpulse" : "video";
  const metadata = mission.metadata || {};
  const topic = safeText(metadata.topic || mission.title, 500);
  const notes = safeText(metadata.notes || mission.brief, 1800);
  const contentType = safeText(metadata.content_type || "ACTUALITÉ", 80);
  const audience = safeText(metadata.audience || "Public francophone", 160);
  const platform = safeText(metadata.platform || "", 100);
  const duration = Number(metadata.duration || 3);
  const query = type === "futpulse"
    ? ["football", contentType, topic, notes].filter(Boolean).join(" ").slice(0, 450)
    : [topic, notes].filter(Boolean).join(" ").slice(0, 450);

  const search = await postJson(TAVILY_URL, {
    api_key: tavilyKey,
    query,
    search_depth: "basic",
    topic: "general",
    max_results: 6,
    include_answer: false,
    include_raw_content: false
  }, {}, "TAVILY");
  const results = Array.isArray(search.results)
    ? search.results.filter(item => typeof item.url === "string" && /^https?:\/\//i.test(item.url) && item.title)
    : [];
  if (!results.length) {
    throw new Error("Tavily n'a fourni aucune source exploitable. Le dossier n'a pas été généré afin d'éviter des références inventées.");
  }

  const prompt = await readPrompt(env, request, type);
  const date = new Date().toISOString().slice(0, 10);
  let userBrief;
  if (type === "futpulse") {
    userBrief = [
      "Format FutPulse : " + contentType,
      "Sujet : " + topic,
      "Public cible : " + audience,
      "Plateforme : " + (platform || "Non précisée"),
      "Date de référence (UTC) : " + date,
      "Informations complémentaires : " + (notes || "Aucune note supplémentaire."),
      "Une seule recherche Tavily basic a été effectuée pour cette mission.",
      "Résultats fournis (titres, URL, dates et extraits uniquement) :",
      formatSearchResults(results),
      "Utilise exclusivement les URL ci-dessus. Ne prétends pas avoir ouvert les pages.",
      "Marque [À VÉRIFIER] lorsqu'un fait n'est pas confirmé par les extraits disponibles.",
      "Respecte exactement les cinq sections du prompt système."
    ].join("\n\n");
  } else {
    userBrief = [
      "Sujet : " + topic,
      "Public : " + audience,
      "Durée : " + (Number.isFinite(duration) ? Math.max(1, Math.min(30, duration)) : 3) + " minutes",
      "Plateforme : " + (platform || "Non précisée"),
      "Date de référence (UTC) : " + date,
      "Informations ou notes fournies : " + (notes || "Aucune note supplémentaire."),
      "RECHERCHE OBLIGATOIRE : les résultats Tavily sont fournis ci-dessous. Une seule recherche ciblée a été effectuée.",
      "Base-toi uniquement sur ces résultats. Pour les démarches administratives, visas, santé, droit, tarifs ou règles, privilégie les sources officielles compétentes. Si une source officielle fiable manque, indique [À VÉRIFIER].",
      "Chaque fait important doit être lié à une URL exacte présente dans les résultats. Les extraits ne prouvent pas que la page complète a été ouverte ou lue.",
      "Résultats Tavily (une recherche basic, jusqu'à six résultats) :",
      formatSearchResults(results),
      "N'invente aucune recherche, source ou URL supplémentaire. Respecte exactement les cinq parties du prompt système."
    ].join("\n\n");
  }

  const model = safeText(env.NEXUS_MODEL, 160) || DEFAULT_MODEL;
  // Configure NEXUS_MAX_OUTPUT_TOKENS in the Worker. Use 0 to omit the
  // max_tokens parameter and let the provider apply the model's own limit.
  const maxOutputTokensSetting = Number(env.NEXUS_MAX_OUTPUT_TOKENS);
  const maxOutputTokens = Number.isFinite(maxOutputTokensSetting) && maxOutputTokensSetting >= 0
    ? Math.floor(maxOutputTokensSetting)
    : 12000;
  const configuredFallback = safeText(env.NEXUS_FALLBACK_MODEL, 160);
  const fallbackModel = configuredFallback || (model === DEFAULT_MODEL ? DEFAULT_MODEL : DEFAULT_MODEL);
  const candidateModels = [...new Set([model, fallbackModel])];
  const headers = {
    Authorization: "Bearer " + openrouterKey,
    "HTTP-Referer": "https://221cloud-platform.elhadjidame-sall.workers.dev/nexus-ai/",
    "X-Title": "NEXUS AI"
  };
  let completion = null;
  let output = "";
  let selectedModel = model;
  let lastFailure = "";

  for (let attempt = 0; attempt < candidateModels.length; attempt++) {
    const candidateModel = candidateModels[attempt];
    const isFallback = attempt > 0;
    completion = await postJson(OPENROUTER_URL, {
      model: candidateModel,
      messages: [
        { role: "system", content: prompt },
        { role: "user", content: userBrief }
      ],
      ...(maxOutputTokens > 0 ? { max_tokens: maxOutputTokens } : {}),
      temperature: 0.4,
      ...(isFallback ? { reasoning: { effort: "low" } } : {})
    }, headers, "OPENROUTER");

    const choice = Array.isArray(completion?.choices) ? completion.choices[0] : null;
    const message = choice?.message || {};
    const rawContent = message.content;
    const candidateOutput = typeof rawContent === "string"
      ? rawContent.trim().slice(0, 50000)
      : Array.isArray(rawContent)
        ? rawContent.map(part => {
            if (typeof part === "string") return part;
            if (typeof part?.text === "string") return part.text;
            if (typeof part?.content === "string") return part.content;
            return "";
          }).join("\n").trim().slice(0, 50000)
        : "";
    const finishReason = safeText(choice?.finish_reason, 80).toLowerCase();

    // A length-limited response is incomplete even if it contains some text.
    // Never allow such a draft to reach the persistence layer.
    if (finishReason === "length") {
      lastFailure = "finish_reason=length";
      console.warn("[NEXUS] OPENROUTER_INCOMPLETE", {
        attempt: attempt + 1,
        model: safeText(completion?.model, 160) || candidateModel,
        finishReason
      });
      continue;
    }

    if (!candidateOutput) {
      const refusal = safeText(message.refusal, 300);
      if (refusal) {
        throw new Error("OPENROUTER_REFUSAL: le modèle a refusé la demande. Modèle=" +
          (safeText(completion?.model, 160) || candidateModel) + "; motif=" + refusal);
      }
      lastFailure = "aucun contenu textuel";
      console.warn("[NEXUS] OPENROUTER_EMPTY_CONTENT", {
        attempt: attempt + 1,
        model: safeText(completion?.model, 160) || candidateModel,
        finishReason: finishReason || "non précisée"
      });
      continue;
    }

    output = candidateOutput;
    selectedModel = safeText(completion?.model, 160) || candidateModel;
    break;
  }

  if (!output) {
    const choice = Array.isArray(completion?.choices) ? completion.choices[0] : null;
    const usage = completion?.usage || {};
    const tokenInfo = [
      Number.isFinite(usage.prompt_tokens) ? "entrée=" + usage.prompt_tokens : "",
      Number.isFinite(usage.completion_tokens) ? "sortie=" + usage.completion_tokens : ""
    ].filter(Boolean).join(", ") || "indisponible";
    throw new Error(
      "OPENROUTER_NO_COMPLETE_CONTENT: aucune réponse complète après " +
      candidateModels.length + " tentative(s). Dernier motif=" + (lastFailure || "inconnu") +
      "; modèle=" + (safeText(completion?.model, 160) || model) +
      "; finish_reason=" + (safeText(choice?.finish_reason, 80) || "non précisée") +
      "; tokens=" + tokenInfo +
      (configuredFallback ? "" : "; conseil=configurez NEXUS_FALLBACK_MODEL avec un modèle OpenRouter distinct")
    );
  }

  const sources = sourceLinks(output, results);
  const quality = type === "video" ? buildVideoQualitySection(output, date, results, topic) : "";
  const finalOutput = quality ? output + "\n\n" + quality : output;
  return {
    output: finalOutput,
    model: selectedModel,
    sources,
    search_query: query,
    searched_at: new Date().toISOString(),
    mission_type: type
  };
}
