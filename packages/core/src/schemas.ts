import { z } from "zod";
import {
  APPLICATION_STATUSES,
  AUTONOMY_LEVELS,
  DOCUMENT_FORMATS,
  DOCUMENT_KINDS,
  FORM_RUN_STATES,
  JOB_MATCH_STATUSES,
  JOB_SOURCE_TYPES,
  LOCALES,
  SUBSCRIPTION_PLANS,
  SUBSCRIPTION_STATUSES,
} from "./enums";

// Toute sortie du modèle et toute donnée lue en base passent par ces schémas :
// une valeur invalide est remontée, jamais corrigée en silence.

const uuid = z.uuid();
const timestamp = z.string();

export const autonomyLevel = z.union(AUTONOMY_LEVELS.map((n) => z.literal(n)));

export const profileRow = z.object({
  user_id: uuid,
  locale: z.enum(LOCALES),
  prefs: z.record(z.string(), z.unknown()),
  autonomy_level: autonomyLevel,
  consents: z.record(z.string(), z.unknown()),
  created_at: timestamp,
  updated_at: timestamp,
});
export type ProfileRow = z.infer<typeof profileRow>;

export const jobSourceRow = z.object({
  id: uuid,
  user_id: uuid,
  type: z.enum(JOB_SOURCE_TYPES),
  url: z.url(),
  active: z.boolean(),
  created_at: timestamp,
});
export type JobSourceRow = z.infer<typeof jobSourceRow>;

export const jobMatchStatus = z.enum(JOB_MATCH_STATUSES);
export const applicationStatus = z.enum(APPLICATION_STATUSES);
export const documentKind = z.enum(DOCUMENT_KINDS);
export const documentFormat = z.enum(DOCUMENT_FORMATS);
export const formRunState = z.enum(FORM_RUN_STATES);
export const subscriptionPlan = z.enum(SUBSCRIPTION_PLANS);
export const subscriptionStatus = z.enum(SUBSCRIPTION_STATUSES);

export const subscriptionRow = z.object({
  user_id: uuid,
  plan: subscriptionPlan,
  status: subscriptionStatus,
  current_period_end: timestamp.nullable(),
  provider: z.string().nullable(),
  provider_ref: z.string().nullable(),
});
export type SubscriptionRow = z.infer<typeof subscriptionRow>;

// Réglages modifiables par l'utilisateur depuis l'écran « Réglages ».
export const settingsInput = z.object({
  autonomy_level: z.coerce.number().pipe(autonomyLevel),
  locale: z.enum(LOCALES),
});
export type SettingsInput = z.infer<typeof settingsInput>;
