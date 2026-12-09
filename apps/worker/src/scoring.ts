import {
  LlmError,
  analysisOutputSchema,
  finalizeAnalysis,
  generateJson,
  llmConfigured,
  masterProfileDataSchema,
  type MasterProfileData,
} from "@postula/core";
import { buildTaskPrompt } from "@postula/core/prompts";
import { db, log } from "./db";

const MAX_SCORES_PER_TICK = Number(process.env.MAX_SCORES_PER_TICK ?? 20);

/**
 * Ce que le modèle reçoit du profil : aucun champ masqué, aucun doute, et pas
 * de coordonnées (nom, e-mail, téléphone) : elles ne servent pas à noter une offre.
 */
export function profileForScoring(profile: MasterProfileData) {
  const { masques: _masques, douteux: _douteux, identite, ...rest } = profile;
  return { ...rest, identite: { ville: identite.ville, pays: identite.pays } };
}

type JobRow = { id: string; user_id: string; url: string; title: string | null; employer: string | null; location: string | null; deadline: string | null; raw_text: string | null };

export async function scoreJobs(today = new Date().toISOString().slice(0, 10)): Promise<number> {
  if (!llmConfigured()) {
    log("notation ignorée : ANTHROPIC_API_KEY absente");
    return 0;
  }

  // Offres sans score, les plus récentes d'abord.
  const { data: jobs, error } = await db
    .from("jobs")
    .select("id, user_id, url, title, employer, location, deadline, raw_text, job_matches(id)")
    .is("job_matches", null)
    .order("fetched_at", { ascending: false })
    .limit(MAX_SCORES_PER_TICK);
  if (error) throw new Error(`Lecture des offres impossible : ${error.message}`);

  const byUser = new Map<string, JobRow[]>();
  for (const j of (jobs ?? []) as JobRow[]) byUser.set(j.user_id, [...(byUser.get(j.user_id) ?? []), j]);

  let scored = 0;
  for (const [userId, userJobs] of byUser) {
    // Profil validé le plus récent, et consentement explicite pour le fournisseur externe.
    const [{ data: row }, { data: account }] = await Promise.all([
      db
        .from("master_profiles")
        .select("version, data")
        .eq("user_id", userId)
        .not("validated_at", "is", null)
        .order("version", { ascending: false })
        .limit(1)
        .maybeSingle(),
      db.from("profiles").select("consents, prefs").eq("user_id", userId).single(),
    ]);
    const parsed = masterProfileDataSchema.safeParse(row?.data);
    const consents = (account?.consents ?? {}) as Record<string, unknown>;
    if (!row || !parsed.success) continue; // pas de profil validé : rien à comparer
    if (!consents.modele_externe) {
      log(`utilisateur ${userId.slice(0, 8)} : notation ignorée, consentement manquant`);
      continue;
    }

    const prompt = buildTaskPrompt("analyse-offre");
    const profileJson = JSON.stringify(profileForScoring(parsed.data));
    const prefsJson = JSON.stringify(account?.prefs ?? {});

    for (const job of userJobs) {
      try {
        const offerText = [job.title, job.employer, job.location, job.raw_text].filter(Boolean).join("\n");
        const raw = await generateJson(analysisOutputSchema, {
          system: prompt.text,
          user: `<profil_maitre>\n${profileJson}\n</profil_maitre>\n<preferences_recherche>\n${prefsJson}\n</preferences_recherche>\n<offre>\n${offerText}\n</offre>`,
        });
        const result = finalizeAnalysis(raw, parsed.data, today);

        const { error: insertError } = await db.from("job_matches").insert({
          user_id: userId,
          job_id: job.id,
          score: result.score,
          rationale: {
            justification: result.justification,
            exigences: result.exigences,
            statut: result.statut,
            plafond: result.plafond,
            avertissements: result.avertissements,
            offre: result.offre,
          },
          gaps: result.lacunes,
          profile_version: row.version,
          prompt_versions: prompt.versions,
        });
        if (insertError) throw new Error(insertError.message);

        // Complète la fiche de l'offre avec ce que l'analyse a extrait, sans écraser l'existant.
        const patch: Record<string, string> = {};
        if (!job.employer && result.offre.employeur) patch.employer = result.offre.employeur;
        if (!job.location && result.offre.lieu) patch.location = result.offre.lieu;
        if (!job.deadline && /^\d{4}-\d{2}-\d{2}$/.test(result.offre.date_limite)) patch.deadline = result.offre.date_limite;
        if (Object.keys(patch).length > 0) await db.from("jobs").update(patch).eq("id", job.id);

        scored++;
        log(`offre ${job.id.slice(0, 8)} : score ${result.score} (${result.statut})`);
      } catch (e) {
        log(`offre ${job.id.slice(0, 8)} : notation impossible (${e instanceof Error ? e.message : "erreur"})`);
        // Panne du service : on s'arrête pour cet utilisateur, la reprise se fait au prochain passage.
        if (e instanceof LlmError) break;
      }
    }
  }
  return scored;
}
