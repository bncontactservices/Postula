import { XMLParser } from "fast-xml-parser";

export type FeedItem = {
  url: string;
  title: string;
  employer: string;
  location: string;
  /** Date limite au format AAAA-MM-JJ, vide si inconnue. */
  deadline: string;
  /** Texte brut de l'offre (balises retirées, longueur bornée). */
  text: string;
};

const MAX_ITEMS = 200;
const MAX_TEXT = 12_000;

const parser = new XMLParser({
  ignoreAttributes: false,
  attributeNamePrefix: "@_",
  textNodeName: "#text",
  // Un flux n'a aucune raison de déclarer des entités : on n'en développe pas
  // (protection contre l'explosion d'entités).
  processEntities: { enabled: true, maxTotalExpansions: 1000 },
  trimValues: true,
});

const ENTITIES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " " };

/** Retire le HTML d'une description de flux et décode les entités courantes. */
export function htmlToText(html: string): string {
  return html
    .replace(/<(script|style)[\s\S]*?<\/\1>/gi, " ")
    .replace(/<br\s*\/?>|<\/(p|div|li|h[1-6]|tr)>/gi, "\n")
    .replace(/<[^>]+>/g, " ")
    .replace(/&(#x?[0-9a-f]+|[a-z]+);/gi, (m, e: string) => {
      if (e[0] === "#") {
        const code = e[1]?.toLowerCase() === "x" ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
        return Number.isFinite(code) && code > 0 && code < 0x110000 ? String.fromCodePoint(code) : " ";
      }
      return ENTITIES[e.toLowerCase()] ?? m;
    })
    .replace(/[ \t]+/g, " ")
    .replace(/ *\n */g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

/** Adresse canonique : https ou http seulement, sans fragment ni paramètres de suivi. */
export function canonicalUrl(raw: string, base?: string): string | null {
  // Un lien vide se résoudrait vers l'adresse du flux lui-même : il est refusé.
  if (!raw.trim()) return null;
  let url: URL;
  try {
    url = new URL(raw.trim(), base);
  } catch {
    return null;
  }
  if (url.protocol !== "https:" && url.protocol !== "http:") return null;
  url.hash = "";
  for (const key of [...url.searchParams.keys()]) {
    if (/^(utm_|fbclid$|gclid$|mc_|ref$)/i.test(key)) url.searchParams.delete(key);
  }
  return url.toString();
}

function asText(value: unknown): string {
  if (typeof value === "string") return value;
  if (typeof value === "number") return String(value);
  if (value && typeof value === "object" && "#text" in value) return asText((value as Record<string, unknown>)["#text"]);
  return "";
}

function asArray<T>(value: T | T[] | undefined): T[] {
  return value === undefined ? [] : Array.isArray(value) ? value : [value];
}

function atomLink(link: unknown): string {
  const links = asArray(link as Record<string, string> | Record<string, string>[]);
  const pick = links.find((l) => !l["@_rel"] || l["@_rel"] === "alternate") ?? links[0];
  return typeof pick === "string" ? pick : (pick?.["@_href"] ?? "");
}

/** Cherche une date limite explicite (« date limite : 15/01/2027 » ou « deadline: 2027-01-15 »). */
export function findDeadline(text: string): string {
  const m = text.match(
    /(?:date\s+limite|deadline|cl[oô]ture|avant\s+le)[^0-9]{0,30}(\d{4}-\d{2}-\d{2}|\d{1,2}[/.-]\d{1,2}[/.-]\d{4})/i,
  );
  if (!m?.[1]) return "";
  const raw = m[1];
  if (/^\d{4}-/.test(raw)) return validDate(raw);
  const [d, mo, y] = raw.split(/[/.-]/).map(Number) as [number, number, number];
  return validDate(`${y}-${String(mo).padStart(2, "0")}-${String(d).padStart(2, "0")}`);
}

function validDate(iso: string): string {
  const d = new Date(`${iso}T00:00:00Z`);
  return Number.isNaN(d.getTime()) || d.toISOString().slice(0, 10) !== iso ? "" : iso;
}

/** Lit un flux RSS 2.0 ou Atom. Lance une erreur si le document n'est pas un flux. */
export function parseFeed(xml: string, feedUrl: string): FeedItem[] {
  let doc: Record<string, unknown>;
  try {
    doc = parser.parse(xml) as Record<string, unknown>;
  } catch {
    throw new Error("Le document n'est pas un flux lisible.");
  }

  const rss = doc.rss as { channel?: { item?: unknown } } | undefined;
  const atom = doc.feed as { entry?: unknown } | undefined;
  if (!rss?.channel && !atom) throw new Error("Le document n'est pas un flux RSS ou Atom.");

  const raw: { link: string; title: unknown; body: unknown; employer: unknown; location: unknown }[] = [];
  for (const item of asArray(rss?.channel?.item) as Record<string, unknown>[]) {
    raw.push({
      link: asText(item.link) || asText(item.guid),
      title: item.title,
      body: item["content:encoded"] ?? item.description,
      employer: item["dc:creator"] ?? item.author ?? item.source,
      location: item.location ?? item["job:location"],
    });
  }
  for (const entry of asArray(atom?.entry) as Record<string, unknown>[]) {
    raw.push({
      link: atomLink(entry.link),
      title: entry.title,
      body: entry.content ?? entry.summary,
      employer: (entry.author as { name?: unknown } | undefined)?.name,
      location: entry.location,
    });
  }

  const items: FeedItem[] = [];
  const seen = new Set<string>();
  for (const r of raw) {
    const url = canonicalUrl(r.link, feedUrl);
    const title = htmlToText(asText(r.title));
    if (!url || !title || seen.has(url)) continue;
    seen.add(url);
    const text = htmlToText(asText(r.body)).slice(0, MAX_TEXT);
    items.push({
      url,
      title: title.slice(0, 300),
      employer: htmlToText(asText(r.employer)).slice(0, 200),
      location: htmlToText(asText(r.location)).slice(0, 200),
      deadline: findDeadline(`${title}\n${text}`),
      text,
    });
    if (items.length >= MAX_ITEMS) break;
  }
  return items;
}

/** Lit un JSON Feed (jsonfeed.org), format courant des APIs d'offres simples. */
export function parseJsonFeed(json: string, feedUrl: string): FeedItem[] {
  let doc: unknown;
  try {
    doc = JSON.parse(json);
  } catch {
    throw new Error("Le document n'est pas du JSON lisible.");
  }
  const items = (doc as { items?: unknown })?.items;
  if (!Array.isArray(items)) throw new Error("Le document n'est pas un JSON Feed (liste « items » absente).");

  const out: FeedItem[] = [];
  const seen = new Set<string>();
  for (const it of items.slice(0, MAX_ITEMS * 2) as Record<string, unknown>[]) {
    const url = canonicalUrl(asText(it.url) || asText(it.external_url), feedUrl);
    const title = htmlToText(asText(it.title));
    if (!url || !title || seen.has(url)) continue;
    seen.add(url);
    const body = asText(it.content_text) || htmlToText(asText(it.content_html)) || asText(it.summary);
    const text = body.slice(0, MAX_TEXT);
    const authors = (it.authors as { name?: unknown }[] | undefined) ?? [];
    out.push({
      url,
      title: title.slice(0, 300),
      employer: htmlToText(asText(authors[0]?.name)).slice(0, 200),
      location: "",
      deadline: findDeadline(`${title}\n${text}`),
      text,
    });
    if (out.length >= MAX_ITEMS) break;
  }
  return out;
}
