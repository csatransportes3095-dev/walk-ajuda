// Payment is scoped to confirmed reservation IDs and the authoritative total, never to a selected number alone.
export type RafflePaymentScope = {
  raffleId: number;
  entryIds: number[];
  numbers: number[];
  expectedTotalCents: number;
};

type RafflePaymentScopeEntry = {
  id: number;
  number: number;
  paymentAmountCents: unknown;
  paymentStatus: string;
  manualPaymentGroupId?: string | null;
  paymentGroupId?: string | null;
  paymentStarted?: boolean;
  paymentProofUrl?: string | null;
  paymentProofMimeType?: string | null;
};

export function resolveRafflePaymentScope<T extends RafflePaymentScopeEntry>(entries: T[], scope: RafflePaymentScope, automatic: boolean): T[] | undefined {
  const ids = new Set(scope.entryIds);
  if (!ids.size || ids.size !== scope.entryIds.length || ids.size !== scope.numbers.length ||
      scope.entryIds.some(id => !Number.isSafeInteger(id) || id <= 0) ||
      new Set(scope.numbers).size !== ids.size ||
      scope.numbers.some(number => !Number.isInteger(number) || number < 1 || number > 100) ||
      !Number.isSafeInteger(scope.expectedTotalCents) || scope.expectedTotalCents <= 0) return undefined;
  const selected = entries.filter(entry => ids.has(entry.id)).sort((a, b) => a.id - b.id);
  if (selected.length !== ids.size || new Set(selected.map(entry => entry.id)).size !== ids.size ||
      !scope.numbers.every(number => selected.some(entry => entry.number === number)) ||
      selected.some(entry => !Number.isSafeInteger(Number(entry.paymentAmountCents)) || Number(entry.paymentAmountCents) <= 0) ||
      selected.reduce((sum, entry) => sum + Number(entry.paymentAmountCents), 0) !== scope.expectedTotalCents) return undefined;
  const first = selected[0];
  const manualId = first.manualPaymentGroupId || null;
  const bankId = first.paymentGroupId || null;
  if (!["paid", "pending"].includes(first.paymentStatus) || (manualId && bankId) ||
      selected.some(entry => entry.paymentStatus !== first.paymentStatus ||
        (entry.manualPaymentGroupId || null) !== manualId || (entry.paymentGroupId || null) !== bankId)) return undefined;
  if (manualId || bankId) {
    if (entries.some(entry => !ids.has(entry.id) &&
      ((manualId && entry.manualPaymentGroupId === manualId) || (bankId && entry.paymentGroupId === bankId)))) return undefined;
  } else if (selected.length > 1 && (!automatic || first.paymentStatus !== "pending" ||
      selected.some(entry => entry.paymentStarted || entry.paymentProofUrl || entry.paymentProofMimeType))) return undefined;
  return selected;
}
