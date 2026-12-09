import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: { default: "Postula", template: "%s · Postula" },
  description: "Agent de candidature : des candidatures adaptées, que vous validez avant tout envoi.",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="fr">
      <body>{children}</body>
    </html>
  );
}
