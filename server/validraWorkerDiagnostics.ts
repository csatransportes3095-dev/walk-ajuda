// Diagnostic output is deliberately limited to fixed stage/category names and
// bounded numeric codes. Never emit raw errors, SQL, charge IDs, payloads or PII.
export type ValidraWorkerStage =
  | "recovery.storage" | "recovery.post_order_review" | "recovery.pilot_storage"
  | "recovery.claim" | "recovery.claim_read" | "recovery.claim_cas" | "recovery.claim_confirm"
  | "recovery.snapshot" | "recovery.provider_get"
  | "recovery.terminal" | "recovery.fulfill" | "recovery.finish"
  | "cart.storage" | "cart.claim" | "cart.claim_read" | "cart.claim_cas" | "cart.claim_confirm"
  | "cart.provider_get" | "cart.fulfill" | "cart.terminal";

const allowedCodes = new Set([
  "ER_UNKNOWN_ERROR", "ER_PARSE_ERROR", "ER_NOT_SUPPORTED_YET",
  "ER_CANT_AGGREGATE_2COLLATIONS", "ER_BAD_FIELD_ERROR", "ER_NO_SUCH_TABLE",
  "ER_TABLEACCESS_DENIED_ERROR", "ER_DBACCESS_DENIED_ERROR", "ER_ACCESS_DENIED_ERROR",
  "ER_LOCK_WAIT_TIMEOUT", "ER_LOCK_DEADLOCK", "ER_QUERY_INTERRUPTED",
  "ER_DUP_ENTRY", "ER_LOCK_NOWAIT", "ECONNREFUSED", "ECONNRESET", "ETIMEDOUT",
  "PROTOCOL_CONNECTION_LOST", "ENOTFOUND",
]);
function boundedNumber(value:unknown,min:number,max:number):number|null{
  return typeof value==="number"&&Number.isInteger(value)&&value>=min&&value<=max?value:null;
}
export function validraWorkerDiagnostic(stage:ValidraWorkerStage,error:unknown){
  let current:unknown=error;
  let code:string|null=null,errno:number|null=null,httpStatus:number|null=null;
  let category:"unknown"|"unsupported_lock"|"unsupported_sql"|"collation"|"schema"|"permission"|"connection"|"provider_http"="unknown";
  for(let depth=0;depth<5&&current&&typeof current==="object";depth++){
    const value=current as {code?:unknown;errno?:unknown;status?:unknown;message?:unknown;cause?:unknown};
    if(typeof value.code==="string"&&allowedCodes.has(value.code))code=value.code;
    errno=boundedNumber(value.errno,1,65535)??errno;
    httpStatus=boundedNumber(value.status,100,599)??httpStatus;
    // Match only fixed diagnostic categories. No part of the message is returned.
    const message=typeof value.message==="string"?value.message:"";
    if(/not supported|unsupported|not implemented/i.test(message)){
      if(/skip locked|nowait|for update/i.test(message))category="unsupported_lock";
      else category="unsupported_sql";
    }else if(category==="unknown"&&/illegal mix of collations/i.test(message))category="collation";
    current=value.cause;
  }
  if(category==="unknown"){
    if(code==="ER_CANT_AGGREGATE_2COLLATIONS")category="collation";
    else if(code==="ER_NOT_SUPPORTED_YET")category="unsupported_sql";
    else if(code==="ER_BAD_FIELD_ERROR"||code==="ER_NO_SUCH_TABLE")category="schema";
    else if(code?.includes("ACCESS_DENIED"))category="permission";
    else if(code&&["ECONNREFUSED","ECONNRESET","ETIMEDOUT","ENOTFOUND","PROTOCOL_CONNECTION_LOST"].includes(code))category="connection";
    else if(httpStatus!==null)category="provider_http";
  }
  return {stage,category,code:code??"UNKNOWN",errno,httpStatus};
}
export async function runValidraWorkerStage<T>(stage:ValidraWorkerStage,work:()=>T|Promise<T>):Promise<T>{
  try{return await work();}
  catch(error){
    // Observability must not change a worker's recovery behavior.
    try{console.warn("[ValidraPay] worker stage failed",validraWorkerDiagnostic(stage,error));}catch{}
    throw error;
  }
}
