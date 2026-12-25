import { sql } from "drizzle-orm";
import { getDb, getCurrentSubOrderStatusSnapshot } from "./db";

// A guide's saved phone is a historical snapshot, not an authorization
// source. Do not guess from the last digits or discard a mobile ninth digit.
export function normalizeGuideOrderPhone(value:string|null|undefined):string {
  let digits=String(value??"").replace(/\D/g,"");
  if((digits.length===12||digits.length===13)&&digits.startsWith("55"))digits=digits.slice(2);
  return /^\d{10,11}$/.test(digits)?digits:"";
}
type GuideKey={registrationId:number;subOrderIndex:number;orderNumber:number|null};
type OwnerSnapshot={phone:string;orderNumber:number;status:string};
type Registration={phone:string};
type CurrentOrder={orderNumber:number|null;customerPhone:string;status:string};
export function verifyGuideOwner(
  key:GuideKey,registration:Registration|null,current:CurrentOrder|null,hidden:boolean,
  sessionPhone?:string,
):OwnerSnapshot|null {
  if(!Number.isSafeInteger(key.registrationId)||key.registrationId<=0||
    !Number.isSafeInteger(key.subOrderIndex)||key.subOrderIndex<0||hidden||!registration||!current||
    !Number.isSafeInteger(current.orderNumber)||Number(current.orderNumber)<=0||
    key.orderNumber!==current.orderNumber)return null;
  const phone=normalizeGuideOrderPhone(registration.phone);
  if(!phone||phone!==normalizeGuideOrderPhone(current.customerPhone)||
    (sessionPhone!==undefined&&phone!==normalizeGuideOrderPhone(sessionPhone)))return null;
  return {phone,orderNumber:current.orderNumber!,status:current.status};
}
export async function resolveGuideOrderOwner(key:GuideKey,sessionPhone?:string):Promise<OwnerSnapshot|null>{
  const db=await getDb() as any;
  if(!db)return null;
  const [[registration],current,[hidden]]=await Promise.all([
    db.execute(sql`SELECT phone FROM accessCodePhones WHERE id=${key.registrationId} AND deletedAt IS NULL LIMIT 1`),
    getCurrentSubOrderStatusSnapshot(key.registrationId,key.subOrderIndex),
    db.execute(sql`SELECT 1 FROM hiddenSubOrders WHERE registrationId=${key.registrationId} AND subOrderIndex=${key.subOrderIndex} LIMIT 1`),
  ]);
  return verifyGuideOwner(key,registration?.[0]??null,current,Boolean(hidden?.length),sessionPhone);
}
export async function resolveGuideOrderIdentityForAdmin(key:GuideKey):Promise<OwnerSnapshot|null>{
  // The browser may omit the number when opening a legacy card. Derive it
  // from the order snapshot, but never silently substitute a different number.
  if(key.orderNumber!==null)return resolveGuideOrderOwner(key);
  const current=await getCurrentSubOrderStatusSnapshot(key.registrationId,key.subOrderIndex);
  if(!current?.orderNumber)return null;
  return resolveGuideOrderOwner({...key,orderNumber:current.orderNumber});
}
export function guideWithCurrentOwner<T extends {customerPhone:string}>(record:T,owner:OwnerSnapshot):T{
  // Keep the old representation for the SAME number so its learning hash
  // is preserved. A genuinely different phone starts its own learning state.
  return normalizeGuideOrderPhone(record.customerPhone)===owner.phone?record:{...record,customerPhone:owner.phone};
}
