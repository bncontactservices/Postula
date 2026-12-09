import type { Metadata } from "next";
import Link from "next/link";
import { AuthForm } from "./auth-form";

export const metadata: Metadata = { title: "Connexion" };

export default async function ConnexionPage({
  searchParams,
}: {
  searchParams: Promise<{ erreur?: string }>;
}) {
  const { erreur } = await searchParams;
  return (
    <main className="auth-page">
      <div className="brand">
        <span className="logo">Postula</span>
        <p className="muted">
          Des candidatures adaptées à chaque offre, à partir de votre profil vérifié. Rien n&apos;est
          envoyé sans votre validation.
        </p>
      </div>
      {erreur === "lien" && (
        <p className="notice error" role="alert">
          Ce lien de confirmation n&apos;est plus valide. Connectez-vous ou demandez un nouveau lien.
        </p>
      )}
      <AuthForm />
      <p className="muted small">
        En créant un compte, vous reconnaissez avoir lu la <Link href="/confidentialite">politique de confidentialité</Link>.
      </p>
    </main>
  );
}
