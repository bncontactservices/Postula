import type { CvContent, LetterContent } from "@postula/core";
import { PDFDocument, StandardFonts, rgb, type PDFFont, type PDFPage } from "pdf-lib";
import { LayoutError, contactLine, dateRange, dropOneMission, longDate } from "./format";

// Mise en page PDF maison (polices standard, aucune dépendance à un navigateur).
// La même mesure de texte sert à vérifier « une page, sans débordement ».

const A4 = { width: 595.28, height: 841.89 };
const INK = rgb(0.1, 0.1, 0.12);
const MUTED = rgb(0.38, 0.4, 0.45);
const ACCENT = rgb(0.13, 0.36, 0.28);

type Fonts = { regular: PDFFont; bold: PDFFont; italic: PDFFont };

class Writer {
  readonly pages: PDFPage[] = [];
  readonly lines: string[] = [];
  private page!: PDFPage;
  y = 0;

  constructor(
    readonly doc: PDFDocument,
    readonly fonts: Fonts,
    readonly margin: { x: number; top: number; bottom: number },
  ) {
    this.newPage();
  }

  private newPage() {
    this.page = this.doc.addPage([A4.width, A4.height]);
    this.pages.push(this.page);
    this.y = A4.height - this.margin.top;
  }

  get width() {
    return A4.width - this.margin.x * 2;
  }

  /** Remplace ce que les polices standard ne savent pas écrire (espaces insécables fines, etc.). */
  safe(font: PDFFont, text: string): string {
    const set = new Set(font.getCharacterSet());
    return [...text.normalize("NFC").replace(/[   ]/g, " ").replace(/[‘’]/g, "’")]
      .map((ch) => (set.has(ch.codePointAt(0)!) ? ch : ch === "\n" ? " " : "?"))
      .join("");
  }

  wrap(text: string, font: PDFFont, size: number, maxWidth: number): string[] {
    const out: string[] = [];
    for (const paragraph of this.safe(font, text).split(/\n/)) {
      let line = "";
      for (const word of paragraph.split(/\s+/).filter(Boolean)) {
        const attempt = line ? `${line} ${word}` : word;
        if (line && font.widthOfTextAtSize(attempt, size) > maxWidth) {
          out.push(line);
          line = word;
        } else line = attempt;
      }
      out.push(line);
    }
    return out;
  }

  private ensure(height: number) {
    if (this.y - height < this.margin.bottom) this.newPage();
  }

  /** Écrit un bloc de lignes (retour à la ligne automatique), retourne la hauteur utilisée. */
  paragraph(
    text: string,
    opts: { font?: PDFFont; size?: number; color?: ReturnType<typeof rgb>; indent?: number; bullet?: boolean; gap?: number; leading?: number } = {},
  ) {
    const font = opts.font ?? this.fonts.regular;
    const size = opts.size ?? 10;
    const leading = opts.leading ?? size * 1.32;
    const indent = opts.indent ?? 0;
    const bulletWidth = opts.bullet ? font.widthOfTextAtSize("• ", size) : 0;
    const lines = this.wrap(text, font, size, this.width - indent - bulletWidth);
    lines.forEach((line, i) => {
      this.ensure(leading);
      this.y -= leading;
      if (opts.bullet && i === 0) {
        this.page.drawText("•", { x: this.margin.x + indent, y: this.y, size, font, color: opts.color ?? INK });
      }
      this.page.drawText(line, {
        x: this.margin.x + indent + bulletWidth,
        y: this.y,
        size,
        font,
        color: opts.color ?? INK,
      });
      this.lines.push(line);
    });
    this.y -= opts.gap ?? 0;
  }

  /** Une ligne avec un texte à gauche et un texte aligné à droite (dates). */
  split(left: string, right: string, opts: { font?: PDFFont; size?: number; rightFont?: PDFFont; gap?: number } = {}) {
    const font = opts.font ?? this.fonts.bold;
    const size = opts.size ?? 10;
    const rightFont = opts.rightFont ?? this.fonts.regular;
    const r = this.safe(rightFont, right);
    const rWidth = r ? rightFont.widthOfTextAtSize(r, size) + 8 : 0;
    const lines = this.wrap(left, font, size, this.width - rWidth);
    const leading = size * 1.32;
    this.ensure(leading * lines.length);
    lines.forEach((line, i) => {
      this.y -= leading;
      this.page.drawText(line, { x: this.margin.x, y: this.y, size, font, color: INK });
      if (i === 0 && r) {
        this.page.drawText(r, {
          x: this.margin.x + this.width - rWidth + 8,
          y: this.y,
          size,
          font: rightFont,
          color: MUTED,
        });
      }
      this.lines.push(i === 0 && r ? `${line}  ${r}` : line);
    });
    this.y -= opts.gap ?? 0;
  }

  heading(text: string) {
    this.y -= 7;
    this.ensure(22);
    this.y -= 11;
    const label = this.safe(this.fonts.bold, text.toUpperCase());
    this.page.drawText(label, { x: this.margin.x, y: this.y, size: 10, font: this.fonts.bold, color: ACCENT });
    this.page.drawLine({
      start: { x: this.margin.x, y: this.y - 3 },
      end: { x: this.margin.x + this.width, y: this.y - 3 },
      thickness: 0.6,
      color: ACCENT,
    });
    this.lines.push(label);
    this.y -= 6;
  }

  gap(h: number) {
    this.y -= h;
  }
}

async function start(title: string, margin: Writer["margin"]) {
  const doc = await PDFDocument.create();
  doc.setTitle(title);
  doc.setProducer("Postula");
  doc.setCreator("Postula");
  const fonts: Fonts = {
    regular: await doc.embedFont(StandardFonts.Helvetica),
    bold: await doc.embedFont(StandardFonts.HelveticaBold),
    italic: await doc.embedFont(StandardFonts.HelveticaOblique),
  };
  return new Writer(doc, fonts, margin);
}

export type PdfResult = { bytes: Uint8Array; pages: number; lines: string[] };

async function drawCv(cv: CvContent): Promise<PdfResult> {
  const w = await start(`CV - ${cv.identite.nom}`, { x: 48, top: 46, bottom: 44 });
  const { bold, italic } = w.fonts;

  w.paragraph(cv.identite.nom || "Candidat", { font: bold, size: 19, gap: 1 });
  if (cv.titre) w.paragraph(cv.titre, { font: bold, size: 11.5, color: ACCENT, gap: 1 });
  const contact = contactLine(cv.identite);
  if (contact) w.paragraph(contact, { size: 9, color: MUTED });
  if (cv.resume) {
    w.gap(7);
    w.paragraph(cv.resume, { size: 10 });
  }

  if (cv.experiences.length > 0) {
    w.heading("Expérience professionnelle");
    for (const e of cv.experiences) {
      w.split(`${e.titre} – ${e.employeur}`, dateRange(e.debut, e.fin));
      if (e.lieu) w.paragraph(e.lieu, { font: italic, size: 9, color: MUTED });
      for (const m of e.missions) w.paragraph(m, { bullet: true, indent: 4, size: 9.6 });
      w.gap(4);
    }
  }
  if (cv.formations.length > 0) {
    w.heading("Formation");
    for (const f of cv.formations) {
      w.split(`${f.diplome}${f.etablissement ? ` – ${f.etablissement}` : ""}`, f.annee);
      w.gap(1);
    }
  }
  if (cv.certifications.length > 0) {
    w.heading("Certifications");
    for (const c of cv.certifications) {
      w.split(`${c.intitule}${c.organisme ? ` – ${c.organisme}` : ""}`, c.annee);
      w.gap(1);
    }
  }
  if (cv.competences.length > 0) {
    w.heading("Compétences");
    w.paragraph(cv.competences.join("  ·  "));
  }
  if (cv.langues.length > 0) {
    w.heading("Langues");
    w.paragraph(cv.langues.map((l) => (l.niveau ? `${l.langue} (${l.niveau})` : l.langue)).join("  ·  "));
  }

  return { bytes: await w.doc.save(), pages: w.pages.length, lines: w.lines };
}

/** CV sur une page : retire des missions (les moins utiles) tant que ça déborde. */
export async function renderCvPdf(cv: CvContent): Promise<PdfResult & { cv: CvContent; dropped: number }> {
  const count = (c: CvContent) => c.experiences.reduce((n, e) => n + e.missions.length, 0);
  let current = cv;
  for (;;) {
    const result = await drawCv(current);
    if (result.pages <= 1) return { ...result, cv: current, dropped: count(cv) - count(current) };
    const next = dropOneMission(current);
    if (!next) throw new LayoutError("Le CV dépasse une page même sans missions : profil trop long pour le modèle.");
    current = next;
  }
}

export async function renderLetterPdf(letter: LetterContent): Promise<PdfResult> {
  const w = await start(`Lettre de motivation - ${letter.expediteur.nom}`, { x: 64, top: 60, bottom: 56 });
  const { bold } = w.fonts;
  const e = letter.expediteur;

  w.paragraph(e.nom || "Candidat", { font: bold, size: 11 });
  const contact = [[e.ville, e.pays].filter(Boolean).join(", "), e.email, e.telephone].filter(Boolean);
  for (const line of contact) w.paragraph(line, { size: 10, color: MUTED });

  w.gap(18);
  const place = e.ville ? `${e.ville}, le ${longDate(letter.date)}` : longDate(letter.date);
  w.paragraph(place, { size: 10.5 });
  w.gap(12);
  if (letter.destinataire) w.paragraph(letter.destinataire, { font: bold, size: 11 });
  w.gap(14);
  if (letter.objet) w.paragraph(`Objet : ${letter.objet}`, { font: bold, size: 11, gap: 12 });
  w.paragraph("Madame, Monsieur,", { size: 11, gap: 8 });
  for (const p of letter.paragraphes) w.paragraph(p, { size: 11, leading: 15, gap: 9 });
  w.gap(4);
  w.paragraph("Cordialement,", { size: 11, gap: 18 });
  w.paragraph(e.nom, { font: bold, size: 11 });

  if (w.pages.length > 1) {
    throw new LayoutError("La lettre dépasse une page : raccourcissez les paragraphes.");
  }
  return { bytes: await w.doc.save(), pages: w.pages.length, lines: w.lines };
}
