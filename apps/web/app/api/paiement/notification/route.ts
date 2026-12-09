import { supabaseEnv } from "@/lib/env";

// Page de notification de l'agrégateur de paiement. Elle ne confirme JAMAIS un paiement :
// elle signale seulement qu'une commande est à vérifier ; le worker la vérifie lui-même
// auprès de l'agrégateur (montant compris) avant d'activer quoi que ce soit. Un faux appel
// ne peut donc rien accorder. Réponse toujours 200, pour ne rien révéler et éviter les relances.

const HEX32 = /^[0-9a-f]{32}$/i;

function toUuid(raw: unknown): string | null {
  const value = typeof raw === "string" ? raw.trim() : "";
  if (HEX32.test(value)) {
    return `${value.slice(0, 8)}-${value.slice(8, 12)}-${value.slice(12, 16)}-${value.slice(16, 20)}-${value.slice(20)}`.toLowerCase();
  }
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value) ? value.toLowerCase() : null;
}

async function transactionId(request: Request): Promise<string | null> {
  const url = new URL(request.url);
  let raw: unknown = url.searchParams.get("cpm_trans_id") ?? url.searchParams.get("transaction_id");
  if (!raw && request.method === "POST") {
    const type = request.headers.get("content-type") ?? "";
    try {
      if (type.includes("json")) {
        const body = (await request.json()) as Record<string, unknown>;
        raw = body.cpm_trans_id ?? body.transaction_id;
      } else {
        const form = await request.formData();
        raw = form.get("cpm_trans_id") ?? form.get("transaction_id");
      }
    } catch {
      raw = null;
    }
  }
  return toUuid(raw);
}

async function handle(request: Request) {
  const id = await transactionId(request);
  if (id) {
    const { url, key } = supabaseEnv();
    await fetch(`${url}/rest/v1/rpc/payment_notified`, {
      method: "POST",
      headers: { apikey: key, authorization: `Bearer ${key}`, "content-type": "application/json" },
      body: JSON.stringify({ p_order: id }),
      signal: AbortSignal.timeout(5000),
    }).catch(() => undefined);
  }
  return new Response("OK", { status: 200 });
}

export const GET = handle;
export const POST = handle;
