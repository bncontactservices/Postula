import { EXTRACTION_PROMPT, extractionOutputSchema, type ExtractionOutput } from "@postula/core";
import { CvError } from "./text";

// Appel du modèle de langage pour transformer le texte d'un CV en profil.
// Provisoire : à partir de S2, ce travail passe par la file de tâches du worker
// et par la couche d'abstraction des fournisseurs (choix à confirmer en S2).

export function extractionConfigured(): boolean {
  return Boolean(process.env.ANTHROPIC_API_KEY);
}

function parseJson(raw: string): unknown {
  const cleaned = raw.trim().replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/, "");
  return JSON.parse(cleaned);
}

async function callModel(cvText: string, retryHint?: string): Promise<string> {
  const apiKey = process.env.ANTHROPIC_API_KEY;
  if (!apiKey) throw new CvError("L'extraction automatique n'est pas configurée sur ce serveur.");

  const baseUrl = process.env.ANTHROPIC_BASE_URL ?? "https://api.anthropic.com";
  const response = await fetch(`${baseUrl}/v1/messages`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "x-api-key": apiKey,
      "anthropic-version": "2023-06-01",
    },
    body: JSON.stringify({
      model: process.env.ANTHROPIC_MODEL ?? "claude-sonnet-5-5",
      max_tokens: 8000,
      system: EXTRACTION_PROMPT,
      messages: [
        {
          role: "user",
          content: `<cv>\n${cvText}\n</cv>${retryHint ? `\n\nLa réponse précédente était invalide : ${retryHint}. Réponds uniquement par un objet JSON conforme.` : ""}`,
        },
      ],
    }),
    signal: AbortSignal.timeout(90_000),
  });
  if (!response.ok) throw new CvError("Le service d'extraction est indisponible. Réessayez dans un moment.");

  const body = (await response.json()) as { content?: { type: string; text?: string }[] };
  const text = body.content?.find((c) => c.type === "text")?.text;
  if (!text) throw new CvError("Réponse vide du service d'extraction.");
  return text;
}

/** Sortie validée par schéma ; invalide : un seul nouvel essai, puis remontée à l'utilisateur. */
export async function extractProfile(cvText: string): Promise<ExtractionOutput> {
  let hint: string | undefined;
  for (let attempt = 0; attempt < 2; attempt++) {
    const raw = await callModel(cvText, hint);
    try {
      const parsed = extractionOutputSchema.safeParse(parseJson(raw));
      if (parsed.success) return parsed.data;
      hint = parsed.error.issues[0]?.message ?? "schéma non respecté";
    } catch {
      hint = "JSON illisible";
    }
  }
  throw new CvError("L'extraction n'a pas produit un profil exploitable. Saisissez votre profil à la main.");
}
