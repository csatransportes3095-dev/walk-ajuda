import React, { useEffect, useState, type FormEvent } from "react";

const field = "mt-1 w-full rounded-xl border border-white/15 bg-[#191919] px-3 py-3 text-white";
const button = "rounded-xl bg-[#8B0000] px-4 py-3 font-bold text-white disabled:opacity-50";
export class ChassiCoreRequestError extends Error {
  constructor(readonly status: number, message: string) {
    super(message);
    this.name = "ChassiCoreRequestError";
  }
}
export async function call<T>(path: string, body?: object): Promise<T> {
  const response = await fetch("/api/chassicore" + path, {
    credentials: "same-origin", cache: "no-store",
    ...(body === undefined ? {} : { method: "POST", headers: { "Content-Type": "application/json", "X-ChassiCore-Request": "1" }, body: JSON.stringify(body) }),
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new ChassiCoreRequestError(response.status, data.error || "Serviço temporariamente indisponível.");
  return data as T;
}
function message(error: unknown) { return error instanceof Error ? error.message : "Não foi possível concluir."; }

export function ChassiCoreAccount({ children }: { children: React.ReactNode }) {
  const [phone, setPhone] = useState("");
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [token, setToken] = useState("");
  const [activePhone, setActivePhone] = useState<string | null>(null);
  const [mode, setMode] = useState<"login"|"register"|"reset">("login");
  const [ready, setReady] = useState(false);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");
  async function refresh() {
    try { const data = await call<{ phone: string | null }>("/session"); setActivePhone(data.phone); setReady(true); setError(""); }
    catch (cause) { setError(message(cause)); }
  }
  useEffect(() => { void refresh(); }, []);
  function changeMode(next: typeof mode) { setMode(next); setError(""); setNotice(""); setPassword(""); setConfirm(""); setToken(""); }
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(""); setNotice("");
    if (mode !== "login" && password !== confirm) { setError("As senhas não coincidem."); return; }
    setBusy(true);
    try {
      if (mode === "register") {
        await call("/register", { phone, password });
        changeMode("login"); setNotice("Conta criada. Entre com seu telefone e senha.");
      } else if (mode === "reset") {
        await call("/reset", { phone, token: token.trim(), password });
        changeMode("login"); setNotice("Senha redefinida. Faça login.");
      } else {
        const data = await call<{ phone: string }>("/login", { phone, password });
        setActivePhone(data.phone); setPassword("");
      }
    } catch (cause) { setError(message(cause)); } finally { setBusy(false); }
  }
  async function logout() {
    setBusy(true); setError("");
    try { await call("/logout", {}); setActivePhone(null); setPassword(""); }
    catch (cause) { setError(message(cause)); } finally { setBusy(false); }
  }
  if (!ready) return <section className="rounded-2xl border border-white/10 bg-[#111111] p-5">{error ? <><p role="alert">{error}</p><button className={button} onClick={() => void refresh()}>Tentar novamente</button></> : "Verificando acesso..."}</section>;
  if (activePhone) return <><section className="flex items-center justify-between gap-3 rounded-2xl border border-white/10 bg-[#111111] p-4"><div><p className="font-bold">Minha conta</p><p className="text-sm text-white/70">{activePhone}</p></div><button className={button} disabled={busy} onClick={() => void logout()}>Sair</button></section>{error && <p role="alert">{error}</p>}{children}</>;
  return <section className="space-y-4 rounded-2xl border border-white/10 bg-[#111111] p-5">
    <h2 className="text-lg font-bold">{mode === "login" ? "Entrar" : mode === "register" ? "Criar conta" : "Redefinir senha"}</h2>
    <form className="space-y-3" onSubmit={submit}>
      <label className="block text-sm">Telefone<input className={field} autoComplete="tel" inputMode="tel" type="tel" required maxLength={32} value={phone} onChange={event => setPhone(event.target.value)} /></label>
      {mode === "reset" && <label className="block text-sm">Código temporário fornecido pelo ADM<input className={field} required value={token} maxLength={64} autoComplete="off" onChange={event => setToken(event.target.value)} /></label>}
      <label className="block text-sm">{mode === "reset" ? "Nova senha" : "Senha"}<input className={field} type="password" autoComplete={mode === "login" ? "current-password" : "new-password"} required minLength={8} maxLength={128} value={password} onChange={event => setPassword(event.target.value)} /></label>
      {mode !== "login" && <label className="block text-sm">Confirmar senha<input className={field} type="password" autoComplete="new-password" required value={confirm} onChange={event => setConfirm(event.target.value)} /></label>}
      {error && <p role="alert" className="text-sm text-red-300">{error}</p>}
      {notice && <p role="status" className="text-sm text-green-300">{notice}</p>}
      <button className={button + " w-full"} disabled={busy} type="submit">{busy ? "Aguarde..." : mode === "login" ? "ENTRAR" : mode === "register" ? "CRIAR CONTA" : "REDEFINIR SENHA"}</button>
    </form>
    <div className="flex flex-wrap gap-4 text-sm"><button className="underline" disabled={busy} onClick={() => changeMode(mode === "login" ? "register" : "login")}>{mode === "login" ? "Criar conta" : "Voltar ao login"}</button>{mode === "login" && <button className="underline" disabled={busy} onClick={() => changeMode("reset")}>Esqueci minha senha</button>}</div>
    {mode === "reset" && <p className="text-sm text-white/65">Solicite ao ADM ChassiCore um código de redefinição de uso único.</p>}
  </section>;
}

type Account = { id: number; phone: string; blocked: number; created_at: string };
export function ChassiCoreAdminAccounts() {
  const [accounts, setAccounts] = useState<Account[]>([]);
  const [phone, setPhone] = useState("");
  const [next, setNext] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [reset, setReset] = useState<{ phone: string; token: string } | null>(null);
  async function load(after = 0) {
    setBusy(true); setError("");
    try {
      const data = await call<{ accounts: Account[]; next: number | null }>("/admin/accounts?phone=" + encodeURIComponent(phone) + "&after=" + after);
      setAccounts(current => after ? [...current, ...data.accounts] : data.accounts); setNext(data.next);
    } catch (cause) { setError(message(cause)); } finally { setBusy(false); }
  }
  useEffect(() => { void load(); }, []);
  async function action(account: Account, kind: "reset"|"block") {
    if (kind === "reset" && !window.confirm("Confirme que você verificou a identidade do titular antes de emitir o reset.")) return;
    if (kind === "block" && !window.confirm(account.blocked ? "Desbloquear este cliente?" : "Bloquear este cliente e encerrar suas sessões?")) return;
    setBusy(true); setError(""); setReset(null);
    try {
      if (kind === "reset") {
        const result = await call<{ token: string }>("/admin/accounts/" + account.id + "/reset", {});
        setReset({ phone: account.phone, token: result.token });
      } else {
        await call("/admin/accounts/" + account.id + "/block", { blocked: !account.blocked });
        await load();
      }
    } catch (cause) { setError(message(cause)); } finally { setBusy(false); }
  }
  return <section className="space-y-4 rounded-2xl border border-white/10 bg-[#111111] p-5">
    <h2 className="text-lg font-bold">Gerenciar clientes</h2>
    <form className="flex items-end gap-2" onSubmit={event => { event.preventDefault(); void load(); }}>
      <label className="min-w-0 flex-1 text-sm">Telefone<input className={field} value={phone} maxLength={32} onChange={event => setPhone(event.target.value)} /></label>
      <button className={button} disabled={busy}>Buscar</button>
    </form>
    {error && <p role="alert" className="text-red-300">{error}</p>}
    {reset && <div className="space-y-2 rounded-xl border border-red-900 p-3"><p className="text-sm">Reset para {reset.phone}. Válido por 30 minutos e uma única vez. Entregue somente ao titular verificado.</p><input readOnly className={field} value={reset.token} onFocus={event => event.target.select()} /><button className="text-sm underline" onClick={() => setReset(null)}>Ocultar código</button></div>}
    {accounts.length === 0 && !busy && !error && <p className="text-sm text-white/60">Nenhum cliente encontrado.</p>}
    {accounts.map(account => <div key={account.id} className="space-y-2 rounded-xl border border-white/10 p-3">
      <div className="flex items-center justify-between gap-3"><strong>{account.phone}</strong><span className="text-xs">{account.blocked ? "Bloqueado" : "Ativo"}</span></div>
      <div className="flex flex-wrap gap-2"><button type="button" disabled={busy || Boolean(account.blocked)} className={button} onClick={() => void action(account, "reset")}>Reset de senha</button><button type="button" disabled={busy} className="rounded-xl border border-white/20 px-3 py-2 text-sm" onClick={() => void action(account, "block")}>{account.blocked ? "Desbloquear" : "Bloquear"}</button></div>
    </div>)}
    {next !== null && <button className={button} disabled={busy} onClick={() => void load(next)}>Carregar mais</button>}
  </section>;
}
