import {describe,it,expect} from "vitest";
import {readFileSync} from "node:fs";
import {LOAN_WALLPAPER_OPACITY,summarizeCustomerInstallments,loanReviewKey} from "../shared/loanCustomerPresentation";
describe("Central de empréstimos premium",()=>{
  it("mantém a opacidade da imagem em 20%, sem alterar o conteúdo",()=>{
    expect(LOAN_WALLPAPER_OPACITY).toBe(0.2);
    const src=readFileSync("client/src/components/LoanPremiumShell.tsx","utf8");
    expect(src).toContain("opacity:LOAN_WALLPAPER_OPACITY");
    expect(src).toContain("url('/loan-wallpaper.webp')");
    const img=readFileSync("client/public/loan-wallpaper.webp");
    expect(img.toString("ascii",0,4)).toBe("RIFF");
    expect(img.toString("ascii",8,12)).toBe("WEBP");
  });
  it("soma pagamentos reais, parcelas abertas e juros renovados sem contar duas vezes",()=>{
    const rows=[{id:1,status:"pago",amount:"60.00",paidAmount:"80.00"},{id:2,status:"pago_juros",amount:60,paidAmount:15},{id:3,status:"pendente",amount:"60.01"},{id:4,status:"atrasado",amount:"85.02"},{id:5,status:"em_analise",amount:"60.00"},{id:6,status:"cancelado",amount:500}];
    const before=JSON.stringify(rows);
    expect(summarizeCustomerInstallments(rows)).toEqual({outstanding:205.03,paid:95,paidCount:1,openCount:3,interestCycles:1,pendingReview:1,progress:25});
    expect(JSON.stringify(rows)).toBe(before);
  });
  it("não inventa um pagamento quando faltam dados",()=>{
    expect(summarizeCustomerInstallments([{id:1,status:"pago",amount:60}]).paid).toBeNull();
    expect(summarizeCustomerInstallments([{id:1,status:"pendente",amount:null}]).outstanding).toBeNull();
    expect(summarizeCustomerInstallments([]).outstanding).toBeNull();
  });
  it("recusa saldo duplicado ou estado desconhecido",()=>{
    expect(summarizeCustomerInstallments([{id:1,status:"pendente",amount:5},{id:1,status:"pendente",amount:5}]).outstanding).toBeNull();
    expect(summarizeCustomerInstallments([{id:1,status:"desconhecido",amount:5}]).outstanding).toBeNull();
  });
  it("confirma apenas os valores da simulação atual",()=>{
    const quote={installments:20,perInstallment:60,totalAmount:1200,dueDate:"2027-01-31"};
    const key=loanReviewKey(1000,"diario","seg_sab",quote);
    expect(key).not.toBeNull();
    expect(loanReviewKey(900,"diario","seg_sab",quote)).not.toBe(key);
    expect(loanReviewKey(1000,"semanal","seg_sab",quote)).not.toBe(key);
    expect(loanReviewKey(1000,"diario","seg_dom",quote)).not.toBe(key);
    expect(loanReviewKey(1000,"diario","seg_sab",{...quote,totalAmount:1300})).not.toBe(key);
    expect(loanReviewKey(1000,"diario","seg_sab",null)).toBeNull();
    expect(loanReviewKey(1000,"diario","seg_sab",{...quote,perInstallment:NaN})).toBeNull();
  });
  it("preserva a autorização antes de renderizar dados do cliente",()=>{
    const src=readFileSync("client/src/pages/EmprestimoPage.tsx","utf8");
    expect(src.indexOf("routeAccessQuery.data?.allowed !== true")).toBeLessThan(src.indexOf("<LoanPremiumShell"));
    expect(src.indexOf("if (!manifestCompleted)")).toBeLessThan(src.indexOf("<LoanPremiumShell"));
    const tab=readFileSync("client/src/pages/LoansTab.tsx","utf8");
    expect(tab).toContain("reviewAcceptedKey !== normalReviewKey");
    expect(tab).toContain("reviewAcceptedKey !== parceladoReviewKey");
    expect(tab).not.toContain("totalAmount * (paidCount /");
  });
});
