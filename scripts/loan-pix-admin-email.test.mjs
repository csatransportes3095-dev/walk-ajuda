import test from "node:test";
import assert from "node:assert/strict";
import { buildLoanPixAdminEmail, trustedLoanProfilePhoto } from "../server/loans/validraAdminEmail.ts";

const base = "https://media.example.invalid/profile-photos/";
const photo = base + "customer-42-123456.jpg";
const notice = {
  isReview: false, loanId: 12, installmentId: 34, customerId: 42,
  client: { name: "Cliente <teste>", phone: "(11) 90000-0000", cpf: "12345678901", photoUrl: trustedLoanProfilePhoto(photo, base), installmentNumber: 2 },
  totalInstallments: 5, kind: "Parcela integral", amount: "R$ 8,40",
  reference: "loan_fixture", paidAt: "09/12/2026, 13:12:43"
};

test("confirmed notice displays verified photo and identity, safely escaped", () => {
  const mail = buildLoanPixAdminEmail(notice);
  assert.match(mail.subject, /PIX confirmado #12/);
  assert.ok(mail.html.includes('src="' + photo + '"'));
  assert.ok(mail.html.includes("Cliente &lt;teste&gt;"));
  assert.ok(mail.html.includes("(11) 90000-0000"));
  assert.ok(mail.html.includes("***.***.***-01"));
  assert.ok(!mail.html.includes("12345678901"));
  assert.ok(!mail.text.includes("12345678901"));
  assert.ok(mail.html.includes("#2 de 5"));
  assert.ok(mail.html.includes("R$ 8,40"));
  assert.ok(mail.text.includes("loan_fixture"));
});
test("review is never presented as new confirmed payment", () => {
  const mail = buildLoanPixAdminEmail({ ...notice, isReview: true, reviewReason: "conferir <valor>" });
  assert.match(mail.subject, /PIX em análise/);
  assert.ok(mail.html.includes("Valor previsto"));
  assert.ok(mail.html.includes("não representa uma nova baixa"));
  assert.ok(mail.html.includes("conferir &lt;valor&gt;"));
  assert.ok(!mail.html.includes("Valor do PIX confirmado"));
});
test("missing identity or photo preserves the notice without personal data", () => {
  const mail = buildLoanPixAdminEmail({ ...notice, client: null });
  assert.ok(mail.html.includes("Foto do cliente indisponível"));
  assert.ok(!mail.html.includes("<img"));
  assert.ok(!mail.html.includes("90000-0000"));
  assert.ok(mail.html.includes("R$ 8,40"));
});
test("only configured HTTPS profile image URLs are accepted", () => {
  assert.equal(trustedLoanProfilePhoto(photo, base), photo);
  for (const value of ["javascript:alert(1)", "http://media.example.invalid/profile-photos/a.jpg", "https://other.example.invalid/profile-photos/a.jpg", base + "../a.jpg", base + "a.svg", base + "a.jpg?tracking=1", base + "a.jpg#x", base + "a%22.jpg", "https://user@media.example.invalid/profile-photos/a.jpg", ""]) {
    assert.equal(trustedLoanProfilePhoto(value, base), null, value);
  }
});
