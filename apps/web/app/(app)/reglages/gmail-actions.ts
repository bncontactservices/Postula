"use server";

import { revalidatePath } from "next/cache";
import { requireUser } from "@/lib/supabase/server";

export async function disconnectGmail() {
  const { supabase, userId } = await requireUser();
  await supabase.from("google_connections").delete().eq("user_id", userId);
  await supabase.from("audit_log").insert({ user_id: userId, event: "gmail_deconnecte", payload: {} });
  revalidatePath("/reglages");
}
