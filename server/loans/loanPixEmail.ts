function esc(value: unknown): string {
  return String(value ?? "").replace(/[&<>"']/g, char => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
  }[char] || char));
}

export function loanPixIdentityMatches(customerId: number, loanCpf: unknown,
  owner: {id: number; cpf?: string | null} | null | undefined): boolean {
  if (!owner || Number(owner.id) !== customerId) return false;
  const digits = (v: unknown) => String(v || "").replace(/\D/g, "");
  return !(digits(loanCpf) && digits(owner.cpf) && digits(loanCpf) !== digits(owner.cpf));
}

export const LOAN_PIX_PHOTO_CID = "loan-pix-customer-photo";

// Never fetch arbitrary URLs or include storage URLs in outgoing email.
export function loanPixPhotoKey(value: unknown, publicBase: string, owner: { id: number; phone?: string | null }): string | null {
  try {
    const url = new URL(String(value || ""));
    const base = new URL(publicBase);
    if (url.protocol !== "https:" || url.origin !== base.origin || url.username || url.password) return null;
    const root = base.pathname.replace(/\/+$/, "") + "/";
    if (!url.pathname.startsWith(root)) return null;
    const key = url.pathname.slice(root.length);
    if (!/^profile-photos\/[a-zA-Z0-9_-]+\.(?:jpe?g|png|webp)$/i.test(key)) return null;
    const filename = key.slice("profile-photos/".length);
    const phone = String(owner.phone || "").replace(/\D/g, "");
    const local = phone.length >= 12 && phone.startsWith("55") ? phone.slice(2) : phone;
    const prefixes = ["customer-" + owner.id + "-"];
    if (/^\d{10,11}$/.test(local)) prefixes.push(local + "-", "55" + local + "-");
    return prefixes.some(prefix => filename.startsWith(prefix)) ? key : null;
  } catch { return null; }
}

export type LoanPixEmailInfo = {
  audience: "admin" | "client";
  review?: boolean;
  customerName?: string | null;
  customerNumber?: number | null;
  customerId: number;
  identityVerified: boolean;
  installmentNumber?: number | null;
  totalInstallments: number;
  loanId: number;
  purpose: "interest" | "full" | string;
  amount: string;
  paidAt?: string | null;
  reference: string;
  receiptNumber?: string;
  nextDueDate?: string;
  reviewReason?: string | null;
  hasPhoto: boolean;
};

export function buildLoanPixEmail(info: LoanPixEmailInfo): { subject: string; html: string; text: string } {
  const clean = (v: unknown) => String(v ?? "").replace(/[\x00-\x1f\x7f]+/g, " ").trim();
  const name = info.identityVerified ? clean(info.customerName).slice(0, 160) || "Cliente" : "Identidade a verificar";
  const cadastro = info.identityVerified && info.customerNumber
    ? "*" + info.customerNumber
    : info.identityVerified ? "ID " + info.customerId : "Não validado";
  const title = info.review ? "PIX em análise" : "PIX confirmado";
  const subject = info.audience === "admin"
    ? "[EMPRÉSTIMOS] " + title + " - " + name + " - " + cadastro + " - " + clean(info.amount)
    : "CSA Empréstimos | " + title + (info.receiptNumber ? " - " + clean(info.receiptNumber) : "");
  const installment = info.installmentNumber == null ? "Consulte o contrato" : info.installmentNumber + " de " + info.totalInstallments;
  const rows: [string, string][] = [
    ["Cliente", name], ["Cadastro", cadastro], ["Contrato", "#" + info.loanId],
    ["Parcela", installment], ["Tipo de pagamento", info.purpose === "interest" ? "Juros" : "Parcela integral"],
    [info.review ? "Valor previsto" : "Valor pago", info.amount],
    ["Data e hora do banco (Brasília)", info.paidAt || "Não informada"],
    ["Referência PIX", info.reference],
  ];
  if (info.receiptNumber) rows.push(["Recibo", info.receiptNumber]);
  if (info.nextDueDate) rows.push(["Próximo vencimento", info.nextDueDate]);
  if (info.review) rows.push(["Atenção", clean(info.reviewReason) || "Revisão necessária; não considerar como nova baixa."]);
  const introduction = info.review
    ? "Pagamento em análise. Não considerar como nova baixa."
    : info.audience === "client"
      ? "Olá, " + name + "! O seu pagamento foi confirmado. O recibo em PDF segue anexo."
      : "Pagamento confirmado pelo ValidraPay.";
  const photo = info.hasPhoto && info.identityVerified
    ? '<img src="cid:' + LOAN_PIX_PHOTO_CID + '" width="88" height="88" alt="Foto do cliente" style="display:block;border:2px solid #38bdf8;border-radius:44px;margin:0 auto 12px">'
    : '<p style="color:#a8b5c9;font-size:12px">Foto indisponível</p>';
  const accent = info.review ? "#fbbf24" : "#4ade80";
  const html = '<div style="background:#0b1220;padding:20px;font-family:Arial,sans-serif;color:#e2e8f0">' +
    '<table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="max-width:580px;margin:auto;background:#111c2e;border:1px solid #334155;border-radius:16px"><tr><td style="padding:26px;text-align:center">' +
    '<div style="color:#38bdf8;font-size:12px;font-weight:bold;letter-spacing:1px">H2 COLOMBIANO · CSA EMPRÉSTIMOS</div>' +
    '<h1 style="font-size:25px;color:'+accent+';margin:14px 0">' + esc(title) + '</h1>' +
    '<div style="font-size:32px;font-weight:bold;color:'+accent+';margin:12px 0">' + esc(info.amount) + '</div>' +
    photo + '<div style="font-size:18px;font-weight:bold;color:#f8fafc">' + esc(name) + '</div>' +
    '<p style="color:#a8b5c9">' + esc(cadastro) + '</p><p style="line-height:1.5">' + esc(introduction) + '</p>' +
    '<table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="text-align:left">' +
    rows.map(([label,value]) => '<tr><td style="padding:10px;border-bottom:1px solid #334155;color:#a8b5c9;font-size:13px">' + esc(label) +
      '</td><td style="padding:10px;border-bottom:1px solid #334155;color:#f8fafc;font-size:14px;font-weight:bold;word-break:break-word">' + esc(value) + '</td></tr>').join("") +
    '</table><p style="color:#a8b5c9;font-size:11px;margin-top:24px">Notificação automática · CSA Empréstimos SP</p></td></tr></table></div>';
  const text = [title, introduction, ...rows.map(([k,v]) => k + ": " + v)].join("\n");
  return { subject, html, text };
}
