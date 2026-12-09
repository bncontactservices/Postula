import { randomBytes } from "node:crypto";
import { describe, expect, it } from "vitest";
import { TokenCryptoError, decryptToken, encryptToken } from "./crypto";
import { defaultEmailDraft, extractEmails, isValidEmail, needsFollowUp } from "./envoi";

const key = randomBytes(32).toString("base64");

describe("chiffrement des jetons", () => {
  it("chiffre puis déchiffre, et ne laisse rien de lisible", () => {
    const blob = encryptToken("1//refresh-token-secret", key);
    expect(blob.startsWith("v1:")).toBe(true);
    expect(blob).not.toContain("refresh-token-secret");
    expect(decryptToken(blob, key)).toBe("1//refresh-token-secret");
  });

  it("deux chiffrements du même jeton diffèrent (IV aléatoire)", () => {
    expect(encryptToken("x", key)).not.toBe(encryptToken("x", key));
  });

  it("refuse une mauvaise clé, une donnée altérée ou une clé mal formée", () => {
    const blob = encryptToken("secret", key);
    expect(() => decryptToken(blob, randomBytes(32).toString("base64"))).toThrow(TokenCryptoError);
    const [v, iv, tag, data] = blob.split(":");
    const flipped = Buffer.from(data!, "base64");
    flipped[0] = flipped[0]! ^ 1;
    expect(() => decryptToken([v, iv, tag, flipped.toString("base64")].join(":"), key)).toThrow(TokenCryptoError);
    expect(() => decryptToken("n'importe quoi", key)).toThrow(TokenCryptoError);
    expect(() => encryptToken("x", "trop-court")).toThrow(/32 octets/);
    expect(() => encryptToken("x", undefined)).toThrow(TokenCryptoError);
  });
});

describe("extractEmails", () => {
  it("trouve les adresses utiles et ignore les adresses automatiques", () => {
    const text = "Envoyez votre dossier à Recrutement@Horizon.ORG, ou à rh@horizon.org. Ne pas écrire à noreply@horizon.org ni à logo@cdn.png.";
    expect(extractEmails(text)).toEqual(["recrutement@horizon.org", "rh@horizon.org"]);
  });
  it("retire la ponctuation finale et borne le nombre", () => {
    expect(extractEmails("Contact : jobs@acme.com.")).toEqual(["jobs@acme.com"]);
    expect(extractEmails(Array.from({ length: 20 }, (_, i) => `a${i}@acme.com`).join(" "), 3)).toHaveLength(3);
  });
});

describe("isValidEmail", () => {
  it("refuse sauts de ligne, espaces et adresses sans domaine", () => {
    expect(isValidEmail("rh@horizon.org")).toBe(true);
    for (const bad of ["rh@horizon", "rh@@x.org", "a@b.org\nBcc: x@y.org", "a b@c.org", "", "x@y.org,z@w.org"]) {
      expect(isValidEmail(bad)).toBe(false);
    }
  });
});

describe("defaultEmailDraft et relance", () => {
  it("propose un objet et un message sans rien inventer", () => {
    const d = defaultEmailDraft({ jobTitle: "Chargé MEAL\n(Dakar)", name: "Aminata Diallo", phone: "+221 77 000 00 00" });
    expect(d.subject).toBe("Candidature – Chargé MEAL (Dakar)");
    expect(d.subject).not.toMatch(/[\r\n]/);
    expect(d.body).toContain("Aminata Diallo\n+221 77 000 00 00");
    expect(d.body).toContain("ci-joint mon CV et ma lettre");
  });
  it("signale à relancer après 10 jours sans réponse seulement", () => {
    const now = new Date("2026-12-20T00:00:00Z");
    expect(needsFollowUp({ status: "envoyee", submitted_at: "2026-12-09T00:00:00Z" }, now)).toBe(true);
    expect(needsFollowUp({ status: "envoyee", submitted_at: "2026-12-15T00:00:00Z" }, now)).toBe(false);
    expect(needsFollowUp({ status: "entretien", submitted_at: "2026-12-01T00:00:00Z" }, now)).toBe(false);
    expect(needsFollowUp({ status: "envoyee", submitted_at: null }, now)).toBe(false);
  });
});
