// Le worker lit des adresses saisies par l'utilisateur : sans garde-fou, il
// pourrait être détourné pour interroger le réseau interne (SSRF). Ces règles
// sont pures ; la résolution DNS et les redirections sont contrôlées dans le worker.

export class SourceUrlError extends Error {}

// Plateformes dont les conditions interdisent l'extraction automatisée (section 9).
const BLOCKED_PLATFORMS = ["linkedin.com", "licdn.com"];

function isIpv4(host: string): boolean {
  return /^\d{1,3}(\.\d{1,3}){3}$/.test(host);
}

/** Vrai pour une adresse locale, privée, réservée ou de diffusion. */
export function isPrivateIp(ip: string): boolean {
  const lower = ip.toLowerCase().replace(/^\[|\]$/g, "");
  const mapped = lower.match(/^::ffff:(\d{1,3}(?:\.\d{1,3}){3})$/);
  if (mapped?.[1]) return isPrivateIp(mapped[1]);

  if (isIpv4(lower)) {
    const [a, b, c] = lower.split(".").map(Number) as [number, number, number];
    if ([a, b, c].some((n) => n > 255)) return true;
    return (
      a === 0 ||
      a === 10 ||
      a === 127 ||
      (a === 100 && b >= 64 && b <= 127) ||
      (a === 169 && b === 254) ||
      (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && b === 0 && c === 0) ||
      (a === 192 && b === 168) ||
      (a === 198 && (b === 18 || b === 19)) ||
      a >= 224
    );
  }
  if (lower.includes(":")) {
    return (
      lower === "::" ||
      lower === "::1" ||
      /^f[cd]/.test(lower) || // fc00::/7
      /^fe[89ab]/.test(lower) || // fe80::/10
      lower.startsWith("ff") // multicast
    );
  }
  return true; // format inconnu : refusé par prudence
}

/**
 * Valide l'adresse d'une source de veille : https, sans identifiants, sans
 * adresse IP ni nom local, hors plateformes interdites.
 */
export function assertSourceUrl(input: string): URL {
  let url: URL;
  try {
    url = new URL(input.trim());
  } catch {
    throw new SourceUrlError("Adresse invalide.");
  }
  if (url.protocol !== "https:") throw new SourceUrlError("L'adresse doit commencer par https://.");
  if (url.username || url.password) throw new SourceUrlError("L'adresse ne doit pas contenir d'identifiants.");
  if (url.port && url.port !== "443") throw new SourceUrlError("Seul le port 443 est accepté.");
  if (input.length > 2000) throw new SourceUrlError("Adresse trop longue.");

  const host = url.hostname.toLowerCase().replace(/\.$/, "");
  if (isIpv4(host) || host.startsWith("[")) {
    throw new SourceUrlError("Utilisez un nom de domaine, pas une adresse IP.");
  }
  if (host === "localhost" || !host.includes(".") || /\.(local|internal|localdomain|lan|home)$/.test(host)) {
    throw new SourceUrlError("Les adresses locales ne sont pas acceptées.");
  }
  if (BLOCKED_PLATFORMS.some((p) => host === p || host.endsWith(`.${p}`))) {
    throw new SourceUrlError(
      "LinkedIn interdit la collecte automatisée : cette source n'est pas acceptée. Utilisez un flux RSS ou une alerte e-mail.",
    );
  }
  return url;
}
