import mammoth from "mammoth";
import { extractText, getDocumentProxy } from "unpdf";

export const MAX_CV_BYTES = 5 * 1024 * 1024;
const MAX_CHARS = 30_000;

export type CvFormat = "pdf" | "docx";

export class CvError extends Error {}

/** Détecte le format d'après le contenu du fichier, pas d'après son nom ni son type déclaré. */
export function detectFormat(bytes: Uint8Array): CvFormat | null {
  const head = String.fromCharCode(...bytes.slice(0, 5));
  if (head.startsWith("%PDF-")) return "pdf";
  // Un .docx est une archive zip ; le contenu est vérifié par mammoth ensuite.
  if (head.startsWith("PK\u0003\u0004")) return "docx";
  return null;
}

export async function extractCvText(bytes: Uint8Array, format: CvFormat): Promise<string> {
  let text: string;
  try {
    if (format === "pdf") {
      const pdf = await getDocumentProxy(new Uint8Array(bytes));
      const result = await extractText(pdf, { mergePages: true });
      text = result.text;
    } else {
      const result = await mammoth.extractRawText({ buffer: Buffer.from(bytes) });
      text = result.value;
    }
  } catch {
    throw new CvError("Ce fichier est illisible ou protégé. Essayez de l'exporter à nouveau en PDF.");
  }
  text = text.replace(/\r/g, "").replace(/[ \t]+\n/g, "\n").replace(/\n{3,}/g, "\n\n").trim();
  if (text.length < 80) {
    throw new CvError(
      "Aucun texte exploitable : le fichier est peut-être une image scannée. Exportez un CV avec du texte sélectionnable.",
    );
  }
  return text.slice(0, MAX_CHARS);
}
