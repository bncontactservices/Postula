"use server";

import { isValidEmail } from "@postula/core";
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

export type DraftState = { error?: string };

const draftSchema = z.object({
  id: z.uuid(),
  to: z.string().trim().refine(isValidEmail, "Adresse du destinataire invalide."),
  subject: z.string().trim().min(1, "L'objet est vide.").max(300, "Objet trop long."),
  body: z.string().trim().min(1, "Le message est vide.").max(5000, "Message trop long."),
});

/** Demande de brouillon : le destinataire est confirmé par l'utilisateur, jamais pris tel quel dans l'offre. */
export async function requestDraft(_prev: DraftState, formData: FormData): Promise<DraftState> {
  const parsed = draftSchema.safeParse({
    id: formData.get("id"),
    to: formData.get("to"),
    subject: formData.get("subject"),
    body: formData.get("body"),
  });
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? "Formulaire invalide." };

  const { supabase } = await requireUser();
  const { error } = await supabase.rpc("request_gmail_draft", {
    p_application: parsed.data.id,
    p_to: parsed.data.to,
    p_subject: parsed.data.subject,
    p_body: parsed.data.body,
  });
  if (error) {
    if (/Gmail non connecté/.test(error.message)) return { error: "Connectez d'abord Gmail dans les réglages." };
    if (/non incluse/.test(error.message)) return { error: "Les brouillons Gmail font partie des offres payantes : voir Abonnement." };
    if (/non prête/.test(error.message)) return { error: "Validez les documents avant de créer le brouillon." };
    return { error: "Demande impossible. Vérifiez les champs et réessayez." };
  }
  refresh(parsed.data.id);
  return {};
}

// Suivi : transitions permises depuis l'interface (l'envoi lui-même se fait dans Gmail).
const TRANSITIONS = {
  envoyee: ["prete", "a_relire"],
  entretien: ["envoyee"],
  refusee: ["envoyee", "entretien"],
} as const;

export async function markApplication(formData: FormData) {
  const id = idSchema.safeParse(formData.get("id"));
  const to = z.enum(["envoyee", "entretien", "refusee"]).safeParse(formData.get("to"));
  if (!id.success || !to.success) return;
  const { supabase } = await requireUser();
  await supabase.from("applications").update({ status: to.data }).eq("id", id.data).in("status", [...TRANSITIONS[to.data]]);
  refresh(id.data);
}

export type FormRunState = { error?: string };

const formRunSchema = z.object({
  id: z.uuid(),
  url: z
    .string()
    .trim()
    .max(2000, "Adresse trop longue.")
    .refine((u) => /^https:\/\/[^/\s@]+(\/.*)?$/i.test(u), "L'adresse doit commencer par https://."),
});

/** Demande de passage de l'agent de formulaires : il remplit jusqu'à l'aperçu, sans jamais envoyer. */
export async function requestFormRun(_prev: FormRunState, formData: FormData): Promise<FormRunState> {
  const parsed = formRunSchema.safeParse({ id: formData.get("id"), url: formData.get("url") });
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? "Formulaire invalide." };
  const { supabase } = await requireUser();
  const { error } = await supabase.rpc("request_form_run", { p_application: parsed.data.id, p_url: parsed.data.url });
  if (error) {
    if (/autonomie/.test(error.message)) return { error: "Activez le niveau d'autonomie 3 dans les réglages." };
    if (/non incluse/.test(error.message)) return { error: "Le remplissage de formulaires fait partie de l'offre Complet : voir Abonnement." };
    if (/non prête/.test(error.message)) return { error: "Validez les documents avant de préparer le formulaire." };
    if (/déjà en cours/.test(error.message)) return { error: "Un passage est déjà en cours pour cette candidature." };
    if (/adresse invalide/.test(error.message)) return { error: "Adresse invalide : utilisez une adresse https:// sans identifiants." };
    return { error: "Demande impossible. Réessayez dans un moment." };
  }
  refresh(parsed.data.id);
  return {};
}
