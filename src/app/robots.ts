import type { MetadataRoute } from "next";
import { getSiteUrl, siteUrl } from "@/lib/site-url";

export default function robots(): MetadataRoute.Robots {
  return {
    rules: {
      userAgent: "*",
      allow: "/",
      disallow: ["/admin/", "/api/", "/auth/"],
    },
    sitemap: siteUrl("/sitemap.xml"),
    host: getSiteUrl(),
  };
}
