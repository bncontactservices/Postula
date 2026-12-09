import { db, log } from "./db";
import { CinetPay, cinetpayConfig } from "./payments/cinetpay";
import { PaymentError, type PaymentProvider } from "./payments/provider";

// Paiements : création du lien, vérification auprès de l'agrégateur, suspension des impayés.
// C'est le seul endroit qui active un abonnement, et seulement après une vérification
// serveur à serveur dont le montant correspond à la commande.

const POLL_SECONDS = Number(process.env.PAYMENT_POLL_SECONDS ?? 120);
const EXPIRE_HOURS = 24;
const MAX_PER_TICK = 20;

export function paymentProvider(env: Record<string, string | undefined> = process.env): PaymentProvider | null {
  if ((env.PAYMENT_PROVIDER ?? "cinetpay") !== "cinetpay") return null;
  const config = cinetpayConfig(env);
  return config && env.APP_URL ? new CinetPay(config) : null;
}

export function paymentsConfigured(): boolean {
  return paymentProvider() !== null;
}

type Order = {
  id: string;
  user_id: string | null;
  plan: string;
  amount_xof: number;
  state: string;
  created_at: string;
  verify_requested_at: string | null;
  last_checked_at: string | null;
};

const PLAN_LABELS: Record<string, string> = { standard: "Standard", complet: "Complet", unite: "Candidature à l'unité" };

async function createLinks(provider: PaymentProvider, appUrl: string): Promise<number> {
  const { data } = await db.from("payment_orders").select("id, plan, amount_xof").eq("state", "a_creer").limit(MAX_PER_TICK);
  let n = 0;
  for (const o of data ?? []) {
    try {
      const checkout = await provider.createCheckout({
        orderId: o.id,
        amountXof: o.amount_xof,
        description: `Postula ${PLAN_LABELS[o.plan] ?? o.plan}`,
        notifyUrl: `${appUrl}/api/paiement/notification`,
        returnUrl: `${appUrl}/abonnement?retour=1`,
      });
      await db
        .from("payment_orders")
        .update({ state: "en_attente", provider: provider.name, provider_ref: checkout.providerRef, checkout_url: checkout.url })
        .eq("id", o.id)
        .eq("state", "a_creer");
      n++;
    } catch (e) {
      log(`paiement ${o.id.slice(0, 8)} : ${e instanceof Error ? e.message : e}`);
      await db
        .from("payment_orders")
        .update({ state: "echec", error: "Le lien de paiement n'a pas pu être créé. Réessayez dans un moment." })
        .eq("id", o.id);
    }
  }
  return n;
}

async function verifyOrders(provider: PaymentProvider, now: Date): Promise<number> {
  const stale = new Date(now.getTime() - POLL_SECONDS * 1000).toISOString();
  const { data } = await db
    .from("payment_orders")
    .select("id, user_id, plan, amount_xof, state, created_at, verify_requested_at, last_checked_at")
    .eq("state", "en_attente")
    .or(`verify_requested_at.not.is.null,last_checked_at.is.null,last_checked_at.lt.${stale}`)
    .limit(MAX_PER_TICK);

  let settled = 0;
  for (const o of (data ?? []) as Order[]) {
    // Notification reçue depuis la dernière vérification, ou relecture périodique.
    const notified = o.verify_requested_at && (!o.last_checked_at || o.verify_requested_at > o.last_checked_at);
    if (!notified && o.last_checked_at && o.last_checked_at >= stale) continue;
    try {
      const result = await provider.verify(o.id);
      if (result.status === "paid") {
        if ((result.currency ?? "XOF") !== "XOF" || result.amountXof === null || result.amountXof < o.amount_xof) {
          log(`paiement ${o.id.slice(0, 8)} : montant reçu ${result.amountXof} ${result.currency}, attendu ${o.amount_xof} XOF : refusé`);
          await db
            .from("payment_orders")
            .update({ state: "echec", error: "Le montant reçu ne correspond pas à la commande : contactez le support.", last_checked_at: now.toISOString() })
            .eq("id", o.id);
          continue;
        }
        const { data: ok, error } = await db.rpc("settle_order", { p_order: o.id, p_provider: provider.name, p_provider_ref: o.id.replaceAll("-", "") });
        if (error) throw new Error(error.message);
        if (ok) {
          settled++;
          log(`paiement ${o.id.slice(0, 8)} : confirmé (${o.plan})`);
        }
      } else if (result.status === "failed") {
        await db.from("payment_orders").update({ state: "echec", error: "Paiement refusé ou annulé.", last_checked_at: now.toISOString() }).eq("id", o.id);
      } else if (new Date(o.created_at).getTime() < now.getTime() - EXPIRE_HOURS * 3_600_000) {
        await db.from("payment_orders").update({ state: "expiree", last_checked_at: now.toISOString() }).eq("id", o.id);
      } else {
        await db.from("payment_orders").update({ last_checked_at: now.toISOString() }).eq("id", o.id);
      }
    } catch (e) {
      const known = e instanceof PaymentError;
      log(`paiement ${o.id.slice(0, 8)} : vérification impossible (${known ? e.message : e instanceof Error ? e.message : e})`);
      await db.from("payment_orders").update({ last_checked_at: now.toISOString() }).eq("id", o.id);
    }
  }
  return settled;
}

/** Un passage de paiement : liens à créer, commandes à vérifier, abonnements impayés. */
export async function processPayments(now = new Date()): Promise<{ links: number; settled: number; suspended: number }> {
  // Les impayés sont suspendus même sans agrégateur configuré.
  const { data: suspended } = await db.rpc("suspend_overdue");
  const provider = paymentProvider();
  const appUrl = process.env.APP_URL?.replace(/\/$/, "");
  if (!provider || !appUrl) return { links: 0, settled: 0, suspended: Number(suspended ?? 0) };
  const links = await createLinks(provider, appUrl);
  const settled = await verifyOrders(provider, now);
  return { links, settled, suspended: Number(suspended ?? 0) };
}
