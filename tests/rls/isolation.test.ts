import type { PGlite } from "@electric-sql/pglite";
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

  // Alice remplit ses données, comme depuis l'application.
  await as(db, "authenticated", alice, async (tx) => {
    const one = async (sql: string, params: unknown[] = []) => {
      const res = await tx.query<{ id: string }>(sql, params);
      const id = res.rows[0]?.id;
      if (!id) throw new Error(`aucune ligne : ${sql}`);
      return id;
    };
    await one(
      "insert into master_profiles (user_id, version, data) values ($1, 1, '{}') returning id",
      [alice],
    );
    ids.source = await one(
      "insert into job_sources (user_id, type, url) values ($1, 'rss', 'https://exemple.org/flux') returning id",
      [alice],
    );
    ids.job = await one(
      "insert into jobs (user_id, source_id, url, title) values ($1, $2, 'https://exemple.org/offre/1', 'Chargé de suivi-évaluation') returning id",
      [alice, ids.source],
    );
    ids.application = await one(
      "insert into applications (user_id, job_id) values ($1, $2) returning id",
      [alice, ids.job],
    );
    await one(
      "insert into documents (user_id, application_id, kind, format, storage_path) values ($1::uuid, $2, 'cv', 'pdf', $1::text || '/cv.pdf') returning id",
      [alice, ids.application],
    );
    await one(
      "insert into answers (user_id, question_key, value) values ($1, 'langues', 'français, anglais') returning id",
      [alice],
    );
    await tx.query("insert into audit_log (user_id, event) values ($1, 'profil_importe')", [alice]);
  });

  // Le worker écrit les résultats de tâches avec la clé de service.
  await as(db, "service_role", null, async (tx) => {
    const match = await tx.query<{ id: string }>(
      "insert into job_matches (user_id, job_id, score) values ($1, $2, 72) returning id",
      [alice, ids.job],
    );
    ids.match = match.rows[0]!.id;
    await tx.query(
      "insert into form_runs (user_id, application_id, url) values ($1, $2, 'https://exemple.org/postuler')",
      [alice, ids.application],
    );
  });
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
