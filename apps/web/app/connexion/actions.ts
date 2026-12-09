"use server";

import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { z } from "zod";
import { createClient } from "@/lib/supabase/server";

export type AuthState = { error?: string; info?: string; email?: string };

const credentials = z.object({
  email: z.email("Adresse e-mail invalide."),
  password: z.string().min(8, "Le mot de passe doit faire au moins 8 caractères."),
});

const MESSAGES: Record<string, string> = {
  invalid_credentials: "E-mail ou mot de passe incorrect.",
  email_not_confirmed: "Confirmez d'abord votre adresse avec le lien reçu par e-mail.",
  user_already_exists: "Un compte existe déjà avec cette adresse.",
  weak_password: "Mot de passe trop faible : choisissez-en un plus long.",
  over_request_rate_limit: "Trop de tentatives : réessayez dans quelques minutes.",
};

function message(code: string | undefined) {
  return (code && MESSAGES[code]) || "Une erreur est survenue. Réessayez.";
}

function read(formData: FormData) {
  return credentials.safeParse({ email: formData.get("email"), password: formData.get("password") });
}

export async function signIn(_prev: AuthState, formData: FormData): Promise<AuthState> {
  const parsed = read(formData);
  const email = String(formData.get("email") ?? "");
  if (!parsed.success) return { error: parsed.error.issues[0]?.message, email };

  const supabase = await createClient();
  const { error } = await supabase.auth.signInWithPassword(parsed.data);
  if (error) return { error: message(error.code), email };
  redirect("/tableau-de-bord");
}

export async function signUp(_prev: AuthState, formData: FormData): Promise<AuthState> {
  const parsed = read(formData);
  const email = String(formData.get("email") ?? "");
  if (!parsed.success) return { error: parsed.error.issues[0]?.message, email };

  const origin = (await headers()).get("origin") ?? "";
  const supabase = await createClient();
  // Bêta fermée : la base refuse aussi l'inscription ; ce contrôle donne seulement un message clair.
  const { data: allowed } = await supabase.rpc("beta_allows", { p_email: parsed.data.email });
  if (allowed === false) {
    return { error: "L'inscription se fait sur invitation pendant la bêta fermée. Demandez une invitation à l'équipe Postula.", email };
  }
  const { data, error } = await supabase.auth.signUp({
    ...parsed.data,
    options: { emailRedirectTo: `${origin}/auth/confirm` },
  });
  if (error) return { error: message(error.code), email };
  if (data.session) redirect("/tableau-de-bord");
  return { info: "Compte créé : ouvrez le lien envoyé à votre adresse pour l'activer.", email };
}

export async function signOut() {
  const supabase = await createClient();
  await supabase.auth.signOut();
  redirect("/connexion");
}
