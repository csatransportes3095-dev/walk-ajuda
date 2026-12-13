export const MAX_RAFFLE_PRIZES = 100;
export const MAX_PRIZE_DESCRIPTION_LENGTH = 500;
export type PrizeStatus = "awaiting_contact" | "pix_requested" | "pix_received" | "paid";
export type RafflePrizeWinner = {
  rank: number; description: string; number: number; name: string; phone: string;
  email: string | null; photoUrl: string | null; status: PrizeStatus;
  pixRequestedAt?: string | null; paidAt?: string | null;
};
type PrizeRaffle = {
  prizeDescriptionsJson?: string | null; prizeWinnersJson?: string | null;
  winnerNumber?: number | string | null; winnerName?: string | null; winnerPhone?: string | null;
  winnerEmail?: string | null; winnerProfilePhotoUrl?: string | null; prizeStatus?: PrizeStatus | null;
};
export function normalizePrizeDescriptions(values: unknown): string[] {
  if (!Array.isArray(values) || values.length < 1 || values.length > MAX_RAFFLE_PRIZES ||
      values.some(value => typeof value !== "string" || !value.trim() || value.trim().length > MAX_PRIZE_DESCRIPTION_LENGTH)) {
    throw new Error("Informe de 1 a 100 prêmios com descrição de até 500 caracteres.");
  }
  return values.map(value => value.trim());
}
export function readPrizeDescriptions(raffle: PrizeRaffle): string[] {
  return raffle.prizeDescriptionsJson == null ? [""] : normalizePrizeDescriptions(JSON.parse(raffle.prizeDescriptionsJson));
}
export function readPrizeWinners(raffle: PrizeRaffle): RafflePrizeWinner[] {
  if (raffle.prizeWinnersJson != null) {
    const rows: unknown = JSON.parse(raffle.prizeWinnersJson);
    if (!Array.isArray(rows) || rows.length < 1 || rows.length > MAX_RAFFLE_PRIZES ||
      rows.some((row, index) => !row || row.rank !== index + 1 ||
        !Number.isInteger(row.number) || row.number < 1 || row.number > 100 ||
        typeof row.name !== "string" || typeof row.phone !== "string" || typeof row.description !== "string" ||
        !["awaiting_contact", "pix_requested", "pix_received", "paid"].includes(row.status)) ||
      new Set(rows.map(row => row.number)).size !== rows.length) {
      throw new Error("Resultados dos prêmios inválidos.");
    }
    return rows.map((row: RafflePrizeWinner, index) => index === 0 ? {
      ...row, photoUrl: raffle.winnerProfilePhotoUrl || row.photoUrl, status: raffle.prizeStatus || row.status,
    } : row);
  }
  if (raffle.winnerNumber == null || !raffle.winnerName) return [];
  return [{
    rank: 1, description: readPrizeDescriptions(raffle)[0], number: Number(raffle.winnerNumber),
    name: raffle.winnerName, phone: raffle.winnerPhone || "", email: raffle.winnerEmail || null,
    photoUrl: raffle.winnerProfilePhotoUrl || null, status: raffle.prizeStatus || "awaiting_contact",
  }];
}
export function publicPrizeWinners(raffle: PrizeRaffle) {
  return readPrizeWinners(raffle).map(winner => ({
    rank: winner.rank, prizeDescription: winner.description, winnerNumber: winner.number,
    winnerName: winner.name, winnerProfilePhotoUrl: winner.photoUrl,
  }));
}
export function selectDistinctPrizeEntries<T extends { number: number | string }>(
  entries: readonly T[], quantity: number, nextIndex: (length: number) => number,
): T[] | null {
  if (!Number.isInteger(quantity) || quantity < 1 || quantity > MAX_RAFFLE_PRIZES) throw new Error("Quantidade de prêmios inválida.");
  const unique = new Map<number, T>();
  for (const entry of entries) {
    const n = Number(entry.number);
    if (Number.isInteger(n) && n >= 1 && n <= 100 && !unique.has(n)) unique.set(n, entry);
  }
  const pool = [...unique.values()];
  if (pool.length < quantity) return null;
  const selected: T[] = [];
  for (let i = 0; i < quantity; i++) {
    const index = nextIndex(pool.length);
    if (!Number.isInteger(index) || index < 0 || index >= pool.length) throw new Error("Índice de sorteio inválido.");
    selected.push(pool.splice(index, 1)[0]);
  }
  return selected;
}
