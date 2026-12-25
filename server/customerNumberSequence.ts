import { sql } from "drizzle-orm";
import { TRPCError } from "@trpc/server";

export const CUSTOMER_NUMBER_SEQUENCE_START = 470;
export const RESERVED_CUSTOMER_NUMBER = 99999;

export function pickNextCustomerNumber(
  rows: Array<{ customerNumber?: number | string | null }>,
): number {
  const used = new Set(
    rows
      .map((row) => Number(row.customerNumber))
      .filter(
        (value) =>
          Number.isInteger(value) &&
          value >= CUSTOMER_NUMBER_SEQUENCE_START &&
          value !== RESERVED_CUSTOMER_NUMBER,
      ),
  );

  let next = CUSTOMER_NUMBER_SEQUENCE_START;
  while (used.has(next) || next === RESERVED_CUSTOMER_NUMBER) next += 1;
  return next;
}

type Db=NonNullable<Awaited<ReturnType<typeof import("./db").getDb>>>;
type Tx=Parameters<Parameters<Db["transaction"]>[0]>[0];
const schemaPromises=new WeakMap<object,Promise<void>>();

function selectedRows(result:unknown):Array<Record<string,unknown>> {
  if(!Array.isArray(result)||!Array.isArray(result[0]))throw new Error("Resposta inválida da sequência de cadastro.");
  return result[0] as Array<Record<string,unknown>>;
}

/** Only number-changing flows initialize this infrastructure; ordinary reads
 * of customers/orders remain unchanged. No alteration of legacy customers. */
async function ensureCustomerNumberSchema(db:Db) {
  let ready=schemaPromises.get(db);
  if(!ready){
    ready=(async()=>{
      await db.execute(sql`CREATE TABLE IF NOT EXISTS customerNumberAllocationGuard (
        id INT NOT NULL PRIMARY KEY,
        revision BIGINT NOT NULL DEFAULT 0
      ) ENGINE=InnoDB`);
      await db.execute(sql`CREATE TABLE IF NOT EXISTS customerNumberChangeAudit (
        id BIGINT NOT NULL AUTO_INCREMENT PRIMARY KEY,
        customerId INT NOT NULL,
        previousNumber INT NULL,
        newNumber INT NOT NULL,
        changedBy VARCHAR(128) NOT NULL,
        changeKind VARCHAR(24) NOT NULL,
        changedAt TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
        KEY idx_customer_number_audit_customer (customerId,id),
        KEY idx_customer_number_audit_previous (previousNumber)
      ) ENGINE=InnoDB`);
    })().catch(error=>{schemaPromises.delete(db);throw error;});
    schemaPromises.set(db,ready);
  }
  await ready;
}

/** One transactional guard for all runtime issuers. A concurrent transaction
 * must acquire this row before it picks a number; no connection-scoped lock or
 * process-local mutex. An optimistic conflict also aborts the whole write. */
export async function withCustomerNumberAllocation<T>(db:Db,operation:(tx:Tx)=>Promise<T>):Promise<T> {
  await ensureCustomerNumberSchema(db);
  return db.transaction(async tx=>{
    await tx.execute(sql`INSERT INTO customerNumberAllocationGuard (id,revision)
      VALUES (1,1) ON DUPLICATE KEY UPDATE revision=revision+1`);
    return operation(tx);
  });
}

/** Official first-free sequence, including archived/deleted customers. A
 * number replaced by this feature is retired rather than given to a different
 * customer. Caller must hold the allocation guard until the number is saved. */
export async function generateNextCustomerNumber(tx:Tx):Promise<number> {
  const used=selectedRows(await tx.execute(sql`
    SELECT customerNumber FROM customers
    WHERE customerNumber IS NOT NULL
      AND customerNumber >= ${CUSTOMER_NUMBER_SEQUENCE_START}
      AND customerNumber <> ${RESERVED_CUSTOMER_NUMBER}
    ORDER BY customerNumber ASC FOR UPDATE
  `));
  const retired=selectedRows(await tx.execute(sql`
    SELECT previousNumber AS customerNumber FROM customerNumberChangeAudit
    WHERE previousNumber >= ${CUSTOMER_NUMBER_SEQUENCE_START}
      AND previousNumber <> ${RESERVED_CUSTOMER_NUMBER}
    FOR UPDATE
  `));
  const next=pickNextCustomerNumber([...used,...retired] as Array<{customerNumber?:number|string|null}>);
  if(!Number.isSafeInteger(next)||next>2147483647)throw new Error("Sequência de cadastro esgotada.");
  return next;
}

type ChangeInput={customerId:number;expectedNumber?:number|null;confirmed?:true};
export async function assignCustomerNumber(db:Db,input:ChangeInput,actor:string,regenerate=false) {
  if(!Number.isSafeInteger(input.customerId)||input.customerId<=0||
      !actor.trim()||actor.length>128||
      (regenerate&&(input.confirmed!==true||input.expectedNumber==null||!Number.isInteger(input.expectedNumber))))
    throw new TRPCError({code:"BAD_REQUEST",message:"Confirme a correção do número atual."});
  return withCustomerNumberAllocation(db,async tx=>{
    const current=selectedRows(await tx.execute(sql`
      SELECT id,customerNumber FROM customers WHERE id=${input.customerId}
      AND deletedAt IS NULL LIMIT 1 FOR UPDATE
    `))[0];
    if(!current)throw new TRPCError({code:"NOT_FOUND",message:"Cadastro não encontrado."});
    const old=current.customerNumber==null?null:Number(current.customerNumber);
    if(!regenerate&&old!==null)return {success:true,customerId:input.customerId,customerNumber:old,previousNumber:old,unchanged:true};
    if(regenerate&&old!==input.expectedNumber)
      throw new TRPCError({code:"CONFLICT",message:"O número do cadastro mudou. Atualize a tela antes de refazer."});
    const next=await generateNextCustomerNumber(tx);
    if(next===old)throw new Error("O novo número precisa ser diferente.");
    await tx.execute(sql`UPDATE customers SET customerNumber=${next},updatedAt=NOW()
      WHERE id=${input.customerId} AND deletedAt IS NULL`);
    const refreshed=selectedRows(await tx.execute(sql`SELECT customerNumber FROM customers
      WHERE id=${input.customerId} AND deletedAt IS NULL FOR UPDATE`))[0];
    if(Number(refreshed?.customerNumber)!==next)throw new Error("Número não confirmado após gravação.");
    await tx.execute(sql`INSERT INTO customerNumberChangeAudit
      (customerId,previousNumber,newNumber,changedBy,changeKind)
      VALUES (${input.customerId},${old},${next},${actor},${regenerate?"regenerated":"assigned"})`);
    return {success:true,customerId:input.customerId,customerNumber:next,previousNumber:old,unchanged:false};
  });
}
