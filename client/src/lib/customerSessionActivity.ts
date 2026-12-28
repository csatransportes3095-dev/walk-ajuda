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
