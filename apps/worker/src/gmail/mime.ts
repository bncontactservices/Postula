import { randomBytes } from "node:crypto";

// Message MIME pour un brouillon Gmail : texte + pièces jointes. Aucune
// dépendance : les en-têtes sont contrôlés (pas de saut de ligne injecté).

export type Attachment = { filename: string; contentType: string; data: Uint8Array };

export class MimeError extends Error {}

const noBreaks = (value: string, what: string) => {
  if (/[\r\n\0]/.test(value)) throw new MimeError(`${what} contient un saut de ligne.`);
  return value;
};

/** RFC 2047 : mots encodés d'au plus 75 caractères, sans couper un caractère UTF-8. */
export function encodeHeader(value: string): string {
  if (/^[\x20-\x7e]*$/.test(value)) return value;
  const words: string[] = [];
  let current = "";
  for (const char of value) {
    if (Buffer.byteLength(current + char) > 42) {
      words.push(current);
      current = "";
    }
    current += char;
  }
  if (current) words.push(current);
  return words.map((w) => `=?UTF-8?B?${Buffer.from(w).toString("base64")}?=`).join("\r\n ");
}

const wrap64 = (data: Uint8Array | string) =>
  (Buffer.from(data as Uint8Array).toString("base64").match(/.{1,76}/g) ?? []).join("\r\n");

const asciiName = (name: string) => name.replace(/[^\x20-\x7e]/g, "_").replace(/["\\]/g, "_");

export function buildMime(input: { to: string; subject: string; body: string; attachments: Attachment[] }): string {
  const boundary = `postula-${randomBytes(12).toString("hex")}`;
  const lines: string[] = [
    `To: ${noBreaks(input.to, "Le destinataire")}`,
    `Subject: ${encodeHeader(noBreaks(input.subject, "L'objet"))}`,
    "MIME-Version: 1.0",
    `Content-Type: multipart/mixed; boundary="${boundary}"`,
    "",
    `--${boundary}`,
    'Content-Type: text/plain; charset="UTF-8"',
    "Content-Transfer-Encoding: base64",
    "",
    wrap64(Buffer.from(input.body.replace(/\r?\n/g, "\r\n"), "utf8")),
  ];
  for (const a of input.attachments) {
    noBreaks(a.filename, "Le nom de fichier");
    noBreaks(a.contentType, "Le type de fichier");
    lines.push(
      `--${boundary}`,
      `Content-Type: ${a.contentType}; name="${asciiName(a.filename)}"`,
      "Content-Transfer-Encoding: base64",
      `Content-Disposition: attachment; filename="${asciiName(a.filename)}"; filename*=UTF-8''${encodeURIComponent(a.filename)}`,
      "",
      wrap64(a.data),
    );
  }
  lines.push(`--${boundary}--`, "");
  return lines.join("\r\n");
}

/** Gmail attend le message complet en base64url. */
export const toGmailRaw = (mime: string) => Buffer.from(mime, "utf8").toString("base64url");
