import {useEffect,useRef,useState} from "react";
import {pickAutomaticCoupon,type AutomaticCoupon} from "@shared/automaticCouponPolicy";
import {giftDiscount} from "./AssignedCouponsPanel";
import {trpc} from "@/lib/trpc";
import {resolveValidraQuestionFlow,type ValidraItemRequirements} from "@shared/validraCartForms";
import {buildValidraCartForms,makeValidraCartDrafts,isValidraCartAttemptId,validraAttemptStorageKey,type ValidraCartDraft,type ValidraCartSelection} from "@shared/validraCartCheckoutFlow";

type Summary={amountCents:number;items:{service:string;nameOption:string;amountCents:number}[];clientName:string;phone:string};
type Quote={amountCents:number;subtotalCents:number;couponCents:number;resellerCents:number;items:{service:string;option:string;amountCents:number}[];requirements:ValidraItemRequirements[]};
type Payment={externalId:string;status:string;amount:string;pixCopyPaste:string|null;qrCodePngBase64:string|null;expiresAt:string|null};
type Props={cpToken:string;phone:string;items:ValidraCartSelection[];initialCoupon?:string;automaticCoupons?:readonly AutomaticCoupon[];couponsReady?:boolean;couponsFailed?:boolean;retryCoupons?:()=>void;allowNew:boolean;onClose:()=>void;onComplete:(summary:Summary,orders:number[])=>void};
const money=(cents:number)=>new Intl.NumberFormat("pt-BR",{style:"currency",currency:"BRL"}).format(cents/100);
const errorText=(e:unknown)=>e instanceof Error?e.message:"Não foi possível concluir a operação.";
const btn="rounded-lg bg-blue-600 px-4 py-2 font-bold text-white disabled:opacity-50";
const field="w-full rounded border border-slate-500 bg-slate-800 px-3 py-2 text-white";
export function readPendingValidraCart(phone:string):string|null{
  if(!phone.replace(/\D/g,""))return null;
  try{const id=localStorage.getItem(validraAttemptStorageKey(phone));return isValidraCartAttemptId(id)?id:null;}catch{return null;}
}
async function asBase64(file:Blob):Promise<string>{
  return new Promise((resolve,reject)=>{
    const reader=new FileReader();
    reader.onerror=()=>reject(new Error("Não foi possível ler o arquivo."));
    reader.onload=()=>{const value=String(reader.result||"").split(",")[1];value?resolve(value):reject(new Error("Arquivo vazio."));};
    reader.readAsDataURL(file);
  });
}
/** Convert browser audio to the exact mono PCM format accepted by the server.
 * No external service receives the recording. */
async function audioAsWav(blob:Blob,min:number,max:number):Promise<Blob>{
  if(!blob.size||blob.size>15*1024*1024)throw new Error("Áudio vazio ou maior que 15 MB.");
  const ctx=new AudioContext();
  try{
    const decoded=await ctx.decodeAudioData(await blob.arrayBuffer());
    if(decoded.duration<min||decoded.duration>max)throw new Error("O áudio deve ter entre "+min+" e "+max+" segundos.");
    const frames=Math.round(decoded.duration*16000);
    const offline=new OfflineAudioContext(1,frames,16000);
    const source=offline.createBufferSource();source.buffer=decoded;source.connect(offline.destination);source.start();
    const rendered=await offline.startRendering(),samples=rendered.getChannelData(0);
    const buf=new ArrayBuffer(44+samples.length*2),view=new DataView(buf);
    const str=(offset:number,text:string)=>{for(let i=0;i<text.length;i++)view.setUint8(offset+i,text.charCodeAt(i));};
    str(0,"RIFF");view.setUint32(4,buf.byteLength-8,true);str(8,"WAVE");str(12,"fmt ");
    view.setUint32(16,16,true);view.setUint16(20,1,true);view.setUint16(22,1,true);view.setUint32(24,16000,true);
    view.setUint32(28,32000,true);view.setUint16(32,2,true);view.setUint16(34,16,true);str(36,"data");view.setUint32(40,samples.length*2,true);
    for(let i=0;i<samples.length;i++){const x=Math.max(-1,Math.min(1,samples[i]));view.setInt16(44+i*2,x<0?x*32768:x*32767,true);}
    return new Blob([buf],{type:"audio/wav"});
  }finally{await ctx.close();}
}
function CartAudio({disabled,min,max,allowFileUpload,allowRerecord,attached,onUpload}:{disabled:boolean;min:number;max:number;allowFileUpload:boolean;allowRerecord:boolean;attached:boolean;onUpload:(blob:Blob,source:"recording"|"file")=>Promise<void>}){
  const recorder=useRef<MediaRecorder|null>(null),stream=useRef<MediaStream|null>(null),timer=useRef<ReturnType<typeof setTimeout>|null>(null),alive=useRef(true);
  const [recording,setRecording]=useState(false),[starting,setStarting]=useState(false),[error,setError]=useState("");
  const [sample,setSample]=useState<{blob:Blob;source:"recording"|"file"}|null>(null);
  const [preview,setPreview]=useState("");
  const stop=()=>{if(recorder.current?.state==="recording")recorder.current.stop();};
  useEffect(()=>{alive.current=true;return()=>{alive.current=false;if(timer.current)clearTimeout(timer.current);if(recorder.current){recorder.current.onstop=null;stop();}stream.current?.getTracks().forEach(t=>t.stop());};},[]);
  useEffect(()=>{if(!sample){setPreview("");return;}const url=URL.createObjectURL(sample.blob);setPreview(url);return()=>URL.revokeObjectURL(url);},[sample]);
  const locked=disabled||starting||(attached&&!allowRerecord);
  async function start(){
    if(locked||recording)return;
    setError("");setStarting(true);
    try{
      if(!navigator.mediaDevices?.getUserMedia||typeof MediaRecorder==="undefined")throw new Error("Gravação indisponível neste navegador.");
      const s=await navigator.mediaDevices.getUserMedia({audio:true});
      if(!alive.current){s.getTracks().forEach(t=>t.stop());return;}
      stream.current=s;
      const rec=new MediaRecorder(s);recorder.current=rec;const parts:Blob[]=[];
      rec.ondataavailable=e=>{if(e.data.size)parts.push(e.data);};
      rec.onstop=()=>{if(timer.current)clearTimeout(timer.current);s.getTracks().forEach(t=>t.stop());if(alive.current){setRecording(false);setSample({blob:new Blob(parts,{type:rec.mimeType}),source:"recording"});}};
      rec.start();setRecording(true);setSample(null);timer.current=setTimeout(stop,max*1000);
    }catch(e){stream.current?.getTracks().forEach(t=>t.stop());setError(errorText(e));}finally{if(alive.current)setStarting(false);}
  }
  return <div className="space-y-2">
    <p className="text-xs text-slate-300">Duração: {min} a {max} segundos. {attached?"Áudio anexado.":""}</p>
    <button type="button" className={btn} disabled={recording?false:locked} onClick={recording?stop:()=>void start()}>{recording?"Parar gravação":starting?"Abrindo microfone":"Gravar áudio"}</button>
    {allowFileUpload&&<input aria-label="Selecionar áudio" type="file" accept="audio/*" disabled={locked||recording} onChange={e=>{const file=e.target.files?.[0];if(file)setSample({blob:file,source:"file"});e.target.value="";}}/>}
    {sample&&<><audio controls src={preview} className="w-full"/><button type="button" className={btn} disabled={locked||recording} onClick={()=>void onUpload(sample.blob,sample.source).then(()=>setSample(null)).catch(e=>setError(errorText(e)))}>Anexar áudio</button></>}
    {error&&<p role="alert" className="text-red-300">{error}</p>}
  </div>;
}
export default function ValidraCartCheckout({cpToken,phone,items,initialCoupon="",automaticCoupons=[],couponsReady=true,couponsFailed=false,retryCoupons,allowNew,onClose,onComplete}:Props){
  const prepare=trpc.pix.validraCartPrepare.useMutation({retry:false});
  const submit=trpc.pix.validraCartSubmit.useMutation({retry:false});
  const uploadDoc=trpc.pix.validraCartUploadDocument.useMutation({retry:false});
  const uploadAudio=trpc.pix.validraCartUploadAudio.useMutation({retry:false});
  const [attempt,setAttempt]=useState(()=>readPendingValidraCart(phone)||"");
  const [flowId,setFlowId]=useState(()=>crypto.randomUUID());
  const [coupon,setCoupon]=useState(initialCoupon);
  const [quote,setQuote]=useState<Quote|null>(null),[drafts,setDrafts]=useState<ValidraCartDraft[]>([]);
  const [quotedCoupon,setQuotedCoupon]=useState("");
  const gift=pickAutomaticCoupon(automaticCoupons,items);
  const effectiveCoupon=gift?.code||coupon.trim();
  const [payment,setPayment]=useState<Payment|null>(null);
  const [busy,setBusy]=useState(false),[error,setError]=useState(""),[notStarted,setNotStarted]=useState(false);
  const [completed,setCompleted]=useState<{summary:Summary;orders:number[]}|null>(null);
  const lock=useRef(false);
  const identity={cpToken,phone};
  const key=validraAttemptStorageKey(phone);
  const working=busy||prepare.isPending||submit.isPending||uploadDoc.isPending||uploadAudio.isPending;
  async function run(work:()=>Promise<void>){
    if(lock.current)return;lock.current=true;setBusy(true);setError("");
    try{await work();}catch(e){setError(errorText(e));}finally{lock.current=false;setBusy(false);}
  }
  function updateDraft(index:number,fn:(draft:ValidraCartDraft)=>ValidraCartDraft){
    setDrafts(previous=>previous.map((draft,i)=>i===index?fn(draft):draft));
  }
  async function getQuote(){
    if(!allowNew||attempt||!items.length||!couponsReady)return;
    await run(async()=>{
      const existing=readPendingValidraCart(phone);
      if(existing){setAttempt(existing);throw new Error("Há uma tentativa anterior. Consulte antes de gerar outro Pix.");}
      const result=await prepare.mutateAsync({...identity,items,...(effectiveCoupon?{couponCode:effectiveCoupon}: {})});
      if(result.requirements.length!==items.length||result.requirements.some((s,i)=>s.productId!==items[i].productId||s.optionId!==items[i].optionId))
        throw new Error("O catálogo mudou. Volte ao carrinho.");
      setQuotedCoupon(effectiveCoupon);setQuote(result);setDrafts(makeValidraCartDrafts(result.requirements));setFlowId(crypto.randomUUID());
    });
  }
  async function acceptResult(result:Awaited<ReturnType<typeof submit.mutateAsync>>){
    if(result.kind==="terminal"){
      const pending=readPendingValidraCart(phone);
      if(pending&&pending!==attempt&&pending!==flowId)throw new Error("Outra tentativa foi encontrada. Consulte antes de pagar.");
      if(pending)localStorage.removeItem(key);
      setAttempt("");setPayment(null);setNotStarted(false);setQuote(null);setDrafts([]);setCoupon("");setFlowId(crypto.randomUUID());
      setError("Pix expirado ou cancelado sem pagamento confirmado. Consulte o valor para iniciar uma nova compra.");
      return;
    }
    if(result.kind==="not_started"){setNotStarted(true);setPayment(null);return;}
    setNotStarted(false);
    if(result.kind==="payment"){setPayment(result.payment);return;}
    setPayment(null);
    if(!result.orders.length||result.orders.length!==result.summary.items.length)throw new Error("Não foi possível confirmar todos os pedidos. Consulte novamente.");
    setCompleted({summary:result.summary,orders:result.orders.map(o=>Number(o.order_number))});
  }
  async function resume(id=attempt){
    if(!id)return;
    await run(async()=>{await acceptResult(await submit.mutateAsync({...identity,action:"resume",externalId:id}));});
  }
  useEffect(()=>{if(attempt&&!payment&&!completed&&!notStarted&&!error&&!working)void resume(attempt);},[attempt]);
  useEffect(()=>{
    if(!attempt||!payment||completed||working||error)return;
    const timer=window.setTimeout(()=>void resume(),8000);
    return()=>window.clearTimeout(timer);
  },[attempt,payment,completed,working,error]);
  useEffect(()=>{
    const sync=(event:StorageEvent)=>{if(event.key===key&&isValidraCartAttemptId(event.newValue)&&event.newValue!==attempt){setAttempt(event.newValue);setPayment(null);setNotStarted(false);setQuote(null);setDrafts([]);setError("Outra aba iniciou uma tentativa. Consulte o pagamento existente.");}};
    window.addEventListener("storage",sync);return()=>window.removeEventListener("storage",sync);
  },[key,attempt]);
  async function startPayment(){
    if(!allowNew||!quote||attempt)return;
    await run(async()=>{
      const forms=buildValidraCartForms(quote.requirements,drafts,flowId);
      const existing=readPendingValidraCart(phone);
      if(existing){setAttempt(existing);throw new Error("Já existe uma tentativa pendente. Consulte antes de pagar.");}
      // Persist the attempt before any network request. Never silently fall back
      // to a fresh charge after a timeout or a reload.
      const id=flowId;localStorage.setItem(key,id);
      if(readPendingValidraCart(phone)!==id)throw new Error("Não foi possível salvar a tentativa neste navegador.");
      setAttempt(id);
      await acceptResult(await submit.mutateAsync({...identity,action:"start",externalId:id,items,
        ...(quotedCoupon?{couponCode:quotedCoupon}:{}),forms,expectedAmountCents:quote.amountCents}));
    });
  }
  async function addDocument(index:number,fieldId:string,file:File){
    if(attempt||!allowNew)return;
    await run(async()=>{
      if(file.size>15*1024*1024||!file.size)throw new Error("Selecione um documento de até 15 MB.");
      const result=await uploadDoc.mutateAsync({...identity,item:items[index],externalId:flowId,itemIndex:index,fieldId,data:await asBase64(file)});
      updateDraft(index,d=>({...d,documents:{...d.documents,[fieldId]:result.fileKey}}));
    });
  }
  async function addAudio(index:number,q:ValidraItemRequirements["questions"][number],blob:Blob,source:"recording"|"file"){
    if(attempt||!allowNew||!q.audio)return;
    const settings=q.audio;
    await run(async()=>{
      const wav=await audioAsWav(blob,settings.min,settings.max);
      const result=await uploadAudio.mutateAsync({...identity,item:items[index],flowId,itemIndex:index,questionId:q.id,source,data:await asBase64(wav)});
      updateDraft(index,d=>({...d,answers:{...d.answers,[q.id]:result.fileKey}}));
    });
  }
  function finish(){
    if(!completed)return;
    // The server has already persisted every item. Do not make another charge.
    if(readPendingValidraCart(phone)===attempt)localStorage.removeItem(key);
    onComplete(completed.summary,completed.orders);
  }
  return <div role="dialog" aria-modal="true" aria-label="Checkout ValidraPay" className="fixed inset-0 z-[10000] overflow-y-auto bg-black/80 p-4 text-white">
    <div className="mx-auto my-4 max-w-xl space-y-4 rounded-2xl border border-blue-500/40 bg-slate-950 p-5">
      <h2 className="text-xl font-bold">Checkout Pix ValidraPay</h2>
      <p className="text-sm text-slate-300">Uma cobrança, um pedido para cada item. Nunca pague duas vezes.</p>
      {error&&<p role="alert" className="rounded bg-red-950 p-3 text-red-200">{error}</p>}
      {completed?<section className="space-y-3">
        <p role="status" className="font-bold text-green-300">Pagamento confirmado. Todos os pedidos foram registrados.</p>
        {completed.orders.map((number,i)=><p key={i}>Pedido #{number}: {completed.summary.items[i]?.service}</p>)}
        <p>Total pago: {money(completed.summary.amountCents)}</p><button className={btn} onClick={finish}>Ver confirmação dos pedidos</button>
      </section>:attempt?<section className="space-y-3">
        {payment?<><p className="font-bold">R$ {payment.amount.replace(".",",")}</p>
          {payment.status==="active"&&payment.qrCodePngBase64&&<img className="mx-auto max-w-56 rounded" alt="QR Code Pix" src={"data:image/png;base64,"+payment.qrCodePngBase64}/>}
          {payment.status==="active"&&payment.pixCopyPaste&&<button className={btn} onClick={()=>void navigator.clipboard.writeText(payment.pixCopyPaste!).catch(()=>setError("Não foi possível copiar o Pix."))}>Copiar Pix</button>}
          {payment.expiresAt&&<p className="text-sm text-amber-300">Pix válido até {new Date(payment.expiresAt).toLocaleTimeString("pt-BR")} (novas cobranças: 5 minutos).</p>}
          <p className="text-sm text-slate-300">A confirmação é consultada automaticamente. Não envie comprovante.</p>
        </>:<p className="text-sm text-amber-300">Tentativa salva. Consulte o servidor antes de pagar ou iniciar outra compra.</p>}
        {notStarted&&<p className="text-sm text-amber-300">O servidor ainda não encontrou esta tentativa. Não gere outro Pix; consulte novamente ou procure o suporte.</p>}
        <button type="button" className={btn} disabled={working} onClick={()=>void resume()}>Consultar pagamento</button>
      </section>:!allowNew?<p>Novas cobranças indisponíveis. Consulte uma tentativa existente ou fale com o suporte.</p>:<>
        {gift&&!quote?<p className="rounded border border-emerald-400/40 p-2 text-emerald-200 font-bold">🎁 Presente automático: {giftDiscount(gift)}</p>:<label className="block text-sm">Cupom (opcional)<input className={field} value={quote&&quotedCoupon&&quotedCoupon!==coupon.trim()?"PRESENTE AUTOMÁTICO":coupon} maxLength={100} disabled={working||!!quote} onChange={e=>setCoupon(e.target.value)}/></label>}
        {!couponsReady&&!quote&&<p className="text-amber-200 text-sm">{couponsFailed?"Não foi possível consultar seus presentes.":"Consultando presentes..."} {couponsFailed&&<button type="button" className="underline" onClick={retryCoupons}>Tentar novamente</button>}</p>}
        {!quote?<button className={btn} disabled={working||!items.length||!couponsReady} onClick={()=>void getQuote()}>Consultar valor e formulários</button>:<>
          <div className="rounded bg-blue-950/60 p-3 space-y-1">
            {quote.items.map((item,i)=><p key={i}>{i+1}. {item.service} — {item.option}: {money(item.amountCents)}</p>)}
            <p>Subtotal: {money(quote.subtotalCents)}</p><p>Cupom: -{money(quote.couponCents)}</p>
            {quote.resellerCents>0&&<p>Desconto: -{money(quote.resellerCents)}</p>}
            <p className="text-lg font-bold">Total oficial: {money(quote.amountCents)}</p>
          </div>
          {quote.requirements.map((spec,index)=>{
            const draft=drafts[index];if(!draft)return null;
            const flow=resolveValidraQuestionFlow(spec.questions,draft.answers);
            const change=(id:number,value:string)=>updateDraft(index,d=>({...d,answers:{...d.answers,[id]:value}}));
            return <fieldset key={flowId+":"+index} disabled={working} className="space-y-3 rounded border border-slate-600 p-3">
              <legend className="font-bold">Item {index+1}: {spec.service} — {spec.option}</legend>
              {flow.questions.map(q=><div key={q.id} className="space-y-1">
                <label className="block text-sm" htmlFor={"validra-"+index+"-"+q.id}>{q.question}{q.required?" *":""}</label>
                {q.fieldType==="audio"&&q.audio?<CartAudio disabled={working} min={q.audio.min} max={q.audio.max} allowFileUpload={q.audio.allowFileUpload} allowRerecord={q.audio.allowRerecord} attached={!!draft.answers[q.id]} onUpload={(blob,source)=>addAudio(index,q,blob,source)}/>
                :q.fieldType==="select"?<select id={"validra-"+index+"-"+q.id} className={field} value={draft.answers[q.id]||""} onChange={e=>change(q.id,e.target.value)}><option value="">Selecione</option>{q.choices.map(c=><option key={c.label} value={c.label} disabled={c.blocked}>{c.label}</option>)}</select>
                :q.fieldType==="textarea"?<textarea id={"validra-"+index+"-"+q.id} className={field} maxLength={2000} value={draft.answers[q.id]||""} onChange={e=>change(q.id,e.target.value)}/>
                :<input id={"validra-"+index+"-"+q.id} className={field} maxLength={2000} value={draft.answers[q.id]||""} onChange={e=>change(q.id,e.target.value)}/>}
              </div>)}
              {flow.invalid&&<p role="alert" className="text-red-300">Revise as respostas deste item.</p>}
              {flow.message&&<p className="text-sm">{flow.message}</p>}
              {spec.documents.map(doc=><label key={doc.fieldId} className="block space-y-1 text-sm">{doc.label} * {draft.documents[doc.fieldId]?"— anexado":""}
                <input className="block w-full" type="file" accept={doc.pdfOnly?"application/pdf":doc.imageOnly?"image/jpeg,image/png,image/webp":"image/jpeg,image/png,image/webp,application/pdf"} capture={doc.inputSource==="camera"?"environment":undefined} onChange={e=>{const f=e.target.files?.[0];if(f)void addDocument(index,doc.fieldId,f);e.target.value="";}}/>
              </label>)}
            </fieldset>;
          })}
          <button className={btn} disabled={working} onClick={()=>void startPayment()}>Confirmar {money(quote.amountCents)} e gerar Pix</button>
          <button className="ml-2 text-sm underline" disabled={working} onClick={()=>{setQuote(null);setDrafts([]);}}>Recalcular cotação (refazer formulários)</button>
        </>}
      </>}
      {working&&<p role="status" className="text-sm text-blue-300">Processando com segurança...</p>}
      {!completed&&<button className="block text-sm underline" disabled={working} onClick={onClose}>{attempt?"Desistir da compra (aguardar vencimento do Pix)":"Voltar"}</button>}
    </div>
  </div>;
}
