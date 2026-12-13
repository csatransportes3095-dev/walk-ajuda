import { useState } from "react";
import { ChevronDown, Copy, Folder, Link2, Pencil, Plus, ShieldCheck, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { trpc } from "@/lib/trpc";

type Item = { id: string; name: string; group: string; url: string; enabled: boolean };
type Worker = { id: number; name: string; status: string };
const blank = { id: "", name: "", group: "GERAL", url: "", enabled: true };
const field = "w-full min-w-0 rounded-xl border border-white/10 bg-black/30 p-2.5 text-sm text-white";
const small = "rounded-lg border border-white/15 px-3 py-2 text-xs font-bold text-slate-200 hover:bg-white/10 disabled:opacity-40";
export default function H2AdsSavedLinks({ workers }: { workers: Worker[] }) {
  const [expanded, setExpanded] = useState(false);
  const query = trpc.h2Ads.savedLinks.useQuery(undefined, { enabled: expanded, retry: false, refetchInterval: expanded ? 15_000 : false });
  const add = trpc.h2Ads.addSavedLink.useMutation();
  const edit = trpc.h2Ads.editSavedLink.useMutation();
  const remove = trpc.h2Ads.removeSavedLink.useMutation();
  const authorize = trpc.h2Ads.authorizeSavedLinkWorker.useMutation();
  const [form, setForm] = useState<Item>(blank);
  const [workerId, setWorkerId] = useState("");
  const [grant, setGrant] = useState<{ code: string; expiresAt: number } | null>(null);
  const activeWorkers = workers.filter(w => w.status === "active");
  const items = query.data ?? [];
  const groups = Array.from(new Set(items.map(x => x.group)));
  const busy = add.isPending || edit.isPending || remove.isPending;
  async function copy(value: string, message = "Link copiado.") {
    try { await navigator.clipboard.writeText(value); toast.success(message); }
    catch { toast.error("Não foi possível acessar a área de transferência."); }
  }
  async function save() {
    try {
      if (form.id) await edit.mutateAsync(form);
      else await add.mutateAsync({ name: form.name, url: form.url, group: form.group });
      setForm(blank);
      await query.refetch();
      toast.success("Link salvo globalmente.");
    } catch (error) { toast.error(error instanceof Error ? error.message : "Não foi possível salvar."); }
  }
  async function changeEnabled(item: Item) {
    try { await edit.mutateAsync({ ...item, enabled: !item.enabled }); await query.refetch(); }
    catch { toast.error("Não foi possível alterar o link."); }
  }
  async function deleteLink(item: Item) {
    if (!window.confirm("Excluir este link global de todas as instâncias?")) return;
    try { await remove.mutateAsync({ id: item.id }); await query.refetch(); toast.success("Link excluído."); }
    catch { toast.error("Não foi possível excluir."); }
  }
  return <details open={expanded} onToggle={e => { setExpanded(e.currentTarget.open); if (!e.currentTarget.open) { setGrant(null); authorize.reset(); } }} className="mt-3 overflow-hidden rounded-2xl border border-[#F5B800]/30 bg-[#0D1016]/90">
    <summary className="flex cursor-pointer list-none items-center justify-between gap-3 px-4 py-3 hover:bg-white/[0.03]">
      <div className="flex items-center gap-3"><Link2 className="h-5 w-5 text-[#F5B800]" /><div><p className="text-sm font-black text-white">LINKS GLOBAIS</p><p className="text-[10px] text-slate-400">Lateral externa das instâncias · somente copiar</p></div></div>
      <ChevronDown className="h-4 w-4 text-slate-400"/>
    </summary>
    <section className="space-y-4 border-t border-white/10 p-4 sm:p-5">
      <p className="text-xs leading-5 text-slate-400">Catálogo único para todas as instâncias. Os links não abrem abas automaticamente. Não cadastre senhas, tokens ou endereços privados.</p>
      <form className="grid gap-2 sm:grid-cols-2" onSubmit={e => { e.preventDefault(); void save(); }}>
        <label className="grid gap-1 text-xs text-slate-300">Nome<input className={field} required maxLength={90} value={form.name} onChange={e => setForm({...form, name:e.target.value})} placeholder="Link Veículo"/></label>
        <label className="grid gap-1 text-xs text-slate-300">Grupo<input className={field} list="h2ads-saved-link-groups" required maxLength={60} value={form.group} onChange={e => setForm({...form, group:e.target.value})} placeholder="VEÍCULOS"/></label>
        <datalist id="h2ads-saved-link-groups">{groups.map(g => <option key={g} value={g}/>)}</datalist>
        <label className="grid gap-1 text-xs text-slate-300 sm:col-span-2">Endereço HTTPS<input className={field} required type="url" maxLength={500} value={form.url} onChange={e => setForm({...form, url:e.target.value})} placeholder="https://..."/></label>
        <div className="flex flex-wrap gap-2 sm:col-span-2"><button type="submit" disabled={busy} className="flex items-center gap-2 rounded-xl bg-[#F5B800] px-4 py-2 text-sm font-black text-black disabled:opacity-40"><Plus className="h-4 w-4"/>{form.id ? "Salvar edição" : "Adicionar globalmente"}</button>{form.id && <button type="button" className={small} onClick={() => setForm(blank)}>Cancelar edição</button>}</div>
      </form>
      {query.isError && <p role="alert" className="text-xs text-rose-300">Catálogo indisponível. <button type="button" className="underline" onClick={() => void query.refetch()}>Tentar novamente</button></p>}
      {!query.isLoading && !query.isError && !items.length && <p className="text-xs text-slate-400">Nenhum link salvo.</p>}
      {groups.map(group => <details key={group} open className="rounded-xl border border-white/10 bg-white/[0.03]">
        <summary className="flex cursor-pointer items-center gap-2 p-3 text-xs font-bold text-[#F5B800]"><Folder className="h-4 w-4"/>{group}</summary>
        <div className="space-y-2 px-3 pb-3">{items.filter(x => x.group === group).map(item => <div key={item.id} className="flex flex-wrap items-center gap-2 rounded-lg border border-white/10 bg-black/20 p-2">
          <div className="min-w-0 flex-1"><p className="break-words text-sm font-bold text-white">{item.name} <span className="text-[10px] text-slate-400">{item.enabled ? "ATIVO" : "DESATIVADO"}</span></p><p className="break-all text-xs text-slate-400">{item.url}</p></div>
          <button type="button" className={small} onClick={() => void copy(item.url)}><Copy className="mr-1 inline h-3 w-3"/>Copiar</button>
          <button type="button" disabled={busy} className={small} onClick={() => setForm(item)}><Pencil className="mr-1 inline h-3 w-3"/>Editar</button>
          <button type="button" disabled={busy} className={small} onClick={() => void changeEnabled(item)}>{item.enabled ? "Desativar" : "Ativar"}</button>
          <button type="button" disabled={busy} className={small + " text-rose-300"} onClick={() => void deleteLink(item)}><Trash2 className="h-4 w-4" aria-label="Excluir"/></button>
        </div>)}</div>
      </details>)}
      <section className="space-y-2 rounded-xl border border-[#F5B800]/25 bg-[#F5B800]/5 p-3">
        <h4 className="flex items-center gap-2 text-sm font-bold text-white"><ShieldCheck className="h-4 w-4 text-[#F5B800]"/>Autorizar cadastro pela lateral</h4>
        <p className="text-xs text-slate-400">Selecione o Worker. O código vale por 15 minutos, somente para adicionar links globais. Cole-o na lateral do H2ADS; não é necessário reparear o Worker.</p>
        <div className="flex flex-wrap gap-2"><select aria-label="Worker autorizado" className={field+" sm:w-auto"} value={workerId} onChange={e => { setWorkerId(e.target.value); setGrant(null); authorize.reset(); }}><option value="">Selecione um Worker</option>{activeWorkers.map(w => <option key={w.id} value={w.id}>{w.name} · #{w.id}</option>)}</select>
          <button type="button" className={small} disabled={!activeWorkers.some(w=>String(w.id)===workerId)||authorize.isPending} onClick={async () => { try { setGrant(await authorize.mutateAsync({workerId:Number(workerId)})); toast.success("Autorização temporária emitida."); } catch { toast.error("Não foi possível autorizar o Worker."); } }}>Gerar código</button></div>
        {grant && <div className="flex flex-wrap items-center gap-2"><span className="text-xs text-slate-300">Expira às {new Date(grant.expiresAt).toLocaleTimeString("pt-BR")}</span><button type="button" className={small} onClick={() => { if (Date.now() >= grant.expiresAt) { setGrant(null); authorize.reset(); toast.error("Código expirado."); return; } void copy(grant.code, "Código copiado. Cole apenas na lateral do H2ADS."); }}>Copiar código</button></div>}
      </section>
    </section>
  </details>;
}
