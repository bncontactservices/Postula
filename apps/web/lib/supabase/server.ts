import { createServerClient } from "@supabase/ssr";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { supabaseEnv } from "@/lib/env";

/**
 * Client Supabase côté serveur, au nom de l'utilisateur connecté : toutes les
 * requêtes passent par les règles d'accès par ligne. Un client par requête.
 */
export async function createClient() {
  const cookieStore = await cookies();
  const { url, key } = supabaseEnv();
  return createServerClient(url, key, {
    cookies: {
      getAll() {
        return cookieStore.getAll();
      },
      setAll(cookiesToSet) {
        try {
          for (const { name, value, options } of cookiesToSet) {
            cookieStore.set(name, value, options);
          }
        } catch {
          // Appelé depuis un composant serveur : les cookies sont en lecture
          // seule ici, et proxy.ts rafraîchit déjà la session.
        }
      },
    },
  });
}

/** Utilisateur connecté, ou redirection vers la page de connexion. */
export async function requireUser() {
  const supabase = await createClient();
  const { data } = await supabase.auth.getClaims();
  const claims = data?.claims;
  if (!claims?.sub) redirect("/connexion");
  return { supabase, userId: claims.sub, email: typeof claims.email === "string" ? claims.email : null };
}
