import {and,count,desc,eq,gte,inArray,isNotNull,isNull,lt} from "drizzle-orm";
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
const inventoryProjection={
  id:orderAdditionalLogins.id,registrationId:orderAdditionalLogins.registrationId,displayOrder:orderAdditionalLogins.displayOrder,
  state:orderAdditionalLogins.reserveState,revision:orderAdditionalLogins.reserveRevision,label:orderAdditionalLogins.reserveLabel,
  changedAt:orderAdditionalLogins.reserveChangedAt,phone:orderAdditionalLogins.customerPhone,legacyLabel:orderAdditionalLogins.label,
  released:orderAdditionalLogins.releasedToClient,
};
type InventoryRow={
  id:number;registrationId:number;displayOrder:number;state:ReserveState|null;revision:number;
  label:string|null;changedAt:Date|null;orderNumber:number|null;orderStatus:string|null;customerName:string|null;canNotify:boolean;
};
const inventorySearchText=(value:unknown)=>String(value??"").normalize("NFD").replace(/[\u0300-\u036f]/g,"").toLowerCase();
const INVENTORY_PAGE_SIZE=40;
const INVENTORY_SEARCH_BATCHES=5;
export async function listOrderReserves(db:Db,input:ListInput){
  // Read only a small projection from each table. No cross-table joins, correlated subqueries,
  // credential columns, or writes. This also avoids mixed-collation column comparisons.
  const search=inventorySearchText(input.search.trim());
  const stateClause=input.state==="candidates"
    ?and(isNull(orderAdditionalLogins.reserveState),gte(orderAdditionalLogins.displayOrder,2),eq(orderAdditionalLogins.releasedToClient,0))
    :input.state==="all"?isNotNull(orderAdditionalLogins.reserveState):eq(orderAdditionalLogins.reserveState,input.state);
  let stage:"inventory"|"history"|"customers"|"counts"="inventory";
  try{
    const data:InventoryRow[]=[];
    let beforeId=input.beforeId;
    let nextCursor:number|null=null;
    pages: for(let page=0;page<(search?INVENTORY_SEARCH_BATCHES:1);page++){
      stage="inventory";
      const raw=await db.select(inventoryProjection).from(orderAdditionalLogins)
        .where(and(stateClause,beforeId===undefined?undefined:lt(orderAdditionalLogins.id,beforeId)))
        .orderBy(desc(orderAdditionalLogins.id)).limit(INVENTORY_PAGE_SIZE+1);
      const batch=raw.slice(0,INVENTORY_PAGE_SIZE),more=raw.length>INVENTORY_PAGE_SIZE;
      if(!batch.length){nextCursor=null;break;}
      stage="history";
      const ids=[...new Set(batch.map(row=>row.registrationId))];
      // Bound concurrent reads. Only the latest status and up to two distinct order numbers
      // are needed, so large historical orders never require fetching their entire history.
      type Owner={phone:string;status:string;approval:string;orderNumber:number|null;unambiguous:boolean};
      const owners=new Map<number,Owner>();
      for(let offset=0;offset<ids.length;offset+=8){
        await Promise.all(ids.slice(offset,offset+8).map(async registrationId=>{
          const [row]=await db.select({phone:orderStatusHistory.customerPhone,status:orderStatusHistory.status,approval:orderStatusHistory.approval,orderNumber:orderStatusHistory.orderNumber})
            .from(orderStatusHistory).where(eq(orderStatusHistory.registrationId,registrationId))
            .orderBy(desc(orderStatusHistory.createdAt),desc(orderStatusHistory.id)).limit(1);
          if(!row)return;
          const numbers=row.orderNumber?await db.selectDistinct({orderNumber:orderStatusHistory.orderNumber}).from(orderStatusHistory)
            .where(and(eq(orderStatusHistory.registrationId,registrationId),isNotNull(orderStatusHistory.orderNumber))).limit(2):[];
          owners.set(registrationId,{...row,unambiguous:numbers.length===1&&numbers[0].orderNumber===row.orderNumber});
        }));
      }
      stage="customers";
      const phones=[...new Set([...owners.values()].map(owner=>owner.phone).filter(Boolean))];
      const clients=phones.length?await db.select({phone:customers.phone,name:customers.name,blocked:customers.blocked,deletedAt:customers.deletedAt})
        .from(customers).where(inArray(customers.phone,phones)):[];
      const clientByPhone=new Map(clients.map(client=>[client.phone,client]));
      for(let i=0;i<batch.length;i++){
        const row=batch[i],owner=owners.get(row.registrationId),client=owner?clientByPhone.get(owner.phone):undefined;
        beforeId=row.id;
        const state=safeState(row.state);
        const label=row.label??(state===null?row.legacyLabel:null);
        const canNotify=Boolean(owner&&owner.unambiguous&&owner.orderNumber&&owner.phone&&owner.phone===row.phone&&owner.approval==="approved"&&owner.status!=="cancelado"&&client&&client.blocked===0&&client.deletedAt===null&&row.released===0&&row.displayOrder>=2);
        if(!search||[owner?.orderNumber,label,client?.name,owner?.phone].some(value=>inventorySearchText(value).includes(search))){
          // Explicit response fields: never return the internal phone or historical credential values.
          data.push({id:row.id,registrationId:row.registrationId,displayOrder:row.displayOrder,state,revision:row.revision,label,changedAt:row.changedAt,orderNumber:owner?.orderNumber??null,orderStatus:owner?.status??null,customerName:client?.name??null,canNotify});
          if(data.length===INVENTORY_PAGE_SIZE){nextCursor=i<batch.length-1||more?row.id:null;break pages;}
        }
      }
      nextCursor=more?beforeId!:null;
      if(!more)break;
    }
    stage="counts";
    const counts=await db.select({state:orderAdditionalLogins.reserveState,count:count()}).from(orderAdditionalLogins)
      .where(isNotNull(orderAdditionalLogins.reserveState)).groupBy(orderAdditionalLogins.reserveState);
    return{rows:data,nextCursor,counts:Object.fromEntries(counts.map(row=>[safeState(row.state)!,Number(row.count)]))};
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
