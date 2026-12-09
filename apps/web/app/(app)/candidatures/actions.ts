"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { requireUser } from "@/lib/supabase/server";

const idSchema = z.uuid();

function refresh(id: string) {
  revalidatePath("/candidatures");
  revalidatePath(`/candidatures/${id}`);
  revalidatePath("/offres");
}

/** L'utilisateur valide les documents après relecture : seule la validation humaine les rend prêts. */
export async function validateApplication(formData: FormData) {
  const id = idSchema.safeParse(formData.get("id"));
  if (!id.success) return;
  const { supabase } = await requireUser();
  await supabase
    .from("applications")
    .update({ status: "prete" })
    .eq("id", id.data)
    .eq("generation_state", "terminee")
    .in("status", ["a_relire", "brouillon"]);
  refresh(id.data);
}

export async function abandonApplication(formData: FormData) {
  const id = idSchema.safeParse(formData.get("id"));
  if (!id.success) return;
  const { supabase } = await requireUser();
  await supabase.from("applications").update({ status: "abandonnee" }).eq("id", id.data);
  refresh(id.data);
}

export async function regenerateApplication(formData: FormData) {
  const id = idSchema.safeParse(formData.get("id"));
  if (!id.success) return;
  const { supabase } = await requireUser();
  await supabase.rpc("request_regeneration", { p_application: id.data });
  refresh(id.data);
}
