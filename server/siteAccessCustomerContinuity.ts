import { getVerifiedCustomerOtpSession, isCustomerOtpModeEnabled } from './customerOtpAccess';

/** Only a valid existing OTP session belonging to the newly verified site
 * email may be reused. Never issue or extend a customer session here. */
export async function canReuseCustomerSessionAfterSiteCode(db:unknown,token:unknown,verifiedEmail:string):Promise<boolean>{
  if(!isCustomerOtpModeEnabled()||typeof token!=='string'||!/^h2otp_[a-f0-9]{64}$/.test(token))return false;
  try{
    const customer=await getVerifiedCustomerOtpSession(db,token);
    return !!customer&&typeof customer.email==='string'&&customer.email===verifiedEmail;
  }catch{
    // Site access remains independently authorized; never reuse an
    // unverified customer session when the customer database is unavailable.
    return false;
  }
}
