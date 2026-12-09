import type { PGlite, Transaction } from "@electric-sql/pglite";
import { beforeAll, describe, expect, it } from "vitest";
import { as, createDb, createUser } from "./db";

// Critère de sortie de S0 : un utilisateur ne voit et ne modifie que ses
// données. Ces tests exécutent la vraie migration dans Postgres (PGlite).

const USER_TABLES = [
  "profiles",
  "master_profiles",
  "job_sources",
  "jobs",
  "job_matches",
  "applications",
  "documents",
  "answers",
  "form_runs",
  "audit_log",
  "subscriptions",
] as const;

let db: PGlite;
let alice: string;
let bob: string;
const ids: Record<string, string> = {};

async function count(userId: string, table: string): Promise<number> {
  return as(db, "authenticated", userId, async (tx) => {
    const res = await tx.query<{ n: number }>(`select count(*)::int as n from public.${table}`);
    return res.rows[0]?.n ?? 0;
  });
}

beforeAll(async () => {
  db = await createDb();
  alice = await createUser(db, "alice@example.test");
  bob = await createUser(db, "bob@example.test");

  const insertOne = async (tx: Transaction, sql: string, params: unknown[] = []) => {
    const res = await tx.query<{ id: string }>(sql, params);
    const id = res.rows[0]?.id;
    if (!id) throw new Error(`aucune ligne : ${sql}`);
    return id;
  };

  // 1. Alice déclare son profil et sa source, comme depuis l'application.
  await as(db, "authenticated", alice, async (tx) => {
    await insertOne(
      tx,
      "insert into master_profiles (user_id, version, data) values ($1, 1, '{}') returning id",
      [alice],
    );
    ids.source = await insertOne(
      tx,
      "insert into job_sources (user_id, type, url) values ($1, 'rss', 'https://exemple.org/flux') returning id",
      [alice],
    );
  });

  // 2. Le worker lit la source et écrit l'offre et son score (clé de service).
  await as(db, "service_role", null, async (tx) => {
    ids.job = await insertOne(
      tx,
      "insert into jobs (user_id, source_id, url, title) values ($1, $2, 'https://exemple.org/offre/1', 'Chargé de suivi-évaluation') returning id",
      [alice, ids.source],
    );
    ids.match = await insertOne(
      tx,
      "insert into job_matches (user_id, job_id, score) values ($1, $2, 72) returning id",
      [alice, ids.job],
    );
  });

  // 3. Alice retient l'offre, prépare une candidature et ses réponses.
  await as(db, "authenticated", alice, async (tx) => {
    ids.application = await insertOne(
      tx,
      "insert into applications (user_id, job_id) values ($1, $2) returning id",
      [alice, ids.job],
    );
    await insertOne(
      tx,
      "insert into documents (user_id, application_id, kind, format, storage_path) values ($1::uuid, $2, 'cv', 'pdf', $1::text || '/cv.pdf') returning id",
      [alice, ids.application],
    );
    await insertOne(
      tx,
      "insert into answers (user_id, question_key, value) values ($1, 'langues', 'français, anglais') returning id",
      [alice],
    );
    await tx.query("select log_event('profil_importe')");
  });

  // 4. Le worker de formulaires écrit son passage.
  await as(db, "service_role", null, (tx) =>
    tx.query(
      "insert into form_runs (user_id, application_id, url) values ($1, $2, 'https://exemple.org/postuler')",
      [alice, ids.application],
    ),
  );

  // 5. Alice a un abonnement Complet en cours : les tests S4 et S5 portent sur ses fonctions.
  await as(db, "service_role", null, (tx) =>
    tx.query("update subscriptions set plan = 'complet', current_period_end = now() + interval '20 days' where user_id = $1", [alice]),
  );
});

describe("création du compte", () => {
  it("crée le profil, l'abonnement d'essai et une entrée de journal", async () => {
    const res = await as(db, "authenticated", bob, (tx) =>
      tx.query<{ autonomy_level: number; locale: string; plan: string; status: string }>(
        `select p.autonomy_level, p.locale, s.plan, s.status
           from profiles p join subscriptions s using (user_id)`,
      ),
    );
    expect(res.rows).toEqual([{ autonomy_level: 2, locale: "fr", plan: "essai", status: "active" }]);
    expect(await count(bob, "audit_log")).toBe(1);
  });
});

describe("isolation entre utilisateurs", () => {
  it.each(USER_TABLES)("%s : chacun ne voit que ses lignes", async (table) => {
    expect(await count(alice, table)).toBeGreaterThan(0);
    const bobSees = await as(db, "authenticated", bob, (tx) =>
      tx.query<{ user_id: string }>(`select user_id from public.${table}`),
    );
    expect(bobSees.rows.every((r) => r.user_id === bob)).toBe(true);
  });

  it("un autre utilisateur ne peut ni modifier ni supprimer les lignes d'Alice", async () => {
    const updated = await as(db, "authenticated", bob, (tx) =>
      tx.query("update applications set status = 'abandonnee' where id = $1 returning id", [
        ids.application,
      ]),
    );
    expect(updated.rows).toHaveLength(0);
    const deleted = await as(db, "authenticated", bob, (tx) =>
      tx.query("delete from jobs where id = $1 returning id", [ids.job]),
    );
    expect(deleted.rows).toHaveLength(0);
    expect(await count(alice, "jobs")).toBe(1);
  });

  it("on ne peut pas écrire une ligne au nom d'un autre utilisateur", async () => {
    await expect(
      as(db, "authenticated", bob, (tx) =>
        tx.query("insert into answers (user_id, question_key, value) values ($1, 'x', 'y')", [alice]),
      ),
    ).rejects.toThrow(/row-level security/);
  });

  it("on ne peut pas rattacher sa candidature à l'offre d'un autre utilisateur", async () => {
    await expect(
      as(db, "authenticated", bob, (tx) =>
        tx.query("insert into applications (user_id, job_id) values ($1, $2)", [bob, ids.job]),
      ),
    ).rejects.toThrow(/foreign key/);
  });

  it("un visiteur non connecté n'a accès à aucune table", async () => {
    for (const table of USER_TABLES) {
      await expect(
        as(db, "anon", null, (tx) => tx.query(`select 1 from public.${table}`)),
      ).rejects.toThrow(/permission denied/);
    }
  });
});

describe("colonnes réservées aux workers", () => {
  it("l'utilisateur change le statut d'une offre, pas son score", async () => {
    const ok = await as(db, "authenticated", alice, (tx) =>
      tx.query("update job_matches set status = 'retenue' where id = $1 returning id", [ids.match]),
    );
    expect(ok.rows).toHaveLength(1);
    await expect(
      as(db, "authenticated", alice, (tx) =>
        tx.query("update job_matches set score = 100 where id = $1", [ids.match]),
      ),
    ).rejects.toThrow(/permission denied/);
  });

  it("l'utilisateur ne peut pas changer son propre abonnement", async () => {
    await expect(
      as(db, "authenticated", alice, (tx) => tx.query("update subscriptions set plan = 'complet'")),
    ).rejects.toThrow(/permission denied/);
  });

  it("l'utilisateur ne peut pas écrire de passage de formulaire", async () => {
    await expect(
      as(db, "authenticated", alice, (tx) =>
        tx.query("update form_runs set state = 'soumis' where user_id = $1", [alice]),
      ),
    ).rejects.toThrow(/permission denied/);
  });

  it("le niveau d'autonomie reste entre 1 et 3", async () => {
    await as(db, "authenticated", alice, (tx) =>
      tx.query("update profiles set autonomy_level = 3 where user_id = $1", [alice]),
    );
    await expect(
      as(db, "authenticated", alice, (tx) =>
        tx.query("update profiles set autonomy_level = 4 where user_id = $1", [alice]),
      ),
    ).rejects.toThrow(/check constraint/);
  });
});

describe("veille (S2)", () => {
  it("l'utilisateur ne crée pas d'offre lui-même : seul le worker le fait", async () => {
    await expect(
      as(db, "authenticated", alice, (tx) =>
        tx.query("insert into jobs (user_id, url) values ($1, 'https://exemple.org/faux')", [alice]),
      ),
    ).rejects.toThrow(/permission denied/);
  });

  it("l'utilisateur ne modifie pas l'état de lecture de ses sources", async () => {
    await expect(
      as(db, "authenticated", alice, (tx) =>
        tx.query("update job_sources set last_error = 'x' where id = $1", [ids.source]),
      ),
    ).rejects.toThrow(/permission denied/);
    const ok = await as(db, "authenticated", alice, (tx) =>
      tx.query("update job_sources set active = false where id = $1 returning id", [ids.source]),
    );
    expect(ok.rows).toHaveLength(1);
  });

  it("une source doit être en https", async () => {
    await expect(
      as(db, "authenticated", alice, (tx) =>
        tx.query("insert into job_sources (user_id, type, url) values ($1, 'rss', 'http://exemple.org/flux')", [
          alice,
        ]),
      ),
    ).rejects.toThrow(/check constraint/);
    await expect(
      as(db, "authenticated", alice, (tx) =>
        tx.query("insert into job_sources (user_id, type, url) values ($1, 'rss', 'https://u:p@exemple.org/')", [
          alice,
        ]),
      ),
    ).rejects.toThrow(/check constraint/);
  });

  it("le worker écrit le score avec la version du profil et du prompt", async () => {
    const res = await as(db, "service_role", null, (tx) =>
      tx.query(
        "update job_matches set profile_version = 1, prompt_versions = '{\"analyse-offre\":\"v2\"}' where id = $1 returning prompt_versions",
        [ids.match],
      ),
    );
    expect(res.rows).toHaveLength(1);
  });
});

describe("documents (S3)", () => {
  it("l'utilisateur ne touche ni à l'état de génération ni au contenu produit", async () => {
    for (const sql of [
      "update applications set generation_state = 'terminee' where id = $1",
      "update applications set content = '{}' where id = $1",
      "update applications set profile_version = 9 where id = $1",
    ]) {
      await expect(
        as(db, "authenticated", alice, (tx) => tx.query(sql, [ids.application])),
      ).rejects.toThrow(/permission denied/);
    }
    const ok = await as(db, "authenticated", alice, (tx) =>
      tx.query("update applications set status = 'a_relire' where id = $1 returning id", [ids.application]),
    );
    expect(ok.rows).toHaveLength(1);
  });

  it("une seule candidature par offre", async () => {
    await expect(
      as(db, "authenticated", alice, (tx) =>
        tx.query("insert into applications (user_id, job_id) values ($1, $2)", [alice, ids.job]),
      ),
    ).rejects.toThrow(/duplicate key/);
  });

  it("l'utilisateur ne crée pas une candidature déjà « terminée »", async () => {
    await expect(
      as(db, "authenticated", alice, (tx) =>
        tx.query("insert into applications (user_id, job_id, generation_state) values ($1, $2, 'terminee')", [
          alice,
          ids.job,
        ]),
      ),
    ).rejects.toThrow(/permission denied/);
  });

  it("seul le propriétaire relance la génération, et seulement quand elle est finie", async () => {
    const run = (user: string) =>
      as(db, "authenticated", user, (tx) =>
        tx.query("select public.request_regeneration($1::uuid)", [ids.application]),
      );
    const state = () =>
      as(db, "service_role", null, async (tx) => {
        const r = await tx.query<{ generation_state: string }>(
          "select generation_state from applications where id = $1",
          [ids.application],
        );
        return r.rows[0]!.generation_state;
      });

    await run(alice); // encore « en_attente » : sans effet
    expect(await state()).toBe("en_attente");

    await as(db, "service_role", null, (tx) =>
      tx.query("update applications set generation_state = 'terminee', content = '{}' where id = $1", [ids.application]),
    );
    await run(bob); // Bob : sans effet
    expect(await state()).toBe("terminee");
    await run(alice);
    expect(await state()).toBe("en_attente");
  });
});

describe("envoi et suivi (S4)", () => {
  const store = (user: string) =>
    as(db, "authenticated", user, (tx) =>
      tx.query("select public.store_google_connection($1, $2, $3)", [
        `${user.slice(0, 4)}@gmail.test`,
        "v1:jeton-chiffre",
        "gmail.compose",
      ]),
    );
  const request = (user: string, to = "rh@employeur.test", subject = "Candidature") =>
    as(db, "authenticated", user, (tx) =>
      tx.query("select public.request_gmail_draft($1::uuid, $2, $3, $4)", [ids.application, to, subject, "Bonjour"]),
    );
  const setApp = (sql: string) =>
    as(db, "service_role", null, (tx) => tx.query(`update applications set ${sql} where id = $1`, [ids.application]));

  it("le jeton chiffré n'est lisible par aucun utilisateur, pas même son propriétaire", async () => {
    await store(alice);
    await expect(
      as(db, "authenticated", alice, (tx) => tx.query("select refresh_token_enc from google_connections")),
    ).rejects.toThrow(/permission denied/);
    const own = await as(db, "authenticated", alice, (tx) => tx.query("select email from google_connections"));
    expect(own.rows).toHaveLength(1);
    expect(await count(bob, "google_connections")).toBe(0);
    const svc = await as(db, "service_role", null, (tx) => tx.query("select refresh_token_enc from google_connections"));
    expect(svc.rows).toEqual([{ refresh_token_enc: "v1:jeton-chiffre" }]);
  });

  it("l'utilisateur n'écrit pas directement dans google_connections", async () => {
    await expect(
      as(db, "authenticated", bob, (tx) =>
        tx.query("insert into google_connections (user_id, email, refresh_token_enc) values ($1, 'b@x.test', 'x')", [bob]),
      ),
    ).rejects.toThrow(/permission denied/);
  });

  it("le brouillon exige des documents validés, un destinataire valide et le bon propriétaire", async () => {
    await setApp("status = 'a_relire', generation_state = 'terminee', draft_state = null");
    await expect(request(alice)).rejects.toThrow(/non prête/); // pas encore validée
    await setApp("status = 'prete'");
    await expect(request(alice, "pas-une-adresse")).rejects.toThrow(/destinataire invalide/);
    await expect(request(alice, "a@b.test\nBcc: pirate@x.test")).rejects.toThrow(/destinataire invalide/);
    await expect(request(bob)).rejects.toThrow(/Gmail non connecté/);
    await store(bob);
    await expect(request(bob)).rejects.toThrow(/non prête/); // la candidature d'Alice n'est pas à Bob

    await request(alice, "rh@employeur.test", "Candidature\nBcc: pirate@x.test");
    const row = await as(db, "service_role", null, (tx) =>
      tx.query<{ draft_state: string; email_subject: string; email_to: string }>(
        "select draft_state, email_subject, email_to from applications where id = $1",
        [ids.application],
      ),
    );
    expect(row.rows[0]).toEqual({
      draft_state: "demande",
      email_to: "rh@employeur.test",
      email_subject: "Candidature Bcc: pirate@x.test", // les sauts de ligne sont aplatis : pas d'en-tête injecté
    });
    await expect(request(alice)).rejects.toThrow(/non prête/); // une demande en cours ne se double pas
  });

  it("l'utilisateur ne touche pas à l'état du brouillon", async () => {
    await expect(
      as(db, "authenticated", alice, (tx) =>
        tx.query("update applications set draft_state = 'creee' where id = $1", [ids.application]),
      ),
    ).rejects.toThrow(/permission denied/);
  });

  it("le passage à « envoyée » date l'envoi et alimente le journal, sans donnée personnelle", async () => {
    const before = await count(alice, "audit_log");
    await as(db, "authenticated", alice, (tx) =>
      tx.query("update applications set status = 'envoyee' where id = $1", [ids.application]),
    );
    const row = await as(db, "service_role", null, (tx) =>
      tx.query<{ submitted_at: string | null }>("select submitted_at from applications where id = $1", [ids.application]),
    );
    expect(row.rows[0]!.submitted_at).not.toBeNull();
    expect(await count(alice, "audit_log")).toBe(before + 1);
    const last = await as(db, "authenticated", alice, (tx) =>
      tx.query<{ event: string; payload: Record<string, string> }>(
        "select event, payload from audit_log where event = 'candidature_statut' order by id desc limit 1",
      ),
    );
    expect(last.rows[0]!.payload).toMatchObject({ de: "prete", vers: "envoyee" });
    expect(Object.keys(last.rows[0]!.payload).sort()).toEqual(["application_id", "de", "vers"]);
  });

  it("supprimer sa connexion Gmail est possible", async () => {
    await as(db, "authenticated", alice, (tx) => tx.query("delete from google_connections"));
    expect(await count(alice, "google_connections")).toBe(0);
  });
});

describe("agent de formulaires (S5)", () => {
  const request = (user: string, url = "https://emploi.employeur.test/postuler") =>
    as(db, "authenticated", user, (tx) =>
      tx.query<{ request_form_run: string }>("select public.request_form_run($1::uuid, $2)", [ids.application, url]),
    );
  const setApp = (sql: string) =>
    as(db, "service_role", null, (tx) => tx.query(`update applications set ${sql} where id = $1`, [ids.application]));
  const finishRuns = () =>
    as(db, "service_role", null, (tx) => tx.query("update form_runs set state = 'echec' where application_id = $1", [ids.application]));

  it("exige le niveau d'autonomie 3", async () => {
    await setApp("status = 'prete', generation_state = 'terminee'");
    await finishRuns();
    await as(db, "authenticated", alice, (tx) => tx.query("update profiles set autonomy_level = 2 where user_id = $1", [alice]));
    await expect(request(alice)).rejects.toThrow(/autonomie insuffisante/);
  });

  it("exige des documents validés, une adresse https et le bon propriétaire", async () => {
    await as(db, "authenticated", alice, (tx) => tx.query("update profiles set autonomy_level = 3 where user_id = $1", [alice]));
    await as(db, "authenticated", bob, (tx) => tx.query("update profiles set autonomy_level = 3 where user_id = $1", [bob]));
    await expect(request(alice, "http://emploi.employeur.test/postuler")).rejects.toThrow(/adresse invalide/);
    await expect(request(alice, "https://u:p@emploi.employeur.test/")).rejects.toThrow(/adresse invalide/);
    await expect(request(bob)).rejects.toThrow(/non prête/); // la candidature d'Alice n'est pas à Bob
    await setApp("status = 'a_relire'");
    await expect(request(alice)).rejects.toThrow(/non prête/);
    await setApp("status = 'prete'");
  });

  it("crée un passage « en_attente », un seul actif à la fois", async () => {
    await request(alice);
    const run = await as(db, "service_role", null, (tx) =>
      tx.query<{ state: string }>("select state from form_runs where application_id = $1 and state <> 'echec'", [ids.application]),
    );
    expect(run.rows).toEqual([{ state: "en_attente" }]);
    await expect(request(alice)).rejects.toThrow(/déjà en cours/);
  });

  it("l'utilisateur lit ses passages mais ne les écrit pas", async () => {
    expect(await count(alice, "form_runs")).toBeGreaterThan(0);
    expect(await count(bob, "form_runs")).toBe(0);
    await expect(
      as(db, "authenticated", alice, (tx) => tx.query("update form_runs set state = 'soumis' where application_id = $1", [ids.application])),
    ).rejects.toThrow(/permission denied/);
    await expect(
      as(db, "authenticated", alice, (tx) =>
        tx.query("insert into form_runs (user_id, application_id, url) values ($1, $2, 'https://x.test/')", [alice, ids.application]),
      ),
    ).rejects.toThrow(/permission denied/);
  });
});

describe("abonnements et paiement (S6)", () => {
  let dora: string;
  let source: string;
  const jobs: string[] = [];

  const sql = (role: "authenticated" | "service_role" | "anon", user: string | null, query: string, params: unknown[] = []) =>
    as(db, role, user, (tx) => tx.query(query, params));
  const sub = async (user: string) =>
    (await sql("authenticated", user, "select * from my_subscription()")).rows[0] as {
      plan: string; status: string; used: number; quota: number; credits: number; drafts: boolean; forms: boolean;
    };
  const prepare = (user: string, job: string) =>
    sql("authenticated", user, "insert into applications (user_id, job_id) values ($1, $2)", [user, job]);
  const setSub = (set: string) => sql("service_role", null, `update subscriptions set ${set} where user_id = $1`, [dora]);
  const order = async (plan: string) =>
    ((await sql("authenticated", dora, "select request_payment($1) as id", [plan])).rows[0] as { id: string }).id;
  const state = async (id: string) =>
    ((await sql("service_role", null, "select state from payment_orders where id = $1", [id])).rows[0] as { state: string }).state;

  beforeAll(async () => {
    dora = await createUser(db, "dora@example.test");
    source = ((await sql("authenticated", dora, "insert into job_sources (user_id, type, url) values ($1, 'rss', 'https://exemple.org/c') returning id", [dora])).rows[0] as { id: string }).id;
    for (let i = 0; i < 6; i++) {
      jobs.push(
        ((await sql("service_role", null, "insert into jobs (user_id, source_id, url, title) values ($1, $2, $3, 'Offre') returning id", [dora, source, `https://exemple.org/c/${i}`])).rows[0] as { id: string }).id,
      );
    }
  });

  it("l'essai inclut 3 candidatures, sans brouillon ni formulaire", async () => {
    expect(await sub(dora)).toMatchObject({ plan: "essai", used: 0, quota: 3, drafts: false, forms: false });
    for (let i = 0; i < 3; i++) await prepare(dora, jobs[i]!);
    await expect(prepare(dora, jobs[3]!)).rejects.toThrow(/quota atteint/);
    expect(await sub(dora)).toMatchObject({ used: 3 });
  });

  it("refuse brouillon et formulaire hors offre, même avec des documents validés", async () => {
    await sql("service_role", null, "update applications set status = 'prete', generation_state = 'terminee' where user_id = $1", [dora]);
    await sql("service_role", null, "insert into google_connections (user_id, email, refresh_token_enc, scope) values ($1, 'c@exemple.test', 'x', 'gmail.compose')", [dora]);
    await sql("authenticated", dora, "update profiles set autonomy_level = 3 where user_id = $1", [dora]);
    const app = ((await sql("service_role", null, "select id from applications where user_id = $1 limit 1", [dora])).rows[0] as { id: string }).id;
    await expect(sql("authenticated", dora, "select request_gmail_draft($1, 'rh@employeur.test', 'Objet', 'Message')", [app])).rejects.toThrow(/non incluse/);
    await expect(sql("authenticated", dora, "select request_form_run($1, 'https://emploi.employeur.test/x')", [app])).rejects.toThrow(/non incluse/);
  });

  it("les prix viennent de la base : le client ne choisit pas le montant", async () => {
    const id = await order("standard");
    const row = (await sql("authenticated", dora, "select amount_xof, state, currency from payment_orders where id = $1", [id])).rows[0];
    expect(row).toEqual({ amount_xof: 6500, state: "a_creer", currency: "XOF" });
    await expect(sql("authenticated", dora, "update payment_orders set amount_xof = 5 where id = $1", [id])).rejects.toThrow(/permission denied/);
    await expect(sql("authenticated", dora, "insert into payment_orders (user_id, plan, amount_xof) values ($1, 'standard', 5)", [dora])).rejects.toThrow(/permission denied/);
    await expect(sql("authenticated", dora, "update plan_prices set amount_xof = 5")).rejects.toThrow(/permission denied/);
    await expect(order("gratuit")).rejects.toThrow(/offre inconnue/);
  });

  it("une seule commande active à la fois ; on peut l'abandonner", async () => {
    await expect(order("complet")).rejects.toThrow(/déjà en cours/);
    const pending = ((await sql("service_role", null, "select id from payment_orders where user_id = $1 and state = 'a_creer'", [dora])).rows[0] as { id: string }).id;
    await sql("authenticated", dora, "select abandon_payment($1)", [pending]);
    expect(await state(pending)).toBe("expiree");
    // Un autre utilisateur ne peut pas abandonner la commande d'autrui.
    const mine = await order("standard");
    await sql("authenticated", bob, "select abandon_payment($1)", [mine]);
    expect(await state(mine)).toBe("a_creer");
    await sql("authenticated", dora, "select abandon_payment($1)", [mine]);
  });

  it("personne d'autre ne voit les commandes, et le client ne peut pas confirmer un paiement", async () => {
    expect(await count(bob, "payment_orders")).toBe(0);
    const id = await order("standard");
    for (const role of ["authenticated", "anon"] as const) {
      await expect(sql(role, role === "anon" ? null : dora, "select settle_order($1, 'cinetpay', 'x')", [id])).rejects.toThrow(/permission denied/);
    }
    await expect(sql("authenticated", dora, "select suspend_overdue()")).rejects.toThrow(/permission denied/);
    await expect(sql("authenticated", dora, "select effective_plan($1)", [dora])).rejects.toThrow(/permission denied/);
    await sql("authenticated", dora, "select abandon_payment($1)", [id]);
  });

  it("la notification ne confirme rien : elle demande seulement une vérification", async () => {
    const id = await order("standard");
    await sql("service_role", null, "update payment_orders set state = 'en_attente', provider_ref = 'p1' where id = $1", [id]);
    await sql("anon", null, "select payment_notified($1)", [id]);
    const row = (await sql("service_role", null, "select state, verify_requested_at is not null as asked from payment_orders where id = $1", [id])).rows[0];
    expect(row).toEqual({ state: "en_attente", asked: true });
    expect((await sub(dora)).plan).toBe("essai");
  });

  it("un paiement vérifié active l'offre, une seule fois", async () => {
    const id = (await sql("service_role", null, "select id from payment_orders where user_id = $1 and state = 'en_attente'", [dora])).rows[0] as { id: string };
    const settle = async () => ((await sql("service_role", null, "select settle_order($1, 'cinetpay', 'p1') as ok", [id.id])).rows[0] as { ok: boolean }).ok;
    expect(await settle()).toBe(true);
    expect(await settle()).toBe(false); // notification rejouée
    expect(await sub(dora)).toMatchObject({ plan: "standard", status: "active", quota: 15, drafts: true, forms: false, used: 0 });
    const end = (await sql("service_role", null, "select (current_period_end between now() + interval '29 days' and now() + interval '31 days') as ok from subscriptions where user_id = $1", [dora])).rows[0] as { ok: boolean };
    expect(end.ok).toBe(true);
    const log = await sql("service_role", null, "select payload from audit_log where user_id = $1 and event = 'paiement_confirme'", [dora]);
    expect(log.rows).toHaveLength(1);
    expect(JSON.stringify(log.rows[0])).not.toMatch(/dora|@/);
  });

  it("le quota se compte depuis le début de la période payée ; le dépassement est refusé", async () => {
    await prepare(dora, jobs[3]!);
    await prepare(dora, jobs[4]!);
    await prepare(dora, jobs[5]!);
    expect((await sub(dora)).used).toBe(3); // l'essai précédent ne compte plus
    await sql("service_role", null, "update plan_prices set quota = 3 where plan = 'standard'");
    const extra = ((await sql("service_role", null, "insert into jobs (user_id, source_id, url, title) values ($1, $2, 'https://exemple.org/c/extra', 'Offre') returning id", [dora, source])).rows[0] as { id: string }).id;
    await expect(prepare(dora, extra)).rejects.toThrow(/quota atteint/);
    await sql("service_role", null, "update plan_prices set quota = 15 where plan = 'standard'");
    await sql("service_role", null, "delete from jobs where id = $1", [extra]);
  });

  it("un renouvellement avant l'échéance prolonge la période restante", async () => {
    await setSub("current_period_end = now() + interval '10 days'");
    const id = await order("standard");
    await sql("service_role", null, "select settle_order($1, 'cinetpay', 'p2')", [id]);
    const row = (await sql("service_role", null, "select (current_period_end between now() + interval '39 days' and now() + interval '41 days') as ok from subscriptions where user_id = $1", [dora])).rows[0] as { ok: boolean };
    expect(row.ok).toBe(true);
  });

  it("l'impayé suspend : 3 jours de grâce, puis plus de nouvelle candidature", async () => {
    await setSub("current_period_end = now() - interval '2 days'");
    expect((await sub(dora)).plan).toBe("standard"); // grâce
    await setSub("current_period_end = now() - interval '4 days'");
    expect(await sub(dora)).toMatchObject({ plan: "suspendue", drafts: false });
    const swept = (await sql("service_role", null, "select suspend_overdue() as n")).rows[0] as { n: number };
    expect(swept.n).toBe(1);
    expect((await sub(dora)).status).toBe("suspendue");
    const [extra] = jobs.slice(0, 1);
    await sql("service_role", null, "delete from applications where user_id = $1 and job_id = $2", [dora, extra]);
    await expect(prepare(dora, extra!)).rejects.toThrow(/quota atteint/);
  });

  it("payer de nouveau réactive ; la candidature à l'unité donne un crédit complet", async () => {
    const renew = await order("standard");
    await sql("service_role", null, "select settle_order($1, 'cinetpay', 'p3')", [renew]);
    expect(await sub(dora)).toMatchObject({ plan: "standard", status: "active" });

    await setSub("status = 'suspendue', current_period_end = now() - interval '10 days'");
    const unit = await order("unite");
    await sql("service_role", null, "select settle_order($1, 'cinetpay', 'p4')", [unit]);
    expect(await sub(dora)).toMatchObject({ plan: "suspendue", credits: 1 });
    await prepare(dora, jobs[0]!);
    expect(await sub(dora)).toMatchObject({ credits: 0 });
    const app = (await sql("service_role", null, "select credit_used from applications where user_id = $1 and job_id = $2", [dora, jobs[0]])).rows[0];
    expect(app).toEqual({ credit_used: true });
    // Les fonctions d'une candidature payée à l'unité restent disponibles.
    await sql("service_role", null, "update applications set status = 'prete', generation_state = 'terminee' where user_id = $1 and job_id = $2", [dora, jobs[0]]);
    const id = ((await sql("service_role", null, "select id from applications where user_id = $1 and job_id = $2", [dora, jobs[0]])).rows[0] as { id: string }).id;
    await sql("authenticated", dora, "select request_gmail_draft($1, 'rh@employeur.test', 'Objet', 'Message')", [id]);
  });

  it("le désabonnement garde l'accès jusqu'à l'échéance, sans renouvellement", async () => {
    await setSub("status = 'active', plan = 'complet', current_period_end = now() + interval '12 days'");
    await sql("authenticated", dora, "select cancel_subscription()");
    expect(await sub(dora)).toMatchObject({ plan: "complet", status: "annulee", forms: true });
    await setSub("current_period_end = now() - interval '1 day'");
    expect((await sub(dora)).plan).toBe("suspendue");
    await sql("authenticated", dora, "select cancel_subscription()"); // sans effet, sans erreur
  });
});

describe("conformité et bêta fermée (S7)", () => {
  const sql = (role: "authenticated" | "service_role" | "anon", user: string | null, query: string, params: unknown[] = []) =>
    as(db, role, user, (tx) => tx.query(query, params));

  it("le journal n'accepte que des événements connus, écrits au nom du compte connecté", async () => {
    await expect(sql("authenticated", bob, "insert into audit_log (user_id, event) values ($1, 'paiement_confirme')", [bob])).rejects.toThrow(/permission denied/);
    await expect(sql("authenticated", bob, "select log_event('paiement_confirme')")).rejects.toThrow(/événement inconnu/);
    await expect(sql("anon", null, "select log_event('profil_valide')")).rejects.toThrow(/permission denied/);
    await expect(sql("authenticated", bob, "select log_event('profil_valide', $1::jsonb)", [JSON.stringify({ x: "a".repeat(2000) })])).rejects.toThrow(/trop longues/);
    const before = await count(bob, "audit_log");
    await sql("authenticated", bob, "select log_event('export_donnees')");
    expect(await count(bob, "audit_log")).toBe(before + 1);
    expect(await count(alice, "audit_log")).toBeGreaterThan(0); // le sien seulement
  });

  it("la suppression de compte se demande, s'annule, et ne s'écrit pas à la main", async () => {
    await expect(sql("authenticated", bob, "update profiles set deletion_requested_at = now() where user_id = $1", [bob])).rejects.toThrow(/permission denied/);
    await sql("authenticated", bob, "select request_account_deletion()");
    const asked = (await sql("service_role", null, "select deletion_requested_at is not null as asked from profiles where user_id = $1", [bob])).rows[0];
    expect(asked).toEqual({ asked: true });
    await sql("authenticated", bob, "select request_account_deletion()"); // sans effet de plus : la date d'origine reste
    await sql("authenticated", bob, "select cancel_account_deletion()");
    const cancelled = (await sql("service_role", null, "select deletion_requested_at is null as cancelled from profiles where user_id = $1", [bob])).rows[0];
    expect(cancelled).toEqual({ cancelled: true });
    const events = (await sql("service_role", null, "select event from audit_log where user_id = $1 and event like 'suppression%' order by id", [bob])).rows;
    expect(events).toEqual([{ event: "suppression_demandee" }, { event: "suppression_annulee" }]);
  });

  it("bêta ouverte par défaut ; fermée, seuls les invités s'inscrivent", async () => {
    expect((await sql("anon", null, "select beta_allows('inconnu@example.test') as ok")).rows[0]).toEqual({ ok: true });
    await db.query("update app_settings set value = 'true' where key = 'beta_closed'");
    try {
      expect((await sql("anon", null, "select beta_allows('inconnu@example.test') as ok")).rows[0]).toEqual({ ok: false });
      await expect(createUser(db, "inconnu@example.test")).rejects.toThrow(/inscription sur invitation/);
      await db.query("insert into beta_invites (email) values ('invitee@example.test')");
      expect((await sql("anon", null, "select beta_allows(' Invitee@Example.test ') as ok")).rows[0]).toEqual({ ok: true });
      await expect(createUser(db, "invitee@example.test")).resolves.toBeTruthy();
      // Les comptes existants continuent de fonctionner.
      expect(await count(alice, "profiles")).toBe(1);
    } finally {
      await db.query("update app_settings set value = 'false' where key = 'beta_closed'");
    }
  });

  it("personne ne lit les réglages de bêta ni la liste des invités", async () => {
    await expect(sql("authenticated", alice, "select * from beta_invites")).rejects.toThrow(/permission denied/);
    await expect(sql("authenticated", alice, "select * from app_settings")).rejects.toThrow(/permission denied/);
    await expect(sql("anon", null, "select * from beta_invites")).rejects.toThrow(/permission denied/);
  });
});

describe("stockage", () => {
  it("chacun ne lit et n'écrit que dans son dossier", async () => {
    await as(db, "authenticated", alice, (tx) =>
      tx.query("insert into storage.objects (bucket_id, name) values ('identite', $1 || '/passeport.pdf')", [
        alice,
      ]),
    );
    const bobSees = await as(db, "authenticated", bob, (tx) =>
      tx.query("select name from storage.objects"),
    );
    expect(bobSees.rows).toHaveLength(0);
    await expect(
      as(db, "authenticated", bob, (tx) =>
        tx.query("insert into storage.objects (bucket_id, name) values ('documents', $1 || '/cv.pdf')", [
          alice,
        ]),
      ),
    ).rejects.toThrow(/row-level security/);
  });

  it("le chemin d'un document commence par l'identifiant de son propriétaire", async () => {
    await expect(
      as(db, "authenticated", bob, (tx) =>
        tx.query(
          "insert into documents (user_id, kind, format, storage_path) values ($1, 'piece', 'pdf', $2 || '/diplome.pdf')",
          [bob, alice],
        ),
      ),
    ).rejects.toThrow(/check constraint/);
  });
});

describe("journal immuable et suppression de compte", () => {
  it("audit_log refuse modification et suppression, même avec la clé de service", async () => {
    for (const role of ["authenticated", "service_role"] as const) {
      await expect(
        as(db, role, alice, (tx) => tx.query("update audit_log set event = 'x'")),
      ).rejects.toThrow();
      await expect(as(db, role, alice, (tx) => tx.query("delete from audit_log"))).rejects.toThrow();
    }
  });

  it("supprimer le compte efface ses données et garde un horodatage de suppression", async () => {
    const carol = await createUser(db, "carol@example.test");
    await as(db, "authenticated", carol, (tx) =>
      tx.query("insert into answers (user_id, question_key, value) values ($1, 'k', 'v')", [carol]),
    );
    const orderId = (await as(db, "authenticated", carol, (tx) => tx.query<{ id: string }>("select request_payment('standard') as id"))).rows[0]!.id;
    await db.query("delete from auth.users where id = $1", [carol]);
    // La pièce comptable reste, détachée du compte supprimé.
    const kept = await db.query("select user_id, amount_xof from payment_orders where id = $1", [orderId]);
    expect(kept.rows).toEqual([{ user_id: null, amount_xof: 6500 }]);

    const left = await db.query<{ table_name: string; n: number }>(
      USER_TABLES.filter((t) => t !== "audit_log")
        .map((t) => `select '${t}' as table_name, count(*)::int as n from public.${t} where user_id = $1`)
        .join(" union all "),
      [carol],
    );
    expect(left.rows.filter((r) => r.n > 0)).toEqual([]);

    const log = await db.query<{ event: string }>(
      "select event from audit_log where user_id = $1 order by id",
      [carol],
    );
    expect(log.rows.map((r) => r.event)).toEqual(["compte_cree", "paiement_demande", "compte_supprime"]);
  });
});
