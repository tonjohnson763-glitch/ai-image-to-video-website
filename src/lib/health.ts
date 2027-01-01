// Health report for uptime monitors. Deliberately contains no secrets,
// upstream identities, environment values or user data.
export interface HealthReport {
  ok: boolean;
  status: "ok" | "degraded";
  checks: { app: "ok"; database: "ok" | "unavailable" };
  timestamp: string;
}

export function buildHealthReport(database: boolean, now: Date = new Date()): HealthReport {
  return {
    ok: database,
    status: database ? "ok" : "degraded",
    checks: { app: "ok", database: database ? "ok" : "unavailable" },
    timestamp: now.toISOString(),
  };
}

export function healthHttpStatus(report: HealthReport): 200 | 503 {
  return report.ok ? 200 : 503;
}
