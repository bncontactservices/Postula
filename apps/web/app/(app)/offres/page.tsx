import type { Metadata } from "next";
import { z } from "zod";
import { requireUser } from "@/lib/supabase/server";
import { deleteSource, setMatchStatus, toggleSource } from "./actions";
import { SourceForm } from "./source-form";

export const metadata: Metadata = { title: "Offres" };

const SOURCE_LABELS: Record<string, string> = {
  rss: "Flux RSS/Atom",
  api: "API (JSON Feed)",
  alerte: "Alerte e-mail",
  page: "Page carrières",
};

const rationaleSchema = z.object({
  justification: z.string().default(""),
  statut: z.enum(["ouverte", "a_verifier"]).default("a_verifier"),
  plafond: z.string().nullable().default(null),
  avertissements: z.array(z.string()).default([]),
});

type MatchRow = { id: string; score: number; status: string; rationale: unknown; gaps: unknown };

const fmtDate = (iso: string | null) =>
  iso ? new Date(iso).toLocaleDateString("fr-FR", { day: "numeric", month: "short", year: "numeric" }) : null;

export default async function OffresPage() {
  const { supabase } = await requireUser();

  const [{ data: sources }, { data: jobs }, { data: profile }] = await Promise.all([
    supabase.from("job_sources").select("id, type, url, active, last_fetched_at, last_error").order("created_at"),
    supabase
      .from("jobs")
      .select("id, url, title, employer, location, deadline, fetched_at, job_matches(id, score, status, rationale, gaps), applications(id)")
      .order("fetched_at", { ascending: false })
      .limit(100),
    supabase.from("master_profiles").select("version").not("validated_at", "is", null).limit(1),
  ]);

  const rows = (jobs ?? []).map((j) => {
    const raw = j.job_matches as MatchRow | MatchRow[] | null;
    const match = Array.isArray(raw) ? (raw[0] ?? null) : raw;
    const applicationId = (j.applications as { id: string }[] | { id: string } | null);
    return { ...j, match, applicationId: Array.isArray(applicationId) ? (applicationId[0]?.id ?? null) : (applicationId?.id ?? null) };
  });
  rows.sort((a, b) => (b.match?.score ?? -1) - (a.match?.score ?? -1));

  const active = rows.filter((r) => r.match?.status !== "ecartee");
  const discarded = rows.filter((r) => r.match?.status === "ecartee");

  return (
    <>
      <header className="page-header">
        <h1>Offres</h1>
        <p className="muted">
          L&apos;agent relit vos sources chaque jour, puis note chaque offre par rapport à votre profil validé.
        </p>
      </header>

      <section className="card stack">
        <h2>Sources de veille</h2>
        {(sources ?? []).length === 0 && <p className="muted">Aucune source : ajoutez un flux RSS ou une API d&apos;offres.</p>}
        {(sources ?? []).map((s) => (
          <div key={s.id} className="item row source-row">
            <div style={{ flex: 1, minWidth: 0 }}>
              <strong>{SOURCE_LABELS[s.type] ?? s.type}</strong>{" "}
              <span className="muted small" style={{ overflowWrap: "anywhere" }}>
                {s.url}
              </span>
              <div className="small">
                {s.last_error ? (
                  <span className="warn-text">Dernière lecture en échec : {s.last_error}</span>
                ) : s.last_fetched_at ? (
                  <span className="muted">Lue le {fmtDate(s.last_fetched_at)}</span>
                ) : (
                  <span className="muted">Pas encore lue</span>
                )}
                {!s.active && <span className="muted"> · en pause</span>}
              </div>
            </div>
            <form action={toggleSource}>
              <input type="hidden" name="id" value={s.id} />
              <input type="hidden" name="active" value={String(!s.active)} />
              <button type="submit" className="button ghost">
                {s.active ? "Mettre en pause" : "Réactiver"}
              </button>
            </form>
            <form action={deleteSource}>
              <input type="hidden" name="id" value={s.id} />
              <button type="submit" className="button ghost danger">
                Supprimer
              </button>
            </form>
          </div>
        ))}
        <SourceForm />
        <p className="muted small">
          LinkedIn n&apos;est pas accepté : ses conditions interdisent la collecte automatisée. Les alertes e-mail et
          les pages carrières arrivent avec les prochains sprints.
        </p>
      </section>

      {(profile ?? []).length === 0 && (
        <p className="notice warn">
          Votre profil n&apos;est pas encore validé : les offres sont repérées mais pas notées. Validez-le dans{" "}
          <a href="/profil">Profil maître</a>.
        </p>
      )}

      <section className="stack">
        <h2>Offres repérées ({active.length})</h2>
        {active.length === 0 && <p className="muted">Aucune offre pour le moment.</p>}
        {active.map((r) => (
          <JobCard key={r.id} job={r} />
        ))}
        {discarded.length > 0 && (
          <details>
            <summary>Offres écartées ({discarded.length})</summary>
            <div className="stack" style={{ marginTop: "0.75rem" }}>
              {discarded.map((r) => (
                <JobCard key={r.id} job={r} />
              ))}
            </div>
          </details>
        )}
      </section>
    </>
  );
}

function JobCard({
  job,
}: {
  job: {
    id: string;
    url: string;
    title: string | null;
    employer: string | null;
    location: string | null;
    deadline: string | null;
    match: MatchRow | null;
    applicationId: string | null;
  };
}) {
  const m = job.match;
  const rationale = rationaleSchema.safeParse(m?.rationale);
  const r = rationale.success ? rationale.data : null;
  const gaps = z.array(z.string()).safeParse(m?.gaps);
  const gapList = gaps.success ? gaps.data : [];
  const meta = [job.employer, job.location, job.deadline ? `limite ${fmtDate(job.deadline)}` : null].filter(Boolean).join(" · ");

  return (
    <article className="card job">
      <div className="job-score" aria-label={m ? `Score ${m.score} sur 100` : "Pas encore noté"}>
        {m ? m.score : "—"}
      </div>
      <div className="stack" style={{ gap: "0.4rem", minWidth: 0 }}>
        <div>
          <a href={job.url} target="_blank" rel="noopener noreferrer">
            <strong>{job.title ?? job.url}</strong>
          </a>
          {meta && <div className="muted small">{meta}</div>}
        </div>
        {!m && <span className="muted small">En attente de notation</span>}
        {r?.statut === "a_verifier" && <span className="badge warn" style={{ alignSelf: "flex-start" }}>À vérifier (date limite)</span>}
        {r?.justification && <p style={{ margin: 0 }}>{r.justification}</p>}
        {r?.plafond && <p className="notice warn small" style={{ margin: 0 }}>Score plafonné à 40. {r.plafond}</p>}
        {gapList.length > 0 && (
          <details>
            <summary className="small">Compétences ou expériences demandées et absentes du profil ({gapList.length})</summary>
            <ul className="small">
              {gapList.map((g) => (
                <li key={g}>{g}</li>
              ))}
            </ul>
          </details>
        )}
        {r && r.avertissements.length > 0 && (
          <details>
            <summary className="small">Avertissements ({r.avertissements.length})</summary>
            <ul className="small">
              {r.avertissements.map((a) => (
                <li key={a}>{a}</li>
              ))}
            </ul>
          </details>
        )}
        {m && (
          <div className="row">
            {m.status !== "retenue" && <StatusButton id={m.id} status="retenue" label="Retenir et préparer la candidature" primary />}
            {m.status === "retenue" && <span className="badge">Retenue</span>}
            {m.status === "retenue" && job.applicationId && (
              <a className="button ghost" href={`/candidatures/${job.applicationId}`}>
                Voir la candidature
              </a>
            )}
            {m.status !== "ecartee" ? (
              <StatusButton id={m.id} status="ecartee" label="Écarter" />
            ) : (
              <StatusButton id={m.id} status="nouvelle" label="Remettre dans la liste" />
            )}
          </div>
        )}
      </div>
    </article>
  );
}

function StatusButton({ id, status, label, primary }: { id: string; status: string; label: string; primary?: boolean }) {
  return (
    <form action={setMatchStatus}>
      <input type="hidden" name="id" value={id} />
      <input type="hidden" name="status" value={status} />
      <button type="submit" className={primary ? "button primary" : "button ghost"}>
        {label}
      </button>
    </form>
  );
}
