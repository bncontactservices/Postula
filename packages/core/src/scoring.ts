import { z } from "zod";
import { collectSourceRefs, type MasterProfileData } from "./master-profile";

// Le modèle extrait les exigences et indique ce que le profil couvre ; le
// score, les lacunes et le statut sont calculés ici, par le code : le résultat
// est déterministe, testable, et ne dépend pas d'un chiffre inventé par le modèle.

const short = (max: number) => z.string().trim().max(max).default("");

export const analysisOutputSchema = z.object({
  offre: z.object({
    intitule: short(300),
    employeur: short(200),
    lieu: short(200),
    type_contrat: short(100),
    date_limite: short(10),
    mode_candidature: short(100),
    pieces_demandees: z.array(z.string().max(200)).max(20).default([]),
  }),
  exigences: z
    .array(
      z.object({
        texte: z.string().trim().min(1).max(400),
        niveau: z.enum(["obligatoire", "souhaitable"]),
        eliminatoire: z.boolean().default(false),
        couverture: z.enum(["couverte", "partielle", "absente"]),
        source_refs: z.array(z.string()).max(20).default([]),
      }),
    )
    .max(60),
  correspondance_preferences: z.number().min(0).max(1).default(1),
  justification: short(1200),
  avertissements: z.array(z.string().max(300)).max(20).default([]),
});
export type AnalysisOutput = z.infer<typeof analysisOutputSchema>;

export type Analysis = {
  score: number;
  justification: string;
  lacunes: string[];
  statut: "ouverte" | "a_verifier";
  avertissements: string[];
  exigences: AnalysisOutput["exigences"];
  offre: AnalysisOutput["offre"];
  /** Motif du plafonnement à 40 (exigence éliminatoire non couverte), sinon null. */
  plafond: string | null;
};

export const WEIGHTS = { obligatoire: 70, souhaitable: 20, preferences: 10 } as const;
export const ELIMINATORY_CAP = 40;

const COVERAGE = { couverte: 1, partielle: 0.5, absente: 0 } as const;

/**
 * @param today date du jour, AAAA-MM-JJ (paramètre pour des tests reproductibles)
 */
export function finalizeAnalysis(raw: AnalysisOutput, profile: MasterProfileData, today: string): Analysis {
  const refs = collectSourceRefs(profile);
  const warnings = [...raw.avertissements];

  // Règle 4 : une exigence n'est couverte que si une référence existe dans le profil.
  const exigences = raw.exigences.map((e) => {
    const sourceRefs = e.source_refs.filter((r) => refs.has(r));
    if (e.couverture !== "absente" && sourceRefs.length === 0) {
      warnings.push(`Exigence « ${e.texte} » : aucune référence valide au profil, considérée comme absente.`);
      return { ...e, couverture: "absente" as const, source_refs: [] };
    }
    return { ...e, source_refs: sourceRefs };
  });

  const share = (level: "obligatoire" | "souhaitable") => {
    const list = exigences.filter((e) => e.niveau === level);
    if (list.length === 0) return 1;
    return list.reduce((sum, e) => sum + COVERAGE[e.couverture], 0) / list.length;
  };

  let score = Math.round(
    WEIGHTS.obligatoire * share("obligatoire") +
      WEIGHTS.souhaitable * share("souhaitable") +
      WEIGHTS.preferences * raw.correspondance_preferences,
  );

  const blocking = exigences.find((e) => e.eliminatoire && e.couverture !== "couverte");
  let plafond: string | null = null;
  if (blocking) {
    plafond = `Exigence éliminatoire non couverte : ${blocking.texte}`;
    score = Math.min(score, ELIMINATORY_CAP);
  }

  const deadline = raw.offre.date_limite;
  const deadlineOk = /^\d{4}-\d{2}-\d{2}$/.test(deadline);
  let statut: Analysis["statut"] = "ouverte";
  if (exigences.length === 0) {
    score = 0;
    statut = "a_verifier";
    warnings.push("Aucune exigence extraite de l'offre : score non significatif.");
  } else if (!deadlineOk) {
    statut = "a_verifier";
  } else if (deadline < today) {
    statut = "a_verifier";
    warnings.push(`Date limite dépassée (${deadline}).`);
  }

  const lacunes = exigences
    .filter((e) => e.couverture === "absente")
    .sort((a, b) => Number(b.niveau === "obligatoire") - Number(a.niveau === "obligatoire"))
    .map((e) => e.texte);

  return {
    score: Math.max(0, Math.min(100, score)),
    justification: raw.justification,
    lacunes,
    statut,
    avertissements: warnings,
    exigences,
    offre: raw.offre,
    plafond,
  };
}
