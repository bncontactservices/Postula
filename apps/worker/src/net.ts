import { isPrivateIp, assertSourceUrl } from "@postula/core";
import { lookup as dnsLookup } from "node:dns";
import { isIP } from "node:net";
import { Agent, fetch } from "undici";

// Toute connexion sortante vers une adresse saisie par l'utilisateur passe ici.
// L'adresse IP est contrôlée au moment de la connexion (pas seulement avant) :
// un nom de domaine qui change de réponse entre deux résolutions ne contourne pas la règle.

type LookupCallback = (err: Error | null, address?: unknown, family?: number) => void;

function guardedLookup(hostname: string, options: { all?: boolean; family?: number }, callback: LookupCallback) {
  dnsLookup(hostname, { family: options.family, all: true }, (err, addresses) => {
    if (err) return callback(err);
    const list = addresses ?? [];
    if (list.length === 0 || list.some((a) => isPrivateIp(a.address))) {
      return callback(new Error("Adresse non autorisée."));
    }
    // undici demande parfois toutes les adresses, parfois une seule.
    if (options.all) return callback(null, list);
    return callback(null, list[0]!.address, list[0]!.family);
  });
}

const agent = new Agent({ connect: { lookup: guardedLookup as never }, bodyTimeout: 20_000, headersTimeout: 20_000 });

export class FetchError extends Error {}

export type FetchOptions = { maxBytes?: number; maxRedirects?: number };

/** Télécharge un document texte de source publique : https seulement, redirections revérifiées, taille bornée. */
export async function safeFetchText(
  rawUrl: string,
  { maxBytes = 2_000_000, maxRedirects = 3 }: FetchOptions = {},
): Promise<string> {
  let url = assertSourceUrl(rawUrl);
  for (let hop = 0; hop <= maxRedirects; hop++) {
    if (isIP(url.hostname)) throw new FetchError("Adresse IP non autorisée.");
    let response;
    try {
      response = await fetch(url, {
        dispatcher: agent,
        redirect: "manual",
        signal: AbortSignal.timeout(30_000),
        headers: {
          "user-agent": "PostulaBot/0.1 (veille d'offres pour un utilisateur ; contact via le site)",
          accept: "application/rss+xml, application/atom+xml, application/feed+json, application/json, text/xml;q=0.9, */*;q=0.1",
        },
      });
    } catch (e) {
      const cause = (e as { cause?: Error }).cause?.message ?? (e as Error).message;
      throw new FetchError(cause.includes("non autoris") ? "Adresse non autorisée." : "Source injoignable.");
    }

    if (response.status >= 300 && response.status < 400) {
      const location = response.headers.get("location");
      await response.body?.cancel();
      if (!location) throw new FetchError("Redirection invalide.");
      // Chaque redirection repasse par les mêmes règles que l'adresse d'origine.
      try {
        url = assertSourceUrl(new URL(location, url).toString());
      } catch {
        throw new FetchError("Redirection vers une adresse non autorisée.");
      }
      continue;
    }
    if (!response.ok) {
      await response.body?.cancel();
      throw new FetchError(`La source a répondu ${response.status}.`);
    }

    const declared = Number(response.headers.get("content-length") ?? 0);
    if (declared > maxBytes) {
      await response.body?.cancel();
      throw new FetchError("Document trop volumineux.");
    }
    const reader = response.body?.getReader();
    if (!reader) throw new FetchError("Réponse vide.");
    const chunks: Uint8Array[] = [];
    let size = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > maxBytes) {
        await reader.cancel();
        throw new FetchError("Document trop volumineux.");
      }
      chunks.push(value);
    }
    return Buffer.concat(chunks).toString("utf8");
  }
  throw new FetchError("Trop de redirections.");
}
