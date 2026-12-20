import { randomUUID } from "node:crypto";
import { sql } from "drizzle-orm";
import { getDb, getSetting } from "./db";
import { sendMailDirect, type MailOptions } from "./_core/sendMailDirect";
import { r2HeadObject, r2GetObjectBuffer } from "./r2Storage";
import { profilePhotoKeyTimestamp } from "../shared/profilePhotoIdentity";
import { guideAllConfirmed, type GuideLearningProgress } from "../shared/deliveredGuideLearning";

export type GuideCompletionIdentity = { guideId:number; registrationId:number; orderNumber:number };
export type GuideCompletionNotice = GuideCompletionIdentity & {
  customerName:string; customerPhone:string; customerNumber:number|null;
  service:string|null; option:string|null; completed:number; total:number;
  accessReleased:boolean; confirmedAt:string; photoKey:string|null;
};
type NoticeRow = GuideCompletionIdentity & { attempts:number; confirmedAt:Date|string };
type ReadNotice = (key:GuideCompletionIdentity, confirmedAt:string)=>Promise<GuideCompletionNotice|null>;
const MAX_PHOTO_BYTES=5*1024*1024;
let tableReady:Promise<void>|undefined;
let started=false,draining=false;

export function confirmedCompletionIdentity(
  record:{id:number;registrationId:number;orderNumber:number|null}, items:GuideLearningProgress[],
):GuideCompletionIdentity|null {
  if (!Number.isSafeInteger(record.id)||record.id<=0||
      !Number.isSafeInteger(record.registrationId)||record.registrationId<=0||
      !record.orderNumber||!Number.isSafeInteger(record.orderNumber)||record.orderNumber<=0||
      !guideAllConfirmed(items)) return null;
  return {guideId:record.id,registrationId:record.registrationId,orderNumber:record.orderNumber};
}

export async function ensureGuideCompletionNoticeTable(db:any):Promise<void> {
  if(!tableReady) tableReady=(async()=>{
    await db.execute(sql`CREATE TABLE IF NOT EXISTS deliveredGuideCompletionEmailOutbox (
      registrationId INT NOT NULL, orderNumber INT NOT NULL, guideId INT NOT NULL,
      state VARCHAR(16) NOT NULL DEFAULT 'pending', attempts INT NOT NULL DEFAULT 0,
      confirmedAt DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      nextAttemptAt DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP, leaseUntil DATETIME NULL,
      leaseId CHAR(36) NULL, acceptedAt DATETIME NULL,
      PRIMARY KEY (registrationId,orderNumber), KEY ix_guide_completion_due (state,nextAttemptAt)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`);
  })().catch(error=>{tableReady=undefined;throw error;});
  await tableReady;
}

/** Called in the same transaction as the final confirmed block. No mail I/O here. */
export async function queueGuideCompletionNotice(tx:any,key:GuideCompletionIdentity):Promise<void> {
  await tx.execute(sql`INSERT INTO deliveredGuideCompletionEmailOutbox (registrationId,orderNumber,guideId)
    VALUES (${key.registrationId},${key.orderNumber},${key.guideId})
    ON DUPLICATE KEY UPDATE
      guideId=IF(state='skipped',VALUES(guideId),guideId),
      confirmedAt=IF(state='skipped',NOW(),confirmedAt),
      nextAttemptAt=IF(state='skipped',NOW(),nextAttemptAt),
      attempts=IF(state='skipped',0,attempts),
      state=IF(state='skipped','pending',state)`);
}

const esc=(value:unknown)=>String(value??"").replace(/[&<>"']/g,ch=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[ch]||ch));

/** Accept only the existing H2 storage origin and an exact photo key for this customer. */
export function completionNoticePhotoKey(url:string|null|undefined,phone:string,publicBase=process.env.R2_PUBLIC_URL||""):string|null {
  try {
    if(!url||!publicBase)return null;
    const base=new URL(publicBase), candidate=new URL(url);
    if(base.protocol!=="https:"||candidate.origin!==base.origin||candidate.username||candidate.password||candidate.search||candidate.hash)return null;
    const prefix=base.pathname.replace(/\/+$/,"")+"/";
    if(!candidate.pathname.startsWith(prefix))return null;
    const key=decodeURIComponent(candidate.pathname.slice(prefix.length));
    return profilePhotoKeyTimestamp(key,phone)!==null?key:null;
  } catch {return null;}
}
async function photoAttachment(key:string|null):Promise<NonNullable<MailOptions["attachments"]>[number]|null> {
  if(!key)return null;
  try{
    const head=await r2HeadObject(key);
    if(!head.contentLength||head.contentLength>MAX_PHOTO_BYTES)return null;
    const content=await r2GetObjectBuffer(key);
    if(content.length!==head.contentLength||content.length>MAX_PHOTO_BYTES)return null;
    const jpeg=content.length>=3&&content[0]===255&&content[1]===216&&content[2]===255;
    const png=content.length>=8&&content.subarray(0,8).equals(Buffer.from([137,80,78,71,13,10,26,10]));
    const webp=content.length>=12&&content.subarray(0,4).toString("ascii")==="RIFF"&&content.subarray(8,12).toString("ascii")==="WEBP";
    if(!jpeg&&!png&&!webp)return null;
    return {filename:"foto-do-cliente."+(jpeg?"jpg":png?"png":"webp"),content,contentType:jpeg?"image/jpeg":png?"image/png":"image/webp"};
  }catch{return null;}
}

export function buildGuideCompletionNotice(event:GuideCompletionNotice,hasPhoto:boolean):{subject:string;html:string} {
  const title=event.accessReleased?"ACESSO DO CLIENTE LIBERADO":"ORIENTAÇÕES CONCLUÍDAS — ACESSO PENDENTE";
  const when=new Date(event.confirmedAt);
  const date=Number.isNaN(when.getTime())?"Não informado":new Intl.DateTimeFormat("pt-BR",{dateStyle:"short",timeStyle:"short",timeZone:"America/Sao_Paulo"}).format(when);
  const line=(label:string,value:unknown)=>"<p style='margin:8px 0'><b>"+esc(label)+":</b> "+esc(value??"Não informado")+"</p>";
  return {
    subject:"[ADM] "+title+" — Pedido #"+event.orderNumber,
    html:"<div style='font-family:Arial,sans-serif;max-width:600px;margin:auto;color:#17231b;border:1px solid #d4e4d9;border-radius:16px;overflow:hidden'>"+
      "<div style='background:#10291e;color:#e7f9ed;padding:22px'><p style='font-size:13px;margin:0'>H2 COLOMBIANO · PEDIDOS</p><h2 style='margin:10px 0 0'>"+esc(title)+"</h2></div>"+
      "<div style='padding:22px'><div style='background:#e8f7ed;border-radius:10px;padding:15px;color:#136432'><strong style='font-size:22px'>100% CONCLUÍDO</strong><p style='margin:7px 0 0'>"+esc(event.completed)+" de "+esc(event.total)+" orientações obrigatórias confirmadas.</p></div>"+
      line("Cliente",event.customerName)+line("Número do cliente",event.customerNumber??"Não informado")+line("Telefone",event.customerPhone)+
      line("Pedido","#"+event.orderNumber)+line("Registro","#"+event.registrationId)+line("Serviço",event.service)+line("Opção",event.option)+line("Conclusão",date)+
      line("Acesso",event.accessReleased?"Liberação verificada pelo servidor no momento da emissão.":"Orientações completas. Liberação dos dados de acesso ainda não confirmada.")+
      "<p>"+(hasPhoto?"A foto de perfil cadastrada segue em anexo.":"Foto de perfil não disponível para anexo. Consulte o cadastro no ADM.")+"</p>"+
      "<p><a href='https://h2colombiano.com/admin/orders' style='display:inline-block;background:#15803d;color:white;padding:12px 18px;border-radius:8px;text-decoration:none;font-weight:bold'>ABRIR PEDIDOS NO ADM</a></p>"+
      "<p style='font-size:12px;color:#52645a'>Notificação administrativa. Não contém credenciais, documentos pessoais ou códigos de autenticação. Confirmações registram a interação, não certificam compreensão.</p></div></div>"
  };
}

async function recipient():Promise<string>{
  const [to,contact]=await Promise.all([getSetting("email_to"),getSetting("contact_email")]);
  const address=String(to||contact||"h2@h2colombiano.com").trim();
  if(!/^[^\s@,;<>]+@[^\s@,;<>]+\.[^\s@,;<>]+$/.test(address))throw new Error("invalid_admin_recipient");
  return address;
}
async function deliver(db:any,row:NoticeRow,readNotice:ReadNotice):Promise<void>{
  const key={guideId:Number(row.guideId),registrationId:Number(row.registrationId),orderNumber:Number(row.orderNumber)};
  const lease=randomUUID();
  const [claim]=await db.execute(sql`UPDATE deliveredGuideCompletionEmailOutbox
    SET state='sending',attempts=attempts+1,leaseId=${lease},leaseUntil=DATE_ADD(NOW(),INTERVAL 15 MINUTE)
    WHERE registrationId=${key.registrationId} AND orderNumber=${key.orderNumber}
      AND ((state IN ('pending','retry') AND nextAttemptAt<=NOW()) OR (state='sending' AND leaseUntil<NOW()))`);
  if(Number(claim?.affectedRows||0)!==1)return;
  try{
    const event=await readNotice(key,new Date(row.confirmedAt).toISOString());
    if(!event){
      await db.execute(sql`UPDATE deliveredGuideCompletionEmailOutbox SET state='skipped',leaseId=NULL,leaseUntil=NULL
        WHERE registrationId=${key.registrationId} AND orderNumber=${key.orderNumber} AND leaseId=${lease}`);
      return;
    }
    const attachment=await photoAttachment(event.photoKey);
    const to=await recipient();
    await sendMailDirect({to,...buildGuideCompletionNotice(event,!!attachment),...(attachment?{attachments:[attachment]}:{})});
    await db.execute(sql`UPDATE deliveredGuideCompletionEmailOutbox SET state='accepted',acceptedAt=NOW(),leaseId=NULL,leaseUntil=NULL
      WHERE registrationId=${key.registrationId} AND orderNumber=${key.orderNumber} AND leaseId=${lease}`);
    console.info("[GuideCompletionEmail] accepted",key.orderNumber);
  }catch{
    const delay=Math.min(3600,30*2**Math.min(7,Number(row.attempts)||0));
    await db.execute(sql`UPDATE deliveredGuideCompletionEmailOutbox SET state='retry',nextAttemptAt=DATE_ADD(NOW(),INTERVAL ${delay} SECOND),leaseId=NULL,leaseUntil=NULL
      WHERE registrationId=${key.registrationId} AND orderNumber=${key.orderNumber} AND leaseId=${lease}`);
    console.warn("[GuideCompletionEmail] retry scheduled",key.orderNumber);
  }
}
export async function reconcileGuideCompletionNotices(readNotice:ReadNotice):Promise<void>{
  if(draining)return;
  draining=true;
  try{
    const db=await getDb() as any;
    if(!db)return;
    await ensureGuideCompletionNoticeTable(db);
    const [rows]=await db.execute(sql`SELECT registrationId,orderNumber,guideId,attempts,confirmedAt
      FROM deliveredGuideCompletionEmailOutbox
      WHERE (state IN ('pending','retry') AND nextAttemptAt<=NOW()) OR (state='sending' AND leaseUntil<NOW())
      ORDER BY confirmedAt LIMIT 20`);
    for(const row of rows as NoticeRow[])await deliver(db,row,readNotice);
  }finally{draining=false;}
}
export function startGuideCompletionNoticeWorker(readNotice:ReadNotice):void{
  if(started)return;
  started=true;
  const tick=()=>void reconcileGuideCompletionNotices(readNotice).catch(()=>console.warn("[GuideCompletionEmail] worker unavailable"));
  setTimeout(tick,4000).unref?.();
  setInterval(tick,30000).unref?.();
}
