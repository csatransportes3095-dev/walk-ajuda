import { runValidraWorkerStage } from "./validraWorkerDiagnostics";
import {sql} from "drizzle-orm";
import {ensureValidraCartStorage,persistPaidValidraCart,releaseTerminalValidraCart} from "./validraCartPersistence";
import {fetchBoundValidraCharge} from "./validraAttemptStorage";
import {ValidraPayClient,validraChargeIsPaid,validraApiConfigured} from "./validraPay";
import {VALIDRA_CART_READY} from "./checkoutPaymentProvider";
import {processNextValidraNotice} from "./validraNoticeWorker";
import {processNextValidraSchedule} from "./validraScheduleWorker";

/** Reconcile after the browser closes. Never POST from a background worker. */
export async function processNextValidraCart(client=new ValidraPayClient()){
  const db=await runValidraWorkerStage("cart.storage",()=>ensureValidraCartStorage());
  // Preserve the existing 15-second poll reservation without a multi-table
  // locking read. The conditional primary-key update has exactly one winner
  // per due interval, including while the prior worker version drains.
  const job=await runValidraWorkerStage("cart.claim",async()=>{
    const [rows]=await runValidraWorkerStage("cart.claim_read",()=>db.execute(sql`SELECT p.external_id FROM validra_cart_post_claims p
      JOIN validra_checkout_attempts a ON a.external_id=p.external_id
      WHERE a.state='pending' AND a.registration_id IS NULL AND p.next_check_at<=CURRENT_TIMESTAMP(3)
      ORDER BY p.next_check_at,p.external_id LIMIT 8`));
    for(const candidate of rows as unknown as Array<{external_id:string}>){
      const [claim]=await runValidraWorkerStage("cart.claim_cas",()=>db.execute(sql`UPDATE validra_cart_post_claims
        SET next_check_at=CURRENT_TIMESTAMP(3)+INTERVAL 15 SECOND
        WHERE external_id=${candidate.external_id} AND next_check_at<=CURRENT_TIMESTAMP(3)`));
      if(Number((claim as unknown as {affectedRows:number}).affectedRows)!==1)continue;
      const [fresh]=await runValidraWorkerStage("cart.claim_confirm",()=>db.execute(sql`SELECT external_id,customer_id,amount_cents FROM validra_checkout_attempts
        WHERE external_id=${candidate.external_id} AND state='pending' AND registration_id IS NULL`));
      const row=(fresh as unknown as Array<{external_id:string;customer_id:number;amount_cents:number|string}>)[0];
      if(row)return row;
    }
    return null;
  });
  if(!job)return false;
  const charge=await runValidraWorkerStage("cart.provider_get",()=>fetchBoundValidraCharge(job.external_id,Number(job.customer_id),client));
  if(validraChargeIsPaid(charge,{externalId:job.external_id,amountCents:Number(job.amount_cents)}))
    await runValidraWorkerStage("cart.fulfill",()=>persistPaidValidraCart(job.external_id,charge));
  else await runValidraWorkerStage("cart.terminal",()=>releaseTerminalValidraCart(job.external_id,charge));
  return true;
}

export function startValidraCartWorker(){
  if(!VALIDRA_CART_READY||!validraApiConfigured())return;
  let running=false;
  const tick=async()=>{
    if(running)return;running=true;
    try{
      for(let i=0;i<5;i++)if(!await processNextValidraCart())break;
    }catch{console.warn("[ValidraPay] Cart reconciliation will retry");}
    try{for(let i=0;i<5;i++)if(!await processNextValidraNotice())break;}catch{console.warn("[ValidraPay] Cart notice will retry");}
    try{for(let i=0;i<5;i++)if(!await processNextValidraSchedule())break;}catch{console.warn("[ValidraPay] Cart schedule will retry");}
    finally{running=false;}
  };
  const timer=setInterval(()=>void tick(),15000);timer.unref();void tick();
}
