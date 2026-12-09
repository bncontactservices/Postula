import { describe, expect, it } from "vitest";
import { checkEnv, parseEnvFile } from "../../scripts/check-env.mjs";

const key32 = Buffer.alloc(32, 7).toString("base64");

const web = {
  NEXT_PUBLIC_SUPABASE_URL: "https://abc.supabase.co",
  NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: "sb_publishable_xxx",
};
const worker = {
  NODE_ENV: "production",
  SUPABASE_URL: "https://abc.supabase.co",
  SUPABASE_SERVICE_ROLE_KEY: "sb_secret_xxx",
};

describe("contrôle de configuration avant mise en ligne", () => {
  it("accepte une configuration minimale du web et du worker", () => {
    expect(checkEnv("web", web).errors).toEqual([]);
    expect(checkEnv("worker", worker).errors).toEqual([]);
  });

  it("refuse les adresses locales et http", () => {
    expect(checkEnv("web", { ...web, NEXT_PUBLIC_SUPABASE_URL: "http://127.0.0.1:55621" }).errors.join()).toMatch(/https publique/);
    expect(checkEnv("worker", { ...worker, SUPABASE_URL: "http://localhost:54321" }).errors.join()).toMatch(/https publique/);
  });

  it("n'accepte jamais de secret du worker ou du paiement dans le web", () => {
    const errors = checkEnv("web", { ...web, SUPABASE_SERVICE_ROLE_KEY: "x", CINETPAY_API_KEY: "y" }).errors.join("\n");
    expect(errors).toMatch(/SUPABASE_SERVICE_ROLE_KEY ne doit jamais/);
    expect(errors).toMatch(/CINETPAY_API_KEY ne doit jamais/);
  });

  it("détecte une clé de service passée à la place de la clé publique", () => {
    const payload = Buffer.from(JSON.stringify({ role: "service_role" })).toString("base64url");
    const jwt = `eyJhbGciOiJIUzI1NiJ9.${payload}.sig`;
    expect(checkEnv("web", { ...web, NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: jwt }).errors.join()).toMatch(/clé de service/);
  });

  it("exige la clé de service du worker, et refuse les réglages de test", () => {
    expect(checkEnv("worker", { SUPABASE_URL: worker.SUPABASE_URL }).errors.join()).toMatch(/SUPABASE_SERVICE_ROLE_KEY manque/);
    const errors = checkEnv("worker", { ...worker, FORMS_ALLOW_LOCAL: "1", ANTHROPIC_BASE_URL: "http://x", GOOGLE_REVOKE_URL: "http://y" }).errors.join("\n");
    expect(errors).toMatch(/FORMS_ALLOW_LOCAL/);
    expect(errors).toMatch(/ANTHROPIC_BASE_URL est réservée aux tests/);
    expect(errors).toMatch(/GOOGLE_REVOKE_URL est réservée aux tests/);
  });

  it("vérifie la clé de chiffrement et la complétude des variables Google", () => {
    expect(checkEnv("worker", { ...worker, TOKEN_ENCRYPTION_KEY: "trop-court" }).errors.join()).toMatch(/32 octets/);
    const partial = checkEnv("worker", { ...worker, GOOGLE_CLIENT_ID: "id" }).errors.join("\n");
    expect(partial).toMatch(/GOOGLE_CLIENT_SECRET manque/);
    expect(partial).toMatch(/TOKEN_ENCRYPTION_KEY manque/);
    expect(checkEnv("worker", { ...worker, GOOGLE_CLIENT_ID: "id", GOOGLE_CLIENT_SECRET: "s", TOKEN_ENCRYPTION_KEY: key32 }).errors).toEqual([]);
  });

  it("le paiement demande toutes ses variables et une origine https", () => {
    const partial = checkEnv("worker", { ...worker, PAYMENT_PROVIDER: "cinetpay" }).errors.join("\n");
    expect(partial).toMatch(/CINETPAY_API_KEY manque/);
    expect(partial).toMatch(/APP_URL manque/);
    const ok = checkEnv("worker", { ...worker, PAYMENT_PROVIDER: "cinetpay", CINETPAY_API_KEY: "k", CINETPAY_SITE_ID: "s", APP_URL: "https://app.exemple.org" });
    expect(ok.errors).toEqual([]);
    expect(ok.warnings.join()).toMatch(/non validé/);
    expect(checkEnv("worker", { ...worker, PAYMENT_PROVIDER: "cinetpay", CINETPAY_API_KEY: "k", CINETPAY_SITE_ID: "s", APP_URL: "http://app.exemple.org" }).errors.join()).toMatch(/APP_URL/);
  });

  it("avertit sur un navigateur sans bac à sable", () => {
    const r = checkEnv("worker", { ...worker, BROWSER_EXECUTABLE_PATH: "/usr/bin/chromium", BROWSER_NO_SANDBOX: "1" });
    expect(r.errors).toEqual([]);
    expect(r.warnings.join()).toMatch(/bac à sable/);
  });

  it("lit un fichier .env sans afficher de valeur", () => {
    const env = parseEnvFile('# commentaire\nA=1\nB="deux mots"\n\nC=\n');
    expect(env).toEqual({ A: "1", B: "deux mots", C: "" });
    const out = JSON.stringify(checkEnv("worker", { ...worker, SUPABASE_SERVICE_ROLE_KEY: "VALEUR-SECRETE", FORMS_ALLOW_LOCAL: "1" }));
    expect(out).not.toContain("VALEUR-SECRETE");
  });
});
