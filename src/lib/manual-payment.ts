// Server-side opt-in. Existing order servicing stays independent of new sales.
export function manualPaymentEnabled() {
  return process.env.MANUAL_PAYMENT_ENABLED === "true";
}
