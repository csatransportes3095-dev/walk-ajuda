import {sql} from "drizzle-orm";
import {getDb} from "./db";
import {sendMailDirect} from "./_core/sendMailDirect";
let ready:Promise<void>|null=null;
let started=false,draining=false;
const DEFAULT_TO="h2@h2colombiano.com";
const escape=(value:unknown)=>String(value??"").replace(/[&<>"']/g,ch=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[ch]||ch));
export async function ensureRegistrationNoticeTable(db:any) {
  if(!ready)ready=(async()=>{
    await db.execute(sql`CREATE TABLE IF NOT EXISTS customerRegistrationNoticeOutbox (
      customerId INT NOT NULL PRIMARY KEY,state VARCHAR(16) NOT NULL DEFAULT 'pending',
      attempts INT NOT NULL DEFAULT 0,nextAttemptAt DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      leaseUntil DATETIME NULL,acceptedAt DATETIME NULL,
      KEY idx_registration_notice_due(state,nextAttemptAt)
    ) ENGINE=InnoDB`);
  })().catch(e=>{ready=null;throw e});
  await ready;
}
export function buildRegistrationReviewNotice(customer:{id:number;name:string;phone:string;email:string}){
  return {
    subject:"H2 COLOMBIANO - NOVO CADASTRO EM ANÁLISE",
    html:'<div style="font-family:Arial,sans-serif;max-width:560px;margin:auto;border:1px solid #ddd;padding:24px"><h2 style="color:#a16207">NOVO CADASTRO EM ANÁLISE</h2><p>Há um novo cadastro geral aguardando aprovação do ADM.</p><p><b>Cliente:</b> '+escape(customer.name)+'</p><p><b>Telefone:</b> '+escape(customer.phone)+'</p><p><b>E-mail cadastrado:</b> '+escape(customer.email)+'</p><p><a style="display:inline-block;background:#15803d;color:white;padding:12px;border-radius:8px" href="https://h2colombiano.com/admin/customers">ANALISAR CADASTRO</a></p><p>Entre no painel com sua autenticação administrativa. O e-mail não libera o cadastro.</p></div>'
  };
}
/** Enqueue in the registration-review transaction; polling/login never enqueue. */
export async function queueRegistrationReviewNotice(tx:any,customerId:number) {
  await tx.execute(sql`INSERT IGNORE INTO customerRegistrationNoticeOutbox (customerId)
    SELECT customerId FROM customerRegistrationReviews WHERE customerId=${customerId} AND status='pending'`);
}
export async function reconcileRegistrationReviewNotices(dbArg?:any) {
  if(draining)return;
  draining=true;
  try{
    const db=dbArg||await getDb() as any;
    if(!db)return;
    await ensureRegistrationNoticeTable(db);
    const [due]=await db.execute(sql`SELECT customerId FROM customerRegistrationNoticeOutbox
      WHERE (state IN ('pending','retry') AND nextAttemptAt<=NOW()) OR (state='sending' AND leaseUntil<NOW())
      ORDER BY customerId LIMIT 20`);
    for(const item of due as any[]){
      const id=Number(item.customerId);
      const [claim]=await db.execute(sql`UPDATE customerRegistrationNoticeOutbox SET state='sending',attempts=attempts+1,leaseUntil=DATE_ADD(NOW(),INTERVAL 5 MINUTE)
        WHERE customerId=${id} AND ((state IN ('pending','retry') AND nextAttemptAt<=NOW()) OR (state='sending' AND leaseUntil<NOW()))`);
      if(Number(claim?.affectedRows||0)!==1)continue;
      try{
        const [[customer]]=await db.execute(sql`SELECT c.id,c.name,c.phone,c.email FROM customers c
          INNER JOIN customerRegistrationReviews r ON r.customerId=c.id
          WHERE c.id=${id} AND c.deletedAt IS NULL AND COALESCE(c.blocked,0)=0 AND r.status='pending' LIMIT 1`);
        if(!customer){
          await db.execute(sql`UPDATE customerRegistrationNoticeOutbox SET state='skipped',leaseUntil=NULL WHERE customerId=${id} AND state='sending'`);
          continue;
        }
        const [[setting]]=await db.execute(sql`SELECT value FROM appSettings WHERE \`key\`='contact_email' LIMIT 1`);
        const configured=String(setting?.value||"").trim();
        const to=/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(configured)?configured:DEFAULT_TO;
        await sendMailDirect({to,...buildRegistrationReviewNotice(customer)});
        await db.execute(sql`UPDATE customerRegistrationNoticeOutbox SET state='accepted',acceptedAt=NOW(),leaseUntil=NULL WHERE customerId=${id} AND state='sending'`);
      }catch{
        await db.execute(sql`UPDATE customerRegistrationNoticeOutbox SET state='retry',nextAttemptAt=DATE_ADD(NOW(),INTERVAL 5 MINUTE),leaseUntil=NULL WHERE customerId=${id} AND state='sending'`);
        console.warn("[registration-review-notice] entrega pendente; nova tentativa agendada",id);
      }
    }
  }finally{draining=false}
}
export function startRegistrationReviewNoticeWorker(){
  if(started)return;
  started=true;
  const tick=()=>void reconcileRegistrationReviewNotices().catch(()=>console.warn("[registration-review-notice] consulta indisponível"));
  setTimeout(tick,4000).unref?.();
  setInterval(tick,30000).unref?.();
}
