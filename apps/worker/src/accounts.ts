import { TokenCryptoError, decryptToken } from "@postula/core/crypto";
import { db, log } from "./db";

// Suppression de compte (droit à l'effacement) et conservation limitée.
// L'utilisateur demande la suppression dans l'application ; 24 h plus tard (annulable), le
// worker révoque l'accès Gmail, efface tous les fichiers du compte, puis supprime le compte :
// les lignes partent en cascade et le journal ne garde qu'un horodatage. Les pièces comptables
// de paiement sont conservées, détachées du compte (voir migration S6).

const DELAY_HOURS = Number(process.env.ACCOUNT_DELETION_DELAY_HOURS ?? 24);
const PREVIEW_DAYS = Number(process.env.PREVIEW_RETENTION_DAYS ?? 30);
const BUCKETS = ["documents", "identite"] as const;

/** Tous les fichiers sous un dossier du stockage (le stockage ne liste qu'un niveau à la fois). */
async function listFiles(bucket: string, root: string): Promise<string[]> {
  const files: string[] = [];
  const folders = [root];
  while (folders.length > 0) {
    const folder = folders.pop()!;
    for (let offset = 0; ; offset += 100) {
      const { data, error } = await db.storage.from(bucket).list(folder, { limit: 100, offset });
      if (error) throw new Error(`Lecture du stockage impossible : ${error.message}`);
      if (!data || data.length === 0) break;
      for (const entry of data) {
        // Un dossier n'a pas d'identifiant d'objet.
        (entry.id ? files : folders).push(`${folder}/${entry.name}`);
      }
      if (data.length < 100) break;
    }
  }
  return files;
}

async function removeFiles(bucket: string, paths: string[]) {
  for (let i = 0; i < paths.length; i += 100) {
    const { error } = await db.storage.from(bucket).remove(paths.slice(i, i + 100));
    if (error) throw new Error(`Suppression de fichiers impossible : ${error.message}`);
  }
}

async function revokeGoogle(userId: string) {
  const { data } = await db.from("google_connections").select("refresh_token_enc").eq("user_id", userId).maybeSingle();
  if (!data || !process.env.TOKEN_ENCRYPTION_KEY) return;
  try {
    const token = decryptToken(data.refresh_token_enc, process.env.TOKEN_ENCRYPTION_KEY);
    await fetch(process.env.GOOGLE_REVOKE_URL ?? "https://oauth2.googleapis.com/revoke", {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ token }),
      signal: AbortSignal.timeout(10_000),
    });
  } catch (e) {
    // Un jeton illisible ou une révocation qui échoue ne bloque pas l'effacement : la copie de Postula est supprimée.
    log(`compte ${userId.slice(0, 8)} : révocation Google non confirmée (${e instanceof TokenCryptoError ? "jeton illisible" : "réseau"})`);
  }
}

async function deleteAccount(userId: string) {
  await revokeGoogle(userId);
  for (const bucket of BUCKETS) {
    await removeFiles(bucket, await listFiles(bucket, userId));
  }
  const { error } = await db.auth.admin.deleteUser(userId);
  if (error) throw new Error(`Suppression du compte impossible : ${error.message}`);
  log(`compte ${userId.slice(0, 8)} : supprimé (fichiers, données, accès Gmail)`);
}

/** Supprime les comptes dont la demande a dépassé le délai d'annulation. */
export async function processAccountDeletions(now = new Date()): Promise<number> {
  const cutoff = new Date(now.getTime() - DELAY_HOURS * 3_600_000).toISOString();
  const { data, error } = await db.from("profiles").select("user_id").lte("deletion_requested_at", cutoff).limit(10);
  if (error) throw new Error(`Lecture des suppressions impossible : ${error.message}`);
  let done = 0;
  for (const { user_id } of data ?? []) {
    try {
      await deleteAccount(user_id);
      done++;
    } catch (e) {
      // Reprise au prochain passage : rien n'est perdu à moitié, les fichiers déjà effacés ne reviennent pas.
      log(`compte ${user_id.slice(0, 8)} : suppression à reprendre (${e instanceof Error ? e.message : e})`);
    }
  }
  return done;
}

/** Conservation limitée : les captures de formulaires remplis n'ont pas vocation à rester. */
export async function purgeOldPreviews(now = new Date()): Promise<number> {
  const cutoff = new Date(now.getTime() - PREVIEW_DAYS * 86_400_000).toISOString();
  const { data } = await db
    .from("form_runs")
    .select("id, preview_path")
    .not("preview_path", "is", null)
    .lt("created_at", cutoff)
    .limit(100);
  let n = 0;
  for (const run of data ?? []) {
    try {
      await removeFiles("documents", [run.preview_path as string]);
      await db.from("form_runs").update({ preview_path: null }).eq("id", run.id);
      n++;
    } catch (e) {
      log(`capture ${run.id.slice(0, 8)} : purge à reprendre (${e instanceof Error ? e.message : e})`);
    }
  }
  return n;
}
