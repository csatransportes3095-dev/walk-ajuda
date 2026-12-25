import { commissionReferrerKey } from "./commissionConsolidation";
import { encodeWhatsappMessage, WHATSAPP_ICON } from "./whatsappMessageText";

export type BatchPixRequest = {
  batchId: number | null;
  batchStatus: string | null;
  batchTotal: number | null;
  batchCount: number | null;
  batchReferrerPhone: string | null;
};

/** Opens a prefilled WhatsApp draft only. Does not send or initiate payment. */
export function buildBatchPixRequestLink(batch: BatchPixRequest, currentReferrerPhone: unknown, referrerName: string): string | null {
  const phone = commissionReferrerKey(batch.batchReferrerPhone);
  const currentPhone = commissionReferrerKey(currentReferrerPhone);
  const { batchId, batchTotal, batchCount } = batch;
  if (batch.batchStatus !== "liberado" || !phone || phone !== currentPhone ||
      batchId === null || !Number.isSafeInteger(batchId) || batchId <= 0 ||
      batchTotal === null || !Number.isSafeInteger(batchTotal) || batchTotal <= 0 ||
      batchCount === null || !Number.isSafeInteger(batchCount) || batchCount <= 0) return null;

  return buildReleasedPixRequestLink(phone,currentPhone,referrerName,batchTotal,batchCount,"Lote #" + batchId);
}

/** For an existing legacy release, no fictitious batch number is added. */
export function buildLegacyPixRequestLink(referrerPhone: unknown,currentReferrerPhone: unknown,referrerName: string,total: number,count: number): string | null {
  return buildReleasedPixRequestLink(referrerPhone,currentReferrerPhone,referrerName,total,count,"Comissão liberada");
}

function buildReleasedPixRequestLink(referrerPhone: unknown,currentReferrerPhone: unknown,referrerName: string,batchTotal: number,batchCount: number,label: string): string | null {
  const phone = commissionReferrerKey(referrerPhone);
  if (!phone || phone !== commissionReferrerKey(currentReferrerPhone) ||
      !Number.isSafeInteger(batchTotal) || batchTotal <= 0 ||
      !Number.isSafeInteger(batchCount) || batchCount <= 0) return null;
  const amount = (batchTotal / 100).toLocaleString("pt-BR", {
    style: "currency", currency: "BRL", minimumFractionDigits: 2, maximumFractionDigits: 2,
  }).replace(/\u00a0/g, " ");
  const name = String(referrerName || "").replace(/[\r\n]+/g, " ").trim();
  const message = [
    WHATSAPP_ICON.card + " *DADOS PARA PAGAMENTO DA COMISSÃO*",
    "",
    name && name !== "—" ? "Olá, " + name + "!" : "Olá!",
    "",
    "Sua comissão está liberada para pagamento.",
    label + " — " + batchCount + (batchCount === 1 ? " indicação" : " indicações"),
    WHATSAPP_ICON.money + " *Valor total da comissão:* " + amount,
    "",
    "Por favor, envie sua *chave Pix* para que possamos realizar o pagamento.",
    "",
    "Obrigado pelas indicações!",
  ].join("\n");
  return "https://wa.me/55" + phone + "?text=" + encodeWhatsappMessage(message);
}
