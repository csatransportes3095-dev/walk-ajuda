import { randomUUID } from "node:crypto";
import { sql } from "drizzle-orm";
import { getDb } from "./db";
import { getAdminJwtSecret } from "./adminJwt";
import { isSystemRestoreLocked } from "./backupRestoreService";
import { openDestination } from "./validraFinanceDestination";
import { ensureDestinationStorage } from "./validraFinanceDestinationStore";
import { previewCredentials,requestDestinationPreview,unavailable,isPreviewAmount,type PreviewAttempt,type OfficialOrderPreview } from "./validraFinanceDestinationPreview";
import type { FinanceDestinationPreviewResult } from "../shared/validraFinanceDestinationPreview";

type DB=NonNullable<Awaited<ReturnType<typeof getDb>>>;
type Candidate={revision:string|null;sealed_candidate:string|null};
type Gate={revision:string|null;credential_tag:string|null;operation_id:string|null;attempt_id:string|null;started_ms:number|string;next_ms:number|string;retry_same:number};
const now=()=>Date.now();
export async function ensurePreviewGate(db:DB){
  await db.execute(sql`CREATE TABLE IF NOT EXISTS validra_finance_destination_preview_gate (
    id INT PRIMARY KEY, revision CHAR(36) NULL, credential_tag CHAR(64) NULL,
    operation_id VARCHAR(64) NULL, attempt_id CHAR(36) NULL, started_ms BIGINT NOT NULL DEFAULT 0,
    next_ms BIGINT NOT NULL DEFAULT 0, retry_same TINYINT NOT NULL DEFAULT 0
  ) ENGINE=InnoDB`);
  await db.execute(sql`INSERT IGNORE INTO validra_finance_destination_preview_gate(id) VALUES(1)`);
}
// No recipient details or provider preview ID are stored. Only rate control.
export async function validateFinanceDestination(revision:string,deps={transport:fetch,now},amountCents=500,onReady?:(data:OfficialOrderPreview&{credentialTag:string})=>void):Promise<FinanceDestinationPreviewResult>{
  if(!isPreviewAmount(amountCents))return unavailable("invalid_request");
  if(isSystemRestoreLocked())return unavailable("unavailable");
  const credentials=previewCredentials(),secret=getAdminJwtSecret();
  if(!credentials||!secret)return unavailable("not_configured");
  const db=await getDb();if(!db)return unavailable("unavailable");
  await ensureDestinationStorage(db);await ensurePreviewGate(db);
  const acquired=await db.transaction(async tx=>{
    if(isSystemRestoreLocked())return {error:unavailable("unavailable")} as const;
    const [candidates]=await tx.execute(sql`SELECT revision,sealed_candidate FROM validra_finance_destination_candidate WHERE id=1 FOR UPDATE`);
    const candidate=(candidates as unknown as Candidate[])[0];
    if(!candidate||candidate.revision!==revision||!candidate.sealed_candidate)return {error:unavailable("destination_changed")} as const;
    const [rows]=await tx.execute(sql`SELECT * FROM validra_finance_destination_preview_gate WHERE id=1 FOR UPDATE`);
    const gate=(rows as unknown as Gate[])[0];if(!gate)throw Error("preview_gate_unavailable");
    const time=deps.now(),next=Number(gate.next_ms);
    if(!Number.isSafeInteger(next)||next<0)throw Error("preview_gate_invalid");
    if(next>time)return {error:unavailable("wait",new Date(next).toISOString())} as const;
    // Reuse same body, revision and credentials on uncertain results.
    // Idempotency is documented for 72h; never retry a changed destination.
    // Bind the exact amount to the existing durable operation ID without a schema
    // migration. The legacy format represented only the fixed R$5 preview.
    const prefix="pvw-h2-"+amountCents+"-";
    const legacy=amountCents===500&&/^pvw-h2-[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(gate.operation_id??"");
    const matchesAmount=legacy||Boolean(gate.operation_id?.startsWith(prefix));
    const same=Boolean(gate.retry_same&&gate.operation_id&&matchesAmount&&gate.revision===revision&&gate.credential_tag===credentials.tag&&time-Number(gate.started_ms)<72*3600000);
    const operationId=same?gate.operation_id!:prefix+randomUUID();
    const attemptId=randomUUID(),started=same?Number(gate.started_ms):time;
    let key:string;
    try{key=openDestination(candidate.sealed_candidate,secret,revision).key;}
    catch{return {error:unavailable("candidate_unreadable")} as const;}
    await tx.execute(sql`UPDATE validra_finance_destination_preview_gate SET revision=${revision},credential_tag=${credentials.tag},operation_id=${operationId},attempt_id=${attemptId},started_ms=${started},next_ms=${time+300000},retry_same=1 WHERE id=1`);
    return {key,operationId,attemptId} as const;
  });
  if("error" in acquired)return acquired.error!;
  let attempt:PreviewAttempt;
  let captured:OfficialOrderPreview|undefined;
  if(isSystemRestoreLocked())return unavailable("unavailable");
  try{attempt=await requestDestinationPreview({revision,key:acquired.key,idem:acquired.operationId,credentials,amountCents},deps.transport,deps.now,onReady?value=>{captured=value;}:undefined);}
  catch{attempt={result:unavailable("unavailable"),retrySame:true,notBeforeMs:deps.now()+300000};}
  return db.transaction(async tx=>{
    if(isSystemRestoreLocked())return unavailable("unavailable");
    const [candidates]=await tx.execute(sql`SELECT revision,sealed_candidate FROM validra_finance_destination_candidate WHERE id=1 FOR UPDATE`);
    const candidate=(candidates as unknown as Candidate[])[0];
    const [rows]=await tx.execute(sql`SELECT * FROM validra_finance_destination_preview_gate WHERE id=1 FOR UPDATE`);
    const gate=(rows as unknown as Gate[])[0];
    if(!gate||gate.attempt_id!==acquired.attemptId)return unavailable("destination_changed");
    await tx.execute(sql`UPDATE validra_finance_destination_preview_gate SET next_ms=${Math.max(Number(gate.next_ms),attempt.notBeforeMs)},retry_same=${attempt.retrySame?1:0} WHERE id=1`);
    if(!candidate||candidate.revision!==revision||!candidate.sealed_candidate)return unavailable("destination_changed");
    if(attempt.result.status==="ready"&&captured&&onReady)onReady({...captured,credentialTag:credentials.tag});
    return attempt.result;
  });
}
