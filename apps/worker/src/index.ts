import { createClient } from "@supabase/supabase-js";
import { PROMPTS, loadPrompt, type PromptName } from "@postula/core/prompts";
import { z } from "zod";

// Squelette S0 : le worker vérifie sa configuration et l'accès à la base.
// La file de tâches (veille, score, génération) arrive en S2.

const env = z
  .object({
    SUPABASE_URL: z.url(),
    // Clé de service : seul le worker l'utilise, jamais le navigateur.
    SUPABASE_SERVICE_ROLE_KEY: z.string().min(1),
  })
  .parse(process.env);

const db = createClient(env.SUPABASE_URL, env.SUPABASE_SERVICE_ROLE_KEY, {
  auth: { persistSession: false, autoRefreshToken: false },
});

for (const name of Object.keys(PROMPTS) as PromptName[]) {
  const prompt = loadPrompt(name);
  console.log(`prompt ${prompt.name}.${prompt.version} : ${prompt.text.length} caractères`);
}

const { error } = await db.from("profiles").select("user_id", { head: true, count: "exact" });
if (error) {
  console.error("Base inaccessible :", error.message);
  process.exit(1);
}
console.log("Worker prêt : base accessible.");
