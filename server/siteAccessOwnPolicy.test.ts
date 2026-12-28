import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { SITE_CODE_LENGTH, SITE_CODE_ALPHABET, SITE_ACCESS_LIFETIME_MS, normalizeSiteCode, validSiteCode, displaySiteCode, siteAccessReturnPath } from '../shared/siteAccessCodePolicy';
import { clearSiteCustomerState, closeSiteAccessSession, finishSiteAccessVerification, synchronizeSiteCustomerReset, SITE_CUSTOMER_RESET, siteLogoutGeneration, siteLogoutInterrupted, siteVerificationGeneration, beginSiteVerification, completeSiteVerification, abandonSiteVerification, currentSiteVerificationResult, mayDiscardCustomerForVerification, siteContinuityDisposition, revokeLateSiteVerification, SITE_LATE_REVOCATION, SITE_LOGOUT_PENDING, SITE_HAD_CUSTOMER, siteCustomerLogoutDetected, siteSessionDeadlineExpired } from '../client/src/lib/siteAccessSessionClient';
function storage(){const values=new Map<string,string>();return {get length(){return values.size;},key:(index:number)=>Array.from(values.keys())[index]??null,getItem:(key:string)=>values.get(key)??null,setItem:(key:string,value:string)=>values.set(key,value),removeItem:(key:string)=>{values.delete(key);}};}
beforeEach(()=>{vi.stubGlobal('localStorage',storage());vi.stubGlobal('sessionStorage',storage());vi.stubGlobal('window',{dispatchEvent:vi.fn()});});
afterEach(()=>{vi.unstubAllGlobals();vi.restoreAllMocks();});
describe('own site code presentation',()=>{
  it('uses exactly six decimal digits and keeps the 24-hour access lifetime',()=>{expect(SITE_CODE_LENGTH).toBe(6);expect(SITE_CODE_ALPHABET).toBe('0123456789');expect(SITE_ACCESS_LIFETIME_MS).toBe(86400000);});
  it('normalizes pasted separators without losing leading zeroes or converting letters',()=>{expect(normalizeSiteCode(' 012-345 ')).toBe('012345');expect(normalizeSiteCode('oIl')).toBe('oIl');expect(validSiteCode(normalizeSiteCode('o12345'))).toBe(false);});
  it.each(['000000','012345','123456','999999'])('accepts exactly six numeric characters %s',value=>expect(validSiteCode(value)).toBe(true));
  it.each(['','12345','1234567','1234ABCDEFGH','<script>x</script>','12345A','１２３４５６','1e0000','+12345'])('rejects nonnumeric, old or wrong-size code %s',value=>expect(validSiteCode(value)).toBe(false));
  it('displays the six digits without hyphens or other characters',()=>expect(displaySiteCode('012345')).toBe('012345'));
  it.each([null,undefined,123456,{},'1'.repeat(81)])('safely rejects nontext or oversized input %j',value=>expect(normalizeSiteCode(value)).toBe(''));
  it.each([null,'https://evil.test','//evil.test','/\\evil.test','/admin/login','/api/ping','/site-access','/\nattack'])('blocks unsafe return paths %s',value=>expect(siteAccessReturnPath(value)).toBe('/'));
  it('keeps a valid same-site destination',()=>expect(siteAccessReturnPath('/acompanhar?pedido=1')).toBe('/acompanhar?pedido=1'));
});
describe('site session logout and absolute expiry',()=>{
  it('detects removal of a customer token, including after a reload',()=>{expect(siteCustomerLogoutDetected('old','',false)).toBe(true);expect(siteCustomerLogoutDetected('','',true)).toBe(true);});
  it('does not mistake an authorized visitor without a customer account for logout',()=>{expect(siteCustomerLogoutDetected('','',false)).toBe(false);expect(siteCustomerLogoutDetected('old','new',true)).toBe(false);});
  it.each([null,undefined,NaN,Infinity,'100',99,100])('fails closed for invalid or expired deadline %s',value=>expect(siteSessionDeadlineExpired(value,100)).toBe(true));
  it('does not expire an otherwise valid future deadline',()=>expect(siteSessionDeadlineExpired(101,100)).toBe(false));
  it('only clears customer login state, preserving unrelated/admin storage',()=>{
    for(const key of ['cp_token','walk_access_granted','admin_token','saved_draft'])localStorage.setItem(key,'keep-or-clear');
    sessionStorage.setItem(SITE_HAD_CUSTOMER,'1');sessionStorage.setItem('admin_preference','keep');
    clearSiteCustomerState();expect(localStorage.getItem('cp_token')).toBeNull();expect(localStorage.getItem('walk_access_granted')).toBeNull();
    expect(localStorage.getItem('admin_token')).toBe('keep-or-clear');expect(localStorage.getItem('saved_draft')).toBe('keep-or-clear');expect(sessionStorage.getItem('admin_preference')).toBe('keep');
  });
  it('keeps only the same customer bearer explicitly revalidated by the server',()=>{
    localStorage.setItem('cp_token','existing');sessionStorage.setItem(SITE_HAD_CUSTOMER,'1');
    finishSiteAccessVerification('existing',true);
    expect(localStorage.getItem('cp_token')).toBe('existing');
    expect(sessionStorage.getItem(SITE_HAD_CUSTOMER)).toBeNull();
  });
  it('clears only a credential explicitly rejected by the server',()=>{
    localStorage.setItem('cp_token','existing');
    expect(finishSiteAccessVerification('existing',false)).toBe(true);
    expect(localStorage.getItem('cp_token')).toBeNull();
    expect(localStorage.getItem(SITE_CUSTOMER_RESET)).toMatch(/^done:/);
    expect(synchronizeSiteCustomerReset()).toBe('reset');
    expect(synchronizeSiteCustomerReset()).toBe('none');
  });
  it.each([undefined,'true',null])('preserves credentials for inconclusive validation: %s',value=>{
    localStorage.setItem('cp_token','existing');
    expect(finishSiteAccessVerification('existing',value)).toBe(false);
    expect(localStorage.getItem('cp_token')).toBe('existing');
  });
  it('preserves a newer token even when the request had no token',()=>{
    localStorage.setItem('cp_token','new');
    expect(finishSiteAccessVerification('old',true)).toBe(false);
    expect(finishSiteAccessVerification('',undefined)).toBe(false);
    expect(localStorage.getItem('cp_token')).toBe('new');
  });
  it('never completes verification over pending explicit logout',()=>{
    localStorage.setItem('cp_token','existing');localStorage.setItem(SITE_LOGOUT_PENDING,'1');
    expect(finishSiteAccessVerification('existing',true)).toBe(false);
    expect(localStorage.getItem('cp_token')).toBe('existing');
    expect(localStorage.getItem(SITE_LOGOUT_PENDING)).toBe('1');
  });
  it('consumes verification-driven reset per tab instead of triggering logout',()=>{
    sessionStorage.setItem(SITE_HAD_CUSTOMER,'1');
    localStorage.setItem(SITE_CUSTOMER_RESET,'pending:generation');
    expect(synchronizeSiteCustomerReset()).toBe('pending');
    localStorage.setItem(SITE_CUSTOMER_RESET,'done:generation');
    expect(synchronizeSiteCustomerReset()).toBe('reset');
    expect(sessionStorage.getItem(SITE_HAD_CUSTOMER)).toBeNull();
    expect(synchronizeSiteCustomerReset()).toBe('none');
    sessionStorage.setItem(SITE_HAD_CUSTOMER,'1');
    expect(siteCustomerLogoutDetected('later-token','',true)).toBe(true);
  });
  it('rejects a delayed verification after a completed logout even if it had no bearer',async()=>{
    const before=siteLogoutGeneration();
    const fetcher=vi.fn().mockResolvedValue({ok:true});
    await closeSiteAccessSession('',fetcher);
    expect(siteLogoutInterrupted(before)).toBe(true);
    expect(finishSiteAccessVerification('',undefined,before)).toBe(false);
    localStorage.setItem('cp_token','replacement');
    expect(finishSiteAccessVerification('replacement',true,before)).toBe(false);
    expect(localStorage.getItem('cp_token')).toBe('replacement');
  });
  it('revokes only the late site receipt, preserves replacement bearer and retries after failure',async()=>{
    const receipt='a'.repeat(64);
    localStorage.setItem('cp_token','replacement');
    const fetcher=vi.fn().mockResolvedValueOnce({ok:false}).mockResolvedValueOnce({ok:true});
    await expect(revokeLateSiteVerification(receipt,fetcher)).rejects.toThrow('NOT_CONFIRMED');
    expect(localStorage.getItem(SITE_LATE_REVOCATION)).toBe(receipt);
    await revokeLateSiteVerification(receipt,fetcher);
    expect(localStorage.getItem(SITE_LATE_REVOCATION)).toBeNull();
    expect(localStorage.getItem('cp_token')).toBe('replacement');
    expect(fetcher.mock.calls.map(c=>c[0])).toEqual(['/api/site-access/logout','/api/site-access/logout']);
    expect(JSON.parse(fetcher.mock.calls[1][1].body)).toEqual({verificationReceipt:receipt});
    expect(window.dispatchEvent).not.toHaveBeenCalled();
  });
  it('preserves a customer credential replaced while logout was in flight',async()=>{
    localStorage.setItem('cp_token','old');
    const fetcher=vi.fn().mockResolvedValueOnce({ok:true}).mockImplementationOnce(async()=>{
      localStorage.setItem('cp_token','new');return {ok:true};
    });
    await closeSiteAccessSession('old',fetcher);
    expect(localStorage.getItem('cp_token')).toBe('new');
    expect(localStorage.getItem(SITE_LOGOUT_PENDING)).toBeNull();
  });
  it('does not revoke or clear a replacement token when retrying a failed logout',async()=>{
    localStorage.setItem('cp_token','original');
    const initial=vi.fn().mockResolvedValueOnce({ok:true}).mockResolvedValueOnce({ok:false});
    await expect(closeSiteAccessSession('original',initial)).rejects.toThrow('NOT_CONFIRMED');
    localStorage.setItem('cp_token','replacement');
    const retry=vi.fn().mockResolvedValue({ok:true});
    await closeSiteAccessSession('replacement',retry);
    expect(retry.mock.calls.map(c=>c[0])).toEqual(['/api/site-access/logout']);
    expect(localStorage.getItem('cp_token')).toBe('replacement');
    expect(localStorage.getItem(SITE_LOGOUT_PENDING)).toBeNull();
  });
  it('retries customer logout when the original credential is still available',async()=>{
    localStorage.setItem('cp_token','original');
    const initial=vi.fn().mockResolvedValueOnce({ok:true}).mockResolvedValueOnce({ok:false});
    await expect(closeSiteAccessSession('original',initial)).rejects.toThrow('NOT_CONFIRMED');
    const retry=vi.fn().mockResolvedValue({ok:true});
    await closeSiteAccessSession('original',retry);
    expect(retry.mock.calls.map(c=>c[0])).toEqual(['/api/trpc/customerPassword.logout','/api/site-access/logout']);
    expect(localStorage.getItem('cp_token')).toBeNull();
  });
  it('rejects continuity results superseded by another site verification',()=>{
    const first='a'.repeat(64),second='b'.repeat(64);
    const attempt=beginSiteVerification();
    expect(completeSiteVerification(attempt,first)).toBe(true);
    const snapshot=siteVerificationGeneration();
    expect(currentSiteVerificationResult(snapshot,first)).toBe(true);
    expect(currentSiteVerificationResult(snapshot,second)).toBe(false);
    const other=beginSiteVerification();
    expect(currentSiteVerificationResult(snapshot,first)).toBe(false);
    expect(completeSiteVerification(other,second)).toBe(true);
    expect(currentSiteVerificationResult(snapshot,first)).toBe(false);
    expect(currentSiteVerificationResult(siteVerificationGeneration(),second)).toBe(true);
  });
  it('recovers continuation when a verification tab was abandoned',()=>{
    vi.useFakeTimers();
    try{
      beginSiteVerification();const receipt='a'.repeat(64);
      expect(currentSiteVerificationResult(siteVerificationGeneration(),receipt)).toBe(false);
      vi.advanceTimersByTime(60_000);
      expect(currentSiteVerificationResult(siteVerificationGeneration(),receipt)).toBe(true);
    }finally{vi.useRealTimers();}
  });
  it('a superseded verification cannot use its direct response',()=>{
    const first=beginSiteVerification(),second=beginSiteVerification();
    expect(completeSiteVerification(second,'b'.repeat(64))).toBe(false);
    expect(currentSiteVerificationResult(siteVerificationGeneration(),'b'.repeat(64))).toBe(false);
    expect(completeSiteVerification(first,'a'.repeat(64))).toBe(false);
    expect(mayDiscardCustomerForVerification(first,'a'.repeat(64),'a'.repeat(64))).toBe(false);
    expect(mayDiscardCustomerForVerification(second,'b'.repeat(64),'a'.repeat(64))).toBe(false);
    const next=beginSiteVerification();const snapshot=siteVerificationGeneration();
    abandonSiteVerification(next);
    expect(siteVerificationGeneration()).not.toBe(snapshot);
  });
  it('publishes logout proof atomically before another tab can retry',async()=>{
    const nativeCrypto=globalThis.crypto;
    let release!:()=>void,entered!:()=>void;
    const gate=new Promise<void>(resolve=>{release=resolve;});
    const started=new Promise<void>(resolve=>{entered=resolve;});
    let calls=0;
    vi.stubGlobal('crypto',{subtle:{digest:async(algorithm:string,data:BufferSource)=>{
      if(++calls===1){entered();await gate;}
      return nativeCrypto.subtle.digest(algorithm,data);
    }}});
    localStorage.setItem('cp_token','original');
    const first=vi.fn().mockResolvedValue({ok:true});
    const second=vi.fn().mockResolvedValue({ok:true});
    const pending=closeSiteAccessSession('original',first);
    try{
      await started;
      expect(localStorage.getItem(SITE_LOGOUT_PENDING)).toBeNull();
      await closeSiteAccessSession('original',second);
      expect(second.mock.calls.map(c=>c[0])).toEqual(['/api/trpc/customerPassword.logout','/api/site-access/logout']);
    }finally{release();await pending;}
    expect(first).not.toHaveBeenCalled();
    expect(localStorage.getItem('cp_token')).toBeNull();
    expect(localStorage.getItem(SITE_LOGOUT_PENDING)).toBeNull();
  });
  it('keeps B pending when older verification A completes first',()=>{
    const first=beginSiteVerification(),second=beginSiteVerification();
    const a='a'.repeat(64),b='b'.repeat(64);
    expect(completeSiteVerification(first,a)).toBe(false);
    expect(currentSiteVerificationResult(siteVerificationGeneration(),a)).toBe(false);
    expect(mayDiscardCustomerForVerification(first,a,a)).toBe(false);
    expect(completeSiteVerification(second,b)).toBe(true);
    expect(currentSiteVerificationResult(siteVerificationGeneration(),b)).toBe(true);
    expect(mayDiscardCustomerForVerification(second,b,b)).toBe(true);
  });
  it('allows site-only access after out-of-order verification but preserves a mismatched customer bearer',()=>{
    const first=beginSiteVerification(),second=beginSiteVerification();
    const a='a'.repeat(64),b='b'.repeat(64);
    expect(completeSiteVerification(second,b)).toBe(false);
    expect(siteContinuityDisposition(siteVerificationGeneration(),b,'',false,second,b)).toBe('retry');
    expect(completeSiteVerification(first,a)).toBe(false);
    const snapshot=siteVerificationGeneration();
    expect(siteContinuityDisposition(snapshot,a,'',false,first,a)).toBe('accept');
    expect(siteContinuityDisposition(snapshot,a,'',false,second,b)).toBe('accept');
    localStorage.setItem('cp_token','replacement');
    expect(siteContinuityDisposition(snapshot,a,'replacement',false,first,a)).toBe('identify');
    expect(siteContinuityDisposition(snapshot,a,'replacement',false,second,b)).toBe('identify');
    expect(localStorage.getItem('cp_token')).toBe('replacement');
    expect(siteContinuityDisposition(snapshot,a,'replacement',true,second,b)).toBe('accept');
    expect(siteContinuityDisposition(snapshot,a,'',false,first,a)).toBe('retry');
  });
  it('recovers from a lost verification response without deleting the existing bearer',()=>{
    vi.useFakeTimers();
    try{
      const initial=beginSiteVerification(),oldReceipt='a'.repeat(64),serverReceipt='b'.repeat(64);
      expect(completeSiteVerification(initial,oldReceipt)).toBe(true);
      const abandoned=beginSiteVerification();
      localStorage.setItem('cp_token','replacement');
      expect(siteContinuityDisposition(siteVerificationGeneration(),serverReceipt,'replacement',false,initial,oldReceipt)).toBe('retry');
      vi.advanceTimersByTime(60_000);
      expect(siteContinuityDisposition(siteVerificationGeneration(),serverReceipt,'replacement',false,abandoned,oldReceipt)).toBe('identify');
      expect(siteContinuityDisposition(siteVerificationGeneration(),serverReceipt,'replacement',true,abandoned,oldReceipt)).toBe('identify');
      expect(localStorage.getItem('cp_token')).toBe('replacement');
    }finally{vi.useRealTimers();}
  });
  it('a legacy pending logout without proof never revokes a replacement customer credential',async()=>{
    localStorage.setItem(SITE_LOGOUT_PENDING,'legacy-marker');
    localStorage.setItem('cp_token','replacement');
    const fetcher=vi.fn().mockResolvedValue({ok:true});
    await closeSiteAccessSession('replacement',fetcher);
    expect(fetcher.mock.calls.map(c=>c[0])).toEqual(['/api/site-access/logout']);
    expect(localStorage.getItem('cp_token')).toBe('replacement');
    expect(localStorage.getItem(SITE_LOGOUT_PENDING)).toBeNull();
  });
  it('calls the server logout and only then clears the pending marker',async()=>{
    localStorage.setItem('cp_token','test-bearer');const fetcher=vi.fn().mockResolvedValue({ok:true});
    await closeSiteAccessSession('test-bearer',fetcher);expect(fetcher.mock.calls.map(c=>c[0])).toEqual(['/api/trpc/customerPassword.logout','/api/site-access/logout']);
    expect(localStorage.getItem(SITE_LOGOUT_PENDING)).toBeNull();expect(localStorage.getItem('cp_token')).toBeNull();expect(window.dispatchEvent).toHaveBeenCalledTimes(1);
  });
  it('closes site-only visitors without requiring a customer login',async()=>{
    const fetcher=vi.fn().mockResolvedValue({ok:true});await closeSiteAccessSession('',fetcher);expect(fetcher).toHaveBeenCalledTimes(1);expect(fetcher.mock.calls[0][0]).toBe('/api/site-access/logout');
  });
  it('keeps a block marker and does not claim logout success if server revocation fails',async()=>{
    const fetcher=vi.fn().mockResolvedValue({ok:false});await expect(closeSiteAccessSession('',fetcher)).rejects.toThrow('NOT_CONFIRMED');expect(localStorage.getItem(SITE_LOGOUT_PENDING)).not.toBeNull();expect(window.dispatchEvent).not.toHaveBeenCalled();
  });
  it('still revokes the site session when the old customer logout route is unavailable',async()=>{
    const fetcher=vi.fn().mockRejectedValueOnce(new Error('old route unavailable')).mockResolvedValueOnce({ok:true});
    await closeSiteAccessSession('test-bearer',fetcher);expect(fetcher).toHaveBeenCalledTimes(2);
  });
  it('installs the boundary above the application and maintains server checks',()=>{
    const main=readFileSync('client/src/main.tsx','utf8'),boundary=readFileSync('client/src/components/SiteAccessSessionBoundary.tsx','utf8');
    expect(main).toContain('<SiteAccessSessionBoundary onClear={()=>queryClient.clear()}>');
    expect(boundary).toContain("fetch('/api/site-access/session'");expect(boundary).toContain("window.addEventListener('storage'");expect(boundary).toContain('siteSessionDeadlineExpired(view.expiresAt)');
  });
});
