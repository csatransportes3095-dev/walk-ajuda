import { TRPCError } from "@trpc/server";
import { sql } from "drizzle-orm";

/**
 * Every settlement of a loan takes the same lock order: contract, then installment.
 * Read committed prevents a stale snapshot after another transaction releases the lock.
 * The callback must use the supplied transaction for every financial write.
 * Schema initialization and external notifications must stay outside the callback.
 */
export async function withLoanPaymentTransaction<T>(
  db: any,
  installmentId: number,
  work: (tx: any, locked: { loan: any; installment: any }) => Promise<T>,
): Promise<T> {
  if (!db || !Number.isSafeInteger(installmentId) || installmentId <= 0) {
    throw new TRPCError({ code: "BAD_REQUEST", message: "Parcela inválida." });
  }
  return db.transaction(async (tx: any) => {
    const [locations] = await tx.execute(sql`SELECT loanId FROM loanInstallments WHERE id=${installmentId}`);
    const loanId = Number(locations[0]?.loanId);
    if (!Number.isSafeInteger(loanId) || loanId <= 0) {
      throw new TRPCError({ code: "NOT_FOUND", message: "Parcela não encontrada." });
    }
    const [loans] = await tx.execute(sql`SELECT * FROM loans WHERE id=${loanId} FOR UPDATE`);
    if (!loans.length) throw new TRPCError({ code: "NOT_FOUND", message: "Empréstimo não encontrado." });
    const [installments] = await tx.execute(sql`SELECT * FROM loanInstallments WHERE id=${installmentId} AND loanId=${loanId} FOR UPDATE`);
    if (!installments.length) throw new TRPCError({ code: "NOT_FOUND", message: "Parcela não encontrada." });
    return work(tx, { loan: loans[0], installment: installments[0] });
  }, { isolationLevel: "read committed" });
}
