import './siteAccessTimeoutCompat';
export const SITE_LOGOUT_PENDING='h2_site_logout_pending';
export const SITE_HAD_CUSTOMER='h2_site_had_customer_session';
export const SITE_LOGOUT_EVENT='h2-site-access-logout';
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
export async function closeSiteAccessSession(customerToken:string,fetcher:typeof fetch=fetch):Promise<void> {
  try{localStorage.setItem(SITE_LOGOUT_PENDING,String(Date.now()));}catch{}
  // Preserve the existing customer's logout operation when its bearer is available.
  // Even when that route is unavailable, closing the outer site authorization is mandatory.
  if(customerToken) {
    await fetcher('/api/trpc/customerPassword.logout',{
      method:'POST',credentials:'same-origin',headers:{'Content-Type':'application/json'},
      body:JSON.stringify({json:{token:customerToken}}),signal:AbortSignal.timeout(10000),
    }).catch(()=>undefined);
  }
  const response=await fetcher('/api/site-access/logout',{
    method:'POST',credentials:'same-origin',headers:{'Content-Type':'application/json'},body:'{}',signal:AbortSignal.timeout(15000),
  });
  if(!response.ok)throw new Error('SITE_LOGOUT_NOT_CONFIRMED');
  clearSiteCustomerState();
  try{localStorage.removeItem(SITE_LOGOUT_PENDING);localStorage.setItem('h2_site_logout_at',String(Date.now()));}catch{}
  window.dispatchEvent(new Event(SITE_LOGOUT_EVENT));
}

// A site challenge is not customer logout. Reuse only the same bearer
// independently matched by the server to the newly verified email.
export function finishSiteAccessVerification(customerToken:string, customerSessionReusable:unknown):boolean {
  const current=localStorage.getItem('cp_token')||'';
  // Do not clear a replacement token, or complete a verification over a logout.
  if(current!==customerToken||localStorage.getItem(SITE_LOGOUT_PENDING))return false;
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

