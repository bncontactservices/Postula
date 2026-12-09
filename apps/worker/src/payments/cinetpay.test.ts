import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { CinetPay, cinetpayConfig, toTransactionId } from "./cinetpay";
import { PaymentError } from "./provider";

const ORDER = "0b0f2c1e-6f1d-4d63-9a43-3a5f3c0d9e11";
let server: Server;
let base = "";
let reply: { path: string; body: unknown } = { path: "", body: {} };
const received: { path: string; body: Record<string, unknown> }[] = [];

beforeAll(async () => {
  server = createServer((req, res) => {
    let raw = "";
    req.on("data", (c) => (raw += c));
    req.on("end", () => {
      received.push({ path: req.url ?? "", body: JSON.parse(raw || "{}") });
      res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify(reply.body));
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterAll(() => server.close());

const provider = () => new CinetPay({ apiKey: "cle", siteId: "site", baseUrl: base });
const input = { orderId: ORDER, amountXof: 6500, description: "Postula Standard", notifyUrl: "https://app.test/api/paiement/notification", returnUrl: "https://app.test/abonnement" };

describe("CinetPay", () => {
  it("lit la configuration, sans clé : désactivé", () => {
    expect(cinetpayConfig({})).toBeNull();
    expect(cinetpayConfig({ CINETPAY_API_KEY: "a", CINETPAY_SITE_ID: "b" })?.baseUrl).toBe("https://api-checkout.cinetpay.com");
  });

  it("crée un lien : identifiant sans tirets, montant en XOF, adresses de retour", async () => {
    process.env.FORMS_ALLOW_LOCAL = "1";
    reply = { path: "", body: { code: "201", message: "CREATED", data: { payment_token: "tok", payment_url: `${base}/pay/tok` } } };
    const checkout = await provider().createCheckout(input);
    expect(checkout).toEqual({ providerRef: "tok", url: `${base}/pay/tok` });
    const sent = received.at(-1)!;
    expect(sent.path).toBe("/v2/payment");
    expect(sent.body).toMatchObject({
      apikey: "cle", site_id: "site", transaction_id: toTransactionId(ORDER), amount: 6500, currency: "XOF",
      notify_url: input.notifyUrl, return_url: input.returnUrl,
    });
    expect(String(sent.body.transaction_id)).not.toContain("-");
    delete process.env.FORMS_ALLOW_LOCAL;
  });

  it("refuse un lien qui n'est pas en https", async () => {
    reply = { path: "", body: { code: "201", data: { payment_token: "t", payment_url: "http://pay.example/x" } } };
    await expect(provider().createCheckout(input)).rejects.toBeInstanceOf(PaymentError);
    reply = { path: "", body: { code: "201", data: { payment_token: "t", payment_url: "javascript:alert(1)" } } };
    await expect(provider().createCheckout(input)).rejects.toBeInstanceOf(PaymentError);
  });

  it("refuse une création rejetée ou une réponse illisible", async () => {
    reply = { path: "", body: { code: "-1", message: "ERROR" } };
    await expect(provider().createCheckout(input)).rejects.toThrow(/refusée/);
  });

  it("vérification : payé seulement sur ACCEPTED, montant et devise relus", async () => {
    reply = { path: "", body: { code: "00", message: "SUCCES", data: { status: "ACCEPTED", amount: "6500", currency: "XOF" } } };
    expect(await provider().verify(ORDER)).toEqual({ status: "paid", amountXof: 6500, currency: "XOF" });
    expect(received.at(-1)!.path).toBe("/v2/payment/check");
    expect(received.at(-1)!.body.transaction_id).toBe(toTransactionId(ORDER));
  });

  it("vérification : refusé, en attente, inconnu ou code d'erreur ne valent jamais « payé »", async () => {
    const cases: [unknown, string][] = [
      [{ code: "00", data: { status: "REFUSED" } }, "failed"],
      [{ code: "00", data: { status: "WAITING_FOR_CUSTOMER" } }, "pending"],
      [{ code: "627", message: "TRANSACTION_CANCEL", data: { status: "REFUSED" } }, "failed"],
      [{ code: "625", message: "TRANSACTION_NOT_FOUND" }, "pending"],
      [{ code: "500", data: { status: "ACCEPTED", amount: "6500", currency: "XOF" } }, "pending"], // code d'erreur : pas de confiance
      [{}, "pending"],
    ];
    for (const [body, status] of cases) {
      reply = { path: "", body };
      expect((await provider().verify(ORDER)).status, JSON.stringify(body)).toBe(status);
    }
  });
});
