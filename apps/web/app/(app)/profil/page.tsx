import { emptyMasterProfile, masterProfileDataSchema } from "@postula/core";
import type { Metadata } from "next";
import { extractionConfigured } from "@/lib/cv/extract";
import { requireUser } from "@/lib/supabase/server";
import { ImportForm } from "./import-form";
import { ProfileEditor } from "./profile-editor";

export const metadata: Metadata = { title: "Profil maître" };

export default async function ProfilPage() {
  const { supabase } = await requireUser();
  const { data: row } = await supabase
    .from("master_profiles")
    .select("version, data, validated_at")
    .order("version", { ascending: false })
    .limit(1)
    .maybeSingle();

  const parsed = masterProfileDataSchema.safeParse(row?.data);
  const profile = parsed.success ? parsed.data : emptyMasterProfile();

  return (
    <>
      <header className="page-header">
        <h1>Profil maître</h1>
        <p className="muted">
          C&apos;est la seule source utilisée pour vos candidatures : rien n&apos;y est ajouté sans vous.
        </p>
      </header>

      <ImportForm enabled={extractionConfigured()} />

      {row && !parsed.success && (
        <p className="notice error" role="alert">
          La version {row.version} de votre profil est illisible. Reprenez-le ci-dessous.
        </p>
      )}

      <ProfileEditor
        // Nouvelle instance à chaque version enregistrée ou importée.
        key={`${row?.version ?? 0}-${row?.validated_at ?? ""}-${JSON.stringify(profile).length}`}
        initial={profile}
        version={row?.version ?? null}
        validatedAt={row?.validated_at ?? null}
      />
    </>
  );
}
