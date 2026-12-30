import { useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { trpc } from "@/lib/trpc";
import { toast } from "sonner";
import {
  buildBlockingCatalog, blockingQuestionIndex, filterBlockingQuestions, filterBlockingRules,
  emptyBlockingFilters, parseBlockingOptions, selectableBlockingQuestion, blockingAnswerLabel,
  type BlockingRule as Rule, type BlockingQuestion, type BlockingFilters, type BlockingStatus, type CatalogProduct,
} from "@/lib/questionBlockingAdminView";

const SETTING_KEY = "question_blocking_manifest_rules_v1";
const field="min-h-11 w-full min-w-0 rounded-lg border border-slate-600 bg-slate-950 px-3 py-2 text-sm text-white placeholder:text-slate-400 disabled:opacity-50";
const button="min-h-10 rounded-lg border border-slate-700 bg-slate-900 px-3 py-2 text-sm font-semibold text-slate-100 hover:bg-slate-800 disabled:opacity-50";
const primary="min-h-11 rounded-lg bg-red-600 px-4 py-2 text-sm font-bold text-white hover:bg-red-500 disabled:opacity-50";

function parseRules(raw:unknown):Rule[]{
  if(typeof raw!=="string"||!raw.trim())return [];
  try{
    const parsed=JSON.parse(raw);
    if(!Array.isArray(parsed))return [];
    return parsed.filter(Boolean).map((rule:any)=>({
      ...rule,id:String(rule.id||`${rule.questionId}:${rule.answer}`),
      questionId:Number(rule.questionId),answer:String(rule.answer||""),
      title:String(rule.title||"Antes de continuar"),message:String(rule.message||"Esta resposta não permite continuar com o pedido."),
      buttonLabel:String(rule.buttonLabel||"Voltar e alterar resposta"),enabled:rule.enabled!==false,
    })).filter((rule)=>Number.isFinite(rule.questionId)&&rule.answer.trim());
  }catch{return [];}
}
function validRules(raw:unknown){
  if(raw===undefined||raw===null||raw==="")return true;
  if(typeof raw!=="string")return false;
  try{const parsed=JSON.parse(raw);return Array.isArray(parsed)&&parsed.length===parseRules(raw).length;}catch{return false;}
}
function Filters({value,onChange,products,placeholder}:{
  value:BlockingFilters;onChange:(next:BlockingFilters)=>void;products:CatalogProduct[];placeholder:string;
}){
  const product=products.find(p=>String(p.id)===value.productId);
  return <div className="space-y-2">
    <label className="block space-y-1 text-sm font-medium">Buscar
      <input aria-label={placeholder} className={field} value={value.search} placeholder={placeholder} onChange={e=>onChange({...value,search:e.target.value})}/>
    </label>
    <div className="grid gap-2 sm:grid-cols-2">
      <label className="block min-w-0 space-y-1 text-xs text-slate-300">Produto
        <select aria-label="Filtrar produto" className={field} value={value.productId} onChange={e=>onChange({...value,productId:e.target.value,optionId:""})}>
          <option value="">Todos os produtos</option>{products.map(p=><option key={p.id} value={p.id}>{p.name}</option>)}
        </select>
      </label>
      <label className="block min-w-0 space-y-1 text-xs text-slate-300">Serviço
        <select aria-label="Filtrar serviço" className={field} value={value.optionId} disabled={!product} onChange={e=>onChange({...value,optionId:e.target.value})}>
          <option value="">Todos os serviços</option>{(product?.options||[]).map(o=><option key={o.id} value={o.id}>{o.label}</option>)}
        </select>
      </label>
    </div>
    {(value.search||value.productId||value.optionId)&&<button type="button" className="text-xs font-semibold text-cyan-300 underline" onClick={()=>onChange({...emptyBlockingFilters})}>Limpar filtros</button>}
  </div>;
}
export default function QuestionBlockingRulesManager(){
  const isAdminProducts=typeof window!=="undefined"&&window.location.pathname.toLowerCase()==="/admin/products";
  const [open,setOpen]=useState(false);
  const [tab,setTab]=useState<"rules"|"form">("rules");
  const productsQuery=trpc.products.list.useQuery(undefined,{enabled:isAdminProducts,staleTime:0,refetchOnWindowFocus:true,refetchOnReconnect:true});
  const {data:products=[],refetch:refetchProducts}=productsQuery;
  const settingsQuery=trpc.settings.getAll.useQuery(undefined,{enabled:isAdminProducts});
  const {data:settings}=settingsQuery;
  const utils=trpc.useUtils();
  const saveMutation=trpc.settings.update.useMutation();
  const raw=(settings as Record<string,string>|undefined)?.[SETTING_KEY];
  const rules=useMemo(()=>parseRules(raw),[raw]);
  const catalogProducts=products as CatalogProduct[];
  const [ruleFilters,setRuleFilters]=useState<BlockingFilters>({...emptyBlockingFilters});
  const [questionFilters,setQuestionFilters]=useState<BlockingFilters>({...emptyBlockingFilters});
  const [status,setStatus]=useState<BlockingStatus>("all");
  const [ruleLimit,setRuleLimit]=useState(25);
  const [questionLimit,setQuestionLimit]=useState(25);
  const [questionId,setQuestionId]=useState<number|null>(null);
  const [answer,setAnswer]=useState("");
  const [title,setTitle]=useState("Antes de continuar");
  const [message,setMessage]=useState("");
  const [buttonLabel,setButtonLabel]=useState("Voltar e alterar resposta");
  const [editingRule,setEditingRule]=useState<Rule|null>(null);
  const [legacy,setLegacy]=useState<BlockingQuestion[]>([]);
  const [lookupBusy,setLookupBusy]=useState(false);
  const [lookupNote,setLookupNote]=useState("");
  const [writing,setWriting]=useState(false);
  const writingRef=useRef(false);
  const busy=writing||saveMutation.isPending;
  const catalog=useMemo(()=>buildBlockingCatalog(catalogProducts),[products]);
  const index=useMemo(()=>blockingQuestionIndex(catalog,legacy),[catalog,legacy]);
  const catalogIndex=useMemo(()=>blockingQuestionIndex(catalog),[catalog]);
  const catalogReady=productsQuery.isSuccess&&!productsQuery.isError;
  const ready=settingsQuery.isSuccess&&!settingsQuery.isError&&validRules(raw);
  const selectedQuestion=questionId===null?null:catalogIndex.get(questionId)||null;
  const selectedOptions=parseBlockingOptions(selectedQuestion?.options||null);
  const choiceValid=!!selectedQuestion&&selectableBlockingQuestion(selectedQuestion)&&blockingAnswerLabel(selectedQuestion,answer)===answer;
  const existingForAnswer=selectedQuestion&&choiceValid&&!editingRule?rules.filter(rule=>rule.questionId===questionId&&blockingAnswerLabel(selectedQuestion,rule.answer)===answer):[];
  const visibleQuestions=filterBlockingQuestions(catalog.filter(q=>catalogIndex.get(q.id)===q),questionFilters);
  const ruleRows=filterBlockingRules(rules,index,ruleFilters,status);
  const activeCount=rules.filter(r=>r.enabled).length;
  const missingCount=rules.filter(r=>!index.has(r.questionId)).length;
  const groups=new Map<string,{label:string;rows:typeof ruleRows}>();
  for(const item of ruleRows.slice(0,ruleLimit)){
    const q=item.question;
    const key=q?`${q.productId}:${q.optionId}`:"missing";
    const group=groups.get(key)||{label:q?`${q.productName} / ${q.optionName}`:"Referências não identificadas",rows:[]};
    group.rows.push(item);groups.set(key,group);
  }
  // Retain the original live refresh while the panel is open.
  useEffect(()=>{
    if(!open||!isAdminProducts)return;
    void refetchProducts();
    const timer=window.setInterval(()=>{void refetchProducts();},1000);
    return ()=>window.clearInterval(timer);
  },[open,isAdminProducts,refetchProducts]);
  const resetForm=()=>{
    setEditingRule(null);setQuestionId(null);setAnswer("");setTitle("Antes de continuar");setMessage("");setButtonLabel("Voltar e alterar resposta");
    setQuestionFilters({...emptyBlockingFilters});setQuestionLimit(25);
  };
  const goNew=()=>{resetForm();setTab("form");};
  const changeQuestion=()=>{
    if(message.trim()&&!window.confirm("Trocar a pergunta e limpar a mensagem em edição?"))return;
    setQuestionId(null);setAnswer("");setTitle("Antes de continuar");setMessage("");setButtonLabel("Voltar e alterar resposta");
  };
  const beginEdit=(rule:Rule)=>{
    resetForm();setEditingRule(rule);setQuestionId(rule.questionId);const q=catalogIndex.get(rule.questionId);setAnswer(q?blockingAnswerLabel(q,rule.answer)||rule.answer:rule.answer);
    setTitle(rule.title);setMessage(rule.message);setButtonLabel(rule.buttonLabel);setTab("form");
  };
  // Existing admin read API, used only on demand for references absent from
  // the options catalog. Never infer identity by similar text.
  const lookupMissing=async()=>{
    if(lookupBusy||!catalogReady)return;
    setLookupBusy(true);setLookupNote("");
    try{
      const missing=new Set(rules.filter(rule=>!catalogIndex.has(rule.questionId)).map(rule=>rule.questionId));
      const found:BlockingQuestion[]=[];let failures=0;
      for(let i=0;i<catalogProducts.length&&missing.size;i+=4){
        await Promise.all(catalogProducts.slice(i,i+4).map(async product=>{
          try{
            const rows=await utils.productQuestions.list.fetch({productId:product.id});
            for(const q of rows){
              if(!missing.has(Number(q.id)))continue;
              const option=product.options?.find(o=>o.id===q.optionId);
              found.push({...q,productId:product.id,productName:product.name,optionId:q.optionId??null,optionName:option?.label||"Cadastro geral do produto",legacy:true});
            }
          }catch{failures++;}
        }));
      }
      // Retain exact IDs only; ambiguous duplicates stay unresolved.
      const counts=new Map<number,number>();for(const q of found)counts.set(q.id,(counts.get(q.id)||0)+1);
      const exact=found.filter(q=>counts.get(q.id)===1);
      setLegacy(exact);
      setLookupNote(`Consulta concluída: ${exact.length} pergunta(s) localizada(s) no cadastro geral.${failures?" Parte da consulta falhou; as demais referências continuam sem identificação.":""}`);
    }finally{setLookupBusy(false);}
  };
  // Do not write on open, search, filtering or lookup. Check the setting
  // again immediately before an explicit mutation to avoid a stale overwrite.
  const persist=async(nextRules:Rule[])=>{
    if(writingRef.current||!ready)return false;
    writingRef.current=true;setWriting(true);
    try{
      const latest=await settingsQuery.refetch();
      if(!latest.isSuccess)throw new Error("Não foi possível conferir as regras. Tente novamente.");
      const current=(latest.data as Record<string,string>|undefined)?.[SETTING_KEY];
      if(!validRules(current)||current!==raw)throw new Error("As regras mudaram. Confira a lista atualizada antes de salvar.");
      const result=await saveMutation.mutateAsync({settings:{[SETTING_KEY]:JSON.stringify(nextRules)}});
      if(!result.success)throw new Error("Gravação não confirmada.");
      await utils.settings.getAll.invalidate();
      toast.success("Regras de bloqueio salvas!");return true;
    }catch(error:any){toast.error(error?.message||"Erro ao salvar regras");return false;}
    finally{writingRef.current=false;setWriting(false);}
  };
  const addRule=async()=>{
    if(!catalogReady||!questionId||!choiceValid){toast.error("Escolha uma pergunta e uma resposta válidas.");return;}
    if(existingForAnswer.length){toast.error("Já existe regra para esta resposta. Edite a regra cadastrada.");return;}
    if(!message.trim()){toast.error("Escreva a mensagem que o cliente deve receber.");return;}
    const key=editingRule?.id||`${questionId}:${answer.trim().toLocaleUpperCase("pt-BR")}`;
    const previous=rules.find(rule=>rule.id===key);
    if(editingRule&&(!previous||JSON.stringify(previous)!==JSON.stringify(editingRule))){
      toast.error("Esta regra foi alterada. Volte à lista e abra novamente.");
      return;
    }
    const next:Rule={...previous,id:key,questionId,answer:editingRule?editingRule.answer:answer.trim(),title:title.trim()||"Antes de continuar",message:message.trim(),buttonLabel:buttonLabel.trim()||"Voltar e alterar resposta",enabled:editingRule?editingRule.enabled:true};
    const nextRules=editingRule?rules.map(rule=>rule.id===key?next:rule):[...rules.filter(rule=>rule.id!==key),next];
    if(await persist(nextRules)){resetForm();setTab("rules");}
  };
  if(!isAdminProducts)return null;
  return <>
    <button type="button" onClick={()=>{setTab("rules");setLegacy([]);setLookupNote("");setOpen(true);void settingsQuery.refetch();}} className="fixed bottom-5 right-5 z-[80] rounded-full border border-red-400/40 bg-red-950/95 px-4 py-3 text-xs font-black text-red-200 shadow-2xl hover:bg-red-900">
      🚫 Regras de bloqueio {activeCount>0?`(${activeCount})`:""}
    </button>
    {open&&createPortal(
      <div className="fixed inset-0 z-[120] flex items-center justify-center bg-black/80 p-2 sm:p-4 backdrop-blur-sm" onMouseDown={e=>{if(e.target===e.currentTarget&&!busy&&!lookupBusy)setOpen(false);}}>
        <div role="dialog" aria-modal="true" aria-labelledby="blocking-title" data-testid="blocking-manager" className="flex max-h-[94dvh] w-full max-w-3xl min-w-0 flex-col overflow-hidden rounded-2xl border border-red-500/35 bg-[#080b14] text-white shadow-2xl">
          <header className="shrink-0 space-y-3 border-b border-slate-800 p-3 sm:p-5">
            <div className="flex min-w-0 items-start justify-between gap-2">
              <div className="min-w-0"><h2 id="blocking-title" className="text-lg font-bold text-red-300">Regras de bloqueio</h2><p className="mt-1 text-sm text-slate-400">Escolha quais respostas impedem o cliente de avançar.</p></div>
              <button type="button" disabled={busy||lookupBusy} onClick={()=>setOpen(false)} className={button}>Fechar</button>
            </div>
            <div className="flex flex-wrap gap-2 text-xs"><span className="rounded-lg bg-slate-800 px-2 py-1">{rules.length} cadastradas</span><span className="rounded-lg bg-emerald-950 px-2 py-1 text-emerald-300">{activeCount} ativas</span><span className="rounded-lg bg-slate-800 px-2 py-1">{rules.length-activeCount} inativas</span></div>
            <nav aria-label="Áreas de bloqueio" className="grid grid-cols-2 gap-2">
              <button type="button" disabled={busy} aria-pressed={tab==="rules"} className={button+(tab==="rules"?" border-red-400 bg-red-950":"")} onClick={()=>setTab("rules")}>Regras cadastradas</button>
              <button type="button" disabled={busy} aria-pressed={tab==="form"} className={tab==="form"?primary:button} onClick={goNew}>+ Nova regra</button>
            </nav>
          </header>
          <div className="min-h-0 flex-1 overflow-y-auto p-3 sm:p-5 space-y-4">
            {!catalogReady&&<div role="status" className="rounded-lg border border-amber-500/30 p-3 text-sm text-amber-200">{productsQuery.isError?"Não foi possível consultar o catálogo. Os nomes podem estar indisponíveis.":"Carregando perguntas do catálogo…"}{productsQuery.isError&&<button className={button+" mt-2 block"} onClick={()=>void refetchProducts()}>Tentar novamente</button>}</div>}
            {!ready&&<p role="status" className="rounded-lg border border-amber-500/30 p-3 text-sm text-amber-200">{settingsQuery.isError?"Não foi possível carregar as regras.":!validRules(raw)?"As regras salvas precisam de revisão. Nenhuma gravação será permitida.":"Carregando regras…"} <button type="button" className="underline" onClick={()=>void settingsQuery.refetch()}>Atualizar</button></p>}
            {tab==="rules"?<>
              <Filters value={ruleFilters} onChange={v=>{setRuleFilters(v);setRuleLimit(25);}} products={catalogProducts} placeholder="Buscar pergunta, resposta, mensagem ou código"/>
              <label className="block space-y-1 text-xs text-slate-300">Situação
                <select aria-label="Filtrar situação das regras" className={field} value={status} onChange={e=>{setStatus(e.target.value as BlockingStatus);setRuleLimit(25);}}>
                  <option value="all">Todas as regras</option><option value="active">Ativas</option><option value="inactive">Inativas</option><option value="missing">Sem pergunta identificada</option>
                </select>
              </label>
              {catalogReady&&missingCount>0&&<div className="space-y-2 rounded-xl border border-amber-500/30 bg-amber-950/20 p-3">
                <p className="text-sm font-semibold text-amber-200">{missingCount} regra(s) sem pergunta identificada</p>
                <p className="text-xs text-slate-300">O código não aparece no catálogo atual. Pode ser uma referência antiga ou de uma pergunta removida. Nenhuma regra foi alterada.</p>
                <button type="button" disabled={lookupBusy||busy} onClick={()=>void lookupMissing()} className={button}>{lookupBusy?"Consultando…":"Localizar referências antigas"}</button>
              </div>}
              {lookupNote&&<p role="status" className="text-xs text-slate-300">{lookupNote}</p>}
              <p role="status" className="text-xs text-slate-400">{ruleRows.length} de {rules.length} regras encontradas</p>
              {ruleRows.length===0&&ready&&<p className="rounded-xl border border-slate-800 p-4 text-sm text-slate-300">{rules.length?"Nenhuma regra corresponde aos filtros.":"Nenhuma regra cadastrada."}</p>}
              {Array.from(groups.entries()).map(([key,group])=><section key={key} className="space-y-2" aria-label={group.label}>
                <h3 className="break-words text-sm font-bold text-slate-300">{group.label}</h3>
                {group.rows.map(({rule,question:q},i)=>{
                  const available=!!q&&selectableBlockingQuestion(q)&&blockingAnswerLabel(q,rule.answer)!==undefined;
                  return <article key={rule.id+":"+i} data-testid="blocking-rule" className="min-w-0 space-y-3 rounded-xl border border-slate-800 bg-slate-900/60 p-3">
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <h4 className="min-w-0 flex-1 break-words text-sm font-semibold">{q?.question||(!catalogReady?"Nome ainda indisponível":"Pergunta não localizada")}</h4>
                      <span className={"rounded-lg px-2 py-1 text-xs font-semibold "+(rule.enabled?"bg-emerald-950 text-emerald-300":"bg-slate-800 text-slate-300")}>{rule.enabled?"Ativa":"Inativa"}</span>
                    </div>
                    <p className="break-words text-sm text-red-300">Bloqueia se responder: <strong>{rule.answer}</strong></p>
                    {!q&&<p className="text-xs text-amber-200">Referência #{rule.questionId}. Não foi associada a outra pergunta.</p>}
                    {q?.legacy&&<p className="text-xs text-amber-200">Localizada no cadastro geral. Confirme o serviço antes de alterar vínculos.</p>}
                    {q&&!q.legacy&&!available&&<p className="text-xs text-amber-200">A resposta ou o tipo de pergunta mudou. Revise o vínculo antes de editar.</p>}
                    <p className="break-words whitespace-pre-wrap text-sm leading-relaxed text-slate-300">{rule.message}</p>
                    <details className="text-xs text-slate-400"><summary className="cursor-pointer text-slate-300">Detalhes da regra</summary><p className="mt-2 break-words">Código: #{rule.questionId}</p><p className="mt-1 break-words">Título: {rule.title}</p><p className="mt-1 break-words">Botão: {rule.buttonLabel}</p></details>
                    <div className="flex flex-wrap gap-2">
                      <button type="button" disabled={busy||!ready||!catalogReady||!available} className={button} onClick={()=>beginEdit(rule)}>Editar mensagem</button>
                      <button type="button" disabled={busy||!ready} className={button} onClick={()=>void persist(rules.map(item=>item.id===rule.id?{...item,enabled:!item.enabled}:item))}>{rule.enabled?"Desativar":"Ativar"}</button>
                      <button type="button" disabled={busy||!ready} className={button+" text-red-300"} onClick={()=>{if(window.confirm("Excluir esta regra de bloqueio?"))void persist(rules.filter(item=>item.id!==rule.id));}}>Excluir</button>
                    </div>
                  </article>;
                })}
              </section>)}
              {ruleRows.length>ruleLimit&&<button type="button" className={button+" w-full"} onClick={()=>setRuleLimit(n=>n+25)}>Mostrar mais regras</button>}
            </>:<div className="space-y-4">
              <h3 className="font-bold">{editingRule?"Editar mensagem da regra":selectedQuestion?"Pergunta escolhida":"1. Escolha a pergunta"}</h3>
              {!editingRule&&!selectedQuestion&&<>
                <Filters value={questionFilters} onChange={v=>{setQuestionFilters(v);setQuestionLimit(25);}} products={catalogProducts} placeholder="Buscar pergunta ou código"/>
                <p role="status" className="text-xs text-slate-400">{visibleQuestions.length} perguntas disponíveis</p>
                <div aria-label="Perguntas disponíveis" className="space-y-2">
                  {visibleQuestions.slice(0,questionLimit).map(q=><button key={q.id} type="button" aria-pressed={q.id===questionId} disabled={busy||!catalogReady} onClick={()=>{setQuestionId(q.id);setAnswer("");}} className={button+" w-full text-left "+(q.id===questionId?"border-red-400 bg-red-950/40":"")}>
                    <span className="block break-words text-xs text-slate-400">{q.productName} / {q.optionName}</span>
                    <span className="mt-1 block break-words">{q.question}</span>
                  </button>)}
                </div>
                {visibleQuestions.length>questionLimit&&<button type="button" className={button+" w-full"} onClick={()=>setQuestionLimit(n=>n+25)}>Mostrar mais perguntas</button>}
                {!visibleQuestions.length&&catalogReady&&<p className="text-sm text-slate-400">Nenhuma pergunta de seleção corresponde aos filtros.</p>}
              </>}
              {selectedQuestion&&<section data-testid="blocking-selected" className="space-y-3 rounded-xl border border-red-500/30 bg-red-950/15 p-3 sm:p-4">
                <div className="flex flex-wrap items-center justify-between gap-2"><p className="break-words text-xs text-slate-400">{selectedQuestion.productName} / {selectedQuestion.optionName}</p>{!editingRule&&<button type="button" disabled={busy} className={button} onClick={changeQuestion}>Trocar pergunta</button>}</div>
                <h3 className="break-words font-semibold">{selectedQuestion.question}</h3>
                <label className="block space-y-1 text-sm">2. Qual resposta impede continuar?
                  <select aria-label="Resposta que bloqueia" className={field} disabled={busy||!!editingRule} value={answer} onChange={e=>setAnswer(e.target.value)}>
                    <option value="">Selecione a resposta</option>{selectedOptions.map((opt,i)=><option key={i} value={opt.label}>{opt.label}{opt.blocking?" · já marcada como bloqueante":""}</option>)}
                  </select>
                </label>
                {existingForAnswer.length>0&&<div className="space-y-2 rounded-lg border border-amber-500/30 p-3 text-sm text-amber-200">
                  {existingForAnswer.length===1?<><p>Esta resposta já tem uma regra cadastrada.</p><button type="button" className={button} onClick={()=>beginEdit(existingForAnswer[0])}>Editar regra existente</button></>:<p>Há mais de uma regra para esta resposta. Revise as regras cadastradas antes de criar outra.</p>}
                </div>}
                {choiceValid&&!existingForAnswer.length&&<>
                  <h3 className="font-bold">3. O que o cliente verá?</h3>
                  <label className="block space-y-1 text-sm">Título<input aria-label="Título da mensagem de bloqueio" className={field} value={title} disabled={busy} onChange={e=>setTitle(e.target.value)}/></label>
                  <label className="block space-y-1 text-sm">Explicação para o cliente<textarea aria-label="Explicação para o cliente" className={field} value={message} disabled={busy} onChange={e=>setMessage(e.target.value)} rows={4} placeholder="Explique por que não é possível continuar com esta resposta."/></label>
                  <label className="block space-y-1 text-sm">Texto do botão de retorno<input aria-label="Texto do botão de retorno" className={field} value={buttonLabel} disabled={busy} onChange={e=>setButtonLabel(e.target.value)}/></label>
                  <details className="rounded-lg border border-slate-700 p-3"><summary className="cursor-pointer text-sm font-semibold">Prévia da mensagem</summary><div className="mt-3 space-y-2 rounded-lg bg-slate-950 p-3"><p className="break-words font-bold text-red-300">{title||"Antes de continuar"}</p><p className="break-words whitespace-pre-wrap text-sm text-slate-300">{message||"Sua explicação aparecerá aqui."}</p><p className="break-words rounded-lg bg-slate-800 p-2 text-center text-sm">{buttonLabel||"Voltar e alterar resposta"}</p></div></details>
                  <button type="button" disabled={busy||!ready||!catalogReady||!message.trim()} onClick={()=>void addRule()} className={primary+" w-full"}>{busy?"Salvando…":editingRule?"Salvar alterações":"Salvar regra de bloqueio"}</button>
                </>}
              </section>}
              {questionId!==null&&!selectedQuestion&&<p role="alert" className="text-sm text-amber-200">A pergunta selecionada não está disponível no catálogo. Escolha outra antes de salvar.</p>}
              <button type="button" disabled={busy} className={button+" w-full"} onClick={()=>{resetForm();setTab("rules");}}>Voltar às regras cadastradas</button>
            </div>}
          </div>
        </div>
      </div>,document.body)}
  </>;
}
