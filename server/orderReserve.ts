import {and,desc,eq,isNotNull,sql} from "drizzle-orm";
import {TRPCError} from "@trpc/server";
import {customers,orderAdditionalLogins,orderReserveEvents,orderStatusHistory} from "../drizzle/schema";
import {reserveChangeSchema,reserveStateSchema,nextReserveState,reservePhone,reserveWhatsapp,type ReserveChange,type ReserveState} from "../shared/orderReserve";
import {getVerifiedCustomerOtpSession,isCustomerOtpModeEnabled} from "./customerOtpAccess";
import {canReadOrderLoginExtras} from "./orderLoginDefaults";
import type {getDb} from "./db";

type Db=NonNullable<Awaited<ReturnType<typeof getDb>>>;
const fail=(code:"BAD_REQUEST"|"NOT_FOUND"|"CONFLICT"|"FORBIDDEN",message:string):never=>{throw new TRPCError({code,message});};
const selected={
  id:orderAdditionalLogins.id,registrationId:orderAdditionalLogins.registrationId,displayOrder:orderAdditionalLogins.displayOrder,
  customerPhone:orderAdditionalLogins.customerPhone,state:orderAdditionalLogins.reserveState,revision:orderAdditionalLogins.reserveRevision,
  label:orderAdditionalLogins.reserveLabel,changedAt:orderAdditionalLogins.reserveChangedAt,released:orderAdditionalLogins.releasedToClient,
};
const safeState=(value:string|null)=>value===null?null:reserveStateSchema.parse(value);
async function orderOwner(db:any,registrationId:number){
  const [row]=await db.select({phone:orderStatusHistory.customerPhone,status:orderStatusHistory.status,approval:orderStatusHistory.approval,orderNumber:orderStatusHistory.orderNumber})
    .from(orderStatusHistory).where(eq(orderStatusHistory.registrationId,registrationId))
    .orderBy(desc(orderStatusHistory.createdAt),desc(orderStatusHistory.id)).limit(1);
  if(!row||!row.orderNumber)return null;
  const numbers=await db.selectDistinct({orderNumber:orderStatusHistory.orderNumber}).from(orderStatusHistory)
    .where(and(eq(orderStatusHistory.registrationId,registrationId),isNotNull(orderStatusHistory.orderNumber))).limit(2);
  return numbers.length===1&&numbers[0].orderNumber===row.orderNumber?row:null;
}
export async function changeOrderReserve(db:Db,raw:ReserveChange,actor:string){
  const input=reserveChangeSchema.parse(raw);
  return db.transaction(async tx=>{
    const [row]=await tx.select(selected).from(orderAdditionalLogins)
      .where(and(eq(orderAdditionalLogins.id,input.id),eq(orderAdditionalLogins.registrationId,input.registrationId))).limit(1).for("update");
    if(!row)fail("NOT_FOUND","Registro adicional não encontrado.");
    if(row.revision!==input.expectedRevision)fail("CONFLICT","Reserva alterada em outra tela. Atualize antes de continuar.");
    const current=safeState(row.state);
    const next=nextReserveState(current,input.action);
    if(!next)fail("CONFLICT","Esta ação não está disponível no estado atual.");
    if(row.displayOrder<2||row.released!==0)fail("CONFLICT","Somente logins adicionais ainda não liberados podem participar deste fluxo.");
    if(input.action==="classify"||input.action==="authorize"){
      const owner=await orderOwner(tx,input.registrationId);
      if(!owner||owner.approval!=="approved"||owner.status==="cancelado"||!reservePhone(owner.phone)||reservePhone(owner.phone)!==reservePhone(row.customerPhone))fail("FORBIDDEN","Titularidade ou situação do pedido não confirmada.");
      if(input.action==="authorize"&&!["entregue","pedido_entregue"].includes(owner.status))fail("CONFLICT","O atendimento da garantia exige pedido entregue.");
      const [client]=await tx.select({blocked:customers.blocked,deletedAt:customers.deletedAt}).from(customers).where(eq(customers.phone,reservePhone(owner.phone))).limit(1);
      if(!client||client.deletedAt||client.blocked!==0)fail("FORBIDDEN","Cadastro do titular indisponível.");
    }
    if(input.action==="rename"&&!input.label)fail("BAD_REQUEST","Informe o nome da reserva.");
    const revision=row.revision+1;
    const label=input.action==="classify"||input.action==="rename"?(input.label||"Login reserva "+row.displayOrder):row.label;
    await tx.update(orderAdditionalLogins).set({reserveState:next,reserveRevision:revision,reserveLabel:label,reserveChangedAt:new Date(),releasedToClient:0})
      .where(and(eq(orderAdditionalLogins.id,row.id),eq(orderAdditionalLogins.registrationId,row.registrationId)));
    await tx.insert(orderReserveEvents).values({registrationId:row.registrationId,additionalLoginId:row.id,action:input.action,fromState:current,toState:next!,revision,actor:actor.slice(0,128)||"admin"});
    return{state:next,revision};
  },{isolationLevel:"read committed"});
}
type ListInput={state:ReserveState|"all"|"candidates";search:string;beforeId?:number};
export async function listOrderReserves(db:Db,input:ListInput){
  // Explicit projection: never load secrets into the reserve inventory.
  const search=input.search.trim();
  const stateClause=input.state==="candidates"?sql`a.reserveState IS NULL AND a.displayOrder>=2 AND a.releasedToClient=0`:input.state==="all"?sql`a.reserveState IS NOT NULL`:sql`a.reserveState=${input.state}`;
  // Historical labels are searchable only for unclassified candidates; never infer a warranty from a label.
  const term="%"+search+"%";
  const legacySearch=input.state==="candidates"?sql`OR a.label LIKE ${term}`:sql``;
  const searchClause=search?sql`AND (CAST(h.orderNumber AS CHAR) LIKE ${term} OR a.reserveLabel LIKE ${term} ${legacySearch} OR c.name LIKE ${term} OR h.customerPhone LIKE ${term})`:sql``;
  let stage:"inventory"|"counts"="inventory";
  try{
  const [rows]=await db.execute(sql`SELECT a.id,a.registrationId,a.displayOrder,a.reserveState AS state,a.reserveRevision AS revision,a.reserveLabel AS label,CASE WHEN a.reserveState IS NULL THEN a.label ELSE NULL END AS legacyLabel,a.reserveChangedAt AS changedAt,h.orderNumber,h.status AS orderStatus,c.name AS customerName,
    CASE WHEN CAST(h.customerPhone AS BINARY)=CAST(a.customerPhone AS BINARY) AND h.approval='approved' AND h.status<>'cancelado' AND h.orderNumber IS NOT NULL AND NOT EXISTS(SELECT 1 FROM orderStatusHistory hx WHERE hx.registrationId=a.registrationId AND hx.orderNumber IS NOT NULL AND hx.orderNumber<>h.orderNumber) AND c.id IS NOT NULL AND c.blocked=0 AND c.deletedAt IS NULL THEN 1 ELSE 0 END AS contactAllowed
    FROM orderAdditionalLogins a
    LEFT JOIN orderStatusHistory h ON h.id=(SELECT h2.id FROM orderStatusHistory h2 WHERE h2.registrationId=a.registrationId ORDER BY h2.createdAt DESC,h2.id DESC LIMIT 1)
    LEFT JOIN customers c ON c.phone=CAST(h.customerPhone AS BINARY)
    WHERE ${stateClause} ${searchClause} ${input.beforeId?sql`AND a.id<${input.beforeId}`:sql``}
    ORDER BY a.id DESC LIMIT 41`);
  stage="counts";
  const [counts]=await db.execute(sql`SELECT reserveState AS state,COUNT(*) AS count FROM orderAdditionalLogins WHERE reserveState IS NOT NULL GROUP BY reserveState`);
  type Row={id:number;registrationId:number;displayOrder:number;state:string|null;revision:number;label:string|null;legacyLabel:string|null;changedAt:string|Date|null;orderNumber:number|null;orderStatus:string|null;customerName:string|null;contactAllowed:number|string};
  const data=(rows as unknown as Row[]).slice(0,40).map(({contactAllowed,legacyLabel,...row})=>({...row,label:row.label??(row.state===null?legacyLabel:null),state:safeState(row.state),canNotify:Number(contactAllowed)===1}));
  return{rows:data,nextCursor:(rows as unknown as Row[]).length>40?data[data.length-1].id:null,counts:Object.fromEntries((counts as unknown as {state:string;count:number|string}[]).map(row=>[row.state,Number(row.count)]))};
  }catch(error){
    // Do not log the driver message, SQL, bind parameters or stack: they may contain customer data.
    const outer=error as {code?:unknown;errno?:unknown;cause?:{code?:unknown;errno?:unknown}}|null;
    const source=outer?.cause??outer;
    const code=typeof source?.code==="string"&&/^[A-Z][A-Z0-9_]{1,63}$/.test(source.code)?source.code:"UNKNOWN";
    const errno=typeof source?.errno==="number"&&Number.isInteger(source.errno)?source.errno:null;
    console.error("[h2-reserve] reserveList failed",{stage,code,errno});
    throw new TRPCError({code:"INTERNAL_SERVER_ERROR",message:"Não foi possível consultar as reservas. Nenhum registro foi alterado."});
  }
}
export async function readOrderReserveHistory(db:Db,registrationId:number,id:number){
  return db.select({action:orderReserveEvents.action,fromState:orderReserveEvents.fromState,toState:orderReserveEvents.toState,revision:orderReserveEvents.revision,actor:orderReserveEvents.actor,createdAt:orderReserveEvents.createdAt}).from(orderReserveEvents)
    .where(and(eq(orderReserveEvents.registrationId,registrationId),eq(orderReserveEvents.additionalLoginId,id)))
    .orderBy(desc(orderReserveEvents.id)).limit(50);
}
export async function getOrderReserveNotice(db:Db,input:{registrationId:number;id:number;expectedRevision:number}){
  const [row]=await db.select(selected).from(orderAdditionalLogins).where(and(eq(orderAdditionalLogins.id,input.id),eq(orderAdditionalLogins.registrationId,input.registrationId))).limit(1);
  if(!row||row.revision!==input.expectedRevision||row.released!==0)fail("CONFLICT","Atualize a reserva antes de avisar.");
  const state=safeState(row.state);
  const owner=await orderOwner(db,input.registrationId);
  if(!state||!owner||owner.approval!=="approved"||owner.status==="cancelado"||!reservePhone(owner.phone)||reservePhone(owner.phone)!==reservePhone(row.customerPhone))fail("FORBIDDEN","Titularidade atual não confirmada.");
  if(!["entregue","pedido_entregue"].includes(owner.status))fail("CONFLICT","O aviso de garantia exige pedido entregue.");
  const [client]=await db.select({phone:customers.phone,blocked:customers.blocked,deletedAt:customers.deletedAt}).from(customers).where(eq(customers.phone,reservePhone(owner.phone))).limit(1);
  const url=client&&client.blocked===0&&!client.deletedAt?reserveWhatsapp(client.phone,state!):null;
  if(!url)fail("FORBIDDEN","Aviso indisponível para este cadastro ou estado.");
  return {url};
}
export async function customerReserveSummary(db:Db,input:{registrationId:number;orderNumber:number;customerPhone:string;cpToken:string}){
  const phone=reservePhone(input.customerPhone);
  if(!phone||!await canReadOrderLoginExtras(db,input))return null;
  if(isCustomerOtpModeEnabled()||input.cpToken.startsWith("h2otp_")){
    const session=await getVerifiedCustomerOtpSession(db,input.cpToken);
    if(!session||reservePhone(session.phone)!==phone)return null;
  }
  const [client]=await db.select({blocked:customers.blocked,deletedAt:customers.deletedAt}).from(customers).where(eq(customers.phone,phone)).limit(1);
  if(!client||client.blocked!==0||client.deletedAt)return null;
  const current=await orderOwner(db,input.registrationId);
  if(!current||current.orderNumber!==input.orderNumber||current.approval!=="approved"||reservePhone(current.phone)!==phone||!["entregue","pedido_entregue"].includes(current.status))return null;
  const rows=await db.select({state:orderAdditionalLogins.reserveState,phone:orderAdditionalLogins.customerPhone}).from(orderAdditionalLogins).where(eq(orderAdditionalLogins.registrationId,input.registrationId));
  const summary={available:0,authorized:0};
  for(const row of rows)if(reservePhone(row.phone)===phone&&(row.state==="available"||row.state==="authorized"))summary[row.state]++;
  return summary;
}
