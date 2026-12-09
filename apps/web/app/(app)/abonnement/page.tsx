import { longDate } from "@postula/core";
import type { Metadata } from "next";
import { requireUser } from "@/lib/supabase/server";
import { AutoRefresh } from "../candidatures/auto-refresh";
import { abandonPayment, cancelSubscription, startPayment } from "./actions";

export const metadata: Metadata = { title: "Abonnement" };

const xof = (n: number) => `${new Intl.NumberFormat("fr-FR").format(n)} FCFA`;

const PLAN_LABELS: Record<string, string> = {
  essai: "Essai",
  standard: "Standard",
  complet: "Complet",
  unite: "Candidature à l'unité",
  suspendue: "Suspendu",
};
const ORDER_STATES: Record<string, string> = {
  a_creer: "Préparation du lien",
  en_attente: "En attente de paiement",
  payee: "Payée",
  echec: "Échec",
  expiree: "Expirée",
};

type Sub = { plan: string; status: string; period_end: string | null; used: number; quota: number; credits: number; drafts: boolean; forms: boolean };
type Price = { plan: string; amount_xof: number; quota: number; drafts: boolean; forms: boolean };
type Order = { id: string; plan: string; amount_xof: number; state: string; checkout_url: string | null; error: string | null; created_at: string };

const OFFERS: { plan: "standard" | "complet" | "unite"; title: string; points: (p: Price) => string[] }[] = [
  { plan: "standard", title: "Standard", points: (p) => [`${p.quota} candidatures préparées par mois`, "Veille quotidienne", "Brouillons Gmail avec pièces jointes"] },
  { plan: "complet", title: "Complet", points: (p) => [`${p.quota} candidatures préparées par mois`, "Remplissage de formulaires (niveau 3)", "Suivi et rappels"] },
  { plan: "unite", title: "À la candidature", points: () => ["Une candidature préparée de bout en bout", "Brouillon Gmail et formulaire inclus", "Sans abonnement"] },
];

export default async function AbonnementPage({ searchParams }: { searchParams: Promise<{ retour?: string; erreur?: string; quota?: string }> }) {
  const { retour, erreur, quota } = await searchParams;
  const { supabase } = await requireUser();
  const [{ data: subRows }, { data: prices }, { data: orders }] = await Promise.all([
    supabase.rpc("my_subscription"),
    supabase.from("plan_prices").select("plan, amount_xof, quota, drafts, forms"),
    supabase.from("payment_orders").select("id, plan, amount_xof, state, checkout_url, error, created_at").order("created_at", { ascending: false }).limit(8),
  ]);
  const sub = (subRows as Sub[] | null)?.[0];
  const priceOf = (plan: string) => (prices as Price[] | null)?.find((p) => p.plan === plan);
  const list = (orders ?? []) as Order[];
  const pending = list.find((o) => o.state === "a_creer" || o.state === "en_attente");
  const latest = list[0];

  return (
    <>
      {pending && <AutoRefresh seconds={5} />}
      <header className="page-header">
        <h1>Abonnement</h1>
        <p className="muted">Paiement par Wave, Orange Money ou carte, via un agrégateur de paiement. Aucun prélèvement automatique : vous payez à chaque échéance.</p>
      </header>

      {quota && (
        <p className="notice warn" role="alert">
          Vous avez atteint le nombre de candidatures préparées de votre offre. Choisissez une offre ou une candidature à l&apos;unité pour continuer.
        </p>
      )}
      {erreur && (
        <p className="notice error" role="alert">
          La demande de paiement n&apos;a pas pu être créée. Réessayez dans un moment.
        </p>
      )}

      {sub && (
        <section className="card stack">
          <h2>Votre offre</h2>
          <p>
            <span className="badge">{PLAN_LABELS[sub.plan] ?? sub.plan}</span>
            {sub.status === "annulee" && <span className="muted"> · annulé, non renouvelé</span>}
          </p>
          {sub.plan === "suspendue" ? (
            <p className="notice warn">
              Votre abonnement est suspendu faute de paiement : vos données sont conservées, mais l&apos;agent ne prépare plus de nouvelle
              candidature. Choisissez une offre ci-dessous pour reprendre.
            </p>
          ) : (
            <p className="muted">
              Candidatures préparées : <strong>{sub.used}</strong> / {sub.quota}
              {sub.plan === "essai" ? " au total pendant l'essai" : " sur la période en cours"}
              {sub.credits > 0 ? ` · ${sub.credits} candidature(s) à l'unité disponible(s)` : ""}
              {sub.period_end ? ` · échéance le ${longDate(sub.period_end.slice(0, 10))}` : ""}
            </p>
          )}
          {sub.plan === "essai" && <p className="muted small">L&apos;essai inclut le profil maître, la veille et 3 candidatures préparées ; les brouillons Gmail et les formulaires font partie des offres payantes.</p>}
          {(sub.plan === "standard" || sub.plan === "complet") && sub.status === "active" && (
            <form action={cancelSubscription}>
              <button type="submit" className="button ghost">
                Se désabonner (accès conservé jusqu&apos;à l&apos;échéance)
              </button>
            </form>
          )}
        </section>
      )}

      {pending ? (
        <section className="card stack">
          <h2>Paiement en cours</h2>
          {pending.state === "a_creer" ? (
            <p className="notice info" role="status">
              Préparation du lien de paiement ({xof(pending.amount_xof)}, {PLAN_LABELS[pending.plan]})… cela prend quelques secondes.
            </p>
          ) : (
            <>
              <p>
                {PLAN_LABELS[pending.plan]} : <strong>{xof(pending.amount_xof)}</strong>
              </p>
              {pending.checkout_url && (
                <p>
                  <a className="button primary" href={pending.checkout_url} rel="noopener noreferrer">
                    Payer avec Wave, Orange Money ou carte
                  </a>
                </p>
              )}
              <p className="muted small">
                Une fois le paiement effectué, l&apos;activation prend quelques instants : cette page se met à jour toute seule. Rien n&apos;est activé tant que
                le paiement n&apos;est pas vérifié par l&apos;agrégateur.
              </p>
            </>
          )}
          <form action={abandonPayment}>
            <input type="hidden" name="id" value={pending.id} />
            <button type="submit" className="button ghost">
              Annuler cette commande
            </button>
          </form>
        </section>
      ) : (
        <>
          {retour && latest && latest.state === "payee" && <p className="notice info">Paiement confirmé : votre offre est active.</p>}
          {retour && latest && latest.state === "echec" && (
            <p className="notice error" role="alert">
              {latest.error ?? "Le paiement n'a pas abouti."}
            </p>
          )}
          <section className="plans">
            {OFFERS.map((offer) => {
              const price = priceOf(offer.plan);
              if (!price) return null;
              return (
                <form key={offer.plan} action={startPayment} className="card stack">
                  <input type="hidden" name="plan" value={offer.plan} />
                  <h2>{offer.title}</h2>
                  <p className="stat-value">{xof(price.amount_xof)}{offer.plan === "unite" ? "" : " / mois"}</p>
                  <ul>
                    {offer.points(price).map((t) => (
                      <li key={t}>{t}</li>
                    ))}
                  </ul>
                  <button type="submit" className="button primary">
                    Choisir
                  </button>
                </form>
              );
            })}
          </section>
          <p className="muted small">Prix de lancement, susceptibles d&apos;évoluer. Le montant est fixé côté serveur au moment de la commande.</p>
        </>
      )}

      {list.length > 0 && (
        <section className="card stack">
          <h2>Historique</h2>
          <ul className="fieldlist">
            {list.map((o) => (
              <li key={o.id}>
                <span className="fieldlist-label">
                  {PLAN_LABELS[o.plan]} · {xof(o.amount_xof)}
                </span>
                <span className="muted">
                  {longDate(o.created_at.slice(0, 10))} · {ORDER_STATES[o.state] ?? o.state}
                </span>
              </li>
            ))}
          </ul>
        </section>
      )}
    </>
  );
}
