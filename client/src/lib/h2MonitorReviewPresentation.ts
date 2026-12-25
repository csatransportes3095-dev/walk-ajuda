/** Presentation only: never infer identity or grant authorization from a review. */
export type MonitorRegistryCheck="matched"|"name_mismatch"|"duplicate_registry"|"not_found"|"blocked"|"unavailable";
export type MonitorReferenceConflict={
  code:number;total:number;outsideReport:number;
  observations:{label:string;selected:boolean;count:number;first:number;last:number}[];
  review?:{states:{referenceKey:string;canMark:boolean;reviewedAt:number|null}[];outcome:"none"|"marked"|"undone"|"stale"};
  canResolve?:boolean;registryCheck?:MonitorRegistryCheck;
};
export type MonitorReferenceRow={
  referenceArchived?:boolean;referenceReviewed?:boolean;customerStatus:string;
};
export function monitorReferenceStatus(row:MonitorReferenceRow){
  if(row.referenceArchived===true)return "archived" as const;
  if(row.referenceReviewed===true)return "reviewed" as const;
  if(row.customerStatus==="ambiguous")return "pending" as const;
  if(row.customerStatus==="code_missing")return "no-code" as const;
  return "observed" as const;
}

/** Preserve server ordering and opaque keys. Incomplete metadata is not
 * permission to archive, restore, or call a history resolved. */
export function summarizeMonitorReferenceReview(conflict:MonitorReferenceConflict){
  const states=conflict.review?.states;
  const metadataReady=!!states&&states.length===conflict.observations.length&&
    states.every(s=>typeof s.referenceKey==="string"&&s.referenceKey.length>0)&&
    new Set(states.map(s=>s.referenceKey)).size===states.length;
  const entries=conflict.observations.map((observation,index)=>({
    observation,index,mark:metadataReady?states![index]:undefined,
  }));
  const active=entries.filter(e=>e.mark?.reviewedAt==null);
  const archived=entries.filter(e=>e.mark?.reviewedAt!=null);
  const resolved=metadataReady&&conflict.canResolve===true&&conflict.outsideReport===0&&
    conflict.total===entries.length&&active.length===1&&active[0].observation.selected;
  const pending=active.filter(e=>e.mark?.canMark===true).length;
  return {active,archived,resolved,metadataReady,pending,
    unresolved:!resolved&&(active.length>1||conflict.outsideReport>0||!metadataReady)};
}
