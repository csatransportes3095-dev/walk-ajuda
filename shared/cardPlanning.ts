// Pure, read-only planning for H2 Cartões. No network, storage or financial mutations.
// Currency is represented in integer cents. Dates are calendar dates in São Paulo.
export type InvoiceInput = {
  id?: unknown; competencia?: unknown; closingDate?: unknown; dueDate?: unknown;
  remainingAmount?: unknown; legacyPaidAmount?: unknown; status?: unknown; requiresReview?: unknown;
};
export type CardInput = {
  id?: unknown; nome?: unknown; banco?: unknown; corCartao?: unknown; bandeira?: unknown;
  limiteTotal?: unknown; limiteDisponivel?: unknown; fechamentoDia?: unknown; vencimentoDia?: unknown;
  invoices?: readonly InvoiceInput[]; faturaAtualInvoice?: InvoiceInput | null;
  proximaFaturaInvoice?: InvoiceInput | null; faturasVencidas?: readonly InvoiceInput[];
};
export type Invoice = {
  id: number; competence: string; closing: string | null; due: string | null;
  remaining: number; legacy: number; status: string; review: boolean;
};
export type Card = {
  id: number; name: string; bank: string; color: string; brand: string;
  total: number | null; available: number | null; closingDay: number | null; dueDay: number | null;
  invoices: Invoice[]; current: Invoice | null; next: Invoice | null; review: boolean;
};
const DAY=86400000;
export function cents(value: unknown): number | null {
  if(typeof value!=="number" && (typeof value!=="string" || !/^-?\d+(\.\d{1,2})?$/.test(value))) return null;
  const amount=Number(value), result=Math.round(amount*100);
  return Number.isSafeInteger(result) && Math.abs(result)<=999999999999 ? result : null;
}
export function parseMoney(value: string): number | null {
  const text=value.trim();
  if(!/^\d{1,8}([,.]\d{1,2})?$/.test(text))return null;
  return cents(text.replace(",","."));
}
export function isoDay(value: unknown): string | null {
  const text=value instanceof Date && Number.isFinite(value.getTime()) ? value.toISOString().slice(0,10) : typeof value==="string" ? value.slice(0,10) : "";
  if(!/^\d{4}-\d{2}-\d{2}$/.test(text))return null;
  const date=new Date(text+"T00:00:00Z");
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0,10)===text ? text : null;
}
export function todaySP(now=new Date()): string {
  const p=new Intl.DateTimeFormat("en-CA",{timeZone:"America/Sao_Paulo",year:"numeric",month:"2-digit",day:"2-digit"}).formatToParts(now);
  return ["year","month","day"].map(t=>p.find(x=>x.type===t)?.value).join("-");
}
function monthDay(month: string, day: number, offset=0): string {
  const [y,m]=month.split("-").map(Number);
  const d=new Date(Date.UTC(y,m-1+offset,1));
  const last=new Date(Date.UTC(d.getUTCFullYear(),d.getUTCMonth()+1,0)).getUTCDate();
  d.setUTCDate(Math.min(day,last));
  return d.toISOString().slice(0,10);
}
function addDays(date: string, n: number): string {
  return new Date(Date.parse(date+"T00:00:00Z")+n*DAY).toISOString().slice(0,10);
}
function diffDays(a: string, b: string): number {return Math.round((Date.parse(a+"T00:00:00Z")-Date.parse(b+"T00:00:00Z"))/DAY);}
function dayNumber(value: unknown): number | null {
  const n=Number(value);
  return Number.isInteger(n)&&n>=1&&n<=31?n:null;
}
function positiveId(value: unknown): number | null {
  if(typeof value!=="number"&&(typeof value!=="string"||!/^\d+$/.test(value)))return null;
  const n=Number(value);return Number.isSafeInteger(n)&&n>0?n:null;
}
function asInvoice(raw: InvoiceInput): Invoice | null {
  if(!raw||typeof raw!=="object")return null;
  const id=positiveId(raw.id),remaining=cents(raw.remainingAmount);
  if(id===null||remaining===null||remaining<0)return null;
  const due=isoDay(raw.dueDate),closing=isoDay(raw.closingDate),status=String(raw.status??"");
  const competence=typeof raw.competencia==="string" && /^\d{4}-(0[1-9]|1[0-2])$/.test(raw.competencia)?raw.competencia:"";
  const legacy=Math.max(0,cents(raw.legacyPaidAmount)??0);
  return {id,remaining,legacy,due,closing,competence,status,review:!due||!closing||!competence||!["ABERTA","A_VENCER","VENCE_HOJE","VENCIDA","PAGA"].includes(status)||(status==="PAGA"&&remaining>0)||Number(raw.requiresReview??0)>0||(cents(raw.legacyPaidAmount)??0)>0};
}
export function normalizeCard(raw: CardInput): Card | null {
  if(!raw||typeof raw!=="object")return null;
  const id=positiveId(raw.id);if(id===null)return null;
  const byId=new Map<number,Invoice>();
  const all=[...(Array.isArray(raw.invoices)?raw.invoices:[]),raw.faturaAtualInvoice,raw.proximaFaturaInvoice,...(Array.isArray(raw.faturasVencidas)?raw.faturasVencidas:[])].filter((x):x is InvoiceInput=>!!x);
  let review=!Array.isArray(raw.invoices);
  for(const entry of all){
    const next=asInvoice(entry);
    if(!next){review=true;continue;}
    const old=byId.get(next.id);
    if(old&&(old.remaining!==next.remaining||old.status!==next.status||old.due!==next.due||old.closing!==next.closing||old.legacy!==next.legacy)){
      // Conflicting snapshots must not suppress a possible outstanding balance.
      const chosen=old.remaining>next.remaining?old:next;
      byId.set(next.id,{...chosen,legacy:Math.max(old.legacy,next.legacy),status:old.status==="VENCIDA"||next.status==="VENCIDA"?"VENCIDA":chosen.status,review:true});review=true;
    }else byId.set(next.id,{...next,review:next.review||!!old?.review});
  }
  const invoices=[...byId.values()].sort((a,b)=>(a.due??"9999").localeCompare(b.due??"9999")||a.id-b.id);
  const current=byId.get(positiveId(raw.faturaAtualInvoice?.id)??0)??null;
  const next=byId.get(positiveId(raw.proximaFaturaInvoice?.id)??0)??null;
  const total=cents(raw.limiteTotal),available=cents(raw.limiteDisponivel);
  const closingDay=dayNumber(raw.fechamentoDia),dueDay=dayNumber(raw.vencimentoDia);
  return {id,name:String(raw.nome??"Cartão"),bank:String(raw.banco??""),color:String(raw.corCartao??"purple"),brand:String(raw.bandeira??""),total:total!==null&&total>0?total:null,available,closingDay,dueDay,invoices,current,next,review:review||!dueDay||!closingDay||total===null||total<=0||available===null||!current||invoices.some(x=>x.review)};
}
export function overdue(card: Card): Invoice[] {return card.invoices.filter(i=>i.remaining>0&&i.status==="VENCIDA");}
export function summarize(cards: readonly Card[]) {
  let total=0,available=0,committed=0,due=0,current=0,unknown=0,review=0,legacy=0;
  for(const card of cards){
    if(card.total!==null)total+=card.total;
    if(card.available!==null)available+=card.available;
    if(card.total===null||card.available===null)unknown++;
    if(card.review)review++;
    committed+=card.invoices.reduce((n,i)=>n+i.remaining,0);
    legacy+=card.invoices.reduce((n,i)=>n+i.legacy,0);
    const past=overdue(card);due+=past.reduce((n,i)=>n+i.remaining,0);
    if(card.current&&!past.some(i=>i.id===card.current?.id))current+=card.current.remaining;
  }
  return {total,available,committed,due,current,unknown,review,legacy};
}
export function splitCents(total: number,count: number): number[] {
  if(!Number.isSafeInteger(total)||total<=0||!Number.isInteger(count)||count<1||count>48||total<count)return [];
  const base=Math.floor(total/count),rest=total%count;
  return Array.from({length:count},(_,i)=>base+(i<rest?1:0));
}
function cycleFor(card: Card, reference: string) {
  if(!card.dueDay)return null;
  const month=reference.slice(0,7),day=Number(reference.slice(8,10));
  const competence=monthDay(month,1,card.closingDay&&day>card.closingDay?1:0).slice(0,7);
  const known=card.invoices.find(i=>i.competence===competence&&i.due&&i.closing);
  if(known?.due&&known.closing)return {competence,closing:known.closing,due:known.due,estimated:false};
  const closing=monthDay(competence,card.closingDay??31);
  const due=monthDay(competence,card.dueDay,!card.closingDay||card.dueDay<=card.closingDay?1:0);
  return {competence,closing,due,estimated:true};
}
export type PlannedPart={number:number;amount:number;due:string;competence:string;estimated:boolean};
export type PurchaseOption={card:Card;parts:PlannedPart[];firstDue:string|null;days:number|null;remaining:number|null;fit:"fit"|"review"|"insufficient"};
export function planPurchase(cards: readonly Card[],total: number,count: number,purchase: string,today=todaySP()): PurchaseOption[] {
  const parts=splitCents(total,count);
  if(!parts.length||isoDay(purchase)!==purchase||isoDay(today)!==today||purchase<today||diffDays(purchase,today)>365)return [];
  const results:PurchaseOption[]=cards.map(card=>{
    const schedule:PlannedPart[]=[];
    for(let i=0;i<parts.length;i++){
      // Match the existing monthly reference-date rule, including short months.
      const cycle=cycleFor(card,monthDay(purchase.slice(0,7),Number(purchase.slice(8,10)),i));
      if(cycle)schedule.push({number:i+1,amount:parts[i],due:cycle.due,competence:cycle.competence,estimated:cycle.estimated});
    }
    const firstDue=schedule[0]?.due??null,remaining=card.available===null?null:card.available-total;
    const days=firstDue?diffDays(firstDue,purchase):null;
    const repeatedCycle=new Set(schedule.map(p=>p.competence)).size!==schedule.length;
    const fit=remaining!==null&&remaining<0?"insufficient":card.review||remaining===null||schedule.length!==parts.length||repeatedCycle||days===null||days<0||overdue(card).length>0?"review":"fit";
    return {card,parts:schedule,firstDue,days,remaining,fit};
  });
  const order={fit:0,review:1,insufficient:2};
  return results.sort((a,b)=>order[a.fit]-order[b.fit]||(b.days??-1)-(a.days??-1)||(b.remaining??-Infinity)-(a.remaining??-Infinity)||a.card.id-b.card.id);
}
export function projectMonths(cards: readonly Card[],today:string,parts:readonly PlannedPart[]=[]){
  if(isoDay(today)!==today)return {months:[],outside:0,undated:0,prior:0};
  const start=today.slice(0,7);
  const months=Array.from({length:12},(_,i)=>({month:monthDay(start,1,i).slice(0,7),existing:0,simulated:0}));
  const byMonth=new Map(months.map(m=>[m.month,m]));
  let outside=0,undated=0,prior=0;
  for(const card of cards)for(const invoice of card.invoices){
    if(invoice.remaining<=0)continue;
    if(!invoice.due){undated+=invoice.remaining;continue;}
    const month=byMonth.get(invoice.due.slice(0,7));
    if(month)month.existing+=invoice.remaining;
    else if(invoice.due>=today)outside+=invoice.remaining;
    else prior+=invoice.remaining;
  }
  for(const part of parts){
    const month=byMonth.get(part.due.slice(0,7));if(month)month.simulated+=part.amount;else outside+=part.amount;
  }
  return {months,outside,undated,prior};
}
export type AgendaEvent={cardId:number;name:string;date:string;kind:"closing"|"due"|"buy";amount:number|null;estimated:boolean};
export function calendar(cards:readonly Card[],today:string):AgendaEvent[]{
  if(isoDay(today)!==today)return [];
  const end=addDays(today,60),events=new Map<string,AgendaEvent>();
  const add=(card:Card,date:string,kind:AgendaEvent["kind"],amount:number|null,estimated:boolean)=>{
    if(date<today||date>end)return;
    const key=card.id+":"+date+":"+kind;
    const old=events.get(key);
    if(old&&!old.estimated&&estimated)return;
    const grouped=kind==="due"&&old?.amount!==null&&old?.amount!==undefined&&amount!==null?old.amount+amount:amount;
    events.set(key,{cardId:card.id,name:card.name,date,kind,amount:grouped,estimated});
  };
  for(const card of cards){
    for(const invoice of card.invoices){
      if(invoice.closing)add(card,invoice.closing,"closing",null,false);
      if(invoice.due&&invoice.remaining>0)add(card,invoice.due,"due",invoice.remaining,false);
    }
    if(!card.closingDay||!card.dueDay)continue;
    // Include the preceding cycle: a closing on the last day of the prior
    // month can yield a best-buy date today, on the first of this month.
    for(let i=-1;i<4;i++){
      const month=monthDay(today.slice(0,7),1,i).slice(0,7);
      const cycle=cycleFor(card,month+"-01");
      if(!cycle)continue;
      add(card,cycle.closing,"closing",null,cycle.estimated);
      add(card,addDays(cycle.closing,1),"buy",null,true);
    }
  }
  return [...events.values()].sort((a,b)=>a.date.localeCompare(b.date)||a.cardId-b.cardId||a.kind.localeCompare(b.kind));
}

export type ChargeInput={id?:unknown;descricao?:unknown;valor?:unknown;data?:unknown;dataOriginal?:unknown;paga?:unknown;parcelamentoId?:unknown;numeroParcela?:unknown};
export type ChargeCandidate={ids:number[];description:string;date:string;amount:number};
// Within one card, report exact duplicate candidates only. An identical purchase can be legitimate.
// Exclude installment rows and paid legacy rows without a reliable original purchase date.
export function duplicateCharges(charges:readonly ChargeInput[]):ChargeCandidate[]{
  const groups=new Map<string,ChargeCandidate>(),seen=new Set<number>();
  for(const raw of charges){
    const id=positiveId(raw.id),amount=cents(raw.valor),description=typeof raw.descricao==="string"?raw.descricao.trim():"";
    if(id===null||seen.has(id)||amount===null||amount<=0||!description||positiveId(raw.parcelamentoId)!==null||positiveId(raw.numeroParcela)!==null)continue;
    const original=isoDay(raw.dataOriginal);
    const date=original??(Number(raw.paga)===1?null:isoDay(raw.data));
    if(!date)continue;
    seen.add(id);
    const key=JSON.stringify([description.normalize("NFKC").toLocaleLowerCase("pt-BR").replace(/\s+/g," "),date,amount]);
    const old=groups.get(key);
    if(old)old.ids.push(id);else groups.set(key,{ids:[id],description,date,amount});
  }
  return [...groups.values()].filter(g=>g.ids.length>1).sort((a,b)=>b.date.localeCompare(a.date)||a.ids[0]-b.ids[0]);
}
