import type { NextConfig } from "next";

const isProd = process.env.NODE_ENV === "production";

// Origine de Supabase : seule autre origine autorisée pour les requêtes et les images
// (captures de formulaires par lien signé).
function supabaseOrigin(): string {
  try {
    return new URL(process.env.NEXT_PUBLIC_SUPABASE_URL ?? "").origin;
  } catch {
    return "";
  }
}

// Politique de sécurité du contenu. 'unsafe-inline' est requis par les scripts intégrés de Next
// tant qu'aucun nonce n'est mis en place (voir docs/conformite/revue-securite.md) ; tout le reste
// est fermé : pas de cadre externe, pas de plugin, formulaires et base de la page limités à l'origine.
function contentSecurityPolicy(): string {
  const supabase = supabaseOrigin();
  return [
    "default-src 'self'",
    `script-src 'self' 'unsafe-inline'${isProd ? "" : " 'unsafe-eval'"}`,
    "style-src 'self' 'unsafe-inline'",
    `img-src 'self' data: blob: ${supabase}`.trim(),
    `connect-src 'self' ${supabase}${isProd ? "" : " ws: wss:"}`.trim(),
    "font-src 'self' data:",
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self'",
    "frame-ancestors 'none'",
  ].join("; ");
}

const nextConfig: NextConfig = {
  // @postula/core est publié en TypeScript source dans le monorepo.
  transpilePackages: ["@postula/core"],
  poweredByHeader: false,
  // Import de CV : fichier de 5 Mo au plus, envoyé par une action serveur.
  experimental: { serverActions: { bodySizeLimit: "6mb" } },
  serverExternalPackages: ["mammoth", "unpdf"],
  async headers() {
    return [
      {
        source: "/:path*",
        headers: [
          { key: "Content-Security-Policy", value: contentSecurityPolicy() },
          { key: "X-Content-Type-Options", value: "nosniff" },
          { key: "X-Frame-Options", value: "DENY" },
          { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
          { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=(), payment=()" },
          ...(isProd ? [{ key: "Strict-Transport-Security", value: "max-age=63072000; includeSubDomains" }] : []),
        ],
      },
    ];
  },
};

export default nextConfig;
