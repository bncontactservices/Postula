"use server";

import { JOB_MATCH_STATUSES, SourceUrlError, assertSourceUrl } from "@postula/core";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import { requireUser } from "@/lib/supabase/server";

export type SourceState = { error?: string; info?: string };

const MAX_SOURCES = 10;

// Seuls les types que le worker sait lire sont proposés : les alertes e-mail
// et les pages carrières arrivent avec les sprints suivants.
const addSchema = z.object({ type: z.enum(["rss", "api"]), url: z.string().max(2000) });

export async function addSource(_prev: SourceState, formData: FormData): Promise<SourceState> {
  const parsed = addSchema.safeParse({ type: formData.get("type"), url: formData.get("url") });
  if (!parsed.success) return { error: "Renseignez le type et l'adresse de la source." };

  let url: string;
  try {
    url = assertSourceUrl(parsed.data.url).toString();
  } catch (e) {
    return { error: e instanceof SourceUrlError ? e.message : "Adresse invalide." };
  }

  const { supabase, userId } = await requireUser();
  const { count } = await supabase.from("job_sources").select("id", { count: "exact", head: true });
  if ((count ?? 0) >= MAX_SOURCES) return { error: `Limite de ${MAX_SOURCES} sources atteinte.` };

  const { error } = await supabase.from("job_sources").insert({ user_id: userId, type: parsed.data.type, url });
  if (error) return { error: "Ajout impossible. Vérifiez l'adresse (https obligatoire)." };

  revalidatePath("/offres");
  return { info: "Source ajoutée : elle sera lue au prochain passage de l'agent." };
}

const idSchema = z.uuid();

export async function toggleSource(formData: FormData) {
  const id = idSchema.safeParse(formData.get("id"));
  if (!id.success) return;
  const { supabase } = await requireUser();
  await supabase.from("job_sources").update({ active: formData.get("active") === "true" }).eq("id", id.data);
  revalidatePath("/offres");
}

export async function deleteSource(formData: FormData) {
  const id = idSchema.safeParse(formData.get("id"));
  if (!id.success) return;
  const { supabase } = await requireUser();
  await supabase.from("job_sources").delete().eq("id", id.data);
  revalidatePath("/offres");
}

export async function setMatchStatus(formData: FormData) {
  const id = idSchema.safeParse(formData.get("id"));
  const status = z.enum(JOB_MATCH_STATUSES).safeParse(formData.get("status"));
  if (!id.success || !status.success) return;
  const { supabase, userId } = await requireUser();
  const { data: current } = await supabase.from("job_matches").select("job_id").eq("id", id.data).maybeSingle();
  // Retenir une offre crée la candidature (une par offre) ; le worker prépare les documents.
  // Le quota de l'offre est vérifié par la base : sans place, l'offre n'est pas marquée retenue.
  if (status.data === "retenue" && current) {
    const { error } = await supabase.from("applications").insert({ user_id: userId, job_id: current.job_id });
    if (error && error.code !== "23505") {
      if (/quota atteint/.test(error.message)) redirect("/abonnement?quota=1");
      return;
    }
  }
  await supabase.from("job_matches").update({ status: status.data }).eq("id", id.data);
  revalidatePath("/offres");
  revalidatePath("/candidatures");
}
