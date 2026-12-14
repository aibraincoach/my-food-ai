import createNextIntlPlugin from 'next-intl/plugin';
import type { NextConfig } from "next";

// Captured when Next loads the build configuration, then written to its routes manifest.
const appCommit = process.env.VERCEL_GIT_COMMIT_SHA || "local";

const nextConfig: NextConfig = {
  async headers() {
    return [{source: '/:path*', headers: [{key: 'x-app-commit', value: appCommit}]},
      // Round 51: the OAuth approval must never be framed, so it cannot be clickjacked (RFC 9700 4.16).
      {source: '/oauth/:path*', headers: [{key: 'Content-Security-Policy', value: "frame-ancestors 'none'"}, {key: 'X-Frame-Options', value: 'DENY'}]}];
  },
  // Status rewrites need the original RSC headers/key, including an empty key.
  // Normalizing before middleware hides them and can turn the rewrite into a redirect.
  skipProxyUrlNormalize: true,
  cacheComponents: true,
  partialPrefetching: true,
  // Shared by the document and the worker import; changes on every build.
  env: { NEXT_PUBLIC_BUILD: `${process.env.VERCEL_GIT_COMMIT_SHA ?? "local"}-${Date.now()}` },
  turbopack: {
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
};

export default createNextIntlPlugin()(nextConfig);
