// Per-account localStorage keys: browser-local data (image history,
// language conversation, canvas project) must never leak across accounts
// on a shared browser. Logged-out data lives under the guest key.
export function userStorageKey(base: string, userId: string | null | undefined): string {
  return `${base}:${userId ? userId : "guest"}`;
}
