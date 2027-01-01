// Canonical site origin shared by robots.txt, sitemap.xml and the web app manifest.
// Override per deployment with NEXT_PUBLIC_SITE_URL; invalid values fall back safely.
const FALLBACK_SITE_URL = "https://keylife.cyou";

export function getSiteUrl(): string {
  const configured = process.env.NEXT_PUBLIC_SITE_URL?.trim();
  if (!configured) return FALLBACK_SITE_URL;
  try {
    const url = new URL(configured);
    if (url.protocol !== "https:" && url.protocol !== "http:") return FALLBACK_SITE_URL;
    return url.origin;
  } catch {
    return FALLBACK_SITE_URL;
  }
}

export function siteUrl(path = "/"): string {
  return new URL(path, `${getSiteUrl()}/`).toString();
}
