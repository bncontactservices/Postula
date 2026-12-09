import type { CvContent, LetterContent } from "@postula/core";
import { PDFDocument } from "pdf-lib";
import JSZip from "jszip";
import { describe, expect, it } from "vitest";
import { renderCvDocx, renderLetterDocx } from "./docx";
import { LayoutError, dropOneMission } from "./format";
import { renderCvPdf, renderLetterPdf } from "./pdf";

const identite = { nom: "Aminata Diallo", email: "aminata@exemple.org", telephone: "+221 77 000 00 00", ville: "Dakar", pays: "Sénégal" };

const mission = (n: number) =>
  `Mission ${n} : conception et animation d'un dispositif de suivi pour des projets de santé communautaire, avec formation des équipes de terrain et production de rapports trimestriels.`;

const cv = (experiences: number, missionsEach: number): CvContent => ({
  identite,
  titre: "Chargée de suivi-évaluation",
  resume: "Chargée de suivi-évaluation avec une expérience en santé communautaire, en analyse de données et en formation d'équipes de terrain.",
  experiences: Array.from({ length: experiences }, (_, i) => ({
    titre: `Poste n° ${i + 1}`,
    employeur: `Organisation « Œuvres d'Afrique » ${i + 1}`,
    lieu: "Dakar",
    debut: String(2024 - i * 2),
    fin: i === 0 ? "" : String(2026 - i * 2),
    missions: Array.from({ length: missionsEach }, (_, k) => mission(k + 1)),
  })),
  formations: [{ diplome: "Master en statistiques", etablissement: "UCAD", annee: "2017" }],
  certifications: [{ intitule: "Gestion de projet", organisme: "Institut X", annee: "2020" }],
  competences: ["Stata", "Excel", "Analyse de données", "Formation"],
  langues: [{ langue: "Français", niveau: "langue maternelle" }, { langue: "Anglais", niveau: "courant" }],
});

const letter = (paragraphs: string[]): LetterContent => ({
  expediteur: identite,
  destinataire: "Fondation Sahel",
  date: "2026-12-09",
  objet: "Candidature au poste de Responsable suivi-évaluation",
  paragraphes: paragraphs,
});

const para = "Votre fondation cherche une personne capable de structurer le suivi de ses projets. ".repeat(3).trim();

describe("CV en PDF", () => {
  it("un CV raisonnable tient sur une page sans retrait", async () => {
    const r = await renderCvPdf(cv(2, 3));
    expect(r.pages).toBe(1);
    expect(r.dropped).toBe(0);
    expect(r.lines.join("\n")).toContain("Aminata Diallo");
    expect(r.lines.join("\n")).toContain("EXPÉRIENCE PROFESSIONNELLE");
  });

  it("un CV trop long est ramené à une page en retirant des missions, jamais la mise en forme", async () => {
    const big = cv(6, 5);
    const r = await renderCvPdf(big);
    expect(r.pages).toBe(1);
    expect(r.dropped).toBeGreaterThan(0);
    const total = (c: CvContent) => c.experiences.reduce((n, e) => n + e.missions.length, 0);
    expect(total(r.cv)).toBe(total(big) - r.dropped);
    // Les expériences, formations et compétences restent intactes.
    expect(r.cv.experiences).toHaveLength(6);
    expect(r.cv.competences).toEqual(big.competences);
    // Le fichier réellement produit n'a qu'une page.
    expect((await PDFDocument.load(r.bytes)).getPageCount()).toBe(1);
  });

  it("l'ordre des retraits : l'expérience la plus fournie perd d'abord sa dernière mission", () => {
    const c = cv(3, 4);
    c.experiences[1]!.missions.push(mission(5));
    const next = dropOneMission(c)!;
    expect(next.experiences[1]!.missions).toHaveLength(4);
    expect(next.experiences[0]!.missions).toHaveLength(4);
  });

  it("50 profils de tailles variées : toujours une page, sans débordement", async () => {
    for (let i = 0; i < 50; i++) {
      const r = await renderCvPdf(cv(1 + (i % 6), 1 + (i % 5)));
      expect(r.pages).toBe(1);
    }
  });

  it("échoue clairement si même sans missions le CV dépasse une page", async () => {
    const huge = cv(60, 0);
    await expect(renderCvPdf(huge)).rejects.toBeInstanceOf(LayoutError);
  });

  it("accepte caractères français et signes que les polices standard ne gèrent pas", async () => {
    const c = cv(1, 1);
    c.experiences[0]!.missions[0] = "Œuvre à l’échelle nationale ≥ 3 régions – coût 5 000 € HT ✓";
    const r = await renderCvPdf(c);
    expect(r.pages).toBe(1);
    expect(r.lines.join("\n")).toContain("Œuvre à l’échelle");
  });
});

describe("lettre en PDF", () => {
  it("quatre paragraphes tiennent sur une page", async () => {
    const r = await renderLetterPdf(letter([para, para, para, "Je reste à votre disposition pour un entretien."]));
    expect(r.pages).toBe(1);
    expect(r.lines.join("\n")).toContain("Madame, Monsieur,");
    expect(r.lines.join("\n")).toContain("9 décembre 2026");
  });

  it("une lettre trop longue est refusée, pas tronquée", async () => {
    await expect(renderLetterPdf(letter(Array(4).fill(`${para} ${para} ${para} ${para}`)))).rejects.toBeInstanceOf(LayoutError);
  });
});

describe("export Word", () => {
  it("produit un .docx valide qui contient le texte du CV", async () => {
    const buffer = await renderCvDocx(cv(2, 3));
    const zip = await JSZip.loadAsync(buffer);
    expect(Object.keys(zip.files)).toContain("word/document.xml");
    const xml = await zip.file("word/document.xml")!.async("string");
    expect(xml).toContain("Aminata Diallo");
    expect(xml).toContain("Master en statistiques");
    expect(xml).toContain("Mission 1");
  });

  it("produit une lettre .docx avec date, objet et signature", async () => {
    const zip = await JSZip.loadAsync(await renderLetterDocx(letter([para])));
    const xml = await zip.file("word/document.xml")!.async("string");
    expect(xml).toContain("Objet : Candidature au poste");
    expect(xml).toContain("9 décembre 2026");
    expect(xml).toContain("Cordialement,");
  });
});
