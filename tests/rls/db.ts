import { PGlite, type Transaction } from "@electric-sql/pglite";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";

const ROOT = join(import.meta.dirname, "..", "..");
const MIGRATIONS = join(ROOT, "supabase", "migrations");

/** Base Postgres en mémoire avec l'environnement Supabase simulé et toutes les migrations. */
export async function createDb(): Promise<PGlite> {
  const db = new PGlite();
  await db.exec(readFileSync(join(import.meta.dirname, "supabase-shim.sql"), "utf8"));
  const files = readdirSync(MIGRATIONS).filter((f) => f.endsWith(".sql")).sort();
  for (const file of files) {
    await db.exec(readFileSync(join(MIGRATIONS, file), "utf8"));
  }
  return db;
}

type Role = "anon" | "authenticated" | "service_role";

/**
 * Exécute fn comme le ferait PostgREST : rôle de la requête et identifiant du
 * JWT, le temps d'une transaction.
 */
export async function as<T>(
  db: PGlite,
  role: Role,
  userId: string | null,
  fn: (tx: Transaction) => Promise<T>,
): Promise<T> {
  return db.transaction(async (tx) => {
    await tx.query("select set_config('request.jwt.claim.sub', $1, true)", [userId ?? ""]);
    await tx.exec(`set local role ${role}`);
    return fn(tx);
  });
}

/** Crée un compte comme le ferait Supabase Auth (déclenche handle_new_user). */
export async function createUser(db: PGlite, email: string): Promise<string> {
  const res = await db.query<{ id: string }>(
    "insert into auth.users (email) values ($1) returning id",
    [email],
  );
  const id = res.rows[0]?.id;
  if (!id) throw new Error("utilisateur non créé");
  return id;
}
