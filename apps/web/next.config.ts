import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // @postula/core est publié en TypeScript source dans le monorepo.
  transpilePackages: ["@postula/core"],
  poweredByHeader: false,
  // Import de CV : fichier de 5 Mo au plus, envoyé par une action serveur.
  experimental: { serverActions: { bodySizeLimit: "6mb" } },
  serverExternalPackages: ["mammoth", "unpdf"],
};

export default nextConfig;
