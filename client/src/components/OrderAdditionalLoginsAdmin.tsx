import { useEffect, useState } from 'react';
import { Plus, Trash2, Save, RefreshCw, ShieldCheck, KeyRound, Eye, EyeOff, Maximize2 } from 'lucide-react';
import { QRCodeSVG } from 'qrcode.react';
import { toast } from 'sonner';
import { trpc } from '@/lib/trpc';
import { OrderLoginCopyButton } from '@/components/OrderLoginCopyButton';
import { OrderAuthenticatorPanel } from '@/components/OrderAuthenticatorPanel';
import { OrderAdditionalAuthenticatorCode } from '@/components/OrderAdditionalAuthenticatorCode';
import { AuthenticatorQrAdminField, type PendingQr } from '@/components/AuthenticatorQrAdminField';
import { OrderLoginCnhField, OrderLoginGlobalGroup } from '@/components/OrderLoginExtrasFields';
import { cnhCodeSchema } from '@shared/orderLoginPresentation';
import {ReserveClassification} from '@/components/OrderReserveAdmin';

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
  registrationId, id, displayOrder, initial, hasAuthenticatorQr, autoExpand, onDeleted, reserveState, reserveRevision, reserveLabel, releasedToClient,
}: {
  registrationId: number; id: number; displayOrder: number; initial: Draft;
  hasAuthenticatorQr: boolean; autoExpand: boolean; onDeleted: () => void;
  reserveState:string|null; reserveRevision:number; reserveLabel:string|null; releasedToClient:number;
}) {
  const utils = trpc.useUtils();
  const [draft, setDraft] = useState(initial);
  const [pendingQr, setPendingQr] = useState<PendingQr>(undefined);
  const [otherDirty, setDirty] = useState(false);
  const [showSecret, setShowSecret] = useState(false);
  const [showQr, setShowQr] = useState(false);
  const [expanded, setExpanded] = useState(autoExpand);
  useEffect(() => { if (autoExpand) setExpanded(true); }, [autoExpand]);
  const [savedAuthCode, setSavedAuthCode] = useState(initial.authCode);
  const authenticatorChanged = draft.authCode !== savedAuthCode || pendingQr !== undefined;
  const dirty = otherDirty || authenticatorChanged;
  const normalizeKey = (value: string) => value.toUpperCase().replace(/[\s-]/g, '').replace(/=+$/g, '');
  const validKey = (value: string) => /^[A-Z2-7]{16,256}$/.test(value);
  const normalizedDraftKey = normalizeKey(draft.authCode);
  const normalizedSavedKey = normalizeKey(savedAuthCode);
  const loginTitle = reserveState!==null?(reserveLabel||"Login reserva "+displayOrder):(draft.label.trim() || 'Login ' + displayOrder);
  const setField = (key: Field, value: string) => {
    setDraft(prev => ({ ...prev, [key]: value }));
    if (key !== 'authCode') setDirty(true);
  };
  const save = trpc.loginData.saveAdditional.useMutation({
    onSuccess: async (_result, variables) => {
      await Promise.all([
        utils.loginData.listAdditional.invalidate({ registrationId }),
        utils.loginData.getAdditionalQrForAdmin.invalidate({ registrationId, id }),
        utils.loginData.getAdditionalAuthenticatorCodeForAdmin.invalidate({ registrationId, id }),
      ]);
      if (variables.authCode !== undefined) {
        setSavedAuthCode(variables.authCode);
        setDraft(prev => ({ ...prev, authCode: variables.authCode! }));
      }
      setDirty(false);
      setPendingQr(undefined);
      toast.success('Dados e autenticador do ' + loginTitle + ' salvos.');
    },
    onError: error => toast.error(error.message || 'Falha ao salvar este login.'),
  });
  // The existing admin route writes only supplied fields, scoped by both IDs.
  // Linking/removing an authenticator must not save unrelated draft fields.
  const saveAuthenticator = trpc.loginData.saveAdditional.useMutation({
    onSuccess: async (_result, variables) => {
      setSavedAuthCode(variables.authCode ?? '');
      setDraft(prev => ({ ...prev, authCode: variables.authCode ?? '' }));
      setPendingQr(undefined);
      setShowSecret(false);
      setShowQr(false);
      await Promise.all([
        utils.loginData.listAdditional.invalidate({ registrationId }),
        utils.loginData.getAdditionalQrForAdmin.invalidate({ registrationId, id }),
        utils.loginData.getAdditionalAuthenticatorCodeForAdmin.invalidate({ registrationId, id }),
      ]);
      toast.success(variables.authCode ? 'Autenticador vinculado ao ' + loginTitle + '.' : 'Autenticador excluído deste login.');
    },
    onError: error => toast.error(error.message || 'Não foi possível atualizar este autenticador.'),
  });
  const remove = trpc.loginData.deleteAdditional.useMutation({
    onSuccess: async () => {
      await utils.loginData.listAdditional.invalidate({ registrationId });
      onDeleted();
      toast.success('Login adicional excluído.');
    },
    onError: error => toast.error(error.message || 'Não foi possível excluir.'),
  });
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
  // Never leave a previous QR displayed as if it belonged to a new key.
  // Uploaded QR images are preserved unless the admin explicitly replaces or
  // removes them. An automatically generated QR is derived from the saved key.
  const authenticatorPatch = (forceKey = false) => {
    const changingKey = normalizedDraftKey !== normalizedSavedKey;
    if ((changingKey || forceKey) && !validKey(normalizedDraftKey)) {
      toast.error('Cole uma chave Base32 válida (16 a 256 caracteres). Para remover uma chave salva, use Excluir autenticador.');
      return null;
    }
    const replacingImage = (changingKey || forceKey) && hasAuthenticatorQr && pendingQr === undefined;
    if (changingKey && savedAuthCode && !window.confirm('Substituir somente o autenticador de ' + loginTitle + '?')) return null;
    if (replacingImage && !window.confirm('Remover a imagem QR anterior e gerar o QR da chave deste login?')) return null;
    return {
      authCode: changingKey || forceKey ? normalizedDraftKey : undefined,
      authenticatorQrData: pendingQr && typeof pendingQr === 'object' ? pendingQr.data : undefined,
      authenticatorQrAction: (pendingQr === null || replacingImage ? 'delete' : pendingQr ? 'replace' : 'keep') as 'delete' | 'replace' | 'keep',
    };
  };
  const linkAuthenticator = () => {
    if (busy) return;
    const patch = authenticatorPatch(true);
    if (patch) saveAuthenticator.mutate({ registrationId, id, ...patch });
  };
  const deleteAuthenticator = () => {
    if (busy || !savedAuthCode) return;
    if (!window.confirm('Excluir somente o autenticador e o QR de ' + loginTitle + '? Telefone, e-mail, senha e os outros logins serão preservados.')) return;
    saveAuthenticator.mutate({ registrationId, id, authCode: '', authenticatorQrAction: 'delete' });
  };
  const submit = () => {
    if (!cnhCodeSchema.safeParse(draft.cnhCode).success) { toast.error('Código CNH inválido.'); return; }
    const patch = authenticatorPatch();
    if (!patch) return;
    save.mutate({
      registrationId, id, ...draft,
      emailLink: undefined, // Legacy field is no longer edited here; leave persisted value intact.
      ...patch,
    });
  };
  const busy = save.isPending || saveAuthenticator.isPending || remove.isPending || generateEmail.isPending;
  const generatedQr = validKey(normalizedSavedKey) && (pendingQr === null || !hasAuthenticatorQr && pendingQr === undefined)
    ? 'otpauth://totp/' + encodeURIComponent('Pedido ' + registrationId) + '?secret=' + encodeURIComponent(normalizedSavedKey) + '&digits=6&period=30'
    : null;
  return (
    <div className="order-login-layout bg-lime-500/5 border border-lime-500/30 rounded-lg p-3 space-y-3" data-additional-login={id}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <button type="button" aria-expanded={expanded} onClick={() => setExpanded(v => !v)}
          className="flex items-center gap-2 text-sm font-semibold text-lime-400">
          🔐 {loginTitle} {dirty && <span className="text-xs text-amber-300">• Não salvo</span>}
          <span className="text-xs text-white/50">{expanded ? 'Recolher' : 'Editar'}</span>
        </button>
        <button type="button" disabled={busy||reserveState!==null} onClick={() => {
          if (window.confirm('Excluir somente este login adicional? Os demais permanecerão intactos.')) remove.mutate({ registrationId, id });
        }} className="rounded-lg border border-red-400/25 px-2 py-1.5 text-xs text-red-300 disabled:opacity-50">
          <Trash2 className="mr-1 inline h-3.5 w-3.5" />Remover login
        </button>
      </div>
      <ReserveClassification record={{id,registrationId,displayOrder,state:reserveState,revision:reserveRevision,label:reserveLabel}} released={releasedToClient} disabled={busy||dirty}/>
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
          <OrderAuthenticatorPanel title={"AUTENTICADOR DO LOGIN " + displayOrder} initialOpen>
          <section aria-label={"Autenticador de " + loginTitle} data-testid="additional-login-authenticator" className="space-y-3 rounded-xl border border-cyan-300/30 bg-cyan-400/[0.07] p-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h4 className="flex min-w-0 items-center gap-2 break-words text-sm font-black tracking-wide text-white"><ShieldCheck className="h-5 w-5 shrink-0 text-red-300" /> AUTENTICADOR PRIVADO DO ADM</h4>
              <span role="status" className={`text-xs font-semibold ${authenticatorChanged ? 'text-amber-300' : 'text-emerald-300'}`}>{authenticatorChanged ? 'Alterações não salvas' : savedAuthCode ? 'Conta vinculada' : hasAuthenticatorQr ? 'QR salvo · falta a chave' : 'Não configurado'}</span>
            </div>
            <p className="text-xs text-slate-300">Cole a chave real deste login autorizado. O código temporário é gerado pelo servidor exclusivamente para este cartão.</p>
            {Boolean(savedAuthCode) && !save.isPending && !saveAuthenticator.isPending ? (
              <OrderAdditionalAuthenticatorCode key={registrationId + ":" + id} registrationId={registrationId} id={id} loginTitle={loginTitle} disabled={busy} onDelete={deleteAuthenticator} />
            ) : <p className="rounded-lg border border-white/10 bg-black/20 p-3 text-xs text-slate-300" role="status">
              {save.isPending || saveAuthenticator.isPending ? 'Salvando configuração deste login…' : 'Nenhum autenticador vinculado a este login.'}
            </p>}
            <div className="rounded-lg border border-cyan-300/15 bg-slate-950/60 p-3">
              <div className="mb-2 flex items-center gap-2"><Plus className="h-3.5 w-3.5 text-red-300" /><p className="text-xs font-black tracking-wide text-white">CRIAR E VINCULAR NESTE LOGIN</p></div>
              <label className="block min-w-0 text-xs text-slate-300">Chave secreta Base32
                <div className="mt-1 flex gap-1">
                  <input type={showSecret ? "text" : "password"} autoComplete="new-password" spellCheck={false} aria-label={"Chave do autenticador de " + loginTitle} value={draft.authCode} onChange={e => setField('authCode', e.target.value.toUpperCase().replace(/[\s-]/g, ''))}
                    placeholder="Cole a chave deste login" className="min-w-0 flex-1 rounded-lg border border-white/15 bg-background px-3 py-2 font-mono text-xs text-white" />
                  <button type="button" aria-label={showSecret ? "Ocultar chave" : "Mostrar chave"} onClick={() => setShowSecret(v => !v)} className="rounded-lg border border-white/10 px-3 text-slate-300">{showSecret ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}</button>
                  <OrderLoginCopyButton value={draft.authCode} label="Autenticador" />
                </div>
              </label>
              <button type="button" data-testid="additional-link-authenticator" onClick={linkAuthenticator} disabled={busy || !validKey(normalizedDraftKey)} className="mt-3 inline-flex items-center gap-2 rounded-lg bg-cyan-300 px-3 py-2 text-[11px] font-black text-slate-950 hover:bg-cyan-200 disabled:opacity-50">
                <KeyRound className="h-3.5 w-3.5" />{saveAuthenticator.isPending ? "Salvando..." : "CRIAR E VINCULAR"}
              </button>
              <p className="mt-2 text-[10px] text-slate-400">Vincula e salva somente a chave deste cartão, sem salvar alterações de telefone, e-mail ou senha. O QR é gerado automaticamente.</p>
            </div>
            <div data-testid="additional-authenticator-qr">
              <p className="mb-1 text-xs text-slate-300">QR do autenticador vinculado a este login. {draft.authCode !== savedAuthCode ? 'A nova chave ainda não foi vinculada.' : ''}</p>
              <AuthenticatorQrAdminField registrationId={registrationId} additionalLoginId={id}
                authenticatorSecret={savedAuthCode} hasExistingQr={hasAuthenticatorQr}
                pendingValue={pendingQr} onPendingValueChange={setPendingQr} disabled={busy} />
              {generatedQr && <button type="button" onClick={() => setShowQr(true)} className="mt-2 inline-flex items-center gap-1 rounded-lg border border-white/15 px-3 py-2 text-xs text-white"><Maximize2 className="h-4 w-4" />Ampliar QR gerado</button>}
              {showQr && generatedQr && <div role="dialog" aria-modal="true" aria-label={"QR de " + loginTitle} className="fixed inset-0 z-[110] flex items-center justify-center bg-black/85 p-4" onClick={() => setShowQr(false)}>
                <div className="rounded-xl bg-white p-4" onClick={e => e.stopPropagation()}><QRCodeSVG value={generatedQr} size={280} level="M" includeMargin style={{maxWidth:"75vw",height:"auto"}}/><button type="button" onClick={() => setShowQr(false)} className="mt-3 w-full rounded-lg bg-slate-800 px-3 py-2 text-xs font-bold text-white">Fechar QR</button></div>
              </div>}
            </div>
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
        <AdditionalLoginCard key={registrationId + ":" + row.id} registrationId={registrationId} id={row.id}
          displayOrder={row.displayOrder} initial={asDraft(row)} hasAuthenticatorQr={row.hasAuthenticatorQr} autoExpand={newLoginIds.includes(row.id)}
          reserveState={row.reserveState} reserveRevision={row.reserveRevision} reserveLabel={row.reserveLabel} releasedToClient={row.releasedToClient}
          onDeleted={() => void list.refetch()} />
      ))}
    </section>
  );
}
