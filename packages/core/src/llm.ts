import type { z } from "zod";

// Couche d'abstraction du fournisseur de modèle : le reste du code ne connaît
// que generateJson. Changer de fournisseur ne touche que ce fichier.

/** Erreur dont le message peut être montré à l'utilisateur. */
export class LlmError extends Error {}

export function llmConfigured(env: Record<string, string | undefined> = process.env): boolean {
  return Boolean(env.ANTHROPIC_API_KEY);
}

function parseJson(raw: string): unknown {
  const cleaned = raw.trim().replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/, "");
  return JSON.parse(cleaned);
}

async function callModel(system: string, user: string, hint?: string): Promise<string> {
  const apiKey = process.env.ANTHROPIC_API_KEY;
  if (!apiKey) throw new LlmError("Le service d'analyse n'est pas configuré sur ce serveur.");

  const baseUrl = process.env.ANTHROPIC_BASE_URL ?? "https://api.anthropic.com";
  const response = await fetch(`${baseUrl}/v1/messages`, {
    method: "POST",
    headers: { "content-type": "application/json", "x-api-key": apiKey, "anthropic-version": "2023-06-01" },
    body: JSON.stringify({
      model: process.env.ANTHROPIC_MODEL ?? "claude-sonnet-5-5",
      max_tokens: 8000,
      system,
      messages: [
        {
          role: "user",
          content: hint
            ? `${user}\n\nLa réponse précédente était invalide : ${hint}. Réponds uniquement par un objet JSON conforme.`
            : user,
        },
      ],
    }),
    signal: AbortSignal.timeout(90_000),
  });
  if (!response.ok) throw new LlmError("Le service d'analyse est indisponible. Réessayez dans un moment.");

  const body = (await response.json()) as { content?: { type: string; text?: string }[] };
  const text = body.content?.find((c) => c.type === "text")?.text;
  if (!text) throw new LlmError("Réponse vide du service d'analyse.");
  return text;
}

/** Sortie validée par schéma ; invalide : un seul nouvel essai, puis erreur remontée, jamais corrigée en silence. */
export async function generateJson<S extends z.ZodType>(
  schema: S,
  input: { system: string; user: string },
): Promise<z.infer<S>> {
  let hint: string | undefined;
  for (let attempt = 0; attempt < 2; attempt++) {
    const raw = await callModel(input.system, input.user, hint);
    try {
      const parsed = schema.safeParse(parseJson(raw));
      if (parsed.success) return parsed.data;
      hint = parsed.error.issues[0]?.message ?? "schéma non respecté";
    } catch {
      hint = "JSON illisible";
    }
  }
  throw new LlmError("Le service d'analyse n'a pas produit de résultat exploitable.");
}
