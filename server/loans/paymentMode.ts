import { TRPCError } from "@trpc/server";
import { sql } from "drizzle-orm";

export type LoanPaymentMode = "manual" | "automatic";

// Release permits the ADM to select automatic after a fresh bank readiness check.
// The persisted setting still defaults to manual, and recovery stays enabled in both modes.
export const LOAN_AUTOMATIC_READY: boolean = true;
export const LOAN_PAYMENT_MODE_KEY = "loan_receipt_payment_mode_v1";

export function parseLoanPaymentMode(value: unknown): LoanPaymentMode {
  if (value === null || value === undefined || value === "manual") return "manual";
  if (value === "automatic") return "automatic";
  throw new TRPCError({ code: "INTERNAL_SERVER_ERROR", message: "Configuração de recebimento inválida. Consulte o ADM." });
}

export function assertLoanPaymentModeAvailable(mode: LoanPaymentMode) {
  if (mode === "automatic" && !LOAN_AUTOMATIC_READY) {
    throw new TRPCError({ code: "PRECONDITION_FAILED", message: "PIX automático ainda não liberado para empréstimos." });
  }
}

export function manualLoanPaymentVisible(mode: LoanPaymentMode): boolean {
  return mode === "manual";
}

export async function readLoanPaymentMode(db: any, lockForUpdate = false): Promise<LoanPaymentMode> {
  if (!db) throw new TRPCError({ code: "INTERNAL_SERVER_ERROR", message: "Banco indisponível." });
  const [rows] = await db.execute(sql`SELECT settingValue FROM siteSettings WHERE settingKey=${LOAN_PAYMENT_MODE_KEY} LIMIT 1 ${lockForUpdate ? sql`FOR UPDATE` : sql``}`);
  return parseLoanPaymentMode(rows[0]?.settingValue);
}

export async function writeLoanPaymentMode(db: any, mode: LoanPaymentMode) {
  assertLoanPaymentModeAvailable(mode);
  if (!db) throw new TRPCError({ code: "INTERNAL_SERVER_ERROR", message: "Banco indisponível." });
  await db.execute(sql`INSERT INTO siteSettings (settingKey, settingValue) VALUES (${LOAN_PAYMENT_MODE_KEY}, ${mode}) ON DUPLICATE KEY UPDATE settingValue=${mode}, updatedAt=NOW()`);
  return { mode, automaticReady: LOAN_AUTOMATIC_READY };
}

export async function assertManualLoanPayment(db: any) {
  if (!manualLoanPaymentVisible(await readLoanPaymentMode(db))) {
    throw new TRPCError({ code: "PRECONDITION_FAILED", message: "O recebimento está no modo automático. Consulte o ADM." });
  }
}
