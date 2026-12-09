import { describe, expect, it } from "vitest";
import { buildLoanPixEmail, loanPixIdentityMatches, loanPixPhotoKey, LOAN_PIX_PHOTO_CID, type LoanPixEmailInfo } from "./loanPixEmail";

const fixture: LoanPixEmailInfo = {
  audience:"admin", identityVerified:true, customerName:"João da Silva", customerNumber:410,
  customerId:12, installmentNumber:3, totalInstallments:12, loanId:1025,
  purpose:"full", amount:"R$ 150,00", paidAt:"09/12/2026 00:38",
  reference:"test-pix-123", hasPhoto:true
};
describe("PIX email identity (synthetic data only)",()=>{
  it("distinguishes customers paying identical values",()=>{
    const a=buildLoanPixEmail(fixture);
    const b=buildLoanPixEmail({...fixture,customerName:"Maria Souza",customerNumber:411,customerId:13});
    expect(a.subject).toContain("João da Silva - *410 - R$ 150,00");
    expect(b.subject).toContain("Maria Souza - *411 - R$ 150,00");
    expect(a.subject).not.toBe(b.subject);
    expect(a.html).toContain("3 de 12");
    expect(a.html).toContain("test-pix-123");
    expect(a.html).toContain("09/12/2026 00:38");
    expect(a.html).toContain("cid:"+LOAN_PIX_PHOTO_CID);
  });
  it("keeps the receipt reference and photo on the client's own email",()=>{
    const a=buildLoanPixEmail({...fixture,audience:"client",receiptNumber:"REC-TEST"});
    expect(a.html).toContain("REC-TEST");
    expect(a.html).toContain("recibo em PDF");
    expect(a.text).toContain("João da Silva");
  });
  it("works without a photo and marks interest and next due date",()=>{
    const a=buildLoanPixEmail({...fixture,hasPhoto:false,purpose:"interest",nextDueDate:"2026-12-12"});
    expect(a.html).not.toContain("cid:");
    expect(a.html).toContain("Foto indisponível");
    expect(a.text).toContain("Juros");
    expect(a.text).toContain("2026-12-12");
  });
  it("does not expose the profile when identity has not been verified",()=>{
    const a=buildLoanPixEmail({...fixture,identityVerified:false,review:true,reviewReason:"divergência"});
    expect(a.subject).not.toContain("João");
    expect(a.html).not.toContain("*410");
    expect(a.html).not.toContain("cid:");
    expect(a.html).toContain("PIX em análise");
    expect(a.html).toContain("Valor previsto");
    expect(a.html).not.toContain("Valor pago");
  });
  it("escapes HTML and strips subject line breaks",()=>{
    const a=buildLoanPixEmail({...fixture,customerName:"<img src=x>\r\nBcc: test"});
    expect(a.html).not.toContain("<img src=x>");
    expect(a.html).toContain("&lt;img src=x&gt;");
    expect(a.subject).not.toMatch(/[\r\n]/);
  });
  it("requires the same canonical ID and compatible CPF",()=>{
    expect(loanPixIdentityMatches(12,"123.456.789-00",{id:12,cpf:"12345678900"})).toBe(true);
    expect(loanPixIdentityMatches(12,"123",{id:13,cpf:"123"})).toBe(false);
    expect(loanPixIdentityMatches(12,"123",{id:12,cpf:"456"})).toBe(false);
    expect(loanPixIdentityMatches(12,"123",null)).toBe(false);
  });
  it("only retrieves supported R2 paths of the matched customer",()=>{
    const base="https://media.example.test",owner={id:12,phone:"+55 (11) 99999-9999"};
    const key=(v:string)=>loanPixPhotoKey(v,base,owner);
    expect(key(base+"/profile-photos/customer-12-123.jpg")).toBe("profile-photos/customer-12-123.jpg");
    expect(key(base+"/profile-photos/11999999999-123.webp")).toBe("profile-photos/11999999999-123.webp");
    expect(key(base+"/profile-photos/customer-13-123.jpg")).toBeNull();
    expect(key(base+"/profile-photos/11988888888-123.jpg")).toBeNull();
    expect(key("https://other.example.test/profile-photos/customer-12-123.jpg")).toBeNull();
    expect(key(base+"/documents/customer-12-123.jpg")).toBeNull();
    expect(key(base+"/profile-photos/customer-12-123.svg")).toBeNull();
  });
});
