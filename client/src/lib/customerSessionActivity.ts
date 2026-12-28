export type CustomerActivityRenewal={token:string;nextAt:number};

// No timer or passive refresh: callers supply time only on actual user activity.
export function beginCustomerActivityRenewal(previous:CustomerActivityRenewal|null,token:string,now:number):CustomerActivityRenewal|null{
  if(!token||(previous?.token===token&&now<previous.nextAt))return null;
  return {token,nextAt:now+5*60*1000};
}
export function finishCustomerActivityRenewal(current:CustomerActivityRenewal|null,attempt:CustomerActivityRenewal,success:boolean,now:number):CustomerActivityRenewal|null{
  // A late response from another token or attempt cannot change its cooldown.
  if(current!==attempt)return current;
  return {token:attempt.token,nextAt:now+(success?5*60*1000:15_000)};
}

// The browser's canonical credential wins over every module-local hint.
// This is only a stale-response fence, never proof of authentication.
// A legacy fallback is considered only when the caller has never observed
// the central credential for its mounted session.
export function customerSessionResponseDisposition(expected:string,central:string,legacyAtStartup=""):"current"|"replaced"|"missing"{
  if(central)return central===expected?"current":"replaced";
  return expected&&legacyAtStartup===expected?"current":"missing";
}
export function removeMatchingCustomerSessionValue(storage:Pick<Storage,"getItem"|"removeItem">,key:string,expected:string):void{
  if(expected&&storage.getItem(key)===expected)storage.removeItem(key);
}
export function onCustomerSessionResume(check:()=>void):()=>void{
  const storage=(event:StorageEvent)=>{if(event.key==="cp_token"||event.key===null)check();};
  const visible=()=>{if(document.visibilityState==="visible")check();};
  window.addEventListener("storage",storage);
  window.addEventListener("pageshow",check);
  window.addEventListener("focus",check);
  document.addEventListener("visibilitychange",visible);
  check();
  return ()=>{
    window.removeEventListener("storage",storage);
    window.removeEventListener("pageshow",check);
    window.removeEventListener("focus",check);
    document.removeEventListener("visibilitychange",visible);
  };
}
