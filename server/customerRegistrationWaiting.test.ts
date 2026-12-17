
import {expect,it} from "vitest";
import {readFileSync} from "node:fs";
import {emailCadastroFinalizadoAdmin} from "./emailTemplates";
const f=(path:string)=>readFileSync(path,"utf8");
it("uses a single shared waiting manifest before customer routes and never stores a pending token as an approved token",()=>{
  const gate=f("client/src/components/CustomerRegistrationWaitingGate.tsx"),app=f("client/src/App.tsx"),login=f("client/src/components/CustomerOtpLogin.tsx"),reg=f("client/src/components/PasswordGate.tsx");
  expect(gate).toContain("POLL_MS = 5000");
  expect(gate).toContain("CADASTRO EM ANÁLISE");
  expect(gate).toContain("registrationSessionStatus.useMutation");
  expect(gate.indexOf('if(result.status==="approved")')).toBeLessThan(gate.indexOf('localStorage.setItem("cp_token",pending.token)'));
  expect(app).toContain("if (pendingRegistration && !isResellerRoute && !isLocadoraRoute)");
  expect(app.indexOf("if (pendingRegistration &&")).toBeLessThan(app.indexOf('if (isLoginRoute)'));
  expect(login).toContain("beginPendingCustomerRegistration(result.token)");
  expect(reg).toContain('beginPendingCustomerRegistration(created.token, "/login")');
  expect(reg).not.toContain('if (result.reviewStatus === "pending")');
});
it("keeps the existing admin email for approved registration and makes pending notices actionable without exposing CPF",()=>{
  const fields={name:"<Cliente>",phone:"11999990001",email:"fixture@example.test",cpf:"fixture-cpf"};
  const pending=emailCadastroFinalizadoAdmin({...fields,pendingApproval:true});
  expect(pending).toContain("CADASTRO AGUARDANDO APROVAÇÃO");
  expect(pending).toContain("/admin/customers");
  expect(pending).toContain("&lt;Cliente&gt;");
  expect(pending).not.toContain("fixture-cpf");
  expect(emailCadastroFinalizadoAdmin(fields)).toContain("CADASTRO FINALIZADO");
  expect(f("server/routers.ts")).toContain('pendingApproval: reviewStatus === "pending"');
  expect(f("server/routers.ts")).toContain('subject: reviewStatus === "pending" ? "H2 — Cadastro aguardando aprovação do ADM"');
});
