import type { Metadata } from "next";
import Link from "next/link";
import { daysBetween, needsFollowUp } from "@postula/core";
import { requireUser } from "@/lib/supabase/server";
import { GENERATION_LABELS, STATUS_LABELS } from "./labels";

export const metadata: Metadata = { title: "Candidatures" };

type Row = {
  id: string;
  status: string;
  generation_state: string;
  created_at: string;
  submitted_at: string | null;
  draft_state: string | null;
  jobs: { title: string | null; employer: string | null } | { title: string | null; employer: string | null }[] | null;
};

export default async function CandidaturesPage() {
  const { supabase } = await requireUser();
  const { data } = await supabase
    .from("applications")
    .select("id, status, generation_state, created_at, submitted_at, draft_state, jobs(title, employer)")
    .order("created_at", { ascending: false });
  const rows = (data ?? []) as Row[];
  const now = new Date();
  const counts = rows.reduce<Record<string, number>>((acc, r) => ({ ...acc, [r.status]: (acc[r.status] ?? 0) + 1 }), {});

  return (
    <>
      <header className="page-header">
        <h1>Candidatures</h1>
        <p className="muted">
          Retenez une offre dans l&apos;onglet Offres : l&apos;agent prépare un CV et une lettre adaptés (Word et PDF). Vous les relisez et les
          validez ; rien n&apos;est envoyé sans vous.
        </p>
      </header>

      {rows.length > 0 && (
        <div className="row" style={{ flexWrap: "wrap" }} aria-label="Répartition par statut">
          {Object.entries(STATUS_LABELS).map(([key, label]) =>
            counts[key] ? (
              <span key={key} className={`badge${key === "a_relire" ? " warn" : ""}`}>
                {label} : {counts[key]}
              </span>
            ) : null,
          )}
        </div>
      )}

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
                <span className="muted small">
                  {r.status === "envoyee" && r.submitted_at
                    ? `Envoyée il y a ${daysBetween(r.submitted_at, now)} j${needsFollowUp(r, now) ? " : à relancer" : ""}`
                    : r.draft_state === "creee"
                      ? "Brouillon Gmail créé"
                      : (GENERATION_LABELS[r.generation_state] ?? "")}
                </span>
              </div>
            </Link>
          );
        })}
      </section>
    </>
  );
}
