import { describe, expect, it } from "vitest";
import type { z } from "zod";
import { canonicalUrl, findDeadline, htmlToText, parseFeed } from "./feed";
import { masterProfileDataSchema, profileFromExtraction, extractionOutputSchema } from "./master-profile";
import { analysisOutputSchema, finalizeAnalysis, type AnalysisOutput } from "./scoring";
import { SourceUrlError, assertSourceUrl, isPrivateIp } from "./url-safety";

describe("assertSourceUrl", () => {
  it("accepte une adresse https publique", () => {
    expect(assertSourceUrl("https://reliefweb.int/jobs/rss.xml").hostname).toBe("reliefweb.int");
  });

  it.each([
    ["http://exemple.org/flux", /https/],
    ["https://user:pass@exemple.org/flux", /identifiants/],
    ["https://localhost/flux", /locales/],
    ["https://intranet/flux", /locales/],
    ["https://serveur.local/flux", /locales/],
    ["https://127.0.0.1/flux", /nom de domaine/],
    ["https://169.254.169.254/latest/meta-data", /nom de domaine/],
    ["https://[::1]/flux", /nom de domaine/],
    ["https://exemple.org:8443/flux", /443/],
    ["ceci n'est pas une adresse", /invalide/],
    ["file:///etc/passwd", /https/],
  ])("refuse %s", (url, message) => {
    expect(() => assertSourceUrl(url)).toThrow(SourceUrlError);
    expect(() => assertSourceUrl(url)).toThrow(message);
  });

  it("refuse LinkedIn et ses sous-domaines, quelle que soit la casse", () => {
    for (const url of ["https://www.linkedin.com/jobs/search", "https://LinkedIn.com/jobs", "https://fr.linkedin.com/jobs"]) {
      expect(() => assertSourceUrl(url)).toThrow(/LinkedIn/);
    }
    expect(() => assertSourceUrl("https://notlinkedin.com/jobs")).not.toThrow();
  });
});

describe("isPrivateIp", () => {
  it.each(["10.0.0.1", "127.0.0.1", "172.16.5.4", "172.31.255.255", "192.168.1.1", "169.254.169.254", "100.64.0.1", "0.0.0.0", "::1", "fe80::1", "fd12::1", "::ffff:10.0.0.1", "224.0.0.1"])(
    "%s est privée",
    (ip) => expect(isPrivateIp(ip)).toBe(true),
  );
  it.each(["8.8.8.8", "172.32.0.1", "93.184.216.34", "2606:4700:4700::1111", "::ffff:8.8.8.8"])("%s est publique", (ip) =>
    expect(isPrivateIp(ip)).toBe(false),
  );
});

const RSS = `<?xml version="1.0"?>
<rss version="2.0" xmlns:content="http://purl.org/rss/1.0/modules/content/"><channel><title>Offres</title>
<item><title>Chargé de suivi-évaluation</title><link>https://emploi.example/offres/12?utm_source=rss&amp;id=12#haut</link>
<description><![CDATA[<p>ONG Horizon recrute à Dakar.</p><p>Date limite : 15/01/2027</p>]]></description></item>
<item><title>Chargé de suivi-évaluation (doublon)</title><link>https://emploi.example/offres/12?id=12</link></item>
<item><title>Lien dangereux</title><link>javascript:alert(1)</link></item>
<item><title></title><link>https://emploi.example/offres/sans-titre</link></item>
<item><title>Sans lien</title></item>
<item><title>Analyste</title><link>/offres/13</link><content:encoded>Offre &amp; missions&nbsp;: données</content:encoded></item>
</channel></rss>`;

const ATOM = `<feed xmlns="http://www.w3.org/2005/Atom"><entry><title>Responsable MEAL</title>
<link rel="alternate" href="https://emploi.example/offres/20"/><author><name>Fondation Sahel</name></author>
<summary>Clôture le 2027-02-01</summary></entry></feed>`;

describe("parseFeed", () => {
  const items = parseFeed(RSS, "https://emploi.example/rss.xml");

  it("nettoie les adresses, retire les doublons, les liens dangereux et les offres sans titre", () => {
    expect(items.map((i) => i.url)).toEqual([
      "https://emploi.example/offres/12?id=12",
      "https://emploi.example/offres/13",
    ]);
  });

  it("extrait le texte sans balises et la date limite", () => {
    expect(items[0]!.text).toContain("ONG Horizon recrute à Dakar.");
    expect(items[0]!.text).not.toContain("<p>");
    expect(items[0]!.deadline).toBe("2027-01-15");
    expect(items[1]!.text).toBe("Offre & missions : données");
  });

  it("lit un flux Atom", () => {
    const [entry] = parseFeed(ATOM, "https://emploi.example/atom");
    expect(entry).toMatchObject({ url: "https://emploi.example/offres/20", employer: "Fondation Sahel", deadline: "2027-02-01" });
  });

  it("refuse un document qui n'est pas un flux", () => {
    expect(() => parseFeed("<html><body>Bonjour</body></html>", "https://exemple.org/")).toThrow(/pas un flux/);
    expect(() => parseFeed("pas du xml du tout", "https://exemple.org/")).toThrow();
  });

  it("ne développe pas une explosion d'entités", () => {
    const bomb = `<?xml version="1.0"?><!DOCTYPE r [<!ENTITY a "aaaaaaaaaa"><!ENTITY b "&a;&a;&a;&a;&a;&a;&a;&a;&a;&a;"><!ENTITY c "&b;&b;&b;&b;&b;&b;&b;&b;&b;&b;"><!ENTITY d "&c;&c;&c;&c;&c;&c;&c;&c;&c;&c;"><!ENTITY e "&d;&d;&d;&d;&d;&d;&d;&d;&d;&d;"><!ENTITY f "&e;&e;&e;&e;&e;&e;&e;&e;&e;&e;">]>
<rss><channel><item><title>&f;</title><link>https://exemple.org/x</link></item></channel></rss>`;
    let result: unknown;
    try {
      result = parseFeed(bomb, "https://exemple.org/");
    } catch {
      return; // refusé : acceptable
    }
    const title = (result as { title: string }[])[0]?.title ?? "";
    expect(title.length).toBeLessThanOrEqual(300);
  });
});

describe("helpers de flux", () => {
  it("htmlToText retire scripts et styles", () => {
    expect(htmlToText("<script>alert(1)</script><style>p{}</style><b>Bonjour</b>&eacute;")).toContain("Bonjour");
    expect(htmlToText("<script>alert(1)</script>x")).toBe("x");
  });
  it("canonicalUrl rejette les protocoles autres que http et https", () => {
    expect(canonicalUrl("ftp://exemple.org/x")).toBeNull();
    expect(canonicalUrl("data:text/html,x")).toBeNull();
  });
  it("findDeadline ignore les dates impossibles", () => {
    expect(findDeadline("Date limite : 31/02/2027")).toBe("");
    expect(findDeadline("deadline: 2027-13-40")).toBe("");
    expect(findDeadline("Sans date")).toBe("");
  });
});

// --- Score -----------------------------------------------------------------

const profile = (() => {
  let n = 0;
  return profileFromExtraction(
    extractionOutputSchema.parse({
      profil: {
        identite: { nom: "A. Diallo", email: "a@exemple.org" },
        experiences: [{ titre: "Chargé de suivi-évaluation", employeur: "ONG X", debut: "2019" }],
        formations: [{ diplome: "Master statistiques", etablissement: "UCAD" }],
        competences: [{ nom: "Stata" }],
      },
    }),
    () => `r${++n}`,
  );
})();
const REF_EXP = profile.experiences[0]!.id;
const REF_FORM = profile.formations[0]!.id;
const REF_SKILL = profile.competences[0]!.id;

const analysis = (over: Partial<z.input<typeof analysisOutputSchema>> = {}): AnalysisOutput =>
  analysisOutputSchema.parse({
    offre: { intitule: "Chargé MEAL", date_limite: "2027-06-30" },
    exigences: [
      { texte: "Master en statistiques", niveau: "obligatoire", couverture: "couverte", source_refs: [REF_FORM] },
      { texte: "3 ans en suivi-évaluation", niveau: "obligatoire", couverture: "couverte", source_refs: [REF_EXP] },
      { texte: "Maîtrise de Stata", niveau: "souhaitable", couverture: "couverte", source_refs: [REF_SKILL] },
    ],
    correspondance_preferences: 1,
    justification: "Profil très proche.",
    ...over,
  });

describe("finalizeAnalysis", () => {
  const today = "2026-12-09";

  it("donne 100 quand tout est couvert et référencé", () => {
    const r = finalizeAnalysis(analysis(), profile, today);
    expect(r).toMatchObject({ score: 100, statut: "ouverte", lacunes: [], plafond: null });
  });

  it("compétence absente : citée dans les lacunes, score réduit (obligatoires 70 %)", () => {
    const r = finalizeAnalysis(
      analysis({
        exigences: [
          { texte: "Master en statistiques", niveau: "obligatoire", eliminatoire: false, couverture: "couverte", source_refs: [REF_FORM] },
          { texte: "Expérience DHIS2", niveau: "obligatoire", eliminatoire: false, couverture: "absente", source_refs: [] },
          { texte: "CommCare", niveau: "souhaitable", eliminatoire: false, couverture: "absente", source_refs: [] },
        ],
      }),
      profile,
      today,
    );
    // 70 × 0,5 + 20 × 0 + 10 × 1 = 45
    expect(r.score).toBe(45);
    expect(r.lacunes).toEqual(["Expérience DHIS2", "CommCare"]);
  });

  it("exigence éliminatoire absente : score plafonné à 40 avec le motif", () => {
    const r = finalizeAnalysis(
      analysis({
        exigences: [
          { texte: "Doctorat exigé", niveau: "obligatoire", eliminatoire: true, couverture: "absente", source_refs: [] },
          { texte: "Stata", niveau: "obligatoire", eliminatoire: false, couverture: "couverte", source_refs: [REF_SKILL] },
          { texte: "R", niveau: "souhaitable", eliminatoire: false, couverture: "couverte", source_refs: [REF_SKILL] },
        ],
      }),
      profile,
      today,
    );
    expect(r.score).toBe(40);
    expect(r.plafond).toBe("Exigence éliminatoire non couverte : Doctorat exigé");
  });

  it("une couverture sans référence valide est ramenée à « absente » (règle de traçabilité)", () => {
    const r = finalizeAnalysis(
      analysis({
        exigences: [{ texte: "Master", niveau: "obligatoire", couverture: "couverte", source_refs: ["inventé-123"] }],
      }),
      profile,
      today,
    );
    expect(r.exigences[0]).toMatchObject({ couverture: "absente", source_refs: [] });
    expect(r.lacunes).toEqual(["Master"]);
    expect(r.avertissements.some((a) => a.includes("aucune référence valide"))).toBe(true);
  });

  it("offre expirée, date absente ou illisible : statut « à vérifier »", () => {
    expect(finalizeAnalysis(analysis({ offre: { ...analysis().offre, date_limite: "2026-01-01" } }), profile, today).statut).toBe("a_verifier");
    expect(finalizeAnalysis(analysis({ offre: { ...analysis().offre, date_limite: "" } }), profile, today).statut).toBe("a_verifier");
    expect(finalizeAnalysis(analysis({ offre: { ...analysis().offre, date_limite: "bientôt" } }), profile, today).statut).toBe("a_verifier");
    expect(finalizeAnalysis(analysis({ offre: { ...analysis().offre, date_limite: today } }), profile, today).statut).toBe("ouverte");
  });

  it("aucune exigence extraite : score 0, à vérifier", () => {
    const r = finalizeAnalysis(analysis({ exigences: [] }), profile, today);
    expect(r).toMatchObject({ score: 0, statut: "a_verifier" });
  });

  it("le score reste entre 0 et 100 et les préférences pèsent 10 points", () => {
    expect(finalizeAnalysis(analysis({ correspondance_preferences: 0 }), profile, today).score).toBe(90);
  });

  it("refuse une sortie hors schéma (niveau inconnu, préférences hors bornes)", () => {
    expect(
      analysisOutputSchema.safeParse({ offre: {}, exigences: [{ texte: "x", niveau: "facultatif", couverture: "couverte" }] }).success,
    ).toBe(false);
    expect(analysisOutputSchema.safeParse({ offre: {}, exigences: [], correspondance_preferences: 3 }).success).toBe(false);
  });

  it("un profil valide pour le schéma sert de référence", () => {
    expect(masterProfileDataSchema.safeParse(profile).success).toBe(true);
  });
});

describe("parseJsonFeed", () => {
  it("lit un JSON Feed et écarte les entrées invalides", async () => {
    const { parseJsonFeed } = await import("./feed");
    const items = parseJsonFeed(
      JSON.stringify({
        items: [
          { url: "https://emploi.example/o/1?utm_campaign=x", title: "Chargé MEAL", content_text: "Date limite : 2027-03-01", authors: [{ name: "ONG Horizon" }] },
          { url: "javascript:alert(1)", title: "Piège" },
          { url: "https://emploi.example/o/1", title: "Doublon" },
          { title: "Sans lien" },
        ],
      }),
      "https://emploi.example/feed.json",
    );
    expect(items).toHaveLength(1);
    expect(items[0]).toMatchObject({ url: "https://emploi.example/o/1", employer: "ONG Horizon", deadline: "2027-03-01" });
    expect(() => parseJsonFeed("{}", "https://emploi.example/")).toThrow(/JSON Feed/);
    expect(() => parseJsonFeed("<rss/>", "https://emploi.example/")).toThrow(/JSON/);
  });
});
