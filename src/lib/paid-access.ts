// Real (paid) generation access gate.
// Default is internal-only: only allowlisted, email-verified users may place
// real orders. An empty allowlist denies everyone. Public opening requires
// the explicit PAID_ACCESS=public switch; no other value opens it.
// Allowlist env (comma-separated, server-side only):
//   PAID_INTERNAL_USER_IDS   user ids
//   PAID_INTERNAL_EMAILS     emails (case-insensitive)
export interface PaidAccessUser {
  id: string;
  email?: string;
  emailVerified?: boolean;
  verified?: boolean;
}
function list(name: string): string[] {
  return (process.env[name] || "")
    .split(",")
    .map((v) => v.trim().toLowerCase())
    .filter(Boolean);
}
export function paidAccessPublic(): boolean {
  return process.env.PAID_ACCESS === "public";
}
export function paidAccessAllowed(user: PaidAccessUser | null | undefined): boolean {
  if (!user || !(user.emailVerified ?? user.verified)) return false;
  if (paidAccessPublic()) return true;
  const ids = list("PAID_INTERNAL_USER_IDS");
  const emails = list("PAID_INTERNAL_EMAILS");
  if (ids.length === 0 && emails.length === 0) return false;
  return ids.includes(user.id.toLowerCase()) || emails.includes((user.email || "").toLowerCase());
}
