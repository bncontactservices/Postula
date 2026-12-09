import type { Metadata } from "next";
import Link from "next/link";
import { requireUser } from "@/lib/supabase/server";
import { GENERATION_LABELS, STATUS_LABELS } from "./labels";

export const metadata: Metadata = { title: "Candidatures" };

type Row = {
  id: string;
  status: string;
  generation_state: string;
  created_at: string;
  jobs: { title: string | null; employer: string | null } | { title: string | null; employer: string | null }[] | null;
};

export default async function CandidaturesPage() {
  const { supabase } = await requireUser();
  const { data } = await supabase
    .from("applications")
    .select("id, status, generation_state, created_at, jobs(title, employer)")
    .order("created_at", { ascending: false });
  const rows = (data ?? []) as Row[];

  return (
    <>
      <header className="page-header">
        <h1>Candidatures</h1>
        <p className="muted">
          Retenez une offre dans l&apos;onglet Offres : l&apos;agent prépare un CV et une lettre adaptés (Word et PDF). Vous les relisez et les
          validez ; rien n&apos;est envoyé sans vous.
        </p>
      </header>

      {rows.length === 0 && (
        <p className="card muted">
          Aucune candidature pour le moment. Retenez une offre dans <Link href="/offres">Offres</Link> pour démarrer.
        </p>
      )}

      <section className="stack">
        {rows.map((r) => {
          const job = Array.isArray(r.jobs) ? r.jobs[0] : r.jobs;
          return (
            <Link key={r.id} href={`/candidatures/${r.id}`} className="card app-row">
              <div style={{ minWidth: 0 }}>
                <strong>{job?.title ?? "Offre"}</strong>
                <div className="muted small">{job?.employer ?? ""}</div>
              </div>
              <div className="app-meta">
                <span className={`badge${r.status === "prete" ? "" : r.generation_state === "echec" ? " warn" : ""}`}>
                  {STATUS_LABELS[r.status] ?? r.status}
                </span>
                <span className="muted small">{GENERATION_LABELS[r.generation_state] ?? ""}</span>
              </div>
            </Link>
          );
        })}
      </section>
    </>
  );
}
