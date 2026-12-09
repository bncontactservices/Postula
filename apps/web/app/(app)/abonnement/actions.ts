"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import { requireUser } from "@/lib/supabase/server";

const planSchema = z.enum(["standard", "complet", "unite"]);
const idSchema = z.uuid();

/** Crée la commande : le prix vient de la base, jamais du formulaire. Le worker crée ensuite le lien de paiement. */
export async function startPayment(formData: FormData) {
  const plan = planSchema.safeParse(formData.get("plan"));
  if (!plan.success) redirect("/abonnement?erreur=offre");
  const { supabase } = await requireUser();
  const { error } = await supabase.rpc("request_payment", { p_plan: plan.data });
  revalidatePath("/abonnement");
  if (error && !/déjà en cours/.test(error.message)) redirect("/abonnement?erreur=paiement");
  redirect("/abonnement");
}

export async function abandonPayment(formData: FormData) {
  const id = idSchema.safeParse(formData.get("id"));
  if (!id.success) return;
  const { supabase } = await requireUser();
  await supabase.rpc("abandon_payment", { p_order: id.data });
  revalidatePath("/abonnement");
}

/** Désabonnement en un clic : l'accès reste ouvert jusqu'à l'échéance, sans renouvellement. */
export async function cancelSubscription() {
  const { supabase } = await requireUser();
  await supabase.rpc("cancel_subscription");
  revalidatePath("/abonnement");
  revalidatePath("/tableau-de-bord");
}
