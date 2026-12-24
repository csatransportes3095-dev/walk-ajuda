import { randomUUID } from "node:crypto";
import { sql } from "drizzle-orm";
import { getDb } from "./db";
import { getAdminJwtSecret } from "./adminJwt";
import { isSystemRestoreLocked } from "./backupRestoreService";
import { destinationChange, maskDestination, normalizeDestination, openDestination, sealDestination } from "./validraFinanceDestination";
import type { FinanceDestinationChange, FinanceDestinationView } from "../shared/validraFinanceDestination";
type DB=NonNullable<Awaited<ReturnType<typeof getDb>>>;
type Row={revision:string|null;sealed_candidate:string|null;saved_at:string|null};
function assertUnlocked(){if(isSystemRestoreLocked())throw Error("destination_storage_unavailable");}
async function database(){assertUnlocked();const db=await getDb();if(!db)throw Error("destination_storage_unavailable");return db;}
export async function ensureDestinationStorage(db:DB){
  await db.execute(sql`CREATE TABLE IF NOT EXISTS validra_finance_destination_candidate (
    id INT PRIMARY KEY, revision CHAR(36) NULL, sealed_candidate TEXT NULL, saved_at VARCHAR(32) NULL
  ) ENGINE=InnoDB`);
  await db.execute(sql`INSERT IGNORE INTO validra_finance_destination_candidate(id) VALUES(1)`);
}
function view(row:Row,secret:string|null):FinanceDestinationView {
  const result:FinanceDestinationView={revision:row.revision,candidate:null,storageIssue:null,bankVerified:false,payoutEnabled:false};
  if(row.sealed_candidate===null)return result;
  try{
    if(!secret||!row.revision||!row.saved_at)throw Error("candidate_unreadable");
    const candidate=openDestination(row.sealed_candidate,secret,row.revision);
    result.candidate={kind:candidate.kind,maskedKey:maskDestination(candidate.kind,candidate.key),savedAt:row.saved_at};
  }catch{result.storageIssue="candidate_unreadable";}
  return result;
}
export async function readFinanceDestination():Promise<FinanceDestinationView>{
  const db=await database();await ensureDestinationStorage(db);
  const [rows]=await db.execute(sql`SELECT revision,sealed_candidate,saved_at FROM validra_finance_destination_candidate WHERE id=1`);
  const row=(rows as unknown as Row[])[0];if(!row)throw Error("destination_storage_unavailable");
  return view(row,getAdminJwtSecret());
}
export async function changeFinanceDestination(raw:FinanceDestinationChange):Promise<FinanceDestinationView>{
  const parsed=destinationChange.safeParse(raw);if(!parsed.success)throw Error("invalid_destination");
  const change=parsed.data;
  const secret=getAdminJwtSecret();if(!secret)throw Error("destination_storage_unavailable");
  const candidate=change.action==="save"?{kind:change.kind,key:normalizeDestination(change.kind,change.key)}:null;
  const db=await database();await ensureDestinationStorage(db);
  return db.transaction(async tx=>{
    assertUnlocked();
    const [rows]=await tx.execute(sql`SELECT revision,sealed_candidate,saved_at FROM validra_finance_destination_candidate WHERE id=1 FOR UPDATE`);
    const row=(rows as unknown as Row[])[0];
    if(!row)throw Error("destination_storage_unavailable");
    if(row.revision!==change.expectedRevision)throw Error("destination_conflict");
    const revision=randomUUID(),savedAt=candidate?new Date().toISOString():null;
    const sealed=candidate?sealDestination(candidate,secret,revision):null;
    assertUnlocked();
    await tx.execute(sql`UPDATE validra_finance_destination_candidate SET revision=${revision},sealed_candidate=${sealed},saved_at=${savedAt} WHERE id=1`);
    return view({revision,sealed_candidate:sealed,saved_at:savedAt},secret);
  });
}
