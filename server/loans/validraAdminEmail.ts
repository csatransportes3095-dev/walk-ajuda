/** Presentation only: administrative notices for automatic loan PIX. */
export type LoanPixAdminNoticeView = {
  isReview: boolean;
  loanId: number;
  installmentId: number;
  customerId: number;
  client?: { name: string; phone: string; cpf: string; photoUrl?: string | null; installmentNumber: number | null } | null;
  totalInstallments: number;
  kind: string;
  amount: string;
  reference: string;
  paidAt: string | null;
  reviewReason?: string | null;
};

function escapeHtml(value: unknown): string {
  return String(value ?? "").replace(/[&<>"']/g, char => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
  }[char] || char));
}

/** Use only existing HTTPS profile images from our configured media storage. */
export function trustedLoanProfilePhoto(value: unknown, storagePrefix: string): string | null {
  try {
    const photo = new URL(String(value || "").trim());
    const base = new URL(storagePrefix);
    if (photo.protocol !== "https:" || base.protocol !== "https:" ||
        photo.origin !== base.origin || photo.username || photo.password ||
        photo.search || photo.hash || !base.pathname.endsWith("/")) return null;
    if (!photo.pathname.startsWith(base.pathname)) return null;
    const key = photo.pathname.slice(base.pathname.length);
    if (!/^[a-zA-Z0-9_-]+\.(jpg|jpeg|png|webp)$/i.test(key)) return null;
    return photo.href;
  } catch { return null; }
}

export function buildLoanPixAdminEmail(view: LoanPixAdminNoticeView) {
  const title = view.isReview ? "PIX em análise" : "PIX confirmado";
  const accent = view.isReview ? "#fbbf24" : "#4ade80";
  const accentDark = view.isReview ? "#92400e" : "#166534";
  const amountLabel = view.isReview ? "Valor previsto" : "Valor do PIX confirmado";
  const cpf = String(view.client?.cpf || "").replace(/\D/g, "");
  const installment = view.client?.installmentNumber
    ? "#" + view.client.installmentNumber + " de " + view.totalInstallments
    : "Número não disponível";
  const rows: [string, string][] = [
    ["Cliente", view.client?.name || "Não identificado com segurança"],
    ["ID do cliente", String(view.customerId)],
    ["Telefone", view.client?.phone || "Não disponível"],
    ["CPF", cpf.length === 11 ? "***.***.***-" + cpf.slice(-2) : "Não disponível"],
    ["Contrato", "#" + view.loanId],
    ["Parcela", installment],
    ["ID da parcela", String(view.installmentId)],
    ["Tipo de pagamento", view.kind],
    [view.isReview ? "Motivo da análise" : "Recebido pelo banco", view.isReview
      ? view.reviewReason || "Revisão necessária"
      : view.paidAt || "Consulte o registro"],
    ["Referência", view.reference],
  ];
  const disclaimer = view.isReview
    ? "Atenção: este aviso não representa uma nova baixa. Confira no painel administrativo de Empréstimos."
    : "Confirmação automática pelo ValidraPay. Confira os detalhes no painel administrativo de Empréstimos.";
  const photo = view.client?.photoUrl;
  const photoBlock = photo
    ? `<table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr><td align="center" style="padding:18px 0 0;"><img src="${escapeHtml(photo)}" alt="Foto cadastrada do cliente" width="128" height="128" style="display:block;width:128px;height:128px;object-fit:cover;border-radius:64px;border:3px solid ${accent};background:#e2e8f0;"><p style="margin:10px 0 0;font-size:18px;font-weight:bold;color:#0f172a;">${escapeHtml(view.client?.name || "Cliente")}</p></td></tr></table>`
    : '<p style="margin:18px 0 0;color:#475569;text-align:center;font-size:13px;">Foto do cliente indisponível</p>';
  const details = rows.map(([label, value]) =>
    `<tr><td style="padding:11px 12px;color:#475569;font-size:13px;border-bottom:1px solid #e2e8f0;width:38%;vertical-align:top;">${escapeHtml(label)}</td><td style="padding:11px 12px;color:#0f172a;font-size:14px;font-weight:bold;border-bottom:1px solid #e2e8f0;word-break:break-word;overflow-wrap:anywhere;">${escapeHtml(value)}</td></tr>`
  ).join("");
  return {
    subject: "[EMPRÉSTIMOS] " + title + " #" + view.loanId,
    html: `<!doctype html><html lang="pt-BR"><body style="margin:0;background:#e2e8f0;font-family:Arial,Helvetica,sans-serif;"><table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="background:#e2e8f0;"><tr><td align="center" style="padding:18px 8px;"><table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="max-width:600px;background:#ffffff;border:1px solid #cbd5e1;border-radius:16px;overflow:hidden;"><tr><td style="padding:24px;background:#0f172a;border-top:5px solid ${accent};color:#ffffff;"><p style="margin:0 0 16px;color:#cbd5e1;font-size:12px;letter-spacing:2px;font-weight:bold;">H2 COLOMBIANO · EMPRÉSTIMOS</p><h1 style="margin:0;font-size:28px;line-height:1.2;color:${accent};">${escapeHtml(title)}</h1><p style="margin:8px 0 0;color:#cbd5e1;font-size:13px;">Notificação administrativa · ValidraPay</p></td></tr><tr><td style="padding:20px 16px;"><table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#f1f5f9;border:1px solid #e2e8f0;border-radius:12px;"><tr><td align="center" style="padding:20px;"><p style="margin:0 0 8px;color:#475569;font-size:13px;">${escapeHtml(amountLabel)}</p><p style="margin:0;color:${accentDark};font-size:32px;font-weight:bold;">${escapeHtml(view.amount)}</p></td></tr></table>${photoBlock}<h2 style="margin:24px 0 8px;font-size:17px;color:#0f172a;">Cliente e pagamento</h2><table width="100%" cellspacing="0" cellpadding="0" style="border-collapse:collapse;table-layout:fixed;">${details}</table><p style="margin:20px 0 0;padding:12px;background:#f1f5f9;border-radius:8px;color:#334155;font-size:13px;line-height:1.5;">${escapeHtml(disclaimer)}</p></td></tr><tr><td align="center" style="background:#0f172a;padding:16px;color:#cbd5e1;font-size:12px;">H2 COLOMBIANO · Notificação automática</td></tr></table></td></tr></table></body></html>`,
    text: ["H2 COLOMBIANO · EMPRÉSTIMOS", title, amountLabel + ": " + view.amount,
      ...rows.map(([label, value]) => label + ": " + value), disclaimer].join("\n"),
  };
}
