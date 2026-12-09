import type { Metadata } from "next";
import { ComingSoon } from "../coming-soon";

export const metadata: Metadata = { title: "Offres" };

export default function OffresPage() {
  return (
    <ComingSoon title="Offres" sprint="S2">
      <p>
        Veille quotidienne sur vos flux RSS, alertes e-mail et APIs d&apos;emploi, puis un score justifié
        pour chaque offre avec la liste des compétences demandées qui manquent à votre profil.
      </p>
    </ComingSoon>
  );
}
