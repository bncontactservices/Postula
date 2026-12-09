"use server";

import { settingsInput } from "@postula/core";
import { revalidatePath } from "next/cache";
import { requireUser } from "@/lib/supabase/server";

export type SettingsState = { error?: string; saved?: boolean };

export async function saveSettings(_prev: SettingsState, formData: FormData): Promise<SettingsState> {
  const parsed = settingsInput.safeParse({
    autonomy_level: formData.get("autonomy_level"),
    locale: formData.get("locale"),
  });
  if (!parsed.success) return { error: "Valeur invalide." };

  const { supabase, userId } = await requireUser();
  const { error } = await supabase.from("profiles").update(parsed.data).eq("user_id", userId);
  if (error) return { error: "Enregistrement impossible. Réessayez." };

  // Journal : type d'événement et valeurs de réglage, aucune donnée personnelle.
  await supabase.from("audit_log").insert({
    user_id: userId,
    event: "reglages_modifies",
    payload: { autonomy_level: parsed.data.autonomy_level, locale: parsed.data.locale },
  });

  revalidatePath("/", "layout");
  return { saved: true };
}
