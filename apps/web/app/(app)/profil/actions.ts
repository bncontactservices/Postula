"use server";

import {
  masterProfileDataSchema,
  normalizeIds,
  profileFromExtraction,
  validationProblems,
  type MasterProfileData,
} from "@postula/core";
import { createHash } from "node:crypto";
import { revalidatePath } from "next/cache";
import { CvError, MAX_CV_BYTES, detectFormat, extractCvText } from "@/lib/cv/text";
import { extractProfile, extractionConfigured } from "@/lib/cv/extract";
import { requireUser } from "@/lib/supabase/server";

export type ProfileState = { error?: string; info?: string; problems?: string[] };

type Db = Awaited<ReturnType<typeof requireUser>>["supabase"];

/** Enregistre le profil : met à jour la version en cours si elle n'est pas validée, sinon crée la suivante. */
async function storeProfile(db: Db, userId: string, data: MasterProfileData): Promise<number | null> {
  const { data: latest } = await db
    .from("master_profiles")
    .select("id, version, validated_at")
    .order("version", { ascending: false })
    .limit(1)
    .maybeSingle();

  if (latest && !latest.validated_at) {
    const { error } = await db.from("master_profiles").update({ data }).eq("id", latest.id);
    return error ? null : latest.version;
  }
  const version = (latest?.version ?? 0) + 1;
  const { error } = await db.from("master_profiles").insert({ user_id: userId, version, data });
  return error ? null : version;
}

export async function importCv(_prev: ProfileState, formData: FormData): Promise<ProfileState> {
  const file = formData.get("cv");
  if (!(file instanceof File) || file.size === 0) return { error: "Choisissez un fichier PDF ou Word." };
  if (file.size > MAX_CV_BYTES) return { error: "Fichier trop lourd (5 Mo maximum)." };
  if (formData.get("consent") !== "on") {
    return { error: "Acceptez l'envoi du texte de votre CV au service d'extraction pour continuer." };
  }
  if (!extractionConfigured()) {
    return { error: "L'extraction automatique n'est pas encore activée. Saisissez votre profil à la main ci-dessous." };
  }

  const bytes = new Uint8Array(await file.arrayBuffer());
  const format = detectFormat(bytes);
  if (!format) return { error: "Format non pris en charge : envoyez un PDF ou un fichier Word (.docx)." };

  const { supabase, userId } = await requireUser();
  try {
    const text = await extractCvText(bytes, format);

    // Consentement explicite, séparé et révocable pour le fournisseur de modèle externe.
    const { data: profile } = await supabase.from("profiles").select("consents").single();
    const consents = { ...(profile?.consents as Record<string, unknown> | null), modele_externe: { accorde_le: new Date().toISOString() } };
    await supabase.from("profiles").update({ consents }).eq("user_id", userId);

    const extracted = await extractProfile(text);
    const data = normalizeIds(profileFromExtraction(extracted));

    // Le fichier d'origine est gardé dans le dossier privé de l'utilisateur.
    const path = `${userId}/cv-source/${crypto.randomUUID()}.${format}`;
    const upload = await supabase.storage.from("documents").upload(path, bytes, {
      contentType: format === "pdf" ? "application/pdf" : "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    });
    if (!upload.error) {
      await supabase.from("documents").insert({
        user_id: userId,
        kind: "cv",
        format,
        storage_path: path,
        sha256: createHash("sha256").update(bytes).digest("hex"),
      });
    }

    const version = await storeProfile(supabase, userId, data);
    if (version === null) return { error: "Enregistrement du profil impossible. Réessayez." };
    await supabase.from("audit_log").insert({ user_id: userId, event: "profil_importe", payload: { version } });

    revalidatePath("/profil");
    return { info: `CV importé. Relisez chaque rubrique : ${data.douteux.length} point(s) sont signalés.` };
  } catch (e) {
    if (e instanceof CvError) return { error: e.message };
    return { error: "L'import a échoué. Réessayez ou saisissez votre profil à la main." };
  }
}

export async function saveProfile(_prev: ProfileState, formData: FormData): Promise<ProfileState> {
  const action = formData.get("intent") === "valider" ? "valider" : "enregistrer";
  let parsed;
  try {
    parsed = masterProfileDataSchema.safeParse(JSON.parse(String(formData.get("profile") ?? "")));
  } catch {
    return { error: "Données illisibles." };
  }
  if (!parsed.success) return { error: "Un champ est invalide ou trop long : vérifiez la saisie." };
  const data = normalizeIds(parsed.data);

  if (action === "valider") {
    const problems = validationProblems(data);
    if (problems.length > 0) return { error: "Le profil n'est pas encore validable.", problems };
  }

  const { supabase, userId } = await requireUser();
  const version = await storeProfile(supabase, userId, data);
  if (version === null) return { error: "Enregistrement impossible. Réessayez." };

  if (action === "valider") {
    const { error } = await supabase
      .from("master_profiles")
      .update({ validated_at: new Date().toISOString() })
      .eq("version", version);
    if (error) return { error: "Validation impossible. Réessayez." };
    await supabase.from("audit_log").insert({ user_id: userId, event: "profil_valide", payload: { version } });
  }

  revalidatePath("/profil");
  revalidatePath("/tableau-de-bord");
  return { info: action === "valider" ? `Profil validé (version ${version}).` : "Brouillon enregistré." };
}
