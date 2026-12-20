/** Dedicated server-created proof namespace. Malformed markers fail closed. */
export function isCustomerInterestProof(value:unknown):boolean {
  return typeof value==="string" && value.includes("/loan-interest-proofs/v1/");
}
export function readCustomerInterestProof(value:unknown) {
  if(!isCustomerInterestProof(value))return null;
  try {
    const url=new URL(String(value));
    if(url.protocol!=="https:"||url.search||url.hash||url.username||url.password)return null;
    const m=/\/loan-interest-proofs\/v1\/(\d+)\/(\d+)\/(\d+)\/(\d+)-(\d{4}-\d{2}-\d{2})-([a-f0-9-]{36})\.(?:jpg|png|webp|pdf)$/.exec(url.pathname);
    if(!m)return null;
    const [clientId,loanId,installmentId,amountCents]=m.slice(1,5).map(Number);
    if(![clientId,loanId,installmentId,amountCents].every(n=>Number.isSafeInteger(n)&&n>0))return null;
    return {clientId,loanId,installmentId,amountCents,quoteDate:m[5]};
  }catch{return null;}
}
