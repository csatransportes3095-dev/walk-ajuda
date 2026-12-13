export function hasStartedRaffleAutomaticPayment(paymentExternalId: string | null | undefined): boolean {
  return typeof paymentExternalId === "string" && paymentExternalId.length > 0;
}

export function getRaffleEntryReleaseBlockReason(entry: {
  paymentStatus: "pending" | "paid";
  paymentExternalId: string | null;
}): "paid" | "payment_in_progress" | null {
  if (entry.paymentStatus === "paid") return "paid";
  if (hasStartedRaffleAutomaticPayment(entry.paymentExternalId)) return "payment_in_progress";
  return null;
}

export function canManuallyUpdateRafflePayment(paymentMethod: "manual" | "automatic"): boolean {
  return paymentMethod === "manual";
}
