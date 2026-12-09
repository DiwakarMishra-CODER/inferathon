import type { MetadataRoute } from "next";

/**
 * Search engines may read the landing page only. Every app page creates a demo copy of the shop for a new visitor
 * (lib/demo), so a crawler walking them would fill the database with copies nobody uses.
 */
export default function robots(): MetadataRoute.Robots {
  return {
    rules: {
      userAgent: "*",
      allow: "/",
      disallow: [
        "/api/",
        "/app",
        "/approvals",
        "/ask",
        "/dashboard",
        "/data",
        "/demo",
        "/dues",
        "/fix",
        "/inbox",
        "/more",
        "/onboarding",
        "/promises",
        "/receipts",
        "/recovery",
        "/search",
        "/settings",
        "/share",
        "/store",
        "/today",
      ],
    },
  };
}
