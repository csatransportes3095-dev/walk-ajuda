import { sql } from "drizzle-orm";
import { TRPCError } from "@trpc/server";
import { buildReferralDirectory, referralDirectoryPhone, groupReferralOrders, summarizeReferralOrders,
  type ReferralDirectoryEntry, type ReferralOrderEvent } from "../shared/adminReferralDirectory";
type Db=NonNullable<Awaited<ReturnType<typeof import("./db").getDb>>>;
type Customer=ReferralDirectoryEntry & { customerNumber:number|null; profilePhotoUrl:string|null; createdAt:number|null; blocked:boolean };
type Appointment={status:string;date:string|null;time:string|null;confirmedAt:number|null};

function nullableText(value:unknown):string|null {
  const text=value==null?"":String(value).trim();
  return text && text.toLowerCase()!=="null"?text:null;
}
function nullableNumber(value:unknown):number|null {
  if(value==null||value==="")return null;
  const n=Number(value);return Number.isFinite(n)?n:null;
}
function chunks<T>(values:readonly T[],size=100):T[][] {
  const out:T[][]=[];for(let i=0;i<values.length;i+=size)out.push(values.slice(i,i+size));return out;
}
function rows(result:unknown):Record<string,unknown>[] {
  if(!Array.isArray(result)||!Array.isArray(result[0]))throw new Error("Resposta de consulta inválida.");
  return result[0] as Record<string,unknown>[];
}

/** A single administrator-only snapshot. Every statement is a SELECT.
 * No customer tokens, password fields, documents, answers or payment references.
 * Current customer declarations are the source of truth for the visual tree.
 */
export async function getAdminReferralTree(db:Db,rawPhone:string) {
  const phone=referralDirectoryPhone(rawPhone);
  if(!phone)throw new TRPCError({code:"BAD_REQUEST",message:"Informe um telefone brasileiro válido."});
  const customers:Customer[]=rows(await db.execute(sql`SELECT c.id,c.name,c.phone,c.customerNumber,
    c.referredBy,c.referredByPhone,c.profilePhotoUrl,UNIX_TIMESTAMP(c.createdAt)*1000 AS createdAt,
    CASE WHEN c.blocked=1 OR EXISTS (
      SELECT 1 FROM blocklist bl WHERE bl.type IN ('phone','both') AND bl.phone IS NOT NULL AND bl.phone!=''
      AND REGEXP_REPLACE(bl.phone,'[^0-9]','')=REGEXP_REPLACE(c.phone,'[^0-9]','')
    ) THEN 1 ELSE 0 END AS blocked
    FROM customers c WHERE c.deletedAt IS NULL ORDER BY c.id ASC`)).map(row=>({
      id:Number(row.id),name:String(row.name),phone:String(row.phone),
      customerNumber:nullableNumber(row.customerNumber),referredBy:nullableText(row.referredBy),
      referredByPhone:nullableText(row.referredByPhone),profilePhotoUrl:nullableText(row.profilePhotoUrl),
      createdAt:nullableNumber(row.createdAt),blocked:Number(row.blocked)===1,
    }));
  const directory=buildReferralDirectory(customers);
  const root=directory.byPhone.get(phone);
  if(!root){
    if(directory.byPhone.has(phone))throw new TRPCError({code:"CONFLICT",message:"Telefone associado a mais de um cadastro. Confira a identidade antes de consultar."});
    return null;
  }
  const parentLink=directory.resolve(root);
  const children=directory.children.get(root.id)||[];
  const displayed=[...new Map([root,...(parentLink?[parentLink.customer]:[]),...children].map(c=>[c.id,c])).values()];
  const phones=displayed.map(c=>referralDirectoryPhone(c.phone)).filter(p=>p&&directory.byPhone.get(p)!=null);
  const eventsByPhone=new Map<string,ReferralOrderEvent[]>();
  const registrationIds=new Set<number>();
  const statusTypes=rows(await db.execute(sql`SELECT \`key\` AS statusKey,label,isGlobal,isActive,sortOrder
    FROM orderStatusTypes ORDER BY sortOrder ASC,id ASC`));
  const statusLabels=new Map(statusTypes.map(row=>[String(row.statusKey),String(row.label)]));
  const initialStatus=String(statusTypes.find(row=>Number(row.isGlobal)===1&&Number(row.isActive)===1)?.statusKey||"recebido");
  // Same normalization used by the directory. Chunked bound parameters, no per-client queries.
  for(const part of chunks([...new Set(phones)])){
    const values=sql.join(part.map(p=>sql`${p}`),sql`,`);
    const result=rows(await db.execute(sql`SELECT osh.id,osh.registrationId,acp.phone,osh.status,osh.orderNumber,
      osh.serviceName,osh.serviceOption,osh.pricePaid,UNIX_TIMESTAMP(osh.createdAt)*1000 AS eventAt,
      acp.archived,CASE WHEN acp.deletedAt IS NULL THEN 0 ELSE 1 END AS deleted
      FROM accessCodePhones acp INNER JOIN orderStatusHistory osh ON osh.registrationId=acp.id
      WHERE (CASE WHEN CHAR_LENGTH(REGEXP_REPLACE(acp.phone,'[^0-9]','')) IN (12,13)
        AND LEFT(REGEXP_REPLACE(acp.phone,'[^0-9]',''),2)='55'
        THEN SUBSTRING(REGEXP_REPLACE(acp.phone,'[^0-9]',''),3)
        ELSE REGEXP_REPLACE(acp.phone,'[^0-9]','') END) IN (${values})
      ORDER BY osh.createdAt ASC,osh.id ASC`));
    for(const row of result){
      const key=referralDirectoryPhone(row.phone);
      if(!key||directory.byPhone.get(key)==null)continue;
      const registrationId=Number(row.registrationId);
      const event:ReferralOrderEvent={id:Number(row.id),registrationId,phone:key,status:String(row.status),
        statusLabel:statusLabels.get(String(row.status))||String(row.status).replace(/_/g," "),
        orderNumber:nullableNumber(row.orderNumber),serviceName:nullableText(row.serviceName),
        serviceOption:nullableText(row.serviceOption),pricePaid:nullableText(row.pricePaid),at:Number(row.eventAt),
        archived:Number(row.archived)===1,deleted:Number(row.deleted)===1};
      registrationIds.add(registrationId);
      const group=eventsByPhone.get(key)||[];group.push(event);eventsByPhone.set(key,group);
    }
  }
  const hidden=new Set<string>(),appointments=new Map<string,Appointment>();
  let scheduleAvailable=true;
  for(const part of chunks([...registrationIds])){
    const values=sql.join(part.map(id=>sql`${id}`),sql`,`);
    for(const row of rows(await db.execute(sql`SELECT registrationId,subOrderIndex FROM hiddenSubOrders
      WHERE registrationId IN (${values})`)))hidden.add(String(row.registrationId)+"_"+String(row.subOrderIndex));
    try {
      const data=rows(await db.execute(sql`SELECT registrationId,subOrderIndex,status,slotDate,slotTime,
        UNIX_TIMESTAMP(confirmedAt)*1000 AS confirmedAt FROM scheduleAppointments
        WHERE registrationId IN (${values}) ORDER BY id DESC`));
      for(const row of data){
        const key=String(row.registrationId)+"_"+String(row.subOrderIndex);
        if(!appointments.has(key))appointments.set(key,{status:String(row.status),date:nullableText(row.slotDate),
          time:nullableText(row.slotTime),confirmedAt:nullableNumber(row.confirmedAt)});
      }
    }catch{scheduleAvailable=false;}
  }
  function node(customer:Customer){
    const key=referralDirectoryPhone(customer.phone);
    const identityReady=Boolean(key&&directory.byPhone.get(key)?.id===customer.id);
    const orders=identityReady?groupReferralOrders(eventsByPhone.get(key)||[],initialStatus).map(order=>{
      const orderKey=String(order.registrationId)+"_"+String(order.subOrderIndex);
      return {...order,deleted:order.deleted||hidden.has(orderKey),appointment:appointments.get(orderKey)||null};
    }):[];
    const summary=summarizeReferralOrders(orders);
    const source=directory.resolve(customer);
    return {...customer,identityReady,referralSource:source?.source??null,totalReferred:(directory.children.get(customer.id)||[]).length,
      orders,orderCount:summary.count,deliveredCount:summary.delivered};
  }
  const childNodes=children.map(node).sort((a,b)=>b.orderCount-a.orderCount||a.name.localeCompare(b.name,"pt-BR"));
  return {root:node(root),parent:parentLink?node(parentLink.customer):null,children:childNodes,scheduleAvailable,
    stats:{total:childNodes.length,withOrders:childNodes.filter(c=>c.orderCount>0).length,
      delivered:childNodes.filter(c=>c.deliveredCount>0).length,
      withoutOrders:childNodes.filter(c=>c.identityReady&&c.orderCount===0).length,
      identityUnavailable:childNodes.filter(c=>!c.identityReady).length}};
}
