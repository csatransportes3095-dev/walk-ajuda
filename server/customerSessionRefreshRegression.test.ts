import { describe, expect, it } from 'vitest';
import fs from 'node:fs';

describe('sessao persistente do cliente', () => {
  it('refresh da home nao apaga a sessao', () => {
    const src = fs.readFileSync('client/src/components/WelcomeScreen.tsx', 'utf8');
    expect(src).not.toContain('function clearPreviousCustomerIdentity()');
    expect(src).not.toContain('clearPreviousCustomerIdentity();');
  });

  it('gastos e emprestimo priorizam cp_token sobre token legado', () => {
    const gastos = fs.readFileSync('client/src/pages/GastosPage.tsx', 'utf8');
    const emprestimo = fs.readFileSync('client/src/pages/EmprestimoPage.tsx', 'utf8');
    const entry = fs.readFileSync('client/src/components/OnlineEntryPanel.tsx', 'utf8');

    expect(gastos).toContain("localStorage.getItem('cp_token') || localStorage.getItem(TOKEN_KEY)");
    expect(emprestimo).toContain("localStorage.getItem('cp_token') || localStorage.getItem(TOKEN_KEY)");
    expect(entry).toContain("localStorage.getItem('cp_token')");

    expect(gastos).toContain('trpc.customerPassword.checkSession.useQuery');
    expect(emprestimo).toContain('trpc.customerPassword.checkSession.useQuery');

    expect(gastos).toContain("localStorage.setItem(TOKEN_KEY, savedToken)");
    expect(emprestimo).toContain("localStorage.setItem(TOKEN_KEY, savedToken)");
  });

  it('falha transitoria da verificacao central nao expulsa cliente', () => {
    const gastos = fs.readFileSync('client/src/pages/GastosPage.tsx', 'utf8');
    const emprestimo = fs.readFileSync('client/src/pages/EmprestimoPage.tsx', 'utf8');
    expect(gastos).toContain('if (sessionQuery.isError)');
    expect(emprestimo).toContain('if (sessionQuery.isError)');
    expect(gastos).toContain('setIsLoggedIn(true)');
    expect(emprestimo).toContain('setIsLoggedIn(true)');
  });

  it('backend nao transforma banco indisponivel em token invalido', () => {
    const customer = fs.readFileSync('server/routers/customerPassword.ts', 'utf8');
    const spreadsheet = fs.readFileSync('server/routers/spreadsheet.ts', 'utf8');
    expect(customer).not.toContain('if (!db) return { valid: false }');
    expect(spreadsheet).toContain('if (!db) throw new TRPCError');
  });

  it('consultas automaticas do gate OTP nao renovam; interacao explicita usa outra chave',()=>{
    const gate=fs.readFileSync('client/src/components/CustomerOtpSiteGate.tsx','utf8');
    expect(gate).toContain('{ token, renew: false }');
    expect(gate).toContain('event.isTrusted');
    expect(gate).toContain('useRef<{token:string;at:number}|null>(null)');
    expect(gate).toContain('lastActivityCheck.current?.token===token&&now-lastActivityCheck.current.at<5*60*1000');
    expect(gate).toContain('checkSession.fetch({token,renew:true},{staleTime:0})');
  });

  it('emprestimos aceita a sessao central do cliente', () => {
    const loans = fs.readFileSync('server/routers/loans.ts', 'utf8');
    expect(loans).toContain('FROM customerPasswordSessions');
    expect(loans).toContain("access.routes.includes('emprestimo')");
    expect(loans).toContain("source: 'customer'");
  });

  it('logout invalida os dois tipos de sessao', () => {
    const customer = fs.readFileSync('server/routers/customerPassword.ts', 'utf8');
    const spreadsheet = fs.readFileSync('server/routers/spreadsheet.ts', 'utf8');
    expect(customer).toContain('db.delete(spreadsheetSessions)');
    expect(spreadsheet).toContain('db.delete(customerPasswordSessions)');
  });

  it('as rotas continuam fora do PasswordGate global', () => {
    const app = fs.readFileSync('client/src/App.tsx', 'utf8');
    expect(app).toContain('if (isGastosRoute)');
    expect(app).toContain('if (isEmprestimoRoute)');
    expect(app).toContain('return <Router />;');
  });
});
