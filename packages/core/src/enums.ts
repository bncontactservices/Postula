// Valeurs autorisées par les contraintes CHECK de supabase/migrations.
// Le test tests/rls/enums.test.ts vérifie que les deux restent identiques.

export const LOCALES = ["fr", "en"] as const;
export const AUTONOMY_LEVELS = [1, 2, 3] as const;
export const JOB_SOURCE_TYPES = ["rss", "alerte", "api", "page"] as const;
export const JOB_MATCH_STATUSES = ["nouvelle", "retenue", "ecartee"] as const;
export const APPLICATION_STATUSES = [
  "brouillon",
  "a_relire",
  "prete",
  "envoyee",
  "entretien",
  "refusee",
  "abandonnee",
] as const;
export const DOCUMENT_KINDS = ["cv", "lettre", "piece"] as const;
export const DOCUMENT_FORMATS = ["docx", "pdf"] as const;
export const FORM_RUN_STATES = [
  "en_attente",
  "en_cours",
  "pret_pour_apercu",
  "main_a_lutilisateur",
  "soumis",
  "echec",
] as const;
export const SUBSCRIPTION_PLANS = ["essai", "standard", "complet"] as const;
export const SUBSCRIPTION_STATUSES = ["active", "en_attente", "suspendue", "annulee"] as const;

export const AUTONOMY_LABELS: Record<(typeof AUTONOMY_LEVELS)[number], string> = {
  1: "Niveau 1 : propose seulement",
  2: "Niveau 2 : prépare les documents",
  3: "Niveau 3 : remplit les formulaires jusqu'à l'étape finale",
};
