import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // Authentication actions accept credentials. Keep their arguments out of dev logs.
  logging: { serverFunctions: false },
  experimental: {
    agentFeedback: true,
    authInterrupts: true,
  },
  cacheComponents: true,
  partialPrefetching: true,
  turbopack: {
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
};

export default nextConfig;
