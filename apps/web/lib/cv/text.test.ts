import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { CvError, detectFormat, extractCvText } from "./text";

const fixture = (name: string) => new Uint8Array(readFileSync(join(import.meta.dirname, "../../../../tests/fixtures", name)));

describe("detectFormat", () => {
  it("reconnaît un PDF et un .docx d'après leur contenu", () => {
    expect(detectFormat(fixture("cv.pdf"))).toBe("pdf");
    expect(detectFormat(fixture("cv.docx"))).toBe("docx");
  });

  it("refuse un fichier qui se fait passer pour un CV", () => {
    expect(detectFormat(new TextEncoder().encode("<?php echo 1; ?>"))).toBeNull();
    expect(detectFormat(new TextEncoder().encode("MZ\u0090\u0000"))).toBeNull();
  });
});

describe("extractCvText", () => {
  it("lit le texte d'un PDF", async () => {
    const text = await extractCvText(fixture("cv.pdf"), "pdf");
    expect(text).toContain("Aminata Diallo");
    expect(text).toContain("Cabinet Sahel Conseil");
    expect(text).toContain("Master en statistiques");
  });

  it("lit le texte d'un fichier Word, accents compris", async () => {
    const text = await extractCvText(fixture("cv.docx"), "docx");
    expect(text).toContain("Chargée de suivi-évaluation");
    expect(text).toContain("UCAD (2015)");
  });

  it("signale un fichier sans texte exploitable", async () => {
    await expect(extractCvText(fixture("vide.pdf"), "pdf")).rejects.toThrow(/Aucun texte exploitable/);
  });

  it("signale un fichier corrompu sans planter", async () => {
    const broken = new TextEncoder().encode("%PDF-1.4 ceci n'est pas un vrai pdf");
    await expect(extractCvText(broken, "pdf")).rejects.toBeInstanceOf(CvError);
    await expect(extractCvText(new TextEncoder().encode("PK\u0003\u0004 pas un zip"), "docx")).rejects.toBeInstanceOf(CvError);
  });
});
