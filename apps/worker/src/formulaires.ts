import {
  IDENTITY_TOKENS,
  LlmError,
  buildFormPlan,
  formPlanSchema,
  generateJson,
  identityValues,
  llmConfigured,
  masterProfileDataSchema,
  pageBlockers,
  profileForModel,
  type PlannedField,
} from "@postula/core";
import { buildTaskPrompt } from "@postula/core/prompts";
import { db, log } from "./db";
import { FormBrowser, PageBlockedError, browserExecutable, type FillFile } from "./forms/browser";

const MAX_PER_TICK = Number(process.env.MAX_FORMS_PER_TICK ?? 2);
const STALE_MINUTES = 15;
const BUCKET = "documents";

class UserFacingError extends Error {}

export function formsConfigured(): boolean {
  return llmConfigured() && browserExecutable() !== null;
}

type Run = { id: string; user_id: string; application_id: string; url: string };

async function finish(id: string, patch: Record<string, unknown>) {
  await db.from("form_runs").update(patch).eq("id", id);
}

async function processOne(run: Run) {
  const [{ data: app }, { data: profileRow }, { data: account }, { data: answers }, { data: docs }] = await Promise.all([
    db.from("applications").select("status, generation_state").eq("id", run.application_id).single(),
    db
      .from("master_profiles")
      .select("data")
      .eq("user_id", run.user_id)
      .not("validated_at", "is", null)
      .order("version", { ascending: false })
      .limit(1)
      .maybeSingle(),
    db.from("profiles").select("consents, autonomy_level").eq("user_id", run.user_id).single(),
    // Seules les réponses validées et non sensibles peuvent servir.
    db
      .from("answers")
      .select("id, question_key, value")
      .eq("user_id", run.user_id)
      .eq("sensitive", false)
      .not("validated_at", "is", null),
    db.from("documents").select("kind, storage_path").eq("application_id", run.application_id).eq("format", "pdf").in("kind", ["cv", "lettre"]),
  ]);

  if (account?.autonomy_level !== 3) throw new UserFacingError("Le niveau d'autonomie 3 n'est plus activé dans les réglages.");
  if (app?.status !== "prete" || app.generation_state !== "terminee") {
    throw new UserFacingError("Les documents ne sont plus validés : validez-les de nouveau.");
  }
  const profile = masterProfileDataSchema.safeParse(profileRow?.data);
  if (!profile.success) throw new UserFacingError("Validez d'abord votre profil maître.");
  if (!(account?.consents as Record<string, unknown> | null)?.modele_externe) {
    throw new UserFacingError("Autorisez l'usage d'un modèle externe dans les réglages.");
  }

  const files: FillFile[] = [];
  const labels = { cv: "CV", lettre: "Lettre de motivation" } as const;
  const name = profile.data.identite.nom.replace(/[\\/:*?"<>|\r\n\0]+/g, " ").trim() || "Candidat";
  for (const kind of ["cv", "lettre"] as const) {
    const doc = docs?.find((d) => d.kind === kind);
    if (!doc) continue;
    const { data } = await db.storage.from(BUCKET).download(doc.storage_path);
    if (data) files.push({ kind, name: `${labels[kind]} - ${name}.pdf`, bytes: new Uint8Array(await data.arrayBuffer()) });
  }

  const browser = await FormBrowser.open();
  try {
    try {
      await browser.goto(run.url);
    } catch (e) {
      if (e instanceof PageBlockedError) throw new UserFacingError(e.message);
      throw e;
    }
    const snapshot = await browser.snapshot();
    const page = { url: snapshot.url, title: snapshot.title };
    const steps = [{ at: new Date().toISOString(), event: `${snapshot.fields.length} champ(s) détecté(s)` }];

    const store = async (shot: Buffer) => {
      const path = `${run.user_id}/${run.application_id}/apercu-${run.id}.png`;
      const { error } = await db.storage.from(BUCKET).upload(path, shot, { contentType: "image/png", upsert: true });
      return error ? null : path;
    };

    const blocker = pageBlockers(snapshot);
    if (blocker || snapshot.fields.length === 0) {
      const message = blocker ?? "Aucun champ de formulaire trouvé sur cette page (formulaire en plusieurs étapes ou chargé après connexion ?).";
      await finish(run.id, {
        state: "main_a_lutilisateur",
        error: message,
        plan: { page, fields: [], warnings: [message] },
        preview_path: await store(await browser.screenshot()),
        steps,
      });
      log(`formulaire ${run.id.slice(0, 8)} : main rendue à l'utilisateur (${message})`);
      return;
    }

    // Le modèle ne voit pas les coordonnées : il désigne des jetons que le code remplace.
    const identity = identityValues(profile.data.identite);
    const tokens = IDENTITY_TOKENS.filter((t) => identity[t]);
    const prompt = buildTaskPrompt("formulaire");
    const user = [
      `<page>\n${JSON.stringify({ titre: snapshot.title, champs: snapshot.fields })}\n</page>`,
      `<jetons>\n${JSON.stringify(tokens)}\n</jetons>`,
      `<profil_maitre>\n${JSON.stringify(profileForModel(profile.data))}\n</profil_maitre>`,
      `<reponses_validees>\n${JSON.stringify(answers ?? [])}\n</reponses_validees>`,
      `<fichiers_disponibles>\n${JSON.stringify(files.map((f) => ({ id: f.kind, type: labels[f.kind] })))}\n</fichiers_disponibles>`,
    ].join("\n");
    const raw = await generateJson(formPlanSchema, { system: prompt.text, user });

    const planned = buildFormPlan(raw, snapshot.fields, {
      profile: profile.data,
      answers: answers ?? [],
      files: { cv: files.some((f) => f.kind === "cv"), lettre: files.some((f) => f.kind === "lettre") },
    });
    const warnings = [...planned.warnings];
    if (snapshot.truncated) warnings.push("La page compte beaucoup de champs : seuls les premiers ont été traités.");
    if (browser.blocked.posts > 0) warnings.push("Des envois automatiques de la page ont été bloqués par précaution : aucune donnée n'a quitté le navigateur.");

    let finalFields: PlannedField[] = planned.fields;
    let state: "pret_pour_apercu" | "main_a_lutilisateur" = "pret_pour_apercu";
    if (raw.etat === "main_a_lutilisateur") {
      state = "main_a_lutilisateur";
      warnings.push("L'agent a jugé que la page demande une action de votre part avant de continuer.");
    } else {
      finalFields = await browser.fill(planned.fields, files);
    }
    steps.push({ at: new Date().toISOString(), event: state === "pret_pour_apercu" ? "champs remplis, arrêt avant l'envoi" : "remise à l'utilisateur" });

    const filled = finalFields.filter((f) => f.action === "remplir").length;
    const attached = finalFields.filter((f) => f.action === "joindre").length;
    const asked = finalFields.filter((f) => f.action === "demander").length;
    await finish(run.id, {
      state,
      error: null,
      plan: { page, fields: finalFields, warnings, prompts: prompt.versions },
      preview_path: await store(await browser.screenshot()),
      steps,
    });
    // Le journal ne garde que des comptes : jamais de valeur saisie.
    await db.from("audit_log").insert({
      user_id: run.user_id,
      event: "formulaire_prepare",
      payload: { run_id: run.id, application_id: run.application_id, remplis: filled, joints: attached, a_renseigner: asked, etat: state },
    });
    log(`formulaire ${run.id.slice(0, 8)} : ${filled} rempli(s), ${attached} joint(s), ${asked} à renseigner`);
  } finally {
    await browser.close();
  }
}

/** Prépare les formulaires demandés : remplissage jusqu'à l'aperçu, jamais d'envoi. */
export async function runFormAgents(now = new Date()): Promise<number> {
  if (!formsConfigured()) return 0;

  const stale = new Date(now.getTime() - STALE_MINUTES * 60_000).toISOString();
  await db.from("form_runs").update({ state: "en_attente" }).eq("state", "en_cours").lt("started_at", stale);

  const { data: pending, error } = await db
    .from("form_runs")
    .select("id, user_id, application_id, url")
    .eq("state", "en_attente")
    .order("created_at", { ascending: true })
    .limit(MAX_PER_TICK);
  if (error) throw new Error(`Lecture des passages de formulaire impossible : ${error.message}`);

  let done = 0;
  for (const run of (pending ?? []) as Run[]) {
    const { data: claimed } = await db
      .from("form_runs")
      .update({ state: "en_cours", started_at: now.toISOString() })
      .eq("id", run.id)
      .eq("state", "en_attente")
      .select("id");
    if (!claimed?.length) continue;
    try {
      await processOne(run);
      done++;
    } catch (e) {
      const known = e instanceof UserFacingError || e instanceof LlmError;
      log(`formulaire ${run.id.slice(0, 8)} : ${known ? e.message : e instanceof Error ? e.stack : e}`);
      await finish(run.id, {
        state: "echec",
        error: known ? e.message : "Erreur interne : réessayez dans un moment.",
      });
    }
  }
  return done;
}
