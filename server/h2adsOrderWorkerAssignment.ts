import { eq } from "drizzle-orm";
import { h2AdsInstanceWorkerAssignments, h2AdsInstanceBrowserRuns } from "../drizzle/schema";
import { getDb } from "./db";
import { autoProvisionH2AdsInstance, getH2AdsAutoWorkerStatus, type H2AdsAutoProvisionResult } from "./h2adsAutoProvisioning";

/** Only an unassigned instance without an operational run may receive this
 * fallback assignment. Never move an existing profile or queue a command. */
export async function assignWalk1ToUnassignedH2AdsInstance(instanceId: number) {
  const db = await getDb();
  if (!db) throw new Error("Banco H2ADS indisponível.");
  const worker = await getH2AdsAutoWorkerStatus();
  if (!worker.found || worker.id === null) throw new Error("Worker WALK1 ativo não encontrado.");
  const [existing] = await db.select({workerId:h2AdsInstanceWorkerAssignments.workerId})
    .from(h2AdsInstanceWorkerAssignments).where(eq(h2AdsInstanceWorkerAssignments.instanceId,instanceId)).limit(1);
  if (existing) {
    if (existing.workerId !== worker.id) throw new Error("A instância já possui outro Worker. A atribuição foi preservada.");
    return {workerId:worker.id,online:worker.online};
  }
  const [run] = await db.select({id:h2AdsInstanceBrowserRuns.id})
    .from(h2AdsInstanceBrowserRuns).where(eq(h2AdsInstanceBrowserRuns.instanceId,instanceId)).limit(1);
  if (run) throw new Error("A instância possui histórico operacional. Revise a atribuição no H2ADS.");
  // The unique instance key prevents replacement even if another administrator
  // assigns the instance between the read and insert.
  await db.insert(h2AdsInstanceWorkerAssignments).values({instanceId,workerId:worker.id})
    .onDuplicateKeyUpdate({set:{instanceId}});
  const [assigned] = await db.select({workerId:h2AdsInstanceWorkerAssignments.workerId})
    .from(h2AdsInstanceWorkerAssignments).where(eq(h2AdsInstanceWorkerAssignments.instanceId,instanceId)).limit(1);
  if (assigned?.workerId !== worker.id) throw new Error("A atribuição mudou. Nenhum Worker existente foi substituído.");
  return {workerId:worker.id,online:worker.online};
}

/** Only called after the new linked-order instance is created. Preserve the
 * original automatic provisioning, including all route and preparation guards.
 * If it cannot prepare, recover just the assignment in this same request.
 * Do not retry network selection, reserve a proxy, or launch a browser here. */
export async function provisionH2AdsOrderInstance(instanceId:number):Promise<H2AdsAutoProvisionResult> {
  let result:H2AdsAutoProvisionResult;
  try {
    result=await autoProvisionH2AdsInstance(instanceId);
  } catch(error) {
    result={status:"worker_unavailable",instanceId,message:error instanceof Error?error.message:"Instância criada, mas a preparação automática não foi concluída."};
  }
  if(result.status==="preparing" || result.status==="reconnecting")return result;
  try{
    const assignment=await assignWalk1ToUnassignedH2AdsInstance(instanceId);
    return {...result,workerId:assignment.workerId,message:result.message+" WALK1 atribuído"+(assignment.online?".":" (offline).")+" A preparação continua condicionada a proxy aprovado e Worker online."};
  }catch{
    // No successful assignment is claimed if it was not confirmed. Preserve the
    // original failure and the real state visible in the dashboard.
    return result;
  }
}
