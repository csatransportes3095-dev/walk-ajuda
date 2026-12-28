import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import { beginCustomerActivityRenewal, finishCustomerActivityRenewal, customerSessionResponseDisposition, removeMatchingCustomerSessionValue } from '../client/src/lib/customerSessionActivity';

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
    expect(gate).toContain('useRef<CustomerActivityRenewal|null>(null)');
    expect(gate).toContain('beginCustomerActivityRenewal(lastActivityCheck.current,token,Date.now())');
    expect(gate).toContain('finishCustomerActivityRenewal(lastActivityCheck.current,attempt,false,Date.now())');
    expect(gate).toContain('checkSession.fetch({token,renew:true},{staleTime:0})');
  });

  it('renova na primeira interacao, limita sucessos e permite retry curto apos falha',()=>{
    const first=beginCustomerActivityRenewal(null,'token',1000)!;
    expect(first).not.toBeNull();
    expect(beginCustomerActivityRenewal(first,'token',1001)).toBeNull();
    const failed=finishCustomerActivityRenewal(first,first,false,2000)!;
    expect(beginCustomerActivityRenewal(failed,'token',16999)).toBeNull();
    const retry=beginCustomerActivityRenewal(failed,'token',17000)!;
    expect(retry).not.toBeNull();
    const success=finishCustomerActivityRenewal(retry,retry,true,18000)!;
    expect(beginCustomerActivityRenewal(success,'token',317999)).toBeNull();
    expect(beginCustomerActivityRenewal(success,'token',318000)).not.toBeNull();
    const replacement=beginCustomerActivityRenewal(retry,'new-token',17001)!;
    expect(finishCustomerActivityRenewal(replacement,retry,false,18000)).toBe(replacement);
    expect(beginCustomerActivityRenewal(null,'',1000)).toBeNull();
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

describe('retomada de sessão sem respostas antigas',()=>{
  it('prioriza sempre a credencial central sobre o fallback antigo',()=>{
    expect(customerSessionResponseDisposition('old','new','old')).toBe('replaced');
    expect(customerSessionResponseDisposition('new','new','old')).toBe('current');
    expect(customerSessionResponseDisposition('old','','old')).toBe('current');
    // Caller suppresses the fallback once a canonical credential was observed.
    expect(customerSessionResponseDisposition('old','','')).toBe('missing');
    expect(customerSessionResponseDisposition('','','')).toBe('missing');
  });
  it('não apaga um login novo com uma resposta inválida de outro token',()=>{
    const map=new Map([['cp_token','new'],['gastos_token','old']]);
    const store={getItem:(key:string)=>map.get(key)??null,removeItem:(key:string)=>{map.delete(key);}};
    removeMatchingCustomerSessionValue(store,'cp_token','old');
    removeMatchingCustomerSessionValue(store,'gastos_token','old');
    expect(map.get('cp_token')).toBe('new');
    expect(map.has('gastos_token')).toBe(false);
    removeMatchingCustomerSessionValue(store,'cp_token','new');
    expect(map.has('cp_token')).toBe(false);
  });
  it('protege as respostas dos módulos que mantêm tokens legados e não pede OTP durante falha transitória do atendimento',()=>{
    for(const path of ['client/src/pages/GastosPage.tsx','client/src/pages/EmprestimoPage.tsx','client/src/components/OnlineEntryPanel.tsx']){
      const src=fs.readFileSync(path,'utf8');
      expect(src).toContain('customerSessionResponseDisposition(');
      expect(src).toContain('removeMatchingCustomerSessionValue(');
      expect(src).toContain('onCustomerSessionResume(');
      expect(src).toContain('centralSeen.current');
    }
    const entry=fs.readFileSync('client/src/components/OnlineEntryPanel.tsx','utf8');
    expect(entry).toContain("localStorage.getItem('cp_token') || localStorage.getItem(ENTRY_TOKEN_KEY)");
    expect(entry.indexOf('sessionQ.isError||sessionQ.isPending')).toBeLessThan(entry.indexOf('return <CustomerOtpLogin'));
    expect(fs.readFileSync('client/src/components/CustomerOtpSiteGate.tsx','utf8')).toContain('return onCustomerSessionResume(sync)');
  });
});
