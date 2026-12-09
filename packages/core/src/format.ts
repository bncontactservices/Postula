import type { Identity } from "./documents";

/** « 2019 – 2023 », « 2021 – présent », ou une seule date. */
export function dateRange(debut: string, fin: string): string {
  if (debut && fin) return `${debut} – ${fin}`;
  if (debut) return `${debut} – présent`;
  return fin;
}

export function longDate(iso: string): string {
  const date = new Date(`${iso}T00:00:00Z`);
  return Number.isNaN(date.getTime())
    ? iso
    : date.toLocaleDateString("fr-FR", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" });
}

export function contactLine(identite: Identity): string {
  const place = [identite.ville, identite.pays].filter(Boolean).join(", ");
  return [place, identite.email, identite.telephone].filter(Boolean).join("  ·  ");
}
