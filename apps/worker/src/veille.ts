import { parseFeed, parseJsonFeed, type FeedItem } from "@postula/core";
import { db, log } from "./db";
import { FetchError, safeFetchText } from "./net";

type Source = { id: string; user_id: string; type: string; url: string; last_fetched_at: string | null };

const INTERVAL_HOURS = Number(process.env.VEILLE_INTERVAL_HOURS ?? 24);
const MAX_SOURCES_PER_TICK = 20;

/** Lit une source selon son type. « alerte » (e-mail) et « page » arrivent avec les sprints suivants. */
async function readSource(source: Source): Promise<FeedItem[]> {
  if (source.type === "rss") return parseFeed(await safeFetchText(source.url), source.url);
  if (source.type === "api") return parseJsonFeed(await safeFetchText(source.url), source.url);
  throw new Error(
    source.type === "alerte"
      ? "Les alertes e-mail seront prises en charge avec la connexion Gmail."
      : "Les pages carrières seront prises en charge avec le navigateur de l'agent de formulaires.",
  );
}

/** Lit les sources actives arrivées à échéance et enregistre les nouvelles offres. */
export async function pollSources(now = new Date()): Promise<{ sources: number; newJobs: number }> {
  const due = new Date(now.getTime() - INTERVAL_HOURS * 3_600_000).toISOString();
  const { data: sources, error } = await db
    .from("job_sources")
    .select("id, user_id, type, url, last_fetched_at")
    .eq("active", true)
    .or(`last_fetched_at.is.null,last_fetched_at.lt.${due}`)
    .order("last_fetched_at", { ascending: true, nullsFirst: true })
    .limit(MAX_SOURCES_PER_TICK);
  if (error) throw new Error(`Lecture des sources impossible : ${error.message}`);

  let newJobs = 0;
  for (const source of sources ?? []) {
    let lastError: string | null = null;
    try {
      const items = await readSource(source);
      const rows = items.map((i) => ({
        user_id: source.user_id,
        source_id: source.id,
        url: i.url,
        title: i.title,
        employer: i.employer || null,
        location: i.location || null,
        deadline: i.deadline || null,
        raw_text: i.text,
      }));
      if (rows.length > 0) {
        // Les offres déjà connues (même adresse pour cet utilisateur) ne sont pas réécrites.
        const { data: inserted, error: upsertError } = await db
          .from("jobs")
          .upsert(rows, { onConflict: "user_id,url", ignoreDuplicates: true })
          .select("id");
        if (upsertError) throw new Error(upsertError.message);
        newJobs += inserted?.length ?? 0;
        log(`source ${source.id.slice(0, 8)} : ${items.length} offres lues, ${inserted?.length ?? 0} nouvelles`);
      }
    } catch (e) {
      lastError = e instanceof FetchError || e instanceof Error ? e.message.slice(0, 300) : "Erreur inconnue.";
      log(`source ${source.id.slice(0, 8)} : ${lastError}`);
    }
    // L'échéance avance même en cas d'erreur : une source en panne n'est pas relancée en boucle.
    await db
      .from("job_sources")
      .update({ last_fetched_at: now.toISOString(), last_error: lastError })
      .eq("id", source.id);
  }
  return { sources: sources?.length ?? 0, newJobs };
}
