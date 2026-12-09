import { TokenCryptoError, decryptToken } from "@postula/core/crypto";
import { isValidEmail, type DocumentContent } from "@postula/core";
import { db, log } from "./db";
import { createDraft, refreshAccessToken, ReconnectError } from "./gmail/google";
import { buildMime, toGmailRaw } from "./gmail/mime";

const MAX_PER_TICK = Number(process.env.MAX_DRAFTS_PER_TICK ?? 5);
const STALE_MINUTES = 10;

class UserFacingError extends Error {}

const safeName = (value: string) => value.replace(/[\\/:*?"<>|\r\n\0]+/g, " ").replace(/\s+/g, " ").trim().slice(0, 80);

export function draftsConfigured(env: Record<string, string | undefined> = process.env): boolean {
  return Boolean(env.TOKEN_ENCRYPTION_KEY && env.GOOGLE_CLIENT_ID && env.GOOGLE_CLIENT_SECRET);
}

async function fail(id: string, message: string) {
  await db.from("applications").update({ draft_state: "echec", draft_error: message.slice(0, 400) }).eq("id", id);
}

type Row = {
  id: string;
  user_id: string;
  status: string;
  email_to: string | null;
  email_subject: string | null;
  email_body: string | null;
  content: DocumentContent | null;
};

async function createOne(app: Row) {
  // Le brouillon n'est créé que pour des documents que l'utilisateur a validés.
  if (app.status !== "prete" || !app.content) throw new UserFacingError("Les documents ne sont plus validés : validez-les de nouveau.");
  const { email_to: to, email_subject: subject, email_body: body } = app;
  if (!to || !isValidEmail(to) || !subject || !body) throw new UserFacingError("Destinataire, objet ou message invalide.");

  const { data: connection } = await db
    .from("google_connections")
    .select("refresh_token_enc")
    .eq("user_id", app.user_id)
    .maybeSingle();
  if (!connection) throw new UserFacingError("Gmail n'est pas connecté : connectez-le dans les réglages.");

  const { data: docs } = await db
    .from("documents")
    .select("kind, storage_path")
    .eq("application_id", app.id)
    .eq("format", "pdf")
    .in("kind", ["cv", "lettre"]);
  const name = safeName(app.content.cv.identite.nom) || "Candidat";
  const attachments = [];
  for (const [kind, label] of [["cv", "CV"], ["lettre", "Lettre de motivation"]] as const) {
    const doc = docs?.find((d) => d.kind === kind);
    if (!doc) throw new UserFacingError("Documents introuvables : régénérez la candidature.");
    const { data, error } = await db.storage.from("documents").download(doc.storage_path);
    if (error || !data) throw new Error(`Lecture de ${label} impossible : ${error?.message}`);
    attachments.push({ filename: `${label} - ${name}.pdf`, contentType: "application/pdf", data: new Uint8Array(await data.arrayBuffer()) });
  }

  try {
    const refresh = decryptToken(connection.refresh_token_enc, process.env.TOKEN_ENCRYPTION_KEY);
    const accessToken = await refreshAccessToken(refresh);
    const draft = await createDraft(accessToken, toGmailRaw(buildMime({ to, subject, body, attachments })));
    await db
      .from("applications")
      .update({ draft_state: "creee", gmail_draft_id: draft.id, draft_error: null })
      .eq("id", app.id);
    await db.from("audit_log").insert({
      user_id: app.user_id,
      event: "brouillon_gmail_cree",
      payload: { application_id: app.id },
    });
    log(`candidature ${app.id.slice(0, 8)} : brouillon Gmail créé`);
  } catch (e) {
    if (e instanceof ReconnectError || e instanceof TokenCryptoError) {
      await db.from("google_connections").update({ last_error: e.message }).eq("user_id", app.user_id);
      throw new UserFacingError("Reconnectez Gmail dans les réglages, puis recommencez.");
    }
    throw e;
  }
}

/** Crée les brouillons Gmail demandés par les utilisateurs. */
export async function createDrafts(now = new Date()): Promise<number> {
  if (!draftsConfigured()) return 0;

  const stale = new Date(now.getTime() - STALE_MINUTES * 60_000).toISOString();
  await db.from("applications").update({ draft_state: "demande" }).eq("draft_state", "en_cours").lt("draft_started_at", stale);

  const { data: pending, error } = await db
    .from("applications")
    .select("id, user_id, status, email_to, email_subject, email_body, content")
    .eq("draft_state", "demande")
    .order("updated_at", { ascending: true })
    .limit(MAX_PER_TICK);
  if (error) throw new Error(`Lecture des demandes de brouillon impossible : ${error.message}`);

  let done = 0;
  for (const app of (pending ?? []) as Row[]) {
    const { data: claimed } = await db
      .from("applications")
      .update({ draft_state: "en_cours", draft_started_at: now.toISOString() })
      .eq("id", app.id)
      .eq("draft_state", "demande")
      .select("id");
    if (!claimed?.length) continue;
    try {
      await createOne(app);
      done++;
    } catch (e) {
      const known = e instanceof UserFacingError;
      log(`candidature ${app.id.slice(0, 8)} : ${known ? e.message : e instanceof Error ? e.stack : e}`);
      await fail(app.id, known ? e.message : "Erreur interne : réessayez dans un moment.");
    }
  }
  return done;
}
