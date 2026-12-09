import { describe, expect, it } from "vitest";
import { createDb } from "./db";

// Garde-fous de sécurité de la base : si une migration future ouvre un droit par erreur
// (table sans règle d'accès, fonction exécutable par tous, écriture directe sur une table
// réservée aux workers), un de ces tests échoue. Les listes ci-dessous sont VOLONTAIREMENT
// explicites : ajouter une entrée est une décision à relire, pas un réflexe.

const db = await createDb();

const rows = async <T>(sql: string, params: unknown[] = []) => (await db.query<T>(sql, params)).rows;

const FUNCTIONS = `
  select p.proname as name
    from pg_proc p
   where p.pronamespace = 'public'::regnamespace
     and p.prorettype <> 'trigger'::regtype
`;

describe("règles d'accès et droits", () => {
  it("toute table publique a les règles d'accès par ligne activées", async () => {
    const off = await rows<{ relname: string }>(
      `select c.relname from pg_class c
        where c.relnamespace = 'public'::regnamespace and c.relkind = 'r' and not c.relrowsecurity`,
    );
    expect(off).toEqual([]);
  });

  it("toute fonction « security definer » fixe son search_path", async () => {
    const loose = await rows<{ proname: string }>(
      `select proname from pg_proc
        where pronamespace = 'public'::regnamespace and prosecdef
          and not exists (select 1 from unnest(coalesce(proconfig, '{}')) c where c like 'search_path=%')`,
    );
    expect(loose).toEqual([]);
  });

  it("le rôle anonyme n'a aucun droit sur les tables", async () => {
    const open = await rows<{ relname: string }>(
      `select c.relname from pg_class c
        where c.relnamespace = 'public'::regnamespace and c.relkind = 'r'
          and has_table_privilege('anon', c.oid, 'select,insert,update,delete,truncate,references')`,
    );
    expect(open).toEqual([]);
  });

  it("le rôle anonyme n'exécute que deux fonctions", async () => {
    const callable = await rows<{ name: string }>(`${FUNCTIONS} and has_function_privilege('anon', p.oid, 'execute') order by 1`);
    expect(callable.map((r) => r.name)).toEqual(["beta_allows", "payment_notified"]);
  });

  it("un utilisateur connecté n'exécute que les fonctions prévues pour lui", async () => {
    const callable = await rows<{ name: string }>(`${FUNCTIONS} and has_function_privilege('authenticated', p.oid, 'execute') order by 1`);
    expect(callable.map((r) => r.name)).toEqual([
      "abandon_payment",
      "beta_allows",
      "cancel_account_deletion",
      "cancel_subscription",
      "log_event",
      "my_subscription",
      "payment_notified",
      "request_account_deletion",
      "request_form_run",
      "request_gmail_draft",
      "request_payment",
      "request_regeneration",
      "store_google_connection",
    ]);
  });

  it("confirmer un paiement et suspendre un abonnement sont réservés à la clé de service", async () => {
    const forUsers = await rows<{ name: string }>(
      `${FUNCTIONS} and p.proname in ('settle_order', 'suspend_overdue')
         and (has_function_privilege('authenticated', p.oid, 'execute') or has_function_privilege('anon', p.oid, 'execute'))`,
    );
    expect(forUsers).toEqual([]);
    const forService = await rows<{ name: string }>(
      `${FUNCTIONS} and p.proname in ('settle_order', 'suspend_overdue') and has_function_privilege('service_role', p.oid, 'execute') order by 1`,
    );
    expect(forService.map((r) => r.name)).toEqual(["settle_order", "suspend_overdue"]);
  });

  it("les tables réservées aux workers ne sont pas modifiables par un utilisateur", async () => {
    const workerOnly = [
      "job_matches", "form_runs", "subscriptions", "payment_orders", "plan_prices",
      "audit_log", "app_settings", "beta_invites",
    ];
    const writable = await rows<{ relname: string }>(
      `select c.relname from pg_class c
        where c.relnamespace = 'public'::regnamespace and c.relkind = 'r' and c.relname = any($1::text[])
          and has_table_privilege('authenticated', c.oid, 'insert,delete,truncate')`,
      [workerOnly],
    );
    expect(writable).toEqual([]);
  });

  it("les réglages de bêta et les invitations sont illisibles pour les utilisateurs", async () => {
    const readable = await rows<{ relname: string }>(
      `select c.relname from pg_class c
        where c.relnamespace = 'public'::regnamespace and c.relkind = 'r'
          and c.relname in ('app_settings', 'beta_invites')
          and has_table_privilege('authenticated', c.oid, 'select')`,
    );
    expect(readable).toEqual([]);
  });

  it("le jeton Gmail n'est lisible par aucun rôle utilisateur", async () => {
    const [row] = await rows<{ allowed: boolean }>(
      `select has_column_privilege('authenticated', 'public.google_connections', 'refresh_token_enc', 'select') as allowed`,
    );
    expect(row?.allowed).toBe(false);
  });
});
