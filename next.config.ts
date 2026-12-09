import createNextIntlPlugin from 'next-intl/plugin';
import type { NextConfig } from "next";

// Captured when Next loads the build configuration, then written to its routes manifest.
const appCommit = process.env.VERCEL_GIT_COMMIT_SHA || "local";

const nextConfig: NextConfig = {
  async headers() {
    return [{source: '/:path*', headers: [{key: 'x-app-commit', value: appCommit}]}];
  },
  outputFileTracingIncludes: {'/agents/guide':['./docs/agents.md','./docs/agents.ja.md'],'/agents/guide.md':['./docs/agents.md']},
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
