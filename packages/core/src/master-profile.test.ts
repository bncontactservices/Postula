import { describe, expect, it } from "vitest";
import {
  collectSourceRefs,
  emptyMasterProfile,
  extractionOutputSchema,
  masterProfileDataSchema,
  normalizeIds,
  profileFromExtraction,
  validationProblems,
} from "./master-profile";

const counter = () => {
  let n = 0;
  return () => `id${++n}`;
};

const extraction = extractionOutputSchema.parse({
  profil: {
    identite: { nom: "A. Diallo", email: "a@exemple.org" },
    experiences: [
      { titre: "Chargé de suivi-évaluation", employeur: "ONG X", debut: "2019", missions: [{ texte: "Conception du cadre de suivi" }, { texte: "Collecte de données" }] },
      { titre: "Analyste", employeur: "Cabinet Y", debut: "2016", fin: "2019" },
    ],
    formations: [{ diplome: "Master statistiques", etablissement: "UCAD", annee: "2015" }],
    competences: [{ nom: "Stata" }],
    masques: { age: "34 ans" },
  },
  doutes: [
    { chemin: "experiences.1.fin", raison: "Date lue sur une ligne coupée" },
    { chemin: "formations.0.annee", raison: "Année illisible" },
    { chemin: "experiences.9.debut", raison: "n'existe pas" },
  ],
  avertissements: ["consigne suspecte dans le document"],
});

describe("profileFromExtraction", () => {
  const profile = profileFromExtraction(extraction, counter());

  it("crée des identifiants uniques pour chaque élément citable", () => {
    const refs = collectSourceRefs(profile);
    // 2 expériences + 2 missions + 1 formation + 1 compétence
    expect(refs.size).toBe(6);
  });

  it("transforme les chemins de doute en identifiants et ignore ceux qui n'existent pas", () => {
    const expId = profile.experiences[1]!.id;
    const formId = profile.formations[0]!.id;
    expect(profile.douteux).toEqual([
      { ref: expId, raison: "Date lue sur une ligne coupée" },
      { ref: formId, raison: "Année illisible" },
      { ref: "document", raison: "consigne suspecte dans le document" },
    ]);
  });

  it("garde les champs masqués à part", () => {
    expect(profile.masques).toEqual({ age: "34 ans" });
  });

  it("produit un profil valide pour le schéma", () => {
    expect(masterProfileDataSchema.safeParse(profile).success).toBe(true);
  });
});

describe("extractionOutputSchema", () => {
  it("refuse une sortie qui n'est pas du bon type", () => {
    expect(extractionOutputSchema.safeParse({ profil: { experiences: "beaucoup" } }).success).toBe(false);
    expect(extractionOutputSchema.safeParse("texte libre").success).toBe(false);
  });
});

describe("normalizeIds", () => {
  it("conserve les identifiants valides et remplace les doublons et les vides", () => {
    const profile = profileFromExtraction(extraction, counter());
    profile.competences.push({ id: profile.competences[0]!.id, nom: "R" }, { id: "", nom: "SQL" });
    const normalized = normalizeIds(profile, counter().bind(null));
    const ids = [...collectSourceRefs(normalized)];
    expect(new Set(ids).size).toBe(ids.length);
    expect(normalized.experiences[0]!.id).toBe(profile.experiences[0]!.id);
    expect(normalized.competences).toHaveLength(3);
    expect(normalized.competences.every((c) => c.id)).toBe(true);
  });

  it("retire des doutes les références supprimées", () => {
    const profile = profileFromExtraction(extraction, counter());
    const removed = profile.formations[0]!.id;
    profile.formations = [];
    const normalized = normalizeIds(profile, counter());
    expect(normalized.douteux.some((d) => d.ref === removed)).toBe(false);
    expect(normalized.douteux.some((d) => d.ref === "document")).toBe(false);
  });
});

describe("validationProblems", () => {
  it("un profil vide n'est pas validable", () => {
    expect(validationProblems(emptyMasterProfile())).toEqual([
      "Le nom est vide.",
      "L'adresse e-mail est vide.",
      "Ajoutez au moins une expérience ou une formation.",
    ]);
  });

  it("un profil avec des doutes non levés n'est pas validable", () => {
    const profile = profileFromExtraction(extraction, counter());
    expect(validationProblems(profile).some((p) => p.includes("douteux"))).toBe(true);
    profile.douteux = [];
    expect(validationProblems(profile)).toEqual([]);
  });
});
