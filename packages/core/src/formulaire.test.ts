import { describe, expect, it } from "vitest";
import {
  buildFormPlan,
  formPlanSchema,
  identityValues,
  isSensitiveField,
  type DetectedField,
  type FormPlanOutput,
} from "./formulaire";
import { masterProfileDataSchema } from "./master-profile";

const profile = masterProfileDataSchema.parse({
  identite: { nom: "Aminata Diallo", email: "aminata@exemple.org", telephone: "+221 77 000 00 00", ville: "Dakar", pays: "Sénégal" },
  intitule_vise: "Chargée de suivi-évaluation",
  experiences: [{ id: "e1", titre: "Chargée de suivi-évaluation", employeur: "ONG Horizon", lieu: "Dakar", debut: "2019", fin: "2023", missions: [] }],
  formations: [{ id: "f1", diplome: "Master en statistiques", etablissement: "UCAD", annee: "2017" }],
});

const field = (over: Partial<DetectedField> & { id: string; label: string }): DetectedField => ({
  type: "text",
  required: true,
  options: [],
  maxLength: null,
  ...over,
});

const plan = (actions: FormPlanOutput["actions"], fields: DetectedField[], files = { cv: true, lettre: true }, answers: { id: string; question_key: string; value: string }[] = []) =>
  buildFormPlan(formPlanSchema.parse({ etat: "pret_pour_apercu", actions }), fields, { profile, answers, files });

describe("agent de formulaires : plan", () => {
  it("remplit l'identité par jetons, sans que le modèle voie les valeurs", () => {
    const out = plan(
      [
        { champ_id: "f1", action: "remplir", valeur: "{{email}}" },
        { champ_id: "f2", action: "remplir", valeur: "{{prenom}}" },
      ],
      [field({ id: "f1", label: "E-mail", type: "email" }), field({ id: "f2", label: "Prénom" })],
    );
    expect(out.fields.map((f) => f.valeur)).toEqual(["aminata@exemple.org", "Aminata"]);
  });

  it("ne coupe pas un nom ambigu en prénom et nom", () => {
    const id = identityValues({ ...profile.identite, nom: "Aminata Fatou Diallo" });
    expect(id.prenom).toBeUndefined();
    const out = plan([{ champ_id: "f1", action: "remplir", valeur: "{{prenom}}" }], [field({ id: "f1", label: "Prénom" })]);
    expect(out.fields[0]!.valeur).toBeDefined(); // deux mots : ok
    const ambiguous = buildFormPlan(
      formPlanSchema.parse({ etat: "pret_pour_apercu", actions: [{ champ_id: "f1", action: "remplir", valeur: "{{prenom}}" }] }),
      [field({ id: "f1", label: "Prénom" })],
      { profile: { ...profile, identite: { ...profile.identite, nom: "Aminata Fatou Diallo" } }, answers: [], files: { cv: true, lettre: true } },
    );
    expect(ambiguous.fields[0]!.action).toBe("demander");
  });

  it("refuse une valeur qui ne vient pas du profil", () => {
    const out = plan([{ champ_id: "f1", action: "remplir", valeur: "Directrice générale", source_ref: "e1" }], [field({ id: "f1", label: "Poste actuel" })]);
    expect(out.fields[0]).toMatchObject({ action: "demander" });
  });

  it("accepte une valeur recopiée du profil avec sa source", () => {
    const out = plan([{ champ_id: "f1", action: "remplir", valeur: "ONG Horizon", source_ref: "e1" }], [field({ id: "f1", label: "Employeur actuel" })]);
    expect(out.fields[0]).toMatchObject({ action: "remplir", valeur: "ONG Horizon" });
  });

  it("refuse une source inexistante", () => {
    const out = plan([{ champ_id: "f1", action: "remplir", valeur: "ONG Horizon", source_ref: "zzz" }], [field({ id: "f1", label: "Employeur actuel" })]);
    expect(out.fields[0]!.action).toBe("demander");
  });

  it.each([
    "Avez-vous un casier judiciaire ?",
    "Prétentions salariales (FCFA)",
    "Date de disponibilité",
    "Nationalité",
    "Situation familiale",
    "Je déclare sur l'honneur que ces informations sont exactes",
    "Numéro de passeport",
    "Références professionnelles",
    "Expected salary",
    "Handicap éventuel",
  ])("force « demander » pour le champ sensible « %s », même si le modèle propose une valeur", (label) => {
    expect(isSensitiveField(label)).toBe(true);
    const out = plan([{ champ_id: "f1", action: "remplir", valeur: "Dakar", source_ref: "e1" }], [field({ id: "f1", label })]);
    expect(out.fields[0]).toMatchObject({ action: "demander" });
    expect(out.fields[0]!.valeur).toBeUndefined();
  });

  it("ne reconnaît pas comme sensibles des champs ordinaires", () => {
    for (const l of ["Prénom", "Nom", "E-mail", "Téléphone", "Ville", "Intitulé du poste", "Employeur"]) {
      expect(isSensitiveField(l)).toBe(false);
    }
  });

  it("ne coche aucune case et ne remplit aucun mot de passe", () => {
    const out = plan(
      [
        { champ_id: "c1", action: "remplir", valeur: "oui" },
        { champ_id: "p1", action: "remplir", valeur: "secret" },
      ],
      [field({ id: "c1", label: "J'accepte les conditions", type: "checkbox" }), field({ id: "p1", label: "Mot de passe", type: "password" })],
    );
    expect(out.fields.map((f) => f.action)).toEqual(["demander", "demander"]);
  });

  it("joint le CV au champ CV et refuse une inversion", () => {
    const fields = [field({ id: "u1", label: "Votre CV", type: "file" }), field({ id: "u2", label: "Lettre de motivation", type: "file" })];
    const ok = plan(
      [
        { champ_id: "u1", action: "joindre", fichier_id: "cv" },
        { champ_id: "u2", action: "joindre", fichier_id: "lettre" },
      ],
      fields,
    );
    expect(ok.fields.map((f) => f.fichier)).toEqual(["cv", "lettre"]);
    const swapped = plan(
      [
        { champ_id: "u1", action: "joindre", fichier_id: "lettre" },
        { champ_id: "u2", action: "joindre", fichier_id: "cv" },
      ],
      fields,
    );
    expect(swapped.fields.map((f) => f.action)).toEqual(["demander", "demander"]);
  });

  it("ne joint pas un fichier à un champ texte et inversement", () => {
    const out = plan(
      [
        { champ_id: "t1", action: "joindre", fichier_id: "cv" },
        { champ_id: "u1", action: "remplir", valeur: "{{email}}" },
      ],
      [field({ id: "t1", label: "CV" }), field({ id: "u1", label: "CV", type: "file" })],
    );
    expect(out.fields.map((f) => f.action)).toEqual(["demander", "demander"]);
  });

  it("une liste n'accepte qu'une option exacte", () => {
    const f = field({ id: "s1", label: "Pays de résidence", type: "select", options: ["Sénégal", "Mali"] });
    expect(plan([{ champ_id: "s1", action: "remplir", valeur: "sénégal", source_ref: "intitule_vise" }], [f]).fields[0]!.action).toBe("demander");
    const viaToken = plan([{ champ_id: "s1", action: "remplir", valeur: "{{pays}}" }], [f]);
    expect(viaToken.fields[0]).toMatchObject({ action: "remplir", valeur: "Sénégal" });
  });

  it("respecte la longueur maximale", () => {
    const out = plan([{ champ_id: "f1", action: "remplir", valeur: "{{ville}}" }], [field({ id: "f1", label: "Ville", maxLength: 3 })]);
    expect(out.fields[0]!.action).toBe("demander");
  });

  it("ignore les champs inconnus et avertit", () => {
    const out = plan([{ champ_id: "fantome", action: "remplir", valeur: "{{email}}" }], [field({ id: "f1", label: "E-mail", type: "email" })]);
    expect(out.warnings.some((w) => w.includes("fantome"))).toBe(true);
    expect(out.fields[0]!.action).toBe("demander");
  });

  it("un champ obligatoire sans correspondance est demandé, un facultatif ignoré", () => {
    const out = plan([], [field({ id: "a", label: "Autre info", required: true }), field({ id: "b", label: "Autre info 2", required: false })]);
    expect(out.fields.map((f) => f.action)).toEqual(["demander", "ignorer"]);
  });

  it("une réponse validée ne sert qu'avec sa propre référence", () => {
    const answers = [{ id: "a1", question_key: "linkedin", value: "https://exemple.org/aminata" }];
    const good = plan([{ champ_id: "f1", action: "remplir", valeur: "https://exemple.org/aminata", source_ref: "answer:a1" }], [field({ id: "f1", label: "Profil en ligne", type: "url" })], undefined, answers);
    expect(good.fields[0]!.action).toBe("remplir");
    const bad = plan([{ champ_id: "f1", action: "remplir", valeur: "https://exemple.org/aminata", source_ref: "answer:a2" }], [field({ id: "f1", label: "Profil en ligne", type: "url" })], undefined, answers);
    expect(bad.fields[0]!.action).toBe("demander");
  });
});
