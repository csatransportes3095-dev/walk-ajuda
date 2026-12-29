import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const root = path.resolve(import.meta.dirname, "..");
const adminLoans = fs.readFileSync(path.join(root, "client/src/pages/AdminLoans.tsx"), "utf8");
const loansRouter = fs.readFileSync(path.join(root, "server/routers/loans.ts"), "utf8");

describe("cards de dados do cliente no ADM de empréstimos", () => {
  it("usa a fonte principal para quem indicou", () => {
    expect(loansRouter).toContain("c.referredBy as clientReferredBy");
    expect(loansRouter).toContain("c.referredByPhone as clientReferredByPhone");
  });

  it("renderiza cards separados para os dados solicitados", () => {
    expect(adminLoans).toContain("function ClientInfoCard");
    expect(adminLoans).toContain('label="Nome do cliente"');
    expect(adminLoans).toContain('H2 Score / nível');
    expect(adminLoans).toContain('label="Telefone"');
    expect(adminLoans).toContain('label="CPF"');
    expect(adminLoans).toContain('label="Chave PIX do cliente"');
    // The existing referrer card is now a dedicated photo/name/phone
    // container rather than a ClientInfoCard with a label prop.
    const start = adminLoans.indexOf('<div className="min-w-0 rounded-2xl border border-fuchsia-400/45 bg-fuchsia-500/15 p-3 sm:col-span-2">');
    expect(start).toBeGreaterThanOrEqual(0);
    const end = adminLoans.indexOf('<div className="mb-3 flex flex-wrap items-center gap-2">', start);
    expect(end).toBeGreaterThan(start);
    const referrerCard = adminLoans.slice(start, end);
    expect(referrerCard).toContain('🤝 Quem indicou</span>');
    expect(referrerCard).toContain('src={referrerPhotoUrl}');
    expect(referrerCard).toContain('{referrerInitials}');
    expect(referrerCard).toContain("{referrerName || 'Não informado'}");
    expect(referrerCard).toContain('Telefone do indicador: ${referrerPhoneFormatted}');
    expect(referrerCard).toContain('Indicador não informado no cadastro principal');
    expect(adminLoans).toContain("const referrerName = String(loan.clientReferredBy || '').trim();");
    expect(adminLoans).toContain("const referrerPhone = String(loan.clientReferredByPhone || '').trim();");
  });

  it("liga cópia ao telefone, CPF e chave PIX do cliente", () => {
    expect(adminLoans).toContain('copyField={`${loan.id}-phone`}');
    expect(adminLoans).toContain('copyField={`${loan.id}-cpf`}');
    expect(adminLoans).toContain('copyField={`${loan.id}-pix`}');
    expect(adminLoans).toContain("navigator.clipboard.writeText(value)");
    expect(adminLoans).toContain("Chave PIX do cliente");
  });
});
