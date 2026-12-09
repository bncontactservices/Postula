import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";

// Chiffrement des jetons Gmail avant qu'ils n'entrent en base : AES-256-GCM,
// clé de 32 octets (base64) fournie par l'environnement, jamais stockée en base.
// Réservé au serveur (`@postula/core/crypto`).

export class TokenCryptoError extends Error {}

function parseKey(keyBase64: string | undefined): Buffer {
  const key = Buffer.from(keyBase64 ?? "", "base64");
  if (key.length !== 32) {
    throw new TokenCryptoError("TOKEN_ENCRYPTION_KEY doit être une clé de 32 octets en base64 (openssl rand -base64 32).");
  }
  return key;
}

/** Format : v1:<iv>:<tag>:<chiffré>, chaque champ en base64. */
export function encryptToken(plain: string, keyBase64: string | undefined): string {
  const key = parseKey(keyBase64);
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key, iv);
  const data = Buffer.concat([cipher.update(plain, "utf8"), cipher.final()]);
  return ["v1", iv.toString("base64"), cipher.getAuthTag().toString("base64"), data.toString("base64")].join(":");
}

export function decryptToken(blob: string, keyBase64: string | undefined): string {
  const key = parseKey(keyBase64);
  const [version, iv, tag, data] = blob.split(":");
  if (version !== "v1" || !iv || !tag || !data) throw new TokenCryptoError("Jeton chiffré illisible.");
  try {
    const decipher = createDecipheriv("aes-256-gcm", key, Buffer.from(iv, "base64"));
    decipher.setAuthTag(Buffer.from(tag, "base64"));
    return Buffer.concat([decipher.update(Buffer.from(data, "base64")), decipher.final()]).toString("utf8");
  } catch {
    // Clé changée ou donnée altérée : le jeton est inutilisable, l'utilisateur doit se reconnecter.
    throw new TokenCryptoError("Jeton illisible avec la clé actuelle : reconnectez Gmail.");
  }
}
