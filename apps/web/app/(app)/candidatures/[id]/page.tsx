import { contactLine, dateRange, daysBetween, defaultEmailDraft, extractEmails, longDate, needsFollowUp, type DocumentContent, type PlannedField } from "@postula/core";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { z } from "zod";
import { requireUser } from "@/lib/supabase/server";
import { abandonApplication, markApplication, regenerateApplication, validateApplication } from "../actions";
import { DraftForm } from "../draft-form";
import { FormRunForm } from "../form-run-form";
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
      "id, status, generation_state, generation_error, content, profile_version, prompt_versions, submitted_at, email_to, email_subject, email_body, draft_state, draft_error, jobs(title, employer, url, location, deadline, raw_text)",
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
    raw_text: string | null;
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

  const { data: gmail } = await supabase.from("google_connections").select("email").maybeSingle();
  const { data: account } = await supabase.from("profiles").select("autonomy_level").maybeSingle();
  const { data: run } = await supabase
    .from("form_runs")
    .select("id, state, url, plan, error, preview_path, created_at")
    .eq("application_id", id)
    .order("created_at", { ascending: false })
    .limit(1)
    .maybeSingle();
  const formPending = run?.state === "en_attente" || run?.state === "en_cours";
  const formPlan = (run?.plan ?? null) as { page?: { title?: string }; fields?: PlannedField[]; warnings?: string[] } | null;
  let previewUrl: string | null = null;
  if (run?.preview_path) {
    const { data } = await supabase.storage.from("documents").createSignedUrl(run.preview_path, 300);
    previewUrl = data?.signedUrl ?? null;
  }
  const draftPending = app.draft_state === "demande" || app.draft_state === "en_cours";
  const pending = app.generation_state === "en_attente" || app.generation_state === "en_cours" || draftPending || formPending;
  const suggestions = extractEmails(job?.raw_text ?? "");
  const defaults = defaultEmailDraft({
    jobTitle: job?.title ?? "",
    name: content?.cv.identite.nom ?? "",
    phone: content?.cv.identite.telephone,
  });
  const now = new Date();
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
          L&apos;agent travaille sur cette candidature. Cette page se met à jour toute seule (quelques instants à quelques minutes).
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
            </section>
          )}

          {(app.status === "prete" || run) && (
            <section className="card stack">
              <h2>Formulaire de l&apos;employeur</h2>
              {formPending ? (
                <p className="notice info" role="status">
                  L&apos;agent ouvre la page et remplit le formulaire…
                </p>
              ) : (
                <>
                  {run?.state === "echec" && (
                    <p className="notice error" role="alert">
                      {run.error ?? "La préparation du formulaire a échoué."}
                    </p>
                  )}
                  {run?.state === "main_a_lutilisateur" && (
                    <p className="notice warn" role="status">
                      {run.error ?? "L'agent vous rend la main : la page demande une action de votre part."}
                    </p>
                  )}
                  {run && formPlan?.fields && formPlan.fields.length > 0 && (
                    <>
                      {run.state === "pret_pour_apercu" && (
                        <p className="notice info">
                          Formulaire préparé : <strong>rien n&apos;a été envoyé</strong>. Ouvrez la page, reportez les valeurs ci-dessous, joignez vos
                          documents (téléchargeables plus haut), relisez, puis envoyez vous-même.{" "}
                          <a href={run.url} target="_blank" rel="noopener noreferrer">
                            Ouvrir le formulaire
                          </a>
                        </p>
                      )}
                      <ul className="fieldlist">
                        {formPlan.fields.map((f) => (
                          <li key={f.champ_id}>
                            <span className="fieldlist-label">
                              {f.label || "Champ sans intitulé"}
                              {f.required ? " *" : ""}
                            </span>
                            {f.action === "remplir" ? (
                              <span>{f.valeur}</span>
                            ) : f.action === "joindre" ? (
                              <span>Fichier joint : {f.fichier === "cv" ? "votre CV" : "votre lettre"}</span>
                            ) : f.action === "demander" ? (
                              <span className="muted">À renseigner par vous{f.motif ? ` — ${f.motif}` : ""}</span>
                            ) : (
                              <span className="muted">Laissé vide</span>
                            )}
                          </li>
                        ))}
                      </ul>
                      {(formPlan.warnings ?? []).map((w) => (
                        <p key={w} className="notice warn">
                          {w}
                        </p>
                      ))}
                      {previewUrl && (
                        // eslint-disable-next-line @next/next/no-img-element
                        <img src={previewUrl} alt="Aperçu de la page remplie par l'agent" className="preview-shot" />
                      )}
                    </>
                  )}
                  {(account?.autonomy_level ?? 1) < 3 ? (
                    <p className="notice warn">
                      Pour que l&apos;agent remplisse le formulaire, activez le niveau 3 dans les <Link href="/reglages">réglages</Link>.
                    </p>
                  ) : app.status === "prete" ? (
                    <FormRunForm id={app.id} url={run?.url ?? job?.url ?? ""} retry={run?.state === "echec" || run?.state === "main_a_lutilisateur"} />
                  ) : null}
                </>
              )}
            </section>
          )}

          <section className="card stack">
            <h2>Envoi</h2>
            {app.status === "prete" || app.draft_state ? (
              <>
                {app.draft_state === "creee" ? (
                  <p className="notice info">
                    Brouillon créé dans votre Gmail{gmail ? ` (${gmail.email})` : ""}, à {app.email_to}.{" "}
                    <a href="https://mail.google.com/mail/u/0/#drafts" target="_blank" rel="noopener noreferrer">
                      Ouvrir les brouillons
                    </a>
                    . Relisez-le et envoyez-le depuis Gmail : Postula n&apos;envoie rien.
                  </p>
                ) : draftPending ? (
                  <p className="notice info" role="status">
                    Création du brouillon en cours…
                  </p>
                ) : app.status === "prete" ? (
                  gmail ? (
                    <>
                      {app.draft_state === "echec" && (
                        <p className="notice error" role="alert">
                          {app.draft_error ?? "La création du brouillon a échoué."}
                        </p>
                      )}
                      <DraftForm
                        id={app.id}
                        suggestions={suggestions}
                        to={app.email_to ?? (suggestions.length === 1 ? suggestions[0]! : "")}
                        subject={app.email_subject ?? defaults.subject}
                        body={app.email_body ?? defaults.body}
                        retry={app.draft_state === "echec"}
                      />
                    </>
                  ) : (
                    <p className="notice warn">
                      Pour créer le brouillon, <Link href="/reglages">connectez Gmail dans les réglages</Link>.
                    </p>
                  )
                ) : null}
              </>
            ) : (
              <p className="muted">Validez d&apos;abord les documents pour préparer l&apos;envoi.</p>
            )}

            <div className="row" style={{ flexWrap: "wrap" }}>
              {["prete", "a_relire"].includes(app.status) && app.generation_state === "terminee" && (
                <MarkButton id={app.id} to="envoyee" label="J'ai envoyé cette candidature" primary={app.draft_state === "creee"} />
              )}
              {app.status === "envoyee" && <MarkButton id={app.id} to="entretien" label="J'ai un entretien" primary />}
              {["envoyee", "entretien"].includes(app.status) && <MarkButton id={app.id} to="refusee" label="Refusée" />}
            </div>
            {app.submitted_at && (
              <p className="muted small">
                Envoyée le {longDate(app.submitted_at.slice(0, 10))}
                {needsFollowUp(app, now) ? ` : sans nouvelle depuis ${daysBetween(app.submitted_at, now)} jours, pensez à relancer.` : "."}
              </p>
            )}
          </section>
        </>
      )}
    </>
  );
}

function MarkButton({ id, to, label, primary }: { id: string; to: string; label: string; primary?: boolean }) {
  return (
    <form action={markApplication}>
      <input type="hidden" name="id" value={id} />
      <input type="hidden" name="to" value={to} />
      <button type="submit" className={primary ? "button primary" : "button ghost"}>
        {label}
      </button>
    </form>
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
