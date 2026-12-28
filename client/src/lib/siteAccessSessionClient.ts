import './siteAccessTimeoutCompat';
export const SITE_LOGOUT_PENDING='h2_site_logout_pending';
export const SITE_HAD_CUSTOMER='h2_site_had_customer_session';
export const SITE_LOGOUT_EVENT='h2-site-access-logout';
export const SITE_LOGOUT_GENERATION='h2_site_logout_generation';
const LEGACY_SITE_LOGOUT_FINGERPRINT='h2_site_logout_fingerprint';
export const SITE_VERIFICATION_GENERATION='h2_site_verification_generation';
const SITE_VERIFICATION_LATEST='h2_site_verification_latest';
const SITE_VERIFICATION_PENDING_PREFIX='h2_site_verification_pending:';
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
type PendingLogout={generation:string;fingerprint:string};
function parsePendingLogout(value:string):PendingLogout|null{
  try{
    const record=JSON.parse(value) as PendingLogout;
    if(typeof record.generation!=='string'||!record.generation||typeof record.fingerprint!=='string')return null;
    if(record.fingerprint&&!/^[a-f0-9]{64}$/.test(record.fingerprint))return null;
    return record;
  }catch{return null;}
}
export async function closeSiteAccessSession(customerToken:string,fetcher:typeof fetch=fetch):Promise<void> {
  const observed=localStorage.getItem(SITE_LOGOUT_PENDING)||'';
  const observedGeneration=siteLogoutGeneration();
  // Compute proof BEFORE publication. Other tabs see either no operation or
  // a complete, immutable generation + proof, never an uninitialized logout.
  const fingerprint=await logoutFingerprint(customerToken);
  let pending=localStorage.getItem(SITE_LOGOUT_PENDING)||'';
  if(observed&&pending!==observed)return;
  if(!pending&&observedGeneration!==siteLogoutGeneration())return;
  let original=customerToken;
  if(!pending){
    if(original&&!fingerprint)throw new Error('SITE_LOGOUT_PROOF_UNAVAILABLE');
    const generation=Date.now().toString(36)+'-'+Math.random().toString(36).slice(2);
    pending=JSON.stringify({generation,fingerprint});
    localStorage.setItem(SITE_LOGOUT_GENERATION,generation);
    localStorage.setItem(SITE_LOGOUT_PENDING,pending);
  }else{
    const record=parsePendingLogout(pending);
    // Old clients published a numeric marker without reliable proof. Never
    // treat the currently installed bearer as the original in that case.
    if(!record||!fingerprint||record.fingerprint!==fingerprint)original='';
  }
  if(localStorage.getItem(SITE_LOGOUT_PENDING)!==pending)return;
  if(original) {
    await fetcher('/api/trpc/customerPassword.logout',{
      method:'POST',credentials:'same-origin',headers:{'Content-Type':'application/json'},
      body:JSON.stringify({json:{token:original}}),signal:AbortSignal.timeout(10000),
    }).catch(()=>undefined);
  }
  if(localStorage.getItem(SITE_LOGOUT_PENDING)!==pending)return;
  const response=await fetcher('/api/site-access/logout',{
    method:'POST',credentials:'same-origin',headers:{'Content-Type':'application/json'},body:'{}',signal:AbortSignal.timeout(15000),
  });
  if(!response.ok)throw new Error('SITE_LOGOUT_NOT_CONFIRMED');
  if(localStorage.getItem(SITE_LOGOUT_PENDING)!==pending)return;
  const current=localStorage.getItem('cp_token')||'';
  if(!current||(original&&current===original))clearSiteCustomerState();
  localStorage.removeItem(LEGACY_SITE_LOGOUT_FINGERPRINT);
  localStorage.setItem('h2_site_logout_at',String(Date.now()));
  localStorage.removeItem(SITE_LOGOUT_PENDING);
  window.dispatchEvent(new Event(SITE_LOGOUT_EVENT));
}

// Each in-flight verification has its own key: finishing A cannot remove B.
// Keep cookie revision separate from in-flight attempts, and identify the
// latest attempt independently from response ordering.
function activeSiteVerifications():string[]{
  const now=Date.now(),active:string[]=[],expired:string[]=[];
  for(let i=0;i<localStorage.length;i++){
    const key=localStorage.key(i);
    if(!key?.startsWith(SITE_VERIFICATION_PENDING_PREFIX))continue;
    const marker=key.slice(SITE_VERIFICATION_PENDING_PREFIX.length);
    const started=Number(localStorage.getItem(key));
    if(!Number.isFinite(started)||now-started>=60_000)expired.push(key);
    else active.push(marker);
  }
  for(const key of expired)localStorage.removeItem(key);
  return active.sort();
}
export function siteVerificationGeneration():string {
  return JSON.stringify([localStorage.getItem(SITE_VERIFICATION_GENERATION)||'',localStorage.getItem(SITE_VERIFICATION_LATEST)||'',activeSiteVerifications()]);
}
export function beginSiteVerification():string {
  const now=Date.now(),marker=now.toString(36)+'-'+Math.random().toString(36).slice(2);
  localStorage.setItem(SITE_VERIFICATION_PENDING_PREFIX+marker,String(now));
  localStorage.setItem(SITE_VERIFICATION_LATEST,marker);
  activeSiteVerifications();
  return marker;
}
export function completeSiteVerification(marker:string,receipt:string):boolean {
  // A completed response changes the cookie even if its attempt was older.
  // Only remove its own pending key, not a different verification's marker.
  localStorage.setItem(SITE_VERIFICATION_GENERATION,'receipt:'+receipt);
  localStorage.removeItem(SITE_VERIFICATION_PENDING_PREFIX+marker);
  return localStorage.getItem(SITE_VERIFICATION_LATEST)===marker&&activeSiteVerifications().length===0;
}
export function abandonSiteVerification(marker:string):void {
  localStorage.removeItem(SITE_VERIFICATION_PENDING_PREFIX+marker);
}
export function currentSiteVerificationResult(snapshot:string,receipt:string):boolean {
  if(snapshot!==siteVerificationGeneration()||activeSiteVerifications().length>0)return false;
  if(!/^[a-f0-9]{64}$/.test(receipt))return false;
  const revision=localStorage.getItem(SITE_VERIFICATION_GENERATION)||'';
  // Abandoned/old-client markers can be rechecked against the authoritative
  // server cookie; a known cookie revision must match the actual receipt.
  return !revision.startsWith('receipt:')||revision==='receipt:'+receipt;
}
export function mayDiscardCustomerForVerification(marker:string,attemptReceipt:string,resultReceipt:string):boolean{
  return localStorage.getItem(SITE_VERIFICATION_LATEST)===marker&&attemptReceipt===resultReceipt&&activeSiteVerifications().length===0;
}

// A settled cookie can authorize site-only access even when an older
// verification finished last. A nonempty rejected credential, however, must
// not be cleared by a superseded attempt. Return to explicit identification.
export function siteContinuityDisposition(snapshot:string,receipt:string,customerToken:string,reusable:unknown,marker:string,attemptReceipt:string):'retry'|'identify'|'accept'{
  if(typeof reusable!=='boolean'||snapshot!==siteVerificationGeneration()||activeSiteVerifications().length>0)return 'retry';
  if(customerToken!== (localStorage.getItem('cp_token')||''))return 'retry';
  if(!/^[a-f0-9]{64}$/.test(receipt))return 'retry';
  // A response may have installed a server cookie even when its tab closed
  // before recording the receipt. A stable mismatch must offer a fresh
  // identity check, never an endless retry or an unverified token deletion.
  if(!currentSiteVerificationResult(snapshot,receipt))return 'identify';
  if(customerToken&&reusable===false&&!mayDiscardCustomerForVerification(marker,attemptReceipt,receipt))return 'identify';
  return 'accept';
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

