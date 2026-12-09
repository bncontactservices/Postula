import { PaymentError, type Checkout, type CheckoutInput, type PaymentProvider, type Verification } from "./provider";

// Adaptateur CinetPay (API de paiement v2). Écrit d'après la documentation publique
// (initialisation, vérification, notification) SANS compte marchand : les noms de champs et
// les codes de réponse sont à confirmer en bac à sable avant la mise en production
// (voir README, « Paiement »). La vérification côté serveur est obligatoire chez CinetPay :
// la notification ne contient pas les valeurs de confiance du paiement.

type Config = { apiKey: string; siteId: string; baseUrl: string };

export function cinetpayConfig(env: Record<string, string | undefined> = process.env): Config | null {
  if (!env.CINETPAY_API_KEY || !env.CINETPAY_SITE_ID) return null;
  return {
    apiKey: env.CINETPAY_API_KEY,
    siteId: env.CINETPAY_SITE_ID,
    baseUrl: (env.PAYMENT_API_BASE || "https://api-checkout.cinetpay.com").replace(/\/$/, ""),
  };
}

/** Identifiant de transaction côté agrégateur : l'identifiant de la commande, sans tirets. */
export const toTransactionId = (orderId: string) => orderId.replaceAll("-", "");

async function post(config: Config, path: string, body: Record<string, unknown>): Promise<Record<string, unknown>> {
  let response: Response;
  try {
    response = await fetch(`${config.baseUrl}${path}`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ apikey: config.apiKey, site_id: config.siteId, ...body }),
      signal: AbortSignal.timeout(20_000),
    });
  } catch {
    throw new PaymentError("Le service de paiement est injoignable.");
  }
  const json = (await response.json().catch(() => null)) as Record<string, unknown> | null;
  if (!json || typeof json !== "object") throw new PaymentError("Réponse inattendue du service de paiement.");
  return json;
}

export class CinetPay implements PaymentProvider {
  readonly name = "cinetpay";
  constructor(private config: Config) {}

  async createCheckout(input: CheckoutInput): Promise<Checkout> {
    const json = await post(this.config, "/v2/payment", {
      transaction_id: toTransactionId(input.orderId),
      amount: input.amountXof,
      currency: "XOF",
      description: input.description,
      notify_url: input.notifyUrl,
      return_url: input.returnUrl,
      channels: "ALL",
      lang: "fr",
    });
    const data = json.data as { payment_url?: unknown; payment_token?: unknown } | undefined;
    if (String(json.code) !== "201" || typeof data?.payment_url !== "string") {
      throw new PaymentError(`Création du lien de paiement refusée (code ${String(json.code)}).`);
    }
    let url: URL;
    try {
      url = new URL(data.payment_url);
    } catch {
      throw new PaymentError("Lien de paiement invalide.");
    }
    // Le lien est montré à l'utilisateur : https uniquement.
    if (url.protocol !== "https:" && !(process.env.FORMS_ALLOW_LOCAL === "1" && url.hostname === "127.0.0.1")) {
      throw new PaymentError("Lien de paiement non sécurisé.");
    }
    return { providerRef: typeof data.payment_token === "string" ? data.payment_token : toTransactionId(input.orderId), url: url.toString() };
  }

  async verify(orderId: string): Promise<Verification> {
    const json = await post(this.config, "/v2/payment/check", { transaction_id: toTransactionId(orderId) });
    const data = json.data as { status?: unknown; amount?: unknown; currency?: unknown } | undefined;
    const status = typeof data?.status === "string" ? data.status.toUpperCase() : "";
    if (String(json.code) === "00" && status === "ACCEPTED") {
      const amount = Number(data?.amount);
      return {
        status: "paid",
        amountXof: Number.isFinite(amount) ? amount : null,
        currency: typeof data?.currency === "string" ? data.currency : null,
      };
    }
    if (status === "REFUSED" || status === "CANCELED" || status === "CANCELLED") {
      return { status: "failed", amountXof: null, currency: null };
    }
    // « WAITING_FOR_CUSTOMER », transaction inconnue (client pas encore passé) ou autre : on attend.
    return { status: "pending", amountXof: null, currency: null };
  }
}
