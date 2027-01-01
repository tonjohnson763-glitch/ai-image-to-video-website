// Server clock for client countdown/expiry correction: device clocks
// drift, so clients can offset against epochMs instead of trusting local time.
export function buildServerTimeReport(now = new Date()) {
  return {
    ok: true,
    epochMs: now.getTime(),
    iso: now.toISOString(),
  };
}
