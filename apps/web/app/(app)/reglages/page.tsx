import type { Metadata } from "next";
import { requireUser } from "@/lib/supabase/server";
import { SettingsForm } from "./settings-form";

export const metadata: Metadata = { title: "Réglages" };

export default async function ReglagesPage() {
  const { supabase } = await requireUser();
  const { data } = await supabase.from("profiles").select("autonomy_level, locale").single();

  return (
    <>
      <header className="page-header">
        <h1>Réglages</h1>
        <p className="muted">Les valeurs par défaut sont les plus prudentes. Chaque changement vaut pour les candidatures futures.</p>
      </header>
      <SettingsForm autonomyLevel={data?.autonomy_level ?? 2} locale={data?.locale ?? "fr"} />
    </>
  );
}
