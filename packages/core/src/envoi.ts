// Préparation de l'e-mail de candidature et suivi. Fonctions pures.

const EMAIL = /[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)+/g;
const IGNORED_LOCALS = /^(no-?reply|donotreply|do-not-reply|unsubscribe|mailer-daemon|postmaster)$/i;
const IGNORED_DOMAINS = /(^|\.)(example|exemple)\.(org|com|net)$|\.(png|jpg|jpeg|gif|svg|webp)$/i;

/** Adresses trouvées dans le texte d'une offre : simples suggestions, l'utilisateur confirme. */
export function extractEmails(text: string, max = 5): string[] {
  const found = new Set<string>();
  for (const match of text.match(EMAIL) ?? []) {
    const address = match.replace(/[.,;:]+$/, "").toLowerCase();
    const [local, domain] = address.split("@") as [string, string];
    if (IGNORED_LOCALS.test(local) || IGNORED_DOMAINS.test(domain)) continue;
    found.add(address);
    if (found.size >= max) break;
  }
  return [...found];
}

export function isValidEmail(value: string): boolean {
  return value.length <= 254 && /^[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(\.[A-Za-z0-9-]+)+$/.test(value);
}

/** Objet et message proposés ; l'utilisateur les relit et peut les modifier. */
export function defaultEmailDraft(input: { jobTitle: string; name: string; phone?: string }): {
  subject: string;
  body: string;
} {
  const title = input.jobTitle.replace(/\s+/g, " ").trim().slice(0, 200) || "votre offre";
  const signature = [input.name, input.phone].filter(Boolean).join("\n");
  return {
    subject: `Candidature – ${title}`,
    body: [
      "Madame, Monsieur,",
      "",
      `Je vous adresse ma candidature pour le poste « ${title} ». Vous trouverez ci-joint mon CV et ma lettre de motivation.`,
      "",
      "Je reste à votre disposition pour un entretien.",
      "",
      "Cordialement,",
      signature,
    ].join("\n"),
  };
}

export const FOLLOW_UP_DAYS = 10;

/** Une candidature envoyée depuis plus de FOLLOW_UP_DAYS jours sans réponse est à relancer. */
export function needsFollowUp(app: { status: string; submitted_at: string | null }, now: Date): boolean {
  if (app.status !== "envoyee" || !app.submitted_at) return false;
  return now.getTime() - new Date(app.submitted_at).getTime() > FOLLOW_UP_DAYS * 86_400_000;
}

export function daysBetween(fromIso: string, now: Date): number {
  return Math.floor((now.getTime() - new Date(fromIso).getTime()) / 86_400_000);
}
