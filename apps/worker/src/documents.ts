import { createHash } from "node:crypto";
import {
  LlmError,
  finalizeDocuments,
  generateJson,
  generationOutputSchema,
  llmConfigured,
  masterProfileDataSchema,
  profileForModel,
  type DocumentContent,
} from "@postula/core";
import { buildTaskPrompt } from "@postula/core/prompts";
import { z } from "zod";
import { db, log } from "./db";
import { renderCvDocx, renderLetterDocx } from "./render/docx";
import { LayoutError } from "./render/format";
import { renderCvPdf, renderLetterPdf } from "./render/pdf";

const MAX_PER_TICK = Number(process.env.MAX_GENERATIONS_PER_TICK ?? 5);
const STALE_MINUTES = 15;
const BUCKET = "documents";

const MODEL_DESCRIPTION = `<modele_cv>titre, résumé de 3 lignes, expériences (id + 5 missions au plus), compétences, formations, langues, certifications : une page A4.</modele_cv>
<modele_lettre>objet, quatre paragraphes au plus, une page A4. Le code ajoute coordonnées, date, formule d'appel et signature.</modele_lettre>`;

const analysisSchema = z.object({
  offre: z.record(z.string(), z.unknown()).default({}),
  exigences: z
    .array(z.object({ texte: z.string(), niveau: z.string(), couverture: z.string() }).passthrough())
    .default([]),
});

class UserFacingError extends Error {}

async function fail(id: string, message: string) {
  await db.from("applications").update({ generation_state: "echec", generation_error: message.slice(0, 600) }).eq("id", id);
}

type Application = { id: string; user_id: string; job_id: string };

async function generateOne(app: Application, today: string) {
  const [{ data: job }, { data: match }, { data: profileRow }, { data: account }] = await Promise.all([
    db.from("jobs").select("title, employer, raw_text").eq("id", app.job_id).single(),
    db.from("job_matches").select("rationale, gaps").eq("job_id", app.job_id).maybeSingle(),
    db
      .from("master_profiles")
      .select("version, data")
      .eq("user_id", app.user_id)
      .not("validated_at", "is", null)
      .order("version", { ascending: false })
      .limit(1)
      .maybeSingle(),
    db.from("profiles").select("consents").eq("user_id", app.user_id).single(),
  ]);

  const profile = masterProfileDataSchema.safeParse(profileRow?.data);
  if (!profileRow || !profile.success) throw new UserFacingError("Validez d'abord votre profil maître, puis relancez la génération.");
  if (!(account?.consents as Record<string, unknown> | null)?.modele_externe) {
    throw new UserFacingError("Autorisez l'usage d'un modèle externe dans les réglages, puis relancez la génération.");
  }
  if (!job) throw new UserFacingError("Offre introuvable.");

  const gapList = z.array(z.string()).safeParse(match?.gaps);
  const lacunes = gapList.success ? gapList.data : [];
  const analysis = analysisSchema.safeParse(match?.rationale);
  const rationale = match?.rationale as { offre?: { employeur?: string } } | null;
  const employer = job.employer || rationale?.offre?.employeur || "";

  const prompt = buildTaskPrompt("generation-documents");
  const baseUser = [
    `<analyse>\n${JSON.stringify({ ...(analysis.success ? analysis.data : {}), lacunes })}\n</analyse>`,
    `<profil_maitre>\n${JSON.stringify(profileForModel(profile.data))}\n</profil_maitre>`,
    `<offre>\n${[job.title, job.employer, job.raw_text].filter(Boolean).join("\n")}\n</offre>`,
    MODEL_DESCRIPTION,
  ].join("\n");

  // Deux essais au plus : le second reçoit la liste exacte des problèmes à corriger.
  let feedback = "";
  let result: { content: DocumentContent; files: Record<string, Uint8Array | Buffer>; dropped: number } | null = null;
  let lastProblems: string[] = [];
  for (let attempt = 0; attempt < 2 && !result; attempt++) {
    const raw = await generateJson(generationOutputSchema, {
      system: prompt.text,
      user: feedback ? `${baseUser}\n<problemes_a_corriger>\n${feedback}\n</problemes_a_corriger>` : baseUser,
    });
    const checked = finalizeDocuments(raw, profile.data, { employer, jobTitle: job.title ?? "", lacunes, today });
    if (!checked.content) {
      lastProblems = checked.problems;
      feedback = checked.problems.map((p) => `- ${p}`).join("\n");
      continue;
    }
    try {
      const cvPdf = await renderCvPdf(checked.content.cv);
      const content: DocumentContent = { ...checked.content, cv: cvPdf.cv };
      if (cvPdf.dropped > 0) {
        content.avertissements = [
          ...content.avertissements,
          `${cvPdf.dropped} mission(s) retirée(s) du CV pour qu'il tienne sur une page (les moins liées à l'offre).`,
        ];
      }
      const letterPdf = await renderLetterPdf(content.lettre);
      result = {
        content,
        dropped: cvPdf.dropped,
        files: {
          "cv.pdf": cvPdf.bytes,
          "cv.docx": await renderCvDocx(content.cv),
          "lettre.pdf": letterPdf.bytes,
          "lettre.docx": await renderLetterDocx(content.lettre),
        },
      };
    } catch (e) {
      if (!(e instanceof LayoutError)) throw e;
      lastProblems = [e.message];
      feedback = `- ${e.message}`;
    }
  }
  if (!result) {
    throw new UserFacingError(
      `Génération refusée par les contrôles anti-invention : ${lastProblems.slice(0, 3).join(" ")}`.trim(),
    );
  }

  // Fichiers dans le stockage, sous <user_id>/<candidature>/ (règle d'accès par dossier).
  const types: Record<string, string> = {
    pdf: "application/pdf",
    docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  };
  const rows: { user_id: string; application_id: string; kind: string; format: string; storage_path: string; sha256: string }[] = [];
  for (const [name, bytes] of Object.entries(result.files)) {
    const [kind, format] = name.split(".") as [string, string];
    const path = `${app.user_id}/${app.id}/${name}`;
    const { error } = await db.storage.from(BUCKET).upload(path, bytes, { contentType: types[format], upsert: true });
    if (error) throw new Error(`Envoi de ${name} impossible : ${error.message}`);
    rows.push({
      user_id: app.user_id,
      application_id: app.id,
      kind,
      format,
      storage_path: path,
      sha256: createHash("sha256").update(bytes).digest("hex"),
    });
  }
  await db.from("documents").delete().eq("application_id", app.id).in("kind", ["cv", "lettre"]);
  const { error: docError } = await db.from("documents").insert(rows);
  if (docError) throw new Error(docError.message);

  await db
    .from("applications")
    .update({
      content: result.content,
      generation_state: "terminee",
      generation_error: null,
      profile_version: profileRow.version,
      prompt_versions: prompt.versions,
    })
    .eq("id", app.id);
  // Les documents ont changé : la candidature repasse à relire, la validation reste à l'utilisateur.
  await db.from("applications").update({ status: "a_relire" }).eq("id", app.id).in("status", ["brouillon", "prete"]);
  await db.from("audit_log").insert({
    user_id: app.user_id,
    event: "documents_generes",
    payload: { application_id: app.id, profile_version: profileRow.version, prompts: prompt.versions },
  });
  log(`candidature ${app.id.slice(0, 8)} : documents générés${result.dropped ? ` (${result.dropped} mission(s) retirée(s))` : ""}`);
}

/** Génère les documents des candidatures en attente. */
export async function generateDocuments(now = new Date()): Promise<number> {
  if (!llmConfigured()) return 0;
  const today = now.toISOString().slice(0, 10);

  // Une génération interrompue (worker arrêté) n'est pas perdue : elle est reprise.
  const stale = new Date(now.getTime() - STALE_MINUTES * 60_000).toISOString();
  await db
    .from("applications")
    .update({ generation_state: "en_attente" })
    .eq("generation_state", "en_cours")
    .lt("generation_started_at", stale);

  const { data: pending, error } = await db
    .from("applications")
    .select("id, user_id, job_id")
    .eq("generation_state", "en_attente")
    .order("created_at", { ascending: true })
    .limit(MAX_PER_TICK);
  if (error) throw new Error(`Lecture des candidatures impossible : ${error.message}`);

  let done = 0;
  for (const app of pending ?? []) {
    // Réservation : une seule instance du worker traite une candidature.
    const { data: claimed } = await db
      .from("applications")
      .update({ generation_state: "en_cours", generation_started_at: now.toISOString() })
      .eq("id", app.id)
      .eq("generation_state", "en_attente")
      .select("id");
    if (!claimed?.length) continue;

    try {
      await generateOne(app, today);
      done++;
    } catch (e) {
      const message =
        e instanceof UserFacingError || e instanceof LlmError ? e.message : "Erreur interne : réessayez dans un moment.";
      if (!(e instanceof UserFacingError || e instanceof LlmError)) log(`candidature ${app.id.slice(0, 8)} : ${e instanceof Error ? e.stack : e}`);
      else log(`candidature ${app.id.slice(0, 8)} : ${message}`);
      await fail(app.id, message);
    }
  }
  return done;
}
