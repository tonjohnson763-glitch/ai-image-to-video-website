import type { MetadataRoute } from "next";
import { siteUrl } from "@/lib/site-url";

// Public, indexable pages only. Private/account/admin/API routes stay out.
const PUBLIC_ROUTES = [
  { path: "/", priority: 1 },
  { path: "/image", priority: 0.9 },
  { path: "/canvas", priority: 0.8 },
  { path: "/language", priority: 0.8 },
  { path: "/audio", priority: 0.8 },
  { path: "/buy", priority: 0.6 },
] as const;

export default function sitemap(): MetadataRoute.Sitemap {
  return PUBLIC_ROUTES.map(({ path, priority }) => ({
    url: siteUrl(path),
    changeFrequency: "weekly",
    priority,
  }));
}
