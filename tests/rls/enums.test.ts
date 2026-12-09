import {
  APPLICATION_STATUSES,
  DOCUMENT_FORMATS,
  DOCUMENT_KINDS,
  FORM_RUN_STATES,
  JOB_MATCH_STATUSES,
  JOB_SOURCE_TYPES,
  LOCALES,
  SUBSCRIPTION_PLANS,
  SUBSCRIPTION_STATUSES,
} from "@postula/core";
import { describe, expect, it } from "vitest";
import { createDb } from "./db";

// Les listes de valeurs de packages/core doivent rester identiques aux
// contraintes CHECK de la migration.

const CASES: [table: string, column: string, values: readonly string[]][] = [
  ["profiles", "locale", LOCALES],
  ["job_sources", "type", JOB_SOURCE_TYPES],
  ["job_matches", "status", JOB_MATCH_STATUSES],
  ["applications", "status", APPLICATION_STATUSES],
  ["documents", "kind", DOCUMENT_KINDS],
  ["documents", "format", DOCUMENT_FORMATS],
  ["form_runs", "state", FORM_RUN_STATES],
  ["subscriptions", "plan", SUBSCRIPTION_PLANS],
  ["subscriptions", "status", SUBSCRIPTION_STATUSES],
];

describe("valeurs autorisées", async () => {
  const db = await createDb();

  it.each(CASES)("%s.%s", async (table, column, values) => {
    const res = await db.query<{ def: string }>(
      `select pg_get_constraintdef(c.oid) as def
         from pg_constraint c
         join pg_attribute a on a.attrelid = c.conrelid and a.attnum = any (c.conkey)
        where c.conrelid = $1::regclass and c.contype = 'c' and a.attname = $2`,
      [`public.${table}`, column],
    );
    expect(res.rows).toHaveLength(1);
    const inSql = [...res.rows[0]!.def.matchAll(/'([^']+)'::text/g)].map((m) => m[1]);
    expect([...inSql].sort()).toEqual([...values].sort());
  });
});
