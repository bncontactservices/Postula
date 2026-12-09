import { z } from "zod";
import { collectSourceRefs, type MasterProfileData } from "./master-profile";

// Agent de formulaires : le modèle propose, le code décide. Toute proposition
// passe par buildFormPlan, qui ne laisse remplir un champ qu'avec une valeur
// venue du profil (ou d'une réponse validée), qui force « demander » pour les
// champs sensibles et les cases à cocher, et qui ne joint que le bon fichier.
// En cas de doute, le champ est laissé à l'utilisateur ; rien n'est deviné.

export const FIELD_TYPES = [
  "text",
  "email",
  "tel",
  "url",
  "number",
  "date",
  "textarea",
  "select",
  "radio",
  "checkbox",
  "file",
  "password",
  "other",
] as const;

export type DetectedField = {
  id: string;
  label: string;
  type: (typeof FIELD_TYPES)[number];
  required: boolean;
  options: string[];
  maxLength: number | null;
};

export const formPlanSchema = z.object({
  etat: z.enum(["pret_pour_apercu", "main_a_lutilisateur"]),
  actions: z
    .array(
      z.object({
        champ_id: z.string().max(40),
        action: z.enum(["remplir", "joindre", "demander", "ignorer"]),
        valeur: z.string().max(2000).optional(),
        fichier_id: z.string().max(20).optional(),
        question: z.string().max(400).optional(),
        source_ref: z.string().max(80).optional(),
      }),
    )
    .max(150),
  avertissements: z.array(z.string().max(300)).max(30).default([]),
});
export type FormPlanOutput = z.infer<typeof formPlanSchema>;

export type PlannedField = {
  champ_id: string;
  label: string;
  type: DetectedField["type"];
  required: boolean;
  action: "remplir" | "joindre" | "demander" | "ignorer";
  valeur?: string;
  fichier?: "cv" | "lettre";
  question?: string;
  /** Pourquoi le champ est laissé à l'utilisateur (ou ignoré). */
  motif?: string;
};

export type FormAnswer = { id: string; question_key: string; value: string };

// --- Champs sensibles ----------------------------------------------------------

const norm = (s: string) =>
  s
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .replace(/[’']/g, "'")
    .replace(/\s+/g, " ")
    .trim();

// Règle 5 du prompt système : casier, sanctions, conflit d'intérêt, santé, situation
// familiale, nationalité, prétentions salariales, disponibilité, déclaration sur l'honneur,
// et identifiants officiels. Appliquée par le code, quelle que soit la réponse du modèle.
const SENSITIVE_PATTERNS: RegExp[] = [
  /casier|judiciaire|condamn|antecedent|sanction|poursuite|penal|infraction|criminel/,
  /conflit d'?interet/,
  /sante|handicap|maladie|medical|invalidite|grossesse/,
  /situation (familiale|matrimoniale)|etat civil|marie|celibataire|enfants?\b|conjoint|nombre d'?enfants/,
  /nationalite|citoyennete|permis de travail|autorisation de travail|visa\b|titre de sejour|work authori[sz]ation|citizenship|nationality/,
  /salaire|remuneration|pretention|salary|compensation|expected pay|package|tarif journalier|taux journalier/,
  /disponibilite|date de debut|date de prise|preavis|availability|start date|notice period|available from/,
  /honneur|atteste|certifie|je declare|declaration|affirm|certify|swear/,
  /date de naissance|lieu de naissance|\bage\b|birth|\bsexe\b|genre|gender|religion|ethnie|origine|race\b|orientation/,
  /passeport|passport|numero d'?identite|carte d'?identite|securite sociale|national id|social security|\bssn\b|\bnin\b|cni\b|iban|compte bancaire|rib\b/,
  /reference|referent|refere|personne a contacter|contact d'?urgence|emergency contact/,
];

export function isSensitiveField(label: string, options: string[] = []): boolean {
  const text = norm([label, ...options.slice(0, 20)].join(" "));
  return SENSITIVE_PATTERNS.some((p) => p.test(text));
}

// --- Valeurs permises ------------------------------------------------------------

/** Valeurs d'identité fournies au modèle sous forme de jetons : il ne voit jamais les données. */
export function identityValues(identite: MasterProfileData["identite"]): Record<string, string> {
  const parts = identite.nom.trim().split(/\s+/).filter(Boolean);
  // Prénom et nom ne sont séparés que lorsque la coupure est sans ambiguïté (deux mots).
  const values: Record<string, string> = {
    nom_complet: identite.nom,
    email: identite.email,
    telephone: identite.telephone,
    ville: identite.ville,
    pays: identite.pays,
  };
  if (parts.length === 2) {
    values.prenom = parts[0]!;
    values.nom_famille = parts[1]!;
  }
  return values;
}

export const IDENTITY_TOKENS = ["nom_complet", "prenom", "nom_famille", "email", "telephone", "ville", "pays"] as const;

function profileLeaves(profile: MasterProfileData): Map<string, string> {
  const map = new Map<string, string>(); // texte normalisé → référence
  const add = (value: string, ref: string) => {
    const n = norm(value);
    if (n && !map.has(n)) map.set(n, ref);
  };
  add(profile.intitule_vise, "intitule_vise");
  add(profile.resume, "resume");
  for (const e of profile.experiences) {
    add(e.titre, e.id);
    add(e.employeur, e.id);
    add(e.lieu, e.id);
    add(e.debut, e.id);
    add(e.fin, e.id);
  }
  for (const f of profile.formations) {
    add(f.diplome, f.id);
    add(f.etablissement, f.id);
    add(f.annee, f.id);
  }
  for (const c of profile.certifications) add(c.intitule, c.id);
  for (const c of profile.competences) add(c.nom, c.id);
  for (const l of profile.langues) add(l.langue, l.id);
  return map;
}

const FILE_LABELS = {
  cv: /\b(cv|curriculum|resume|vitae)\b/,
  lettre: /(lettre|motivation|cover)/,
} as const;

const TEXT_LIKE = new Set(["text", "email", "tel", "url", "number", "date", "textarea", "select"]);

export type FormPlanContext = {
  profile: MasterProfileData;
  /** Réponses validées, non sensibles : seules celles-ci peuvent servir. */
  answers: FormAnswer[];
  files: { cv: boolean; lettre: boolean };
};

export function buildFormPlan(
  raw: FormPlanOutput,
  fields: DetectedField[],
  ctx: FormPlanContext,
): { fields: PlannedField[]; warnings: string[] } {
  const warnings = [...raw.avertissements];
  const identity = identityValues(ctx.profile.identite);
  const leaves = profileLeaves(ctx.profile);
  const answerValues = new Map(ctx.answers.map((a) => [norm(a.value), a.id]));
  const refs = collectSourceRefs(ctx.profile);

  const byId = new Map(fields.map((f) => [f.id, f]));
  const proposals = new Map<string, FormPlanOutput["actions"][number]>();
  for (const a of raw.actions) {
    if (!byId.has(a.champ_id)) {
      warnings.push(`Action ignorée : le champ « ${a.champ_id} » n'existe pas sur la page.`);
      continue;
    }
    if (!proposals.has(a.champ_id)) proposals.set(a.champ_id, a);
  }

  const out: PlannedField[] = fields.map((field) => {
    const base = { champ_id: field.id, label: field.label, type: field.type, required: field.required };
    const ask = (motif: string): PlannedField => ({
      ...base,
      action: "demander",
      question: field.label || "Champ sans intitulé",
      motif,
    });
    const proposal = proposals.get(field.id);

    // Garde-fous qui ne dépendent pas du modèle.
    if (field.type === "password") return ask("Champ de mot de passe : connexion à faire par vous.");
    if (isSensitiveField(field.label, field.options)) return ask("Champ sensible : à renseigner par vous.");
    if (field.type === "checkbox" || field.type === "radio") {
      return ask("Case ou choix : l'agent ne coche rien (consentement, déclaration).");
    }

    if (!proposal) {
      return field.required ? ask("Aucune correspondance dans votre profil.") : { ...base, action: "ignorer", motif: "Facultatif, sans correspondance." };
    }
    if (proposal.action === "ignorer") {
      return field.required ? ask("Champ obligatoire sans correspondance.") : { ...base, action: "ignorer", motif: "Facultatif, sans correspondance." };
    }
    if (proposal.action === "demander") return ask(proposal.question ? "Proposé par l'agent." : "À renseigner par vous.");

    if (proposal.action === "joindre") {
      if (field.type !== "file") return ask("Un fichier ne peut être joint qu'à un champ de téléversement.");
      const kind = proposal.fichier_id;
      if (kind !== "cv" && kind !== "lettre") return ask("Aucun de vos documents ne correspond à ce champ.");
      if (!ctx.files[kind]) return ask("Document indisponible.");
      if (!FILE_LABELS[kind].test(norm(field.label))) return ask("Le type de document demandé ne correspond pas à votre fichier.");
      return { ...base, action: "joindre", fichier: kind };
    }

    // remplir
    if (field.type === "file") return ask("Champ de téléversement : joindre un fichier, pas une valeur.");
    if (!TEXT_LIKE.has(field.type)) return ask("Type de champ non pris en charge.");
    let value = (proposal.valeur ?? "").trim();
    const token = /^\{\{([a-z_]+)\}\}$/.exec(value)?.[1];
    if (token) {
      const real = identity[token];
      if (!real) {
        return field.required
          ? ask("Information d'identité absente ou ambiguë dans votre profil.")
          : { ...base, action: "ignorer", motif: "Facultatif : information absente de votre profil." };
      }
      value = real;
    } else {
      const n = norm(value);
      if (!n) return ask("Valeur vide.");
      const fromProfile = leaves.has(n);
      const fromAnswer = answerValues.has(n);
      const ref = proposal.source_ref ?? "";
      const answerId = ref.startsWith("answer:") ? ref.slice(7) : null;
      const refOk =
        refs.has(ref) ||
        ref === "intitule_vise" ||
        ref === "resume" ||
        (answerId !== null && ctx.answers.some((a) => a.id === answerId && norm(a.value) === n));
      if (!(fromProfile || fromAnswer) || !refOk) return ask("Valeur absente de votre profil : rien n'est rempli sans source.");
    }
    if (field.maxLength && value.length > field.maxLength) return ask("Valeur plus longue que le champ ne l'accepte.");
    if (field.type === "select") {
      const option = field.options.find((o) => norm(o) === norm(value));
      if (!option) return ask("Aucune option de la liste ne correspond exactement.");
      return { ...base, action: "remplir", valeur: option };
    }
    if (field.type === "email" && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value)) return ask("Adresse e-mail invalide.");
    return { ...base, action: "remplir", valeur: value };
  });

  return { fields: out, warnings };
}

/** Champs de la page qui trahissent un obstacle qu'un humain doit lever. */
export function pageBlockers(input: { hasPassword: boolean; hasCaptcha: boolean }): string | null {
  if (input.hasCaptcha) return "La page demande un CAPTCHA : à faire par vous.";
  if (input.hasPassword) return "La page demande une connexion : connectez-vous vous-même.";
  return null;
}
