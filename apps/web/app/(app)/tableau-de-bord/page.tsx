import { AUTONOMY_LABELS, autonomyLevel, daysBetween, needsFollowUp, subscriptionRow } from "@postula/core";
import type { Metadata } from "next";
import Link from "next/link";
import { requireUser } from "@/lib/supabase/server";

export const metadata: Metadata = { title: "Tableau de bord" };

const PLAN_LABELS = { essai: "Essai", standard: "Standard", complet: "Complet" } as const;

export default async function TableauDeBord() {
  const { supabase } = await requireUser();

  // Chaque requête passe par les règles d'accès : seules les lignes de
  // l'utilisateur connecté sont comptées.
  const [jobs, applications, profile, subscription, tracked] = await Promise.all([
    supabase.from("jobs").select("id", { count: "exact", head: true }),
    supabase.from("applications").select("id", { count: "exact", head: true }),
    supabase.from("profiles").select("autonomy_level").single(),
    supabase.from("subscriptions").select("user_id, plan, status, current_period_end, provider, provider_ref").single(),
    supabase
      .from("applications")
      .select("id, status, generation_state, draft_state, submitted_at, jobs(title, deadline), form_runs(state, created_at)")
      .not("status", "in", "(abandonnee,refusee)"),
  ]);

  // À faire : ce qui attend l'utilisateur (notifications dans l'application).
  type Tracked = {
    id: string;
    status: string;
    generation_state: string;
    draft_state: string | null;
    submitted_at: string | null;
    form_runs: { state: string; created_at: string }[] | null;
    jobs: { title: string | null; deadline: string | null } | { title: string | null; deadline: string | null }[] | null;
  };
  const now = new Date();
  const soon = new Date(now.getTime() + 3 * 86_400_000).toISOString().slice(0, 10);
  const today = now.toISOString().slice(0, 10);
  const todo: { key: string; href: string; text: string; warn?: boolean }[] = [];
  for (const a of (tracked.data ?? []) as Tracked[]) {
    const job = Array.isArray(a.jobs) ? a.jobs[0] : a.jobs;
    const title = job?.title ?? "une offre";
    const href = `/candidatures/${a.id}`;
    if (a.generation_state === "echec") todo.push({ key: `${a.id}-g`, href, text: `Préparation impossible : ${title}`, warn: true });
    else if (a.generation_state === "terminee" && a.status === "a_relire") todo.push({ key: `${a.id}-r`, href, text: `Documents à relire et valider : ${title}` });
    if (a.status === "prete" && a.draft_state !== "creee") todo.push({ key: `${a.id}-d`, href, text: `Créer le brouillon Gmail : ${title}` });
    if (a.draft_state === "echec") todo.push({ key: `${a.id}-e`, href, text: `Brouillon Gmail en échec : ${title}`, warn: true });
    if (a.draft_state === "creee" && a.status === "prete") todo.push({ key: `${a.id}-s`, href, text: `Brouillon créé : envoyez-le depuis Gmail, puis marquez la candidature envoyée (${title})` });
    const lastRun = [...(a.form_runs ?? [])].sort((x, y) => y.created_at.localeCompare(x.created_at))[0];
    if (lastRun?.state === "pret_pour_apercu" && a.status === "prete") todo.push({ key: `${a.id}-p`, href, text: `Formulaire rempli, à relire et envoyer vous-même : ${title}` });
    if (lastRun?.state === "main_a_lutilisateur" || lastRun?.state === "echec") todo.push({ key: `${a.id}-m`, href, text: `Formulaire : l'agent a besoin de vous (${title})`, warn: true });
    if (needsFollowUp(a, now)) todo.push({ key: `${a.id}-f`, href, text: `À relancer, envoyée il y a ${daysBetween(a.submitted_at!, now)} jours : ${title}` });
    if (job?.deadline && ["brouillon", "a_relire", "prete"].includes(a.status) && job.deadline >= today && job.deadline <= soon) {
      todo.push({ key: `${a.id}-l`, href, text: `Date limite le ${job.deadline} : ${title}`, warn: true });
    }
  }

  const level = autonomyLevel.safeParse(profile.data?.autonomy_level);
  const sub = subscriptionRow.safeParse(subscription.data);
  if (sub.success && sub.data.plan !== "essai") {
    const end = sub.data.current_period_end ? new Date(sub.data.current_period_end) : null;
    const left = end ? Math.ceil((end.getTime() - now.getTime()) / 86_400_000) : null;
    if (sub.data.status === "suspendue" || (left !== null && left < -3)) {
      todo.push({ key: "abo", href: "/abonnement", text: "Abonnement suspendu faute de paiement : réglez pour reprendre la préparation des candidatures", warn: true });
    } else if (sub.data.status === "active" && left !== null && left <= 7) {
      todo.push({ key: "abo", href: "/abonnement", text: left >= 0 ? `Abonnement à renouveler dans ${left} jour(s)` : "Abonnement échu : réglez dans les 3 jours pour ne pas être suspendu", warn: left < 0 });
    }
  }

  return (
    <>
      <header className="page-header">
        <h1>Tableau de bord</h1>
        <p className="muted">Vos offres et candidatures. Rien n&apos;est envoyé sans votre validation.</p>
      </header>

      <section className="stats">
        <div className="card stat">
          <span className="stat-value">{jobs.count ?? 0}</span>
          <span className="muted">offres repérées</span>
        </div>
        <div className="card stat">
          <span className="stat-value">{applications.count ?? 0}</span>
          <span className="muted">candidatures</span>
        </div>
        <div className="card stat">
          <span className="stat-value">{sub.success ? PLAN_LABELS[sub.data.plan] : "—"}</span>
          <span className="muted">abonnement</span>
        </div>
      </section>

      {todo.length > 0 && (
        <section className="card stack" aria-label="À faire">
          <h2>À faire</h2>
          <ul className="todo">
            {todo.map((t) => (
              <li key={t.key}>
                <Link href={t.href}>{t.text}</Link> {t.warn && <span className="badge warn">Attention</span>}
              </li>
            ))}
          </ul>
        </section>
      )}

      <section className="card">
        <h2>Pour commencer</h2>
        <ol className="steps">
          <li>
            <Link href="/profil">Importer votre CV</Link> pour construire votre profil maître.
          </li>
          <li>
            <Link href="/offres">Ajouter vos sources d&apos;offres</Link> : flux RSS, alertes e-mail, APIs d&apos;emploi.
          </li>
          <li>
            <Link href="/reglages">Choisir votre niveau d&apos;autonomie</Link> (actuellement :{" "}
            {level.success ? AUTONOMY_LABELS[level.data] : "non défini"}).
          </li>
        </ol>
      </section>
    </>
  );
}
