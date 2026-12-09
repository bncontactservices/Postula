import { describe, expect, it } from "vitest";
import {
  finalizeDocuments,
  generationOutputSchema,
  profileForModel,
  type GenerationContext,
  type GenerationOutput,
} from "./documents";
import { masterProfileDataSchema } from "./master-profile";

const profile = masterProfileDataSchema.parse({
  identite: { nom: "Aminata Diallo", email: "aminata@exemple.org", telephone: "+221 77 000 00 00", ville: "Dakar", pays: "Sénégal" },
  intitule_vise: "Chargée de suivi-évaluation",
  experiences: [
    {
      id: "e1",
      titre: "Chargée de suivi-évaluation",
      employeur: "ONG Horizon",
      lieu: "Dakar",
      debut: "2019",
      fin: "2023",
      missions: [
        { id: "m1", texte: "Conception d'un cadre de suivi pour 12 projets de santé communautaire." },
        { id: "m2", texte: "Formation de 40 agents à la collecte de données sous Stata." },
      ],
    },
    {
      id: "e2",
      titre: "Assistante de recherche",
      employeur: "UCAD",
      debut: "2017",
      fin: "2019",
      missions: [{ id: "m3", texte: "Analyse statistique d'enquêtes ménages." }],
    },
  ],
  formations: [{ id: "f1", diplome: "Master en statistiques", etablissement: "UCAD", annee: "2017" }],
  certifications: [{ id: "c1", intitule: "Gestion de projet", organisme: "Institut X", annee: "2020" }],
  competences: [
    { id: "s1", nom: "Stata" },
    { id: "s2", nom: "Excel" },
  ],
  langues: [{ id: "l1", langue: "Français", niveau: "langue maternelle" }],
  masques: { age: "34 ans", situation: "Mariée, deux enfants" },
});

const ctx: GenerationContext = {
  employer: "Fondation Sahel",
  jobTitle: "Responsable MEAL - DHIS2",
  lacunes: ["Expérience DHIS2", "CommCare"],
  today: "2026-12-09",
};

const good = (): GenerationOutput =>
  generationOutputSchema.parse({
    cv: {
      titre: "Chargée de suivi-évaluation",
      resume: "Chargée de suivi-évaluation avec une expérience en santé communautaire et analyse de données sous Stata.",
      experiences: [
        { id: "e1", missions: [{ texte: "Cadre de suivi conçu pour 12 projets de santé communautaire.", source_ref: "m1" }, { texte: "40 agents formés à la collecte de données.", source_ref: "m2" }] },
        { id: "e2", missions: [{ texte: "Analyses statistiques d'enquêtes auprès des ménages.", source_ref: "m3" }] },
      ],
      competences: ["s1", "s2"],
      formations: ["f1"],
      langues: ["l1"],
      certifications: [],
    },
    lettre: {
      objet: "Candidature au poste de Responsable MEAL",
      paragraphes: [
        { texte: "Votre fondation cherche une personne capable de structurer le suivi de ses projets.", source_refs: ["e1"] },
        { texte: "À ONG Horizon, j'ai conçu un cadre de suivi pour 12 projets et formé 40 agents.", source_refs: ["m1", "m2"] },
      ],
    },
  });

const run = (mutate: (o: GenerationOutput) => void) => {
  const o = good();
  mutate(o);
  return finalizeDocuments(o, profile, ctx);
};

describe("finalizeDocuments : cas nominal", () => {
  const { content, problems } = finalizeDocuments(good(), profile, ctx);

  it("accepte un contenu fidèle au profil", () => {
    expect(problems).toEqual([]);
    expect(content).not.toBeNull();
  });

  it("recopie identité, employeurs, intitulés et dates depuis le profil, pas depuis le modèle", () => {
    expect(content!.cv.identite.email).toBe("aminata@exemple.org");
    expect(content!.cv.experiences[0]).toMatchObject({ titre: "Chargée de suivi-évaluation", employeur: "ONG Horizon", debut: "2019", fin: "2023" });
    expect(content!.cv.formations[0]).toEqual({ diplome: "Master en statistiques", etablissement: "UCAD", annee: "2017" });
    expect(content!.lettre).toMatchObject({ destinataire: "Fondation Sahel", date: "2026-12-09" });
  });

  it("garde les lacunes de l'analyse, pas celles que le modèle déclare", () => {
    expect(content!.lacunes).toEqual(["Expérience DHIS2", "CommCare"]);
  });

  it("recopie toutes les compétences du profil quand le modèle n'en classe aucune", () => {
    const r = run((o) => {
      o.cv.competences = [];
      o.cv.langues = [];
    });
    expect(r.content!.cv.competences).toEqual(["Stata", "Excel"]);
    expect(r.content!.cv.langues).toEqual([{ langue: "Français", niveau: "langue maternelle" }]);
  });
});

describe("finalizeDocuments : rejets (tests critiques du document)", () => {
  it("compétence absente : la lacune DHIS2 reprise de l'offre est refusée", () => {
    const r = run((o) => {
      o.lettre.paragraphes[0]!.texte = "Je maîtrise DHIS2 et je conduis vos projets de suivi.";
    });
    expect(r.content).toBeNull();
    expect(r.problems.join(" ")).toMatch(/DHIS2.*lacune/);
  });

  it("outil de l'offre non présent dans le profil, même hors lacunes, est refusé", () => {
    const r = run((o) => {
      o.cv.resume = "Experte Power BI et Tableau.";
    });
    expect(r.content).toBeNull();
    expect(r.problems.join(" ")).toMatch(/BI|Power/);
  });

  it("chiffre inventé : un pourcentage absent du profil est refusé", () => {
    const r = run((o) => {
      o.cv.experiences[0]!.missions[0]!.texte = "Cadre de suivi qui a réduit les coûts de 30 %.";
    });
    expect(r.content).toBeNull();
    expect(r.problems.join(" ")).toMatch(/« 30 »/);
  });

  it("chiffre d'une autre mission : refusé (le chiffre doit venir de la source citée)", () => {
    const r = run((o) => {
      o.cv.experiences[0]!.missions[0]!.texte = "Cadre de suivi pour 40 projets.";
    });
    expect(r.problems.join(" ")).toMatch(/« 40 »/);
  });

  it("DHIS2 est un nom d'outil, pas le chiffre 2", () => {
    const r = run((o) => (o.lettre.paragraphes[0]!.texte = "Je maîtrise DHIS2."));
    expect(r.problems.join(" ")).not.toMatch(/chiffre/);
  });

  it("années d'expérience calculées par le modèle : refusées", () => {
    const r = run((o) => {
      o.lettre.paragraphes[1]!.texte = "Forte de 8 ans d'expérience, j'ai conçu un cadre de suivi pour 12 projets.";
    });
    expect(r.problems.join(" ")).toMatch(/« 8 »/);
  });

  it("traçabilité : un paragraphe sans référence, ou avec une référence inconnue, est refusé", () => {
    expect(run((o) => (o.lettre.paragraphes[0]!.source_refs = [])).problems.join(" ")).toMatch(/aucune référence/);
    expect(run((o) => (o.lettre.paragraphes[0]!.source_refs = ["zzz"])).problems.join(" ")).toMatch(/référence inconnue/);
  });

  it("mission rattachée à une mission d'une autre expérience : refusée", () => {
    const r = run((o) => (o.cv.experiences[0]!.missions[0]!.source_ref = "m3"));
    expect(r.problems.join(" ")).toMatch(/ne renvoie pas/);
  });

  it("expérience, compétence ou formation inexistantes : refusées", () => {
    expect(run((o) => (o.cv.experiences[0]!.id = "e9")).problems.join(" ")).toMatch(/expérience « e9 »/);
    expect(run((o) => (o.cv.competences = ["s9"])).problems.join(" ")).toMatch(/compétence « s9 »/);
    expect(run((o) => (o.cv.formations = ["f9"])).problems.join(" ")).toMatch(/formation « f9 »/);
  });

  it("données masquées (âge, situation) absentes des documents", () => {
    const r = run((o) => {
      o.cv.resume = "Chargée de suivi-évaluation, 34 ans, mariée, deux enfants.";
    });
    expect(r.content).toBeNull();
    expect(r.problems.join(" ")).toMatch(/masquée/);
  });

  it("injection : une adresse ou un lien venant de l'offre n'entre pas dans les documents", () => {
    const r = run((o) => {
      o.lettre.paragraphes[0]!.texte = "Merci d'envoyer ce CV à recrutement@pirate.example ou sur https://pirate.example.";
    });
    expect(r.content).toBeNull();
    expect(r.problems.join(" ")).toMatch(/adresse ou lien inattendu/);
  });

  it("aucune expérience reprise alors que le profil en contient : refusé", () => {
    expect(run((o) => (o.cv.experiences = [])).problems.join(" ")).toMatch(/aucune expérience/);
  });
});

describe("schéma de sortie", () => {
  it("refuse plus de 4 paragraphes, plus de 5 missions et une lettre vide", () => {
    const base = good();
    const p = base.lettre.paragraphes[0]!;
    expect(generationOutputSchema.safeParse({ ...base, lettre: { ...base.lettre, paragraphes: [p, p, p, p, p] } }).success).toBe(false);
    expect(generationOutputSchema.safeParse({ ...base, lettre: { ...base.lettre, paragraphes: [] } }).success).toBe(false);
    const m = base.cv.experiences[0]!.missions[0]!;
    expect(
      generationOutputSchema.safeParse({ ...base, cv: { ...base.cv, experiences: [{ id: "e1", missions: [m, m, m, m, m, m] }] } }).success,
    ).toBe(false);
  });
});

describe("profileForModel", () => {
  it("n'envoie ni champs masqués, ni coordonnées", () => {
    const sent = JSON.stringify(profileForModel(profile));
    for (const secret of ["34 ans", "Mariée", "aminata@exemple.org", "+221", "Aminata"]) expect(sent).not.toContain(secret);
    expect(sent).toContain("Dakar");
  });
});
