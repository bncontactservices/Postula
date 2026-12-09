import Link from "next/link";
import { signOut } from "@/app/connexion/actions";
import { requireUser } from "@/lib/supabase/server";

const NAV = [
  { href: "/tableau-de-bord", label: "Tableau de bord" },
  { href: "/offres", label: "Offres" },
  { href: "/candidatures", label: "Candidatures" },
  { href: "/profil", label: "Profil maître" },
  { href: "/abonnement", label: "Abonnement" },
  { href: "/reglages", label: "Réglages" },
];

export default async function AppLayout({ children }: { children: React.ReactNode }) {
  const { email } = await requireUser();
  return (
    <div className="shell">
      <aside className="sidebar">
        <span className="logo">Postula</span>
        <nav>
          {NAV.map((item) => (
            <Link key={item.href} href={item.href} className="nav-link">
              {item.label}
            </Link>
          ))}
        </nav>
        <div className="account">
          <span className="muted small">{email}</span>
          <form action={signOut}>
            <button type="submit" className="button ghost">
              Se déconnecter
            </button>
          </form>
        </div>
      </aside>
      <main className="content">{children}</main>
    </div>
  );
}
