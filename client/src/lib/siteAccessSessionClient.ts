import './siteAccessTimeoutCompat';
export const SITE_LOGOUT_PENDING='h2_site_logout_pending';
export const SITE_HAD_CUSTOMER='h2_site_had_customer_session';
export const SITE_LOGOUT_EVENT='h2-site-access-logout';
export const SITE_LOGOUT_GENERATION='h2_site_logout_generation';
const SITE_LOGOUT_FINGERPRINT='h2_site_logout_fingerprint';
export const SITE_VERIFICATION_GENERATION='h2_site_verification_generation';
export const SITE_LATE_REVOCATION='h2_site_late_revocation';
export const SITE_CUSTOMER_RESET='h2_site_customer_reset';
const SITE_RESET_SEEN='h2_site_customer_reset_seen';
export function clearSiteCustomerState():void {
  // Do not clear admin sessions, preferences, photos, drafts or unrelated storage.
  try {
    for(const key of ['cp_token','walk_access_granted','walk_access_code','walk_access_type','walk_access_expires','walk_client_phone'])localStorage.removeItem(key);
    for(const key of ['ot_searchPhone','ot_phoneInput','ot_searched','ot_adm','h2_customer_return_to',SITE_HAD_CUSTOMER])sessionStorage.removeItem(key);
  }catch{}
}
export function siteCustomerLogoutDetected(previousToken:string,currentToken:string,hadCustomer:boolean):boolean {
  return (!!previousToken||hadCustomer)&&!currentToken;
}
export function siteSessionDeadlineExpired(expiresAt:unknown,now=Date.now()):boolean {
  return typeof expiresAt!=='number'||!Number.isFinite(expiresAt)||expiresAt<=now;
}
export function siteLogoutGeneration():string {
  // Include the old completion marker for tabs still using the previous UI.
  return (localStorage.getItem(SITE_LOGOUT_GENERATION)||'')+'|'+(localStorage.getItem('h2_site_logout_at')||'');
}
export function siteLogoutInterrupted(generation:string):boolean {
  return generation!==siteLogoutGeneration()||!!localStorage.getItem(SITE_LOGOUT_PENDING);
}
export async function revokeLateSiteVerification(receipt:string,fetcher:typeof fetch=fetch):Promise<void>{
  if(!/^[a-f0-9]{64}$/.test(receipt))throw new Error('INVALID_VERIFICATION_RECEIPT');
  localStorage.setItem(SITE_LATE_REVOCATION,receipt);
  const response=await fetcher('/api/site-access/logout',{
    method:'POST',credentials:'same-origin',headers:{'Content-Type':'application/json'},
    body:JSON.stringify({verificationReceipt:receipt}),signal:AbortSignal.timeout(15000),
  });
  if(!response.ok)throw new Error('SITE_LOGOUT_NOT_CONFIRMED');
  // Never clear a customer bearer here. Another tab may have logged in.
  if(localStorage.getItem(SITE_LATE_REVOCATION)===receipt)localStorage.removeItem(SITE_LATE_REVOCATION);
}
// Do not persist a second copy of a bearer. The fingerprint identifies only
// the credential whose logout is pending; unavailable proof means site-only retry.
async function logoutFingerprint(token:string):Promise<string>{
  if(!token||!globalThis.crypto?.subtle)return '';
  try{
    const hash=await globalThis.crypto.subtle.digest('SHA-256',new TextEncoder().encode(token));
    return Array.from(new Uint8Array(hash),byte=>byte.toString(16).padStart(2,'0')).join('');
  }catch{return '';}
}
export async function closeSiteAccessSession(customerToken:string,fetcher:typeof fetch=fetch):Promise<void> {
  let generation=localStorage.getItem(SITE_LOGOUT_PENDING)||'';
  let original=customerToken;
  if(!generation){
    generation=Date.now().toString(36)+'-'+Math.random().toString(36).slice(2);
    localStorage.setItem(SITE_LOGOUT_GENERATION,generation);
    localStorage.removeItem(SITE_LOGOUT_FINGERPRINT);
    localStorage.setItem(SITE_LOGOUT_PENDING,generation);
    const fingerprint=await logoutFingerprint(original);
    if(fingerprint&&localStorage.getItem(SITE_LOGOUT_PENDING)===generation)
      localStorage.setItem(SITE_LOGOUT_FINGERPRINT,generation+':'+fingerprint);
  }else{
    const fingerprint=await logoutFingerprint(original);
    if(!fingerprint||localStorage.getItem(SITE_LOGOUT_FINGERPRINT)!==generation+':'+fingerprint)
      original='';
  }
  // A concurrently completed retry may already have closed the original site.
  if(localStorage.getItem(SITE_LOGOUT_PENDING)!==generation)return;
  // Never send a newer customer's credential when retrying an older logout.
  // If the original is unavailable, retry only outer-site revocation.
  if(original) {
    await fetcher('/api/trpc/customerPassword.logout',{
      method:'POST',credentials:'same-origin',headers:{'Content-Type':'application/json'},
      body:JSON.stringify({json:{token:original}}),signal:AbortSignal.timeout(10000),
    }).catch(()=>undefined);
  }
  if(localStorage.getItem(SITE_LOGOUT_PENDING)!==generation)return;
  const response=await fetcher('/api/site-access/logout',{
    method:'POST',credentials:'same-origin',headers:{'Content-Type':'application/json'},body:'{}',signal:AbortSignal.timeout(15000),
  });
  if(!response.ok)throw new Error('SITE_LOGOUT_NOT_CONFIRMED');
  // Do not complete a superseded logout or erase its replacement credential.
  if(localStorage.getItem(SITE_LOGOUT_PENDING)!==generation)return;
  const current=localStorage.getItem('cp_token')||'';
  if(!current||(original&&current===original))clearSiteCustomerState();
  localStorage.removeItem(SITE_LOGOUT_FINGERPRINT);
  localStorage.setItem('h2_site_logout_at',String(Date.now()));
  localStorage.removeItem(SITE_LOGOUT_PENDING);
  window.dispatchEvent(new Event(SITE_LOGOUT_EVENT));
}

// The site cookie is shared across tabs but HTTP responses can be delayed.
export function siteVerificationGeneration():string {
  return localStorage.getItem(SITE_VERIFICATION_GENERATION)||'';
}
export function beginSiteVerification():string {
  const marker='pending:'+Date.now().toString(36)+'-'+Math.random().toString(36).slice(2);
  localStorage.setItem(SITE_VERIFICATION_GENERATION,marker);
  return marker;
}
export function completeSiteVerification(marker:string,receipt:string):boolean {
  const current=siteVerificationGeneration();
  const own=current===marker;
  // Every successful cookie issuance invalidates continuity responses already
  // in flight. Only a non-superseded verification may use its direct result.
  localStorage.setItem(SITE_VERIFICATION_GENERATION,own?'done:'+receipt:'changed:'+receipt);
  return own;
}
export function abandonSiteVerification(marker:string):void {
  if(siteVerificationGeneration()===marker)
    localStorage.setItem(SITE_VERIFICATION_GENERATION,'changed:'+marker);
}
export function currentSiteVerificationResult(snapshot:string,receipt:string):boolean {
  if(snapshot!==siteVerificationGeneration())return false;
  // An abandoned tab must not permanently block continuation. After the
  // verification request's 20s timeout plus a grace period, an unchanged
  // marker may be rechecked against the current server-authorized cookie.
  if(snapshot.startsWith('pending:')){
    const started=parseInt(snapshot.slice(8).split('-')[0],36);
    if(!Number.isFinite(started)||Date.now()-started<60_000)return false;
  }
  if(!/^[a-f0-9]{64}$/.test(receipt))return false;
  return !snapshot.startsWith('done:')||snapshot==='done:'+receipt;
}

// A site challenge is not customer logout. Reuse only the same bearer
// independently matched by the server to the newly verified email.
export function finishSiteAccessVerification(customerToken:string, customerSessionReusable:unknown, generation=siteLogoutGeneration()):boolean {
  const current=localStorage.getItem('cp_token')||'';
  // Do not clear a replacement token, or complete a verification over a logout.
  if(current!==customerToken||siteLogoutInterrupted(generation))return false;
  if(current&&customerSessionReusable!==true&&customerSessionReusable!==false)return false;
  if(customerSessionReusable!==true){
    // Publish the reset before removing the credential so other tabs will not
    // mistake an identity change for a manual logout. Mark completion even
    // when browser storage throws; protected tabs recheck on the next load.
    const generation=Date.now().toString(36)+'-'+Math.random().toString(36).slice(2);
    localStorage.setItem(SITE_CUSTOMER_RESET,'pending:'+generation);
    try{clearSiteCustomerState();}
    finally{localStorage.setItem(SITE_CUSTOMER_RESET,'done:'+generation);}
  }
  sessionStorage.removeItem(SITE_HAD_CUSTOMER);
  return true;
}

// Per-tab consumption also works after a tab was frozen or restored from cache.
export function synchronizeSiteCustomerReset(): 'pending'|'reset'|'none' {
  const marker=localStorage.getItem(SITE_CUSTOMER_RESET)||'';
  if(marker.startsWith('pending:'))return 'pending';
  if(!marker.startsWith('done:')||sessionStorage.getItem(SITE_RESET_SEEN)===marker)return 'none';
  sessionStorage.setItem(SITE_RESET_SEEN,marker);
  sessionStorage.removeItem(SITE_HAD_CUSTOMER);
  return 'reset';
}

