import { useEffect, useState } from 'react';
import { Plus, Trash2, Save, RefreshCw, ShieldCheck } from 'lucide-react';
import { toast } from 'sonner';
import { trpc } from '@/lib/trpc';
import { OrderLoginCopyButton } from '@/components/OrderLoginCopyButton';
import { OrderAuthenticatorPanel } from '@/components/OrderAuthenticatorPanel';
import { AuthenticatorQrAdminField, type PendingQr } from '@/components/AuthenticatorQrAdminField';
import { OrderLoginCnhField, OrderLoginGlobalGroup } from '@/components/OrderLoginExtrasFields';
import { cnhCodeSchema } from '@shared/orderLoginPresentation';

type Draft = {
  label: string; loginPhone: string; loginEmail: string; loginPassword: string;
  authCode: string; cnhCode: string; emailLink: string; loginNotes: string; loginGroupLink: string;
};
type Field = keyof Draft;
const fields: Array<[Field, string]> = [
  ['loginPhone', 'Telefone'], ['loginEmail', 'E-mail'], ['loginPassword', 'Senha'],
];
const asDraft = (row: Partial<Record<keyof Draft, string | null>>): Draft => ({
  label: row.label || '', loginPhone: row.loginPhone || '', loginEmail: row.loginEmail || '',
  loginPassword: row.loginPassword || '', authCode: row.authCode || '',
  cnhCode: row.cnhCode || '', emailLink: row.emailLink || '',
  loginNotes: row.loginNotes || '', loginGroupLink: row.loginGroupLink || '',
});

function AdditionalLoginCard({
  registrationId, id, displayOrder, initial, hasAuthenticatorQr, autoExpand, onDeleted,
}: {
  registrationId: number; id: number; displayOrder: number; initial: Draft;
  hasAuthenticatorQr: boolean; autoExpand: boolean; onDeleted: () => void;
}) {
  const utils = trpc.useUtils();
  const [draft, setDraft] = useState(initial);
  const [pendingQr, setPendingQr] = useState<PendingQr>(undefined);
  const [dirty, setDirty] = useState(false);
  const [expanded, setExpanded] = useState(autoExpand);
  useEffect(() => { if (autoExpand) setExpanded(true); }, [autoExpand]);
  const [savedAuthCode, setSavedAuthCode] = useState(initial.authCode);
  const authenticatorChanged = draft.authCode !== savedAuthCode || pendingQr !== undefined;
  const loginTitle = draft.label.trim() || 'Login ' + displayOrder;
  const [now, setNow] = useState(() => Date.now());
  const setField = (key: Field, value: string) => {
    setDraft(prev => ({ ...prev, [key]: value }));
    setDirty(true);
  };
  const save = trpc.loginData.saveAdditional.useMutation({
    onSuccess: async (_result, variables) => {
      await Promise.all([
        utils.loginData.listAdditional.invalidate({ registrationId }),
        utils.loginData.getAdditionalQrForAdmin.invalidate({ registrationId, id }),
        utils.loginData.getAdditionalAuthenticatorCodeForAdmin.invalidate({ registrationId, id }),
      ]);
      setSavedAuthCode(variables.authCode ?? '');
      setDraft(prev => ({ ...prev, authCode: variables.authCode ?? '' }));
      setDirty(false);
      setPendingQr(undefined);
      toast.success('Dados e autenticador do ' + loginTitle + ' salvos.');
    },
    onError: error => toast.error(error.message || 'Falha ao salvar este login.'),
  });
  const remove = trpc.loginData.deleteAdditional.useMutation({
    onSuccess: async () => {
      await utils.loginData.listAdditional.invalidate({ registrationId });
      onDeleted();
      toast.success('Login adicional excluído.');
    },
    onError: error => toast.error(error.message || 'Não foi possível excluir.'),
  });
  const code = trpc.loginData.getAdditionalAuthenticatorCodeForAdmin.useQuery(
    { registrationId, id },
    { enabled: expanded && !authenticatorChanged && Boolean(savedAuthCode), refetchInterval: expanded && !authenticatorChanged && savedAuthCode ? 5000 : false, staleTime: 0 },
  );
  useEffect(() => {
    if (!expanded) return;
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [expanded]);
  const seconds = code.data?.expiresAt ? Math.max(0, Math.ceil((code.data.expiresAt - now) / 1000)) : 0;
  const generatePhone = () => {
    const digits = Array.from(crypto.getRandomValues(new Uint32Array(9))).map(n => String(n % 10)).join('');
    const ddds = ['71','73','74','75','77','79','81','82','83','84','85','86','87','88','89','91','92','93','94','95','96','97','98','99'];
    const ddd = ddds[digits.charCodeAt(0) % ddds.length];
    setField('loginPhone', '(' + ddd + ') 9' + digits.slice(0, 4) + '-' + digits.slice(4, 8));
  };
  const generateEmail = trpc.loginData.generateOrderH2Email.useMutation({
    onSuccess: result => { setDraft(prev => ({ ...prev, loginEmail: result.email, loginPassword: 'fusca123' })); setDirty(true); },
    onError: error => toast.error(error.message || 'Erro ao gerar e-mail H2.'),
  });
  const submit = () => {
    if (!cnhCodeSchema.safeParse(draft.cnhCode).success) { toast.error('Código CNH inválido.'); return; }
    save.mutate({
      registrationId, id, ...draft,
      emailLink: undefined, // Legacy field is no longer edited here; leave persisted value intact.
      authCode: draft.authCode.replace(/[\s-]/g, ''),
      authenticatorQrData: pendingQr && typeof pendingQr === 'object' ? pendingQr.data : undefined,
      authenticatorQrAction: pendingQr === null ? 'delete' : pendingQr ? 'replace' : 'keep',
    });
  };
  const busy = save.isPending || remove.isPending || generateEmail.isPending;
  return (
    <div className="order-login-layout bg-lime-500/5 border border-lime-500/30 rounded-lg p-3 space-y-3" data-additional-login={id}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <button type="button" aria-expanded={expanded} onClick={() => setExpanded(v => !v)}
          className="flex items-center gap-2 text-sm font-semibold text-lime-400">
          🔐 {loginTitle} {dirty && <span className="text-xs text-amber-300">• Não salvo</span>}
          <span className="text-xs text-white/50">{expanded ? 'Recolher' : 'Editar'}</span>
        </button>
        <button type="button" disabled={busy} onClick={() => {
          if (window.confirm('Excluir somente este login adicional? Os demais permanecerão intactos.')) remove.mutate({ registrationId, id });
        }} className="rounded-lg border border-red-400/25 px-2 py-1.5 text-xs text-red-300 disabled:opacity-50">
          <Trash2 className="mr-1 inline h-3.5 w-3.5" />Remover login
        </button>
      </div>
      {expanded && (
        <fieldset disabled={busy} className="min-w-0 space-y-3">
          <div className="flex flex-wrap gap-2">
            <button type="button" disabled={busy} onClick={generatePhone} className="rounded-lg border border-cyan-400/30 px-3 py-2 text-xs text-cyan-200">⚡ Gerar telefone</button>
            <button type="button" disabled={busy} onClick={() => generateEmail.mutate({ registrationId })} className="rounded-lg border border-blue-400/30 px-3 py-2 text-xs text-blue-200">✉️ Gerar e-mail H2</button>
            <button type="button" disabled={busy} onClick={() => setField('loginPassword', 'fusca123')} className="rounded-lg border border-amber-400/30 px-3 py-2 text-xs text-amber-200">🔐 Senha padrão</button>
            <button type="button" disabled={busy} onClick={async () => {
              if ((draft.loginPhone || draft.loginEmail || draft.loginPassword) && !window.confirm('Substituir telefone, e-mail e senha deste login?')) return;
              try {
                const generated = await generateEmail.mutateAsync({ registrationId });
                const digits = Array.from(crypto.getRandomValues(new Uint32Array(9))).map(n => String(n % 10)).join('');
                const ddds = ['71','73','74','75','77','79','81','82','83','84','85','86','87','88','89','91','92','93','94','95','96','97','98','99'];
                const ddd = ddds[digits.charCodeAt(0) % ddds.length];
                setDraft(prev => ({ ...prev, loginPhone: '(' + ddd + ') 9' + digits.slice(0, 4) + '-' + digits.slice(4, 8),
                  loginEmail: generated.email, loginPassword: 'fusca123' }));
                setDirty(true);
              } catch { /* Error is reported by mutation. */ }
            }} className="rounded-lg border border-violet-300/40 bg-violet-600 px-3 py-2 text-xs font-bold text-white">⚡ Gerar tudo</button>
          </div>
          <div className="order-login-fields-grid">
            {fields.map(([key, label]) => (
              <label key={key} className="min-w-0 text-xs text-muted-foreground">{label}
                <div className="mt-1 flex min-w-0 gap-1">
                  <input value={draft[key]} onChange={e => setField(key, e.target.value)}
                    className="min-w-0 flex-1 rounded-lg border border-border bg-background px-3 py-1.5 text-xs text-foreground focus:outline-none focus:border-lime-500/60" />
                  <OrderLoginCopyButton value={draft[key]} label={label} />
                </div>
              </label>
            ))}
            <OrderLoginCnhField value={draft.cnhCode} onChange={v => setField('cnhCode', v)} />
          </div>
          <OrderLoginGlobalGroup legacyLink={draft.loginGroupLink} />
          <label className="block text-xs text-white/60">Texto / Instruções para o cliente
            <textarea rows={3} value={draft.loginNotes} onChange={e => setField('loginNotes', e.target.value)}
              className="mt-1 w-full rounded-lg border border-white/15 bg-background px-3 py-2 text-xs text-white" />
          </label>
          <OrderAuthenticatorPanel title={"AUTENTICADOR DO LOGIN " + displayOrder}>
          <section aria-label={"Autenticador de " + loginTitle} data-testid="additional-login-authenticator" className="space-y-3 rounded-xl border border-red-500/30 bg-[#14090b] p-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h4 className="flex min-w-0 items-center gap-2 break-words text-sm font-black tracking-wide text-white"><ShieldCheck className="h-5 w-5 shrink-0 text-red-300" /> AUTENTICADOR PRIVADO DO ADM</h4>
              <span role="status" className={`text-xs font-semibold ${authenticatorChanged ? 'text-amber-300' : 'text-emerald-300'}`}>{authenticatorChanged ? 'Alterações não salvas' : savedAuthCode || hasAuthenticatorQr ? 'Configuração salva' : 'Não configurado'}</span>
            </div>
            <p className="text-xs text-white/60">Configuração independente. Salvar este cartão não modifica o autenticador dos outros logins. Use somente contas cuja administração esteja autorizada.</p>
            <label className="min-w-0 text-xs text-white/60">Chave do autenticador deste login
              <div className="mt-1 flex gap-1">
                <input type="password" autoComplete="off" spellCheck={false} aria-label={"Chave do autenticador de " + loginTitle} value={draft.authCode} onChange={e => setField('authCode', e.target.value.toUpperCase().replace(/[\s-]/g, ''))}
                  className="min-w-0 flex-1 rounded-lg border border-white/15 bg-background px-3 py-2 font-mono text-xs text-white" />
                <OrderLoginCopyButton value={draft.authCode} label="Autenticador" />
              </div>
            </label>

            {!authenticatorChanged && !save.isPending && !code.isFetching && code.data?.code && seconds > 0 && <p className="font-mono text-xl font-bold tracking-widest text-cyan-200">{code.data.code} <span className="text-xs text-cyan-200/60">({seconds}s)</span></p>}
            {authenticatorChanged && <p className="text-xs text-amber-200">Salve este login para atualizar sua configuração.</p>}
            <AuthenticatorQrAdminField registrationId={registrationId} additionalLoginId={id}
              authenticatorSecret={draft.authCode} hasExistingQr={hasAuthenticatorQr}
              pendingValue={pendingQr} onPendingValueChange={v => { setPendingQr(v); setDirty(true); }} disabled={busy} />
          </section>
          </OrderAuthenticatorPanel>
          <button type="button" disabled={busy || !cnhCodeSchema.safeParse(draft.cnhCode).success}
            onClick={submit} className="flex w-full items-center justify-center gap-2 rounded-lg bg-lime-600 px-4 py-3 text-sm font-black text-white disabled:opacity-50">
            {save.isPending ? <RefreshCw className="h-4 w-4 animate-spin" /> : <Save className="h-4 w-4" />}
            {save.isPending ? 'Salvando...' : 'Salvar dados e autenticador de ' + loginTitle}
          </button>
        </fieldset>
      )}
    </div>
  );
}

export function OrderAdditionalLoginsAdmin({ registrationId }: { registrationId: number }) {
  const [newLoginIds, setNewLoginIds] = useState<number[]>([]);
  const list = trpc.loginData.listAdditional.useQuery({ registrationId }, { enabled: registrationId > 0, staleTime: 0 });
  const create = trpc.loginData.createAdditional.useMutation({
    onMutate: () => new Set(list.data?.map(row => row.id) ?? []),
    onSuccess: async (_result, _variables, previousIds) => {
      const refreshed = await list.refetch();
      if (refreshed.isError) { toast.error('Login criado, mas não foi possível atualizar a lista. Reabra o pedido.'); return; }
      setNewLoginIds(prev => [...prev, ...(refreshed.data ?? []).filter(row => !previousIds?.has(row.id)).map(row => row.id)]);
      toast.success('Novo login criado. Preencha e salve os dados.');
    },
    onError: error => toast.error(error.message || 'Não foi possível criar login.'),
  });
  return (
    <section className="space-y-3 rounded-xl border border-violet-400/25 bg-violet-500/[0.035] p-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div><h3 className="text-sm font-black text-violet-200">Logins adicionais</h3>
          <p className="text-[11px] text-white/50">Cada login tem dados independentes. Se houver mais de um preenchido, escolha quais liberar na entrega. Cards vazios não contam.</p></div>
        <button type="button" disabled={create.isPending || list.isLoading || list.isError}
          onClick={() => create.mutate({ registrationId })}
          className="flex items-center gap-1 rounded-lg border border-violet-300/40 bg-violet-600 px-3 py-2 text-xs font-bold text-white disabled:opacity-50">
          <Plus className="h-4 w-4" />{create.isPending ? 'Criando...' : '+ Criar login'}
        </button>
      </div>
      {list.isError && <p className="text-xs text-red-300">Não foi possível carregar os logins adicionais. Nenhum dado foi alterado.</p>}
      {list.isLoading && <p className="text-xs text-white/50">Carregando logins...</p>}
      {list.data?.map(row => (
        <AdditionalLoginCard key={row.id} registrationId={registrationId} id={row.id}
          displayOrder={row.displayOrder} initial={asDraft(row)} hasAuthenticatorQr={row.hasAuthenticatorQr} autoExpand={newLoginIds.includes(row.id)}
          onDeleted={() => void list.refetch()} />
      ))}
    </section>
  );
}
