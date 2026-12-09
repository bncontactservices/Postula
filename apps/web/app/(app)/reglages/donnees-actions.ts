"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { requireUser } from "@/lib/supabase/server";

/** Accorde ou retire l'usage d'un modèle externe : sans lui, l'agent n'analyse ni ne rédige rien. */
export async function setModelConsent(formData: FormData) {
  const grant = formData.get("grant") === "oui";
  const { supabase, userId } = await requireUser();
  const { data: profile } = await supabase.from("profiles").select("consents").single();
  const consents = { ...((profile?.consents as Record<string, unknown> | null) ?? {}) };
  if (grant) consents.modele_externe = { accorde_le: new Date().toISOString() };
  else delete consents.modele_externe;
  await supabase.from("profiles").update({ consents }).eq("user_id", userId);
  await supabase.rpc("log_event", { p_event: "consentement_modifie", p_payload: { consentement: "modele_externe", accorde: grant } });
  revalidatePath("/reglages");
}

/** Demande de suppression : confirmée par saisie, différée de 24 h et annulable. */
export async function requestDeletion(formData: FormData) {
  if (String(formData.get("confirmation") ?? "").trim() !== "SUPPRIMER") redirect("/reglages?suppression=confirmation");
  const { supabase } = await requireUser();
  await supabase.rpc("request_account_deletion");
  revalidatePath("/reglages");
  redirect("/reglages");
}

export async function cancelDeletion() {
  const { supabase } = await requireUser();
  await supabase.rpc("cancel_account_deletion");
  revalidatePath("/reglages");
}
