import { AUTONOMY_LABELS, autonomyLevel, subscriptionRow } from "@postula/core";
import type { Metadata } from "next";
import Link from "next/link";
import { requireUser } from "@/lib/supabase/server";

export const metadata: Metadata = { title: "Tableau de bord" };

const PLAN_LABELS = { essai: "Essai", standard: "Standard", complet: "Complet" } as const;

export default async function TableauDeBord() {
  const { supabase } = await requireUser();

  // Chaque requête passe par les règles d'accès : seules les lignes de
  // l'utilisateur connecté sont comptées.
  const [jobs, applications, profile, subscription] = await Promise.all([
    supabase.from("jobs").select("id", { count: "exact", head: true }),
    supabase.from("applications").select("id", { count: "exact", head: true }),
    supabase.from("profiles").select("autonomy_level").single(),
    supabase.from("subscriptions").select("user_id, plan, status, current_period_end, provider, provider_ref").single(),
  ]);

  const level = autonomyLevel.safeParse(profile.data?.autonomy_level);
  const sub = subscriptionRow.safeParse(subscription.data);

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
