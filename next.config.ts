import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // Baseline security headers on every route. No Content-Security-Policy yet: that needs nonce
  // work for Next's inline assets, so it is a deliberate follow-up, not something to half-add here.
  // Permissions-Policy: Bolo records audio only (getUserMedia({ audio: true })), so microphone is
  // allowed for this origin and camera is denied outright.
  async headers() {
    return [
      {
        source: "/(.*)",
        headers: [
          { key: "X-Content-Type-Options", value: "nosniff" },
          { key: "X-Frame-Options", value: "SAMEORIGIN" },
          { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
          { key: "Permissions-Policy", value: "microphone=(self), camera=()" },
        ],
      },
    ];
  },
  // Tailwind CSS v4 runs as a Turbopack loader (Next.js 16 default setup).
  turbopack: {
    rules: {
      "*.css": {
        // CSS Modules (the landing page) must stay modules: the Tailwind loader would re-type them as global CSS and
        // every class name would come out undefined.
        condition: { not: { path: "*.module.css" } },
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
  // Turbopack's dev disk cache kept serving an old globals.css after edits and restarts (the Tailwind loader's output
  // was reused), so `next dev` starts fresh each time. Builds keep their cache.
  experimental: {
    turbopackFileSystemCacheForDev: false,
  },
  // No "N" dev badge in the corner (it sat on top of the tmrw scenes).
  devIndicators: false,
  // The Prisma client uses node-postgres; keep both out of the bundle.
  serverExternalPackages: ["pg", "@prisma/adapter-pg"],
  // The inbox reads its sample voice note and bill photos from disk; on Vercel, public/ isn't in a function's bundle.
  outputFileTracingIncludes: {
    "/api/inbox": ["./public/samples/**/*"],
  },
};

export default nextConfig;
