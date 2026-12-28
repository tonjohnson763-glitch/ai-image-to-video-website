// First-party hosts for the admin console. The Hong Kong node
// (hk.keylife.cyou) reverse-proxies to keylife.cyou, so the upstream Host
// stays keylife.cyou while the browser Origin is https://hk.keylife.cyou.
// Allow the pair in either direction; every other origin is rejected.
export const firstPartyHosts = ["keylife.cyou", "hk.keylife.cyou"];

export function adminOriginAllowed(host: string, origin: string | null): boolean {
  if (!origin) return false;
  // Permit plain HTTP only for loopback development.
  if (/^(localhost|127\.0\.0\.1)(:\d+)?$/.test(host))
    return origin === "http://" + host;
  if (firstPartyHosts.includes(host))
    return firstPartyHosts.some((h) => origin === "https://" + h);
  return origin === "https://" + host;
}
