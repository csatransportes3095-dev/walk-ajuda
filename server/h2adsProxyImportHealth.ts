import { createHash } from "node:crypto";
import { inArray } from "drizzle-orm";
import { h2AdsProxyPool } from "../drizzle/schema";
import { getDb } from "./db";
import { importH2AdsProxyPool } from "./h2adsProxyPool";
import { classifyH2AdsRouteFailure, isH2AdsPublicIpAddress, validateH2AdsProxyRoute } from "./h2adsProxyValidation";
import { parseH2AdsProxyInput, type H2AdsProxyProtocol, type ParsedH2AdsProxy } from "../shared/h2adsProxyInput";
import { H2ADS_PROXY_IMPORT_BATCH_SIZE, type H2AdsImportHealthCounts } from "../shared/h2adsProxyImportPolicy";

let importing=false;
// The protected importer is authoritative for duplicate checks and encryption.
function fingerprint(parsed:ParsedH2AdsProxy) {
  return createHash("sha256").update([parsed.protocol,parsed.host,String(parsed.port),parsed.username,parsed.password].join("\u001f"),"utf8").digest("hex");
}
type Candidate={index:number;line:string;parsed:ParsedH2AdsProxy;fingerprint:string};
type Decision="approved"|"failed"|"inconclusive";

async function check(candidate:Candidate):Promise<Decision> {
  try {
    // Existing neutral connectivity verifier only. No browser launch,
    // site-specific checks, proxy swaps, or modification of active routes.
    const observed=await validateH2AdsProxyRoute(candidate.parsed,{preflightTcp:true,timeoutMs:8000});
    return isH2AdsPublicIpAddress(observed.ip)?"approved":"inconclusive";
  }catch(error){
    const failure=classifyH2AdsRouteFailure(error);
    // A failed current attempt is not proof of permanent unavailability.
    return failure.code==="proxy_authentication"||failure.code==="proxy_unreachable"?"failed":"inconclusive";
  }
}

export async function importVerifiedH2AdsProxyPool(input:{proxies:string;proxyProtocol:H2AdsProxyProtocol}):Promise<H2AdsImportHealthCounts&{total:number;retryIndices:number[]}> {
  const lines=input.proxies.split(/\r?\n/).map(line=>line.trim()).filter(Boolean);
  if(!lines.length||lines.length>H2ADS_PROXY_IMPORT_BATCH_SIZE)throw new Error("Envie até 4 linhas por etapa de validação.");
  if(importing)throw new Error("Outra validação está em andamento. Tente novamente.");
  importing=true;
  try{
    const db=await getDb();
    if(!db)throw new Error("DB unavailable");
    const counts={added:0,duplicates:0,invalid:0,failed:0,inconclusive:0};
    const seen=new Set<string>();
    const candidates:Candidate[]=[];
    const retryIndices:number[]=[];
    for(const [index,line] of lines.entries()){
      let parsed:ParsedH2AdsProxy;
      try{parsed=parseH2AdsProxyInput(line,input.proxyProtocol)}catch{counts.invalid++;continue}
      const key=fingerprint(parsed);
      if(seen.has(key)){counts.duplicates++;continue}
      seen.add(key);
      candidates.push({index,line,parsed,fingerprint:key});
    }
    const existing=candidates.length?await db.select({fingerprint:h2AdsProxyPool.fingerprint}).from(h2AdsProxyPool)
      .where(inArray(h2AdsProxyPool.fingerprint,candidates.map(candidate=>candidate.fingerprint))):[];
    const existingKeys=new Set(existing.map(row=>row.fingerprint));
    const newCandidates=candidates.filter(candidate=>{
      if(existingKeys.has(candidate.fingerprint)){counts.duplicates++;return false}
      return true;
    });
    const approved:string[]=[];
    // At most two simultaneous health checks per server process.
    for(let offset=0;offset<newCandidates.length;offset+=2){
      const batch=newCandidates.slice(offset,offset+2);
      const decisions=await Promise.all(batch.map(check));
      decisions.forEach((decision,index)=>{
        const candidate=batch[index];
        if(decision==="approved")approved.push(candidate.line);
        else if(decision==="failed")counts.failed++;
        else{counts.inconclusive++;retryIndices.push(candidate.index)}
      });
    }
    if(approved.length){
      const saved=await importH2AdsProxyPool({proxies:approved.join("\n"),proxyProtocol:input.proxyProtocol});
      counts.added+=saved.added;
      counts.duplicates+=saved.duplicates;
      counts.invalid+=saved.invalid;
    }
    return {...counts,total:lines.length,retryIndices};
  }catch{
    throw new Error("Não foi possível concluir a validação da fila. As linhas sem confirmação podem ser reenviadas com segurança.");
  }finally{importing=false}
}
