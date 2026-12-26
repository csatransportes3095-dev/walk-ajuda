import { sql } from "drizzle-orm";
import { aliases,boundList,rows,storedBrazilPhone } from "./h2-auto-group-monitor-customer";
import { parseCustomerCodeLabel } from "./h2-auto-group-monitor-code";

type Db=NonNullable<Awaited<ReturnType<typeof import("./db").getDb>>>;
type Candidate={id:number;phone:string;customerNumber:number|null;name:string;blocked:number};
type ContactNameResult=
  | {status:"invalid_phone"|"not_found"|"ambiguous_phone"|"blocked"|"missing_code"|"duplicate_code"|"invalid_name"}
  | {status:"matched";phone:string;customerNumber:number;name:string;contactName:string};

/** A separate ADM directory lookup. Input is a phone independently supplied
 * by the operator from the WhatsApp contact details. No member/group IDs,
 * nickname matching, monitor write, consent grant, or Android contact access. */
export async function prepareMonitorContactName(db:Db,rawPhone:string):Promise<ContactNameResult>{
  const phone=storedBrazilPhone(rawPhone);
  if(!phone)return {status:"invalid_phone"};
  const candidates=rows<Candidate>(await db.execute(sql`SELECT id,phone,customerNumber,name,blocked FROM customers
    WHERE deletedAt IS NULL AND REGEXP_REPLACE(phone,'[^0-9]','') IN (${boundList(aliases([phone]))})
    LIMIT 2`));
  if(!candidates.length)return {status:"not_found"};
  if(candidates.length!==1||storedBrazilPhone(candidates[0].phone)!==phone)return {status:"ambiguous_phone"};
  const c=candidates[0];
  if(Number(c.blocked)!==0)return {status:"blocked"};
  const code=Number(c.customerNumber);
  if(!Number.isSafeInteger(code)||code<=0||code>2147483647)return {status:"missing_code"};
  const sameCode=rows<{id:number}>(await db.execute(sql`SELECT id FROM customers
    WHERE deletedAt IS NULL AND customerNumber=${code} LIMIT 2`));
  if(sameCode.length!==1||Number(sameCode[0].id)!==Number(c.id))return {status:"duplicate_code"};
  const name=String(c.name??"").trim().replace(/\s+/gu," ");
  // Respect the existing names-only label contract. Do not silently truncate
  // an official name or invent a code/first name.
  const contactName=String(code)+" "+name;
  const parsed=parseCustomerCodeLabel(contactName);
  if(!name||contactName.length>64||/[\u0000-\u001f\u007f]/.test(contactName)||
      contactName.replace(/\D/g,"").length>=8||parsed?.code!==code)
    return {status:"invalid_name"};
  return {status:"matched",phone,customerNumber:code,name,contactName};
}
