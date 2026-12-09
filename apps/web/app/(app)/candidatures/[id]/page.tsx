import { contactLine, dateRange, longDate, type DocumentContent } from "@postula/core";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { z } from "zod";
import { requireUser } from "@/lib/supabase/server";
import { abandonApplication, regenerateApplication, validateApplication } from "../actions";
import { AutoRefresh } from "../auto-refresh";
import { GENERATION_LABELS, STATUS_LABELS } from "../labels";

export const metadata: Metadata = { title: "Candidature" };

const FILES = [
  { kind: "cv", format: "pdf", label: "CV (PDF)", name: "CV.pdf" },
  { kind: "cv", format: "docx", label: "CV (Word)", name: "CV.docx" },
  { kind: "lettre", format: "pdf", label: "Lettre (PDF)", name: "Lettre de motivation.pdf" },
  { kind: "lettre", format: "docx", label: "Lettre (Word)", name: "Lettre de motivation.docx" },
] as const;

export default async function ApplicationPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!z.uuid().safeParse(id).success) notFound();

  const { supabase } = await requireUser();
  const { data: app } = await supabase
    .from("applications")
    .select(
      "id, status, generation_state, generation_error, content, profile_version, prompt_versions, jobs(title, employer, url, location, deadline)",
    )
    .eq("id", id)
    .maybeSingle();
  if (!app) notFound();

  const job = (Array.isArray(app.jobs) ? app.jobs[0] : app.jobs) as {
    title: string | null;
    employer: string | null;
    url: string;
    location: string | null;
    deadline: string | null;
  } | null;
  const content = app.content as DocumentContent | null;
  const ready = app.generation_state === "terminee" && content;

  // Liens signés de courte durée : aucun fichier ne transite sans eux.
  const downloads: { label: string; url: string }[] = [];
  if (ready) {
    const { data: docs } = await supabase.from("documents").select("kind, format, storage_path").eq("application_id", id);
    for (const f of FILES) {
      const doc = docs?.find((d) => d.kind === f.kind && d.format === f.format);
      if (!doc) continue;
      const { data } = await supabase.storage.from("documents").createSignedUrl(doc.storage_path, 300, { download: f.name });
      if (data?.signedUrl) downloads.push({ label: f.label, url: data.signedUrl });
    }
  }

  const pending = app.generation_state === "en_attente" || app.generation_state === "en_cours";
  const editable = ["brouillon", "a_relire", "prete"].includes(app.status);

  return (
    <>
      {pending && <AutoRefresh />}
      <header className="page-header">
        <p className="small">
          <Link href="/candidatures">← Candidatures</Link>
        </p>
        <h1>{job?.title ?? "Candidature"}</h1>
        <p className="muted">
          {[job?.employer, job?.location, job?.deadline ? `limite ${longDate(job.deadline)}` : null].filter(Boolean).join(" · ")}
          {job?.url && (
            <>
              {" · "}
              <a href={job.url} target="_blank" rel="noopener noreferrer">
                voir l&apos;offre
              </a>
            </>
          )}
        </p>
        <p>
          <span className="badge">{STATUS_LABELS[app.status] ?? app.status}</span>{" "}
          <span className="muted small">{GENERATION_LABELS[app.generation_state]}</span>
        </p>
      </header>

      {pending && (
        <p className="notice info" role="status">
          L&apos;agent prépare vos documents. Cette page se met à jour toute seule (quelques instants à quelques minutes).
        </p>
      )}

      {app.generation_state === "echec" && (
        <section className="card stack">
          <p className="notice error" role="alert">
            {app.generation_error ?? "La préparation a échoué."}
          </p>
          {editable && (
            <form action={regenerateApplication}>
              <input type="hidden" name="id" value={app.id} />
              <button type="submit" className="button primary">
                Réessayer
              </button>
            </form>
          )}
        </section>
      )}

      {ready && (
        <>
          <section className="card stack">
            <h2>À relire avant de valider</h2>
            <p className="muted small">
              Chaque fait (dates, employeurs, intitulés, diplômes) est recopié de votre profil ; les chiffres et les noms d&apos;outils sont
              vérifiés par rapport à lui. Relisez le sens des phrases : seul vous pouvez le garantir.
              {app.profile_version ? ` Basé sur la version ${app.profile_version} de votre profil.` : ""}
            </p>
            {content.avertissements.length > 0 && (
              <div className="notice warn">
                <strong>À noter</strong>
                <ul className="small">
                  {content.avertissements.map((a) => (
                    <li key={a}>{a}</li>
                  ))}
                </ul>
              </div>
            )}
            {content.lacunes.length > 0 && (
              <div className="notice info">
                <strong>Demandé par l&apos;offre, absent de votre profil (non mentionné dans les documents)</strong>
                <ul className="small">
                  {content.lacunes.map((l) => (
                    <li key={l}>{l}</li>
                  ))}
                </ul>
              </div>
            )}
            <div className="row" style={{ flexWrap: "wrap" }}>
              {downloads.map((d) => (
                <a key={d.label} className="button ghost" href={d.url}>
                  {d.label}
                </a>
              ))}
            </div>
          </section>

          <div className="grid2">
            <section className="card doc-preview">
              <h2>CV</h2>
              <Cv cv={content.cv} />
            </section>
            <section className="card doc-preview">
              <h2>Lettre</h2>
              <Letter letter={content.lettre} />
            </section>
          </div>

          {editable && (
            <section className="card row" style={{ flexWrap: "wrap" }}>
              {app.status !== "prete" ? (
                <form action={validateApplication}>
                  <input type="hidden" name="id" value={app.id} />
                  <button type="submit" className="button primary">
                    Je valide ces documents
                  </button>
                </form>
              ) : (
                <span className="badge">Documents validés</span>
              )}
              <form action={regenerateApplication}>
                <input type="hidden" name="id" value={app.id} />
                <button type="submit" className="button ghost">
                  Régénérer
                </button>
              </form>
              <form action={abandonApplication}>
                <input type="hidden" name="id" value={app.id} />
                <button type="submit" className="button ghost danger">
                  Abandonner
                </button>
              </form>
              <p className="muted small" style={{ flexBasis: "100%", margin: 0 }}>
                L&apos;envoi (brouillon Gmail avec pièces jointes) arrive au sprint suivant : rien n&apos;est envoyé.
              </p>
            </section>
          )}
        </>
      )}
    </>
  );
}

function Cv({ cv }: { cv: DocumentContent["cv"] }) {
  return (
    <div className="paper">
      <h3>{cv.identite.nom}</h3>
      {cv.titre && <p className="paper-title">{cv.titre}</p>}
      <p className="muted small">{contactLine(cv.identite)}</p>
      {cv.resume && <p>{cv.resume}</p>}
      {cv.experiences.length > 0 && <h4>Expérience professionnelle</h4>}
      {cv.experiences.map((e) => (
        <div key={`${e.titre}-${e.employeur}-${e.debut}`}>
          <p className="paper-line">
            <strong>
              {e.titre} – {e.employeur}
            </strong>
            <span className="muted">{dateRange(e.debut, e.fin)}</span>
          </p>
          <ul>
            {e.missions.map((m) => (
              <li key={m}>{m}</li>
            ))}
          </ul>
        </div>
      ))}
      {cv.formations.length > 0 && <h4>Formation</h4>}
      {cv.formations.map((f) => (
        <p key={`${f.diplome}-${f.annee}`} className="paper-line">
          <span>
            {f.diplome}
            {f.etablissement ? ` – ${f.etablissement}` : ""}
          </span>
          <span className="muted">{f.annee}</span>
        </p>
      ))}
      {cv.certifications.length > 0 && <h4>Certifications</h4>}
      {cv.certifications.map((c) => (
        <p key={`${c.intitule}-${c.annee}`} className="paper-line">
          <span>
            {c.intitule}
            {c.organisme ? ` – ${c.organisme}` : ""}
          </span>
          <span className="muted">{c.annee}</span>
        </p>
      ))}
      {cv.competences.length > 0 && (
        <>
          <h4>Compétences</h4>
          <p>{cv.competences.join(" · ")}</p>
        </>
      )}
      {cv.langues.length > 0 && (
        <>
          <h4>Langues</h4>
          <p>{cv.langues.map((l) => (l.niveau ? `${l.langue} (${l.niveau})` : l.langue)).join(" · ")}</p>
        </>
      )}
    </div>
  );
}

function Letter({ letter }: { letter: DocumentContent["lettre"] }) {
  const e = letter.expediteur;
  return (
    <div className="paper">
      <p>
        <strong>{e.nom}</strong>
        <br />
        <span className="muted small">{contactLine(e)}</span>
      </p>
      <p className="small">{e.ville ? `${e.ville}, le ${longDate(letter.date)}` : longDate(letter.date)}</p>
      {letter.destinataire && (
        <p>
          <strong>{letter.destinataire}</strong>
        </p>
      )}
      {letter.objet && (
        <p>
          <strong>Objet : {letter.objet}</strong>
        </p>
      )}
      <p>Madame, Monsieur,</p>
      {letter.paragraphes.map((p) => (
        <p key={p}>{p}</p>
      ))}
      <p>Cordialement,</p>
      <p>
        <strong>{e.nom}</strong>
      </p>
    </div>
  );
}
