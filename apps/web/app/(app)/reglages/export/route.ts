import { requireUser } from "@/lib/supabase/server";

// Export des données de l'utilisateur (droit d'accès et de portabilité). Chaque lecture passe
// par les règles d'accès : seules ses lignes sortent. Le jeton Gmail n'y figure jamais (aucun
// rôle utilisateur ne peut le lire) ; les fichiers sont donnés par liens signés d'une heure.

export const dynamic = "force-dynamic";

const TABLES = [
  "profiles",
  "master_profiles",
  "job_sources",
  "jobs",
  "job_matches",
  "applications",
  "documents",
  "answers",
  "form_runs",
  "subscriptions",
  "payment_orders",
  "audit_log",
] as const;

export async function GET() {
  const { supabase, userId, email } = await requireUser();
  const out: Record<string, unknown> = {
    exporte_le: new Date().toISOString(),
    compte: { id: userId, email },
  };

  for (const table of TABLES) {
    const { data, error } = await supabase.from(table).select("*").limit(5000);
    out[table] = error ? { erreur: "lecture impossible" } : data;
  }
  const { data: gmail } = await supabase.from("google_connections").select("email, connected_at, scope").maybeSingle();
  out.google_connections = gmail ?? null;

  const documents = (out.documents as { kind: string; format: string; storage_path: string }[] | undefined) ?? [];
  const files: { type: string; format: string; url: string | null }[] = [];
  for (const d of documents) {
    const { data } = await supabase.storage.from("documents").createSignedUrl(d.storage_path, 3600);
    files.push({ type: d.kind, format: d.format, url: data?.signedUrl ?? null });
  }
  out.fichiers = files;

  await supabase.rpc("log_event", { p_event: "export_donnees" });

  const day = new Date().toISOString().slice(0, 10);
  return new Response(JSON.stringify(out, null, 2), {
    headers: {
      "content-type": "application/json; charset=utf-8",
      "content-disposition": `attachment; filename="postula-export-${day}.json"`,
      "cache-control": "no-store",
    },
  });
}
