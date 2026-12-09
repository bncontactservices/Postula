import type { Metadata } from "next";
import { ComingSoon } from "../coming-soon";

export const metadata: Metadata = { title: "Profil maître" };

export default function ProfilPage() {
  return (
    <ComingSoon title="Profil maître" sprint="S1">
      <p>
        Import de votre CV (PDF ou Word), extraction en profil structuré, puis relecture : les champs
        douteux sont signalés. Ce profil est la seule source utilisée pour vos candidatures.
      </p>
    </ComingSoon>
  );
}
