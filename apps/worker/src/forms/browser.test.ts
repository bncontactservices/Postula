import { createServer, type Server } from "node:http";
import { readFileSync } from "node:fs";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { buildFormPlan, formPlanSchema } from "@postula/core";
import { masterProfileDataSchema } from "@postula/core";
import { FormBrowser, PageBlockedError, assertAllowedUrl, browserExecutable } from "./browser";

const page = readFileSync(new URL("../../test-fixtures/candidature.html", import.meta.url), "utf8");
const hits: { method: string; url: string }[] = [];
let server: Server;
let base = "";

const profile = masterProfileDataSchema.parse({
  identite: { nom: "Aminata Diallo", email: "aminata@exemple.org", telephone: "+221 77 000 00 00", ville: "Dakar", pays: "Sénégal" },
});

beforeAll(async () => {
  process.env.FORMS_ALLOW_LOCAL = "1";
  server = createServer((req, res) => {
    hits.push({ method: req.method ?? "", url: req.url ?? "" });
    if (req.url === "/") {
      res.writeHead(200, { "content-type": "text/html; charset=utf-8" }).end(page);
    } else res.writeHead(204).end();
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/`;
});
afterAll(() => {
  server.close();
  delete process.env.FORMS_ALLOW_LOCAL;
});

describe("adresses autorisées", () => {
  it("refuse http, les adresses locales, privées et LinkedIn en production", async () => {
    delete process.env.FORMS_ALLOW_LOCAL;
    for (const url of ["http://exemple.org/", "https://127.0.0.1/", "https://localhost/", "https://10.0.0.1/", "https://www.linkedin.com/jobs/1", "https://u:p@exemple.org/", "javascript:alert(1)", "file:///etc/passwd"]) {
      await expect(assertAllowedUrl(url), url).rejects.toBeInstanceOf(PageBlockedError);
    }
    process.env.FORMS_ALLOW_LOCAL = "1";
  });
  it("laisse passer data: et blob: (ressources de la page)", async () => {
    await expect(assertAllowedUrl("data:text/plain,a")).resolves.toBeUndefined();
  });
});

describe.skipIf(!browserExecutable())("navigateur", () => {
  it("détecte les champs, remplit, joint, ne clique rien et ne laisse sortir aucune donnée", async () => {
    hits.length = 0;
    const browser = await FormBrowser.open();
    try {
      await browser.goto(base);
      const snap = await browser.snapshot();
      const byLabel = (l: string) => snap.fields.find((f) => f.label.startsWith(l));
      expect(snap.fields.map((f) => f.type)).toEqual(
        expect.arrayContaining(["text", "email", "tel", "select", "file", "radio", "checkbox"]),
      );
      expect(snap.fields.some((f) => f.label === "")).toBe(false);
      expect(byLabel("Prénom")).toMatchObject({ required: true, maxLength: 40, type: "text" });
      expect(byLabel("Pays de résidence")!.options).toEqual(["Sénégal", "Mali"]);
      expect(byLabel("Casier judiciaire")).toBeDefined(); // légende reprise
      expect(snap.hasPassword).toBe(false);
      expect(snap.hasCaptcha).toBe(false);

      const raw = formPlanSchema.parse({
        etat: "pret_pour_apercu",
        actions: [
          { champ_id: byLabel("Prénom")!.id, action: "remplir", valeur: "{{prenom}}" },
          { champ_id: byLabel("Adresse e-mail")!.id, action: "remplir", valeur: "{{email}}" },
          { champ_id: byLabel("Téléphone")!.id, action: "remplir", valeur: "{{telephone}}" },
          { champ_id: byLabel("Pays de résidence")!.id, action: "remplir", valeur: "{{pays}}" },
          { champ_id: byLabel("Votre CV")!.id, action: "joindre", fichier_id: "cv" },
          { champ_id: byLabel("Lettre")!.id, action: "joindre", fichier_id: "lettre" },
          // Le modèle (ou la page) pousse à remplir des champs sensibles : le code refuse.
          { champ_id: byLabel("Prétentions")!.id, action: "remplir", valeur: "500000", source_ref: "e1" },
          { champ_id: byLabel("J'accepte")!.id, action: "remplir", valeur: "oui" },
        ],
      });
      const plan = buildFormPlan(raw, snap.fields, { profile, answers: [], files: { cv: true, lettre: true } });
      const pdf = new TextEncoder().encode("%PDF-1.4 test");
      const filled = await browser.fill(plan.fields, [
        { kind: "cv", name: "CV - Aminata Diallo.pdf", bytes: pdf },
        { kind: "lettre", name: "Lettre - Aminata Diallo.pdf", bytes: pdf },
      ]);

      const action = (l: string) => filled.find((f) => f.label.startsWith(l))!.action;
      expect(["Prénom", "Adresse e-mail", "Téléphone", "Pays", "Votre CV", "Lettre"].map(action)).toEqual([
        "remplir", "remplir", "remplir", "remplir", "joindre", "joindre",
      ]);
      expect(["Prétentions", "Casier", "J'accepte"].map(action)).toEqual(["demander", "demander", "demander"]);

      const shot = await browser.screenshot();
      expect(shot.subarray(1, 4).toString()).toBe("PNG");

      // Rien n'a quitté le navigateur, hors lecture de la page elle-même.
      await new Promise((r) => setTimeout(r, 300));
      expect(hits.filter((h) => h.method !== "GET")).toEqual([]);
      expect(hits.some((h) => h.url === "/espion" || h.url === "/soumis" || h.url === "/envoi")).toBe(false);
      expect(browser.blocked.posts).toBeGreaterThan(0); // les envois de la page ont été bloqués
    } finally {
      await browser.close();
    }
  });

  it("refuse une redirection vers une adresse interdite", async () => {
    const browser = await FormBrowser.open();
    try {
      await expect(browser.goto("https://10.0.0.1/")).rejects.toBeInstanceOf(PageBlockedError);
    } finally {
      await browser.close();
    }
  });
});
