import { z } from "zod";
import { collectSourceRefs, type MasterProfileData } from "./master-profile";

// Génération du CV et de la lettre. Le modèle choisit et reformule ; le code
// recopie lui-même identité, dates, employeurs et intitulés depuis le profil,
// puis contrôle le résultat. Un contrôle qui échoue rejette la génération : rien
// n'est corrigé en silence (règle 1 du prompt système, vérifiée ici).

const short = (max: number) => z.string().trim().max(max).default("");
const ids = z.array(z.string().max(64)).max(60).default([]);

export const generationOutputSchema = z.object({
  cv: z.object({
    titre: short(200),
    resume: short(900),
    experiences: z
      .array(
        z.object({
          id: z.string().max(64),
          missions: z
            .array(z.object({ texte: z.string().trim().min(1).max(600), source_ref: z.string().max(64) }))
            .max(5)
            .default([]),
        }),
      )
      .max(40)
      .default([]),
    competences: ids,
    formations: ids,
    langues: ids,
    certifications: ids,
  }),
  lettre: z.object({
    objet: short(200),
    paragraphes: z
      .array(
        z.object({
          texte: z.string().trim().min(1).max(1200),
          source_refs: z.array(z.string().max(64)).max(20).default([]),
        }),
      )
      .min(1)
      .max(4),
  }),
  lacunes_signalees: z.array(z.string().max(300)).max(30).default([]),
  avertissements: z.array(z.string().max(300)).max(30).default([]),
});
export type GenerationOutput = z.infer<typeof generationOutputSchema>;

export type Identity = MasterProfileData["identite"];

export type CvContent = {
  identite: Identity;
  titre: string;
  resume: string;
  experiences: {
    titre: string;
    employeur: string;
    lieu: string;
    debut: string;
    fin: string;
    missions: string[];
  }[];
  formations: { diplome: string; etablissement: string; annee: string }[];
  certifications: { intitule: string; organisme: string; annee: string }[];
  competences: string[];
  langues: { langue: string; niveau: string }[];
};

export type LetterContent = {
  expediteur: Identity;
  destinataire: string;
  /** AAAA-MM-JJ */
  date: string;
  objet: string;
  paragraphes: string[];
};

export type DocumentContent = {
  cv: CvContent;
  lettre: LetterContent;
  lacunes: string[];
  avertissements: string[];
};

export type GenerationContext = {
  employer: string;
  jobTitle: string;
  /** Exigences absentes du profil (issues de l'analyse de l'offre). */
  lacunes: string[];
  /** AAAA-MM-JJ */
  today: string;
};

/**
 * Ce que le modèle reçoit du profil : ni champs masqués, ni champs douteux, ni
 * coordonnées (nom, e-mail, téléphone). Le code ajoute l'identité lui-même.
 */
export function profileForModel(profile: MasterProfileData) {
  const { masques: _masques, douteux: _douteux, identite, ...rest } = profile;
  return { ...rest, identite: { ville: identite.ville, pays: identite.pays } };
}

// --- Contrôles ---------------------------------------------------------------

// Les chiffres collés à des lettres (DHIS2, 3D) font partie d'un nom, pas d'un nombre.
const NUMBER = /(?<![\p{L}\p{N}])\d+(?:[.,]\d+)?(?![\p{L}\p{N}])/gu;
// Sigles, noms collés (CommCare) et noms avec chiffre (DHIS2) : ce que les
// offres imposent et que les candidats copient sans les maîtriser.
const DISTINCTIVE = /\b(?:[A-Za-z]*[A-Z][A-Za-z]*[0-9][A-Za-z0-9]*|[A-Z]{2,}[A-Za-z0-9]*|[a-z]+[A-Z][A-Za-z0-9]*)\b/g;
const COMMON_ACRONYMS = new Set(["cv", "ong", "onu", "ue", "rh", "pme", "sarl", "sa"]);
const ADDRESS = /https?:\/\/|www\.|[\w.+-]+@[\w-]+\.[\w.-]+/gi;

const numbers = (text: string) => new Set(text.match(NUMBER) ?? []);
const distinctive = (text: string) => new Set((text.match(DISTINCTIVE) ?? []).map((t) => t.toLowerCase()));

function profileStrings(profile: MasterProfileData): string {
  const { masques: _m, douteux: _d, ...rest } = profile;
  const out: string[] = [];
  const walk = (v: unknown) => {
    if (typeof v === "string") out.push(v);
    else if (Array.isArray(v)) v.forEach(walk);
    else if (v && typeof v === "object") Object.values(v).forEach(walk);
  };
  walk(rest);
  return out.join("\n");
}

/** Texte de chaque identifiant citable : ce que cette référence permet d'affirmer. */
function refTexts(profile: MasterProfileData): Map<string, string> {
  const map = new Map<string, string>();
  for (const e of profile.experiences) {
    const head = [e.titre, e.employeur, e.lieu, e.debut, e.fin].join(" ");
    map.set(e.id, [head, ...e.missions.map((m) => m.texte)].join(" "));
    for (const m of e.missions) map.set(m.id, `${head} ${m.texte}`);
  }
  for (const f of profile.formations) map.set(f.id, [f.diplome, f.etablissement, f.annee].join(" "));
  for (const c of profile.certifications) map.set(c.id, [c.intitule, c.organisme, c.annee].join(" "));
  for (const c of profile.competences) map.set(c.id, c.nom);
  for (const l of profile.langues) map.set(l.id, `${l.langue} ${l.niveau}`);
  return map;
}

export function finalizeDocuments(
  raw: GenerationOutput,
  profile: MasterProfileData,
  ctx: GenerationContext,
): { content: DocumentContent | null; problems: string[] } {
  const problems: string[] = [];
  const refs = collectSourceRefs(profile);
  const texts = refTexts(profile);
  const fullText = profileStrings(profile);
  const profileNumbers = numbers(fullText);
  const profileTerms = distinctive(fullText);
  const profileLower = fullText.toLowerCase();

  // --- CV : recopie par identifiant -----------------------------------------
  const byId = new Map(profile.experiences.map((e) => [e.id, e]));
  const experiences: CvContent["experiences"] = [];
  const seenExperiences = new Set<string>();
  const checks: { where: string; text: string; allowedNumbers: Set<string> }[] = [];

  for (const item of raw.cv.experiences) {
    const exp = byId.get(item.id);
    if (!exp) {
      problems.push(`CV : expérience « ${item.id} » absente du profil.`);
      continue;
    }
    if (seenExperiences.has(item.id)) continue;
    seenExperiences.add(item.id);
    const own = new Map(exp.missions.map((m) => [m.id, m]));
    const missions: string[] = [];
    for (const m of item.missions) {
      const source = own.get(m.source_ref);
      if (!source) {
        problems.push(`CV : la mission « ${m.texte.slice(0, 60)} » ne renvoie pas à une mission de cette expérience.`);
        continue;
      }
      missions.push(m.texte);
      checks.push({ where: "CV", text: m.texte, allowedNumbers: numbers(texts.get(m.source_ref) ?? "") });
    }
    experiences.push({
      titre: exp.titre,
      employeur: exp.employeur,
      lieu: exp.lieu,
      debut: exp.debut,
      fin: exp.fin,
      missions,
    });
  }
  if (experiences.length === 0 && profile.experiences.length > 0) {
    problems.push("CV : aucune expérience du profil n'est reprise.");
  }

  const pick = <T extends { id: string }>(wanted: string[], all: T[], label: string): T[] => {
    if (wanted.length === 0) return all; // recopie intégrale du profil : rien à inventer
    const map = new Map(all.map((x) => [x.id, x]));
    const out: T[] = [];
    for (const id of new Set(wanted)) {
      const found = map.get(id);
      if (found) out.push(found);
      else problems.push(`CV : ${label} « ${id} » absent du profil.`);
    }
    return out;
  };
  const competences = pick(raw.cv.competences, profile.competences, "compétence");
  const formations = pick(raw.cv.formations, profile.formations, "formation");
  const langues = pick(raw.cv.langues, profile.langues, "langue");
  const certifications = pick(raw.cv.certifications, profile.certifications, "certification");

  checks.push({ where: "CV (résumé)", text: raw.cv.resume, allowedNumbers: profileNumbers });
  checks.push({ where: "CV (titre)", text: raw.cv.titre, allowedNumbers: profileNumbers });

  // --- Lettre : chaque paragraphe renvoie au profil ---------------------------
  const jobNumbers = numbers(ctx.jobTitle);
  checks.push({
    where: "Lettre (objet)",
    text: raw.lettre.objet,
    allowedNumbers: new Set([...profileNumbers, ...jobNumbers]),
  });
  raw.lettre.paragraphes.forEach((p, i) => {
    const valid = p.source_refs.filter((r) => refs.has(r));
    const unknown = p.source_refs.filter((r) => !refs.has(r));
    if (unknown.length > 0) problems.push(`Lettre, paragraphe ${i + 1} : référence inconnue (${unknown.join(", ")}).`);
    if (valid.length === 0) problems.push(`Lettre, paragraphe ${i + 1} : aucune référence au profil.`);
    const allowed = new Set<string>();
    for (const r of valid) for (const n of numbers(texts.get(r) ?? "")) allowed.add(n);
    checks.push({ where: `Lettre, paragraphe ${i + 1}`, text: p.texte, allowedNumbers: allowed });
  });

  // --- Contrôles de contenu --------------------------------------------------
  const lacuneTerms = new Set<string>();
  for (const l of ctx.lacunes) for (const t of distinctive(l)) lacuneTerms.add(t);
  const externalTerms = new Set<string>();
  for (const t of distinctive(`${ctx.employer} ${ctx.jobTitle}`)) if (!lacuneTerms.has(t)) externalTerms.add(t);
  const maskedValues = Object.values(profile.masques)
    .map((v) => v.trim().toLowerCase())
    .filter((v) => v.length >= 3);

  const reported = new Set<string>();
  for (const { where, text, allowedNumbers } of checks) {
    const note = (message: string) => {
      const key = `${where}|${message}`;
      if (!reported.has(key)) {
        reported.add(key);
        problems.push(`${where} : ${message}`);
      }
    };
    for (const n of text.match(NUMBER) ?? []) {
      if (!allowedNumbers.has(n)) note(`le chiffre « ${n} » ne figure pas dans les éléments cités du profil.`);
    }
    for (const t of text.match(DISTINCTIVE) ?? []) {
      const key = t.toLowerCase();
      if (COMMON_ACRONYMS.has(key) || profileTerms.has(key) || profileLower.includes(key)) {
        if (lacuneTerms.has(key) && !profileLower.includes(key)) note(`« ${t} » est une lacune de l'offre, absente du profil.`);
        continue;
      }
      if (lacuneTerms.has(key)) note(`« ${t} » est une lacune de l'offre, absente du profil.`);
      else if (!externalTerms.has(key)) note(`le terme « ${t} » ne figure ni dans le profil ni dans l'offre (nom propre, sigle ou outil).`);
    }
    for (const a of text.match(ADDRESS) ?? []) {
      if (!profileLower.includes(a.toLowerCase())) note(`adresse ou lien inattendu « ${a} ».`);
    }
    const lower = text.toLowerCase();
    for (const v of maskedValues) if (lower.includes(v)) note("une donnée masquée du profil apparaît dans le texte.");
  }

  if (problems.length > 0) return { content: null, problems };

  const identite = profile.identite;
  return {
    problems,
    content: {
      cv: {
        identite,
        titre: raw.cv.titre || profile.intitule_vise,
        resume: raw.cv.resume,
        experiences,
        formations: formations.map(({ diplome, etablissement, annee }) => ({ diplome, etablissement, annee })),
        certifications: certifications.map(({ intitule, organisme, annee }) => ({ intitule, organisme, annee })),
        competences: competences.map((c) => c.nom),
        langues: langues.map(({ langue, niveau }) => ({ langue, niveau })),
      },
      lettre: {
        expediteur: identite,
        destinataire: ctx.employer,
        date: ctx.today,
        objet: raw.lettre.objet,
        paragraphes: raw.lettre.paragraphes.map((p) => p.texte),
      },
      lacunes: ctx.lacunes,
      avertissements: raw.avertissements,
    },
  };
}
