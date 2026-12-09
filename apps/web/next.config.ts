import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // @postula/core est publié en TypeScript source dans le monorepo.
  transpilePackages: ["@postula/core"],
  poweredByHeader: false,
};

export default nextConfig;
