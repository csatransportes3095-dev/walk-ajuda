export type RaffleProofReviewInput = {
  entryId: number; entryIds: number[]; raffleId: number; manualGroupId?: string;
  expectedProofUrl: string; expectedProofMimeType?: string | null;
  action: "request_new" | "release"; reason: string; bankChecked: boolean;
};
export type RaffleProofReviewRow = {
  id: number | string; number: number | string; customerPhone: string;
  manualPaymentGroupId?: string | null; paymentStatus: string;
  paymentExternalId?: string | null; paymentChargeId?: string | null;
  paymentProofUrl?: string | null; paymentProofMimeType?: string | null;
  paymentAmountCents: number | string | null;
};
export function validateManualProofReview(raffle: { status: string; autoDrawState: string; paymentMethod: string } | undefined, rows: RaffleProofReviewRow[], input: RaffleProofReviewInput): string | null {
  if (!input.bankChecked || !input.reason.trim() || input.reason.trim().length>500) return "bank_check_required";
  if (!raffle || raffle.status!=="open" || raffle.autoDrawState==="processing" || raffle.paymentMethod!=="manual") return "raffle_unavailable";
  const ids= new Set(input.entryIds);
  if (!ids.size || ids.size>10 || ids.size!==input.entryIds.length || rows.length!==ids.size || !ids.has(input.entryId) || rows.some(row=>!ids.has(Number(row.id)))) return "reservation_changed";
  const owner=rows[0]?.customerPhone?.replace(/\D/g,"").slice(-11);
  if (!owner || (rows.length>1 && !input.manualGroupId) || (input.manualGroupId && rows.length<2) ||
      rows.some(row=>row.customerPhone.replace(/\D/g,"").slice(-11)!==owner || (row.manualPaymentGroupId||undefined)!==input.manualGroupId ||
      row.paymentStatus!=="pending" || row.paymentExternalId || row.paymentChargeId ||
      !row.paymentProofUrl || row.paymentProofUrl!==input.expectedProofUrl ||
      (row.paymentProofMimeType||null)!==(input.expectedProofMimeType||null) ||
      !Number.isSafeInteger(Number(row.paymentAmountCents)) || Number(row.paymentAmountCents)<=0)) return "reservation_changed";
  return null;
}
