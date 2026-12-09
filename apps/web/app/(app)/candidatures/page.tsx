import type { Metadata } from "next";
import { ComingSoon } from "../coming-soon";

export const metadata: Metadata = { title: "Candidatures" };

export default function CandidaturesPage() {
  return (
    <ComingSoon title="Candidatures" sprint="S3 et S4">
      <p>
        CV et lettre adaptés à chaque offre (Word et PDF), relecture, brouillon Gmail avec pièces jointes
        et suivi de chaque candidature.
      </p>
    </ComingSoon>
  );
}
