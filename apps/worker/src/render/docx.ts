import type { CvContent, LetterContent } from "@postula/core";
import {
  AlignmentType,
  BorderStyle,
  Document,
  Packer,
  Paragraph,
  TabStopType,
  TextRun,
  convertMillimetersToTwip,
} from "docx";
import { contactLine, dateRange, longDate } from "./format";

// Même contenu et mêmes polices (Arial, métriquement proche d'Helvetica) que le
// PDF : le CV Word tient sur une page quand le PDF y tient.

const FONT = "Arial";
const ACCENT = "215C47";
const MUTED = "61666F";
const PAGE = { width: convertMillimetersToTwip(210), height: convertMillimetersToTwip(297) };
const TEXT_WIDTH_CV = PAGE.width - convertMillimetersToTwip(34); // marges de 17 mm

const run = (text: string, o: { bold?: boolean; italics?: boolean; size?: number; color?: string } = {}) =>
  new TextRun({ text, font: FONT, size: Math.round((o.size ?? 10) * 2), bold: o.bold, italics: o.italics, color: o.color });

const para = (
  children: TextRun[],
  o: { after?: number; before?: number; bullet?: boolean; line?: number; keepNext?: boolean; align?: (typeof AlignmentType)[keyof typeof AlignmentType] } = {},
) =>
  new Paragraph({
    children,
    spacing: { after: o.after ?? 0, before: o.before ?? 0, line: o.line ?? 264 },
    bullet: o.bullet ? { level: 0 } : undefined,
    keepNext: o.keepNext,
    alignment: o.align,
  });

const heading = (text: string) =>
  new Paragraph({
    children: [run(text.toUpperCase(), { bold: true, size: 10, color: ACCENT })],
    spacing: { before: 140, after: 60 },
    keepNext: true,
    border: { bottom: { style: BorderStyle.SINGLE, size: 4, color: ACCENT, space: 1 } },
  });

const split = (left: string, right: string) =>
  new Paragraph({
    children: [run(left, { bold: true }), ...(right ? [new TextRun({ text: "\t", font: FONT }), run(right, { color: MUTED })] : [])],
    tabStops: [{ type: TabStopType.RIGHT, position: TEXT_WIDTH_CV }],
    spacing: { after: 0, line: 264 },
    keepNext: true,
  });

export async function renderCvDocx(cv: CvContent): Promise<Buffer> {
  const children: Paragraph[] = [];
  children.push(para([run(cv.identite.nom || "Candidat", { bold: true, size: 19 })]));
  if (cv.titre) children.push(para([run(cv.titre, { bold: true, size: 11.5, color: ACCENT })]));
  const contact = contactLine(cv.identite);
  if (contact) children.push(para([run(contact, { size: 9, color: MUTED })]));
  if (cv.resume) children.push(para([run(cv.resume)], { before: 140 }));

  if (cv.experiences.length > 0) {
    children.push(heading("Expérience professionnelle"));
    for (const e of cv.experiences) {
      children.push(split(`${e.titre} – ${e.employeur}`, dateRange(e.debut, e.fin)));
      if (e.lieu) children.push(para([run(e.lieu, { italics: true, size: 9, color: MUTED })]));
      for (const m of e.missions) children.push(para([run(m, { size: 9.6 })], { bullet: true }));
      children.push(para([run("", { size: 4 })]));
    }
  }
  if (cv.formations.length > 0) {
    children.push(heading("Formation"));
    for (const f of cv.formations) {
      children.push(split(`${f.diplome}${f.etablissement ? ` – ${f.etablissement}` : ""}`, f.annee));
    }
  }
  if (cv.certifications.length > 0) {
    children.push(heading("Certifications"));
    for (const c of cv.certifications) {
      children.push(split(`${c.intitule}${c.organisme ? ` – ${c.organisme}` : ""}`, c.annee));
    }
  }
  if (cv.competences.length > 0) {
    children.push(heading("Compétences"), para([run(cv.competences.join("  ·  "))]));
  }
  if (cv.langues.length > 0) {
    children.push(
      heading("Langues"),
      para([run(cv.langues.map((l) => (l.niveau ? `${l.langue} (${l.niveau})` : l.langue)).join("  ·  "))]),
    );
  }

  const doc = new Document({
    creator: "Postula",
    title: `CV - ${cv.identite.nom}`,
    sections: [
      {
        properties: {
          page: {
            size: PAGE,
            margin: {
              top: convertMillimetersToTwip(16),
              bottom: convertMillimetersToTwip(15),
              left: convertMillimetersToTwip(17),
              right: convertMillimetersToTwip(17),
            },
          },
        },
        children,
      },
    ],
  });
  return Packer.toBuffer(doc);
}

export async function renderLetterDocx(letter: LetterContent): Promise<Buffer> {
  const e = letter.expediteur;
  const size = 11;
  const place = e.ville ? `${e.ville}, le ${longDate(letter.date)}` : longDate(letter.date);
  const sender = [[e.ville, e.pays].filter(Boolean).join(", "), e.email, e.telephone].filter(Boolean);

  const children: Paragraph[] = [
    para([run(e.nom || "Candidat", { bold: true, size })]),
    ...sender.map((line) => para([run(line, { color: MUTED })])),
    para([run(place, { size: 10.5 })], { before: 360, after: 240 }),
    ...(letter.destinataire ? [para([run(letter.destinataire, { bold: true, size })], { after: 280 })] : []),
    ...(letter.objet ? [para([run(`Objet : ${letter.objet}`, { bold: true, size })], { after: 240 })] : []),
    para([run("Madame, Monsieur,", { size })], { after: 160 }),
    ...letter.paragraphes.map((p) => para([run(p, { size })], { after: 180, line: 300 })),
    para([run("Cordialement,", { size })], { before: 80, after: 360 }),
    para([run(e.nom, { bold: true, size })]),
  ];

  const doc = new Document({
    creator: "Postula",
    title: `Lettre de motivation - ${e.nom}`,
    sections: [
      {
        properties: {
          page: {
            size: PAGE,
            margin: {
              top: convertMillimetersToTwip(21),
              bottom: convertMillimetersToTwip(20),
              left: convertMillimetersToTwip(23),
              right: convertMillimetersToTwip(23),
            },
          },
        },
        children,
      },
    ],
  });
  return Packer.toBuffer(doc);
}
