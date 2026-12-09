import { describe, expect, it } from "vitest";
import { MimeError, buildMime, encodeHeader, toGmailRaw } from "./mime";

const pdf = new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d, 0x31, 0x2e, 0x37, 0x0a, 0xff, 0x00, 0x80]);

const parse = (mime: string) => {
  const [head, ...parts] = mime.split(/--postula-[0-9a-f]+\r\n|--postula-[0-9a-f]+--\r\n/);
  return { head: head!, parts: parts.filter(Boolean) };
};

describe("buildMime", () => {
  const mime = buildMime({
    to: "rh@horizon.org",
    subject: "Candidature – Chargé de suivi-évaluation",
    body: "Madame, Monsieur,\nBonjour é à ç",
    attachments: [
      { filename: "CV - Aminata Diallo.pdf", contentType: "application/pdf", data: pdf },
      { filename: "Lettre de motivation - Aminata Diallo.pdf", contentType: "application/pdf", data: pdf },
    ],
  });

  it("n'a que des fins de ligne CRLF et des lignes courtes", () => {
    expect(mime).not.toMatch(/[^\r]\n/);
    for (const line of mime.split("\r\n")) expect(line.length).toBeLessThanOrEqual(998);
  });

  it("encode l'objet accentué et ne met pas de From (Gmail utilise le compte connecté)", () => {
    const { head } = parse(mime);
    expect(head).toContain("To: rh@horizon.org");
    expect(head).toMatch(/Subject: =\?UTF-8\?B\?/);
    expect(head).not.toMatch(/^From:/m);
    const encoded = /Subject: ((?:=\?UTF-8\?B\?[^?]+\?=\r\n ?)+)/.exec(head)![1]!;
    const decoded = [...encoded.matchAll(/=\?UTF-8\?B\?([^?]+)\?=/g)].map((m) => Buffer.from(m[1]!, "base64").toString()).join("");
    expect(decoded).toBe("Candidature – Chargé de suivi-évaluation");
  });

  it("restitue le corps et les pièces jointes à l'identique", () => {
    const { parts } = parse(mime);
    expect(parts).toHaveLength(3);
    const body = parts[0]!.split("\r\n\r\n")[1]!.replace(/\r\n/g, "");
    expect(Buffer.from(body, "base64").toString()).toBe("Madame, Monsieur,\r\nBonjour é à ç");
    const attachment = parts[1]!.split("\r\n\r\n")[1]!.replace(/\r\n/g, "");
    expect(Buffer.from(attachment, "base64")).toEqual(Buffer.from(pdf));
    expect(parts[1]).toContain('filename="CV - Aminata Diallo.pdf"');
  });

  it("produit du base64url pour Gmail", () => {
    const raw = toGmailRaw(mime);
    expect(raw).toMatch(/^[A-Za-z0-9_-]+$/);
    expect(Buffer.from(raw, "base64url").toString()).toBe(mime);
  });

  it("refuse tout saut de ligne dans les en-têtes (injection d'en-tête)", () => {
    const base = { to: "a@b.org", subject: "x", body: "y", attachments: [] };
    expect(() => buildMime({ ...base, to: "a@b.org\r\nBcc: pirate@x.org" })).toThrow(MimeError);
    expect(() => buildMime({ ...base, subject: "x\nBcc: pirate@x.org" })).toThrow(MimeError);
    expect(() =>
      buildMime({ ...base, attachments: [{ filename: 'a.pdf"\r\nX: y', contentType: "application/pdf", data: pdf }] }),
    ).toThrow(MimeError);
  });

  it("encode un nom de fichier non ASCII sans casser l'en-tête", () => {
    const m = buildMime({ to: "a@b.org", subject: "x", body: "y", attachments: [{ filename: "Cédric Ñ.pdf", contentType: "application/pdf", data: pdf }] });
    expect(m).toContain("filename*=UTF-8''C%C3%A9dric%20%C3%91.pdf");
    expect(m).toContain('filename="C_dric _.pdf"');
  });
});

describe("encodeHeader", () => {
  it("laisse l'ASCII intact et découpe les longs textes sans couper un caractère", () => {
    expect(encodeHeader("Candidature")).toBe("Candidature");
    const long = encodeHeader("é".repeat(100));
    for (const word of long.split("\r\n ")) {
      expect(word.length).toBeLessThanOrEqual(75);
      expect(Buffer.from(/=\?UTF-8\?B\?([^?]+)\?=/.exec(word)![1]!, "base64").toString()).toMatch(/^é+$/);
    }
  });
});
