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
    await tx.query("insert into audit_log (user_id, event) values ($1, 'profil_importe')", [alice]);
  });

  // 4. Le worker de formulaires écrit son passage.
  await as(db, "service_role", null, (tx) =>
    tx.query(
      "insert into form_runs (user_id, application_id, url) values ($1, $2, 'https://exemple.org/postuler')",
      [alice, ids.application],
    ),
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
    await db.query("delete from auth.users where id = $1", [carol]);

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
    expect(log.rows.map((r) => r.event)).toEqual(["compte_cree", "compte_supprime"]);
  });
});
