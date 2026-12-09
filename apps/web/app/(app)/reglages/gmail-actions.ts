"use server";

import { revalidatePath } from "next/cache";
import { requireUser } from "@/lib/supabase/server";

export async function disconnectGmail() {
  const { supabase, userId } = await requireUser();
  await supabase.from("google_connections").delete().eq("user_id", userId);
  await supabase.rpc("log_event", { p_event: "gmail_deconnecte" });
  revalidatePath("/reglages");
}
