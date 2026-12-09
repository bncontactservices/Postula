import type { Metadata } from "next";
import { googleConfig } from "@/lib/google";
import { requireUser } from "@/lib/supabase/server";
import { GmailCard } from "./gmail-card";
import { PrivacyCard } from "./privacy-card";
import { SettingsForm } from "./settings-form";

export const metadata: Metadata = { title: "Réglages" };

export default async function ReglagesPage({ searchParams }: { searchParams: Promise<{ gmail?: string; suppression?: string }> }) {
  const { gmail, suppression } = await searchParams;
  const { supabase } = await requireUser();
  const [{ data }, { data: connection }] = await Promise.all([
    supabase.from("profiles").select("autonomy_level, locale, consents, deletion_requested_at").single(),
    supabase.from("google_connections").select("email, last_error").maybeSingle(),
  ]);

  return (
    <>
      <header className="page-header">
        <h1>Réglages</h1>
        <p className="muted">Les valeurs par défaut sont les plus prudentes. Chaque changement vaut pour les candidatures futures.</p>
      </header>
      <SettingsForm autonomyLevel={data?.autonomy_level ?? 2} locale={data?.locale ?? "fr"} />
      <GmailCard configured={googleConfig() !== null} connection={connection} result={gmail} />
      <PrivacyCard
        modelConsent={Boolean((data?.consents as Record<string, unknown> | null)?.modele_externe)}
        deletionRequestedAt={data?.deletion_requested_at ?? null}
        deletionDelayHours={Number(process.env.ACCOUNT_DELETION_DELAY_HOURS ?? 24)}
        confirmationError={suppression === "confirmation"}
      />
    </>
  );
}
