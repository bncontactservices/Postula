import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

// Critère de sortie de S0, de bout en bout sur un vrai Supabase (local ou CI) :
// deux comptes créés par l'authentification, chacun ne voit que ses données.
// Variables : SUPABASE_URL, SUPABASE_ANON_KEY, SUPABASE_SERVICE_ROLE_KEY
// (affichées par `pnpm exec supabase status -o env`).

const url = process.env.SUPABASE_URL;
const anonKey = process.env.SUPABASE_ANON_KEY;
const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
const configured = Boolean(url && anonKey && serviceKey);

const PASSWORD = "mot-de-passe-de-test-e2e";
const run = Date.now();

describe.skipIf(!configured)("isolation de bout en bout", () => {
  let admin: SupabaseClient;
  const users: { id: string; client: SupabaseClient }[] = [];

  async function signUp(email: string) {
    const created = await admin.auth.admin.createUser({ email, password: PASSWORD, email_confirm: true });
    if (created.error) throw created.error;
    const client = createClient(url!, anonKey!, { auth: { persistSession: false } });
    const signedIn = await client.auth.signInWithPassword({ email, password: PASSWORD });
    if (signedIn.error) throw signedIn.error;
    return { id: created.data.user.id, client };
  }

  beforeAll(async () => {
    admin = createClient(url!, serviceKey!, { auth: { persistSession: false } });
    users.push(await signUp(`alice-${run}@example.test`), await signUp(`bob-${run}@example.test`));
  });

  afterAll(async () => {
    for (const u of users) await admin.auth.admin.deleteUser(u.id);
  });

  it("le compte créé a son profil et son abonnement d'essai", async () => {
    const [alice] = users;
    const { data, error } = await alice!.client.from("profiles").select("user_id, autonomy_level");
    expect(error).toBeNull();
    expect(data).toEqual([{ user_id: alice!.id, autonomy_level: 2 }]);
    const sub = await alice!.client.from("subscriptions").select("plan").single();
    expect(sub.data?.plan).toBe("essai");
  });

  it("Bob ne voit ni ne modifie les données d'Alice", async () => {
    const [alice, bob] = users;
    const inserted = await alice!.client
      .from("job_sources")
      .insert({ user_id: alice!.id, type: "rss", url: "https://exemple.org/flux" })
      .select("id")
      .single();
    expect(inserted.error).toBeNull();

    const seen = await bob!.client.from("job_sources").select("id");
    expect(seen.data).toEqual([]);

    const profiles = await bob!.client.from("profiles").select("user_id");
    expect(profiles.data).toEqual([{ user_id: bob!.id }]);

    const updated = await bob!.client
      .from("job_sources")
      .update({ active: false })
      .eq("id", inserted.data!.id)
      .select("id");
    expect(updated.data).toEqual([]);

    const forged = await bob!.client
      .from("job_sources")
      .insert({ user_id: alice!.id, type: "rss", url: "https://exemple.org/autre" });
    expect(forged.error?.code).toBe("42501");
  });

  it("un utilisateur ne peut pas changer son abonnement", async () => {
    const [alice] = users;
    const res = await alice!.client.from("subscriptions").update({ plan: "complet" }).eq("user_id", alice!.id);
    expect(res.error?.code).toBe("42501");
  });
});
