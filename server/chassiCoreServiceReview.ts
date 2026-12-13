import type { Router, Request, Response, RequestHandler } from "express";
import { sql } from "drizzle-orm";
import { z } from "zod";
import { getDb } from "./db";

type Db = NonNullable<Awaited<ReturnType<typeof getDb>>>;
type Deps = {
  dbReady: () => Promise<Db>;
  accountForSession: (db: Db, req: Request) => Promise<{ id: number; phone: string } | undefined>;
  adminOnly: RequestHandler;
  handle: (fn: (req: Request, res: Response) => Promise<void>) => RequestHandler;
};
const modelCode = z.string().max(64).regex(/^(?:missing|[0-9]+(?:-[0-9]+)?|[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12})$/i);
const keySchema = z.object({
  accountId: z.number().int().positive().max(4294967295),
  brand: z.string().regex(/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i),
  model: modelCode,
  year: z.number().int().min(1980).max(2100),
  manufacture: z.number().int().min(1980).max(2100),
  day: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
}).strict();
const updateSchema = z.object({
  key: keySchema, status: z.enum(["pending","contact","closed"]),
  expectedRevision: z.number().int().min(0).max(2147483646),
}).strict();
let ready: Promise<void> | undefined;
async function ensure(db: Db) {
  if (!ready) ready = (async () => {
    await db.execute(sql`CREATE TABLE IF NOT EXISTS chassicore_service_review (
      account_id INT UNSIGNED NOT NULL,
      brand_code VARCHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
      model_code VARCHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
      model_year SMALLINT UNSIGNED NOT NULL,
      manufacture_year SMALLINT UNSIGNED NOT NULL,
      interest_day DATE NOT NULL,
      status VARCHAR(16) NOT NULL,
      revision INT UNSIGNED NOT NULL DEFAULT 1,
      updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
      PRIMARY KEY(account_id,brand_code,model_code,model_year,manufacture_year,interest_day),
      FOREIGN KEY(account_id,brand_code,model_code,model_year,manufacture_year,interest_day)
        REFERENCES chassicore_model_interest(account_id,brand_code,model_code,model_year,manufacture_year,interest_day) ON DELETE CASCADE
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`);
    await db.execute(sql`CREATE TABLE IF NOT EXISTS chassicore_service_review_history (
      id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
      account_id INT UNSIGNED NOT NULL,
      brand_code VARCHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
      model_code VARCHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
      model_year SMALLINT UNSIGNED NOT NULL,
      manufacture_year SMALLINT UNSIGNED NOT NULL,
      interest_day DATE NOT NULL,
      status VARCHAR(16) NOT NULL,
      revision INT UNSIGNED NOT NULL,
      created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
      UNIQUE KEY uq_chassicore_review_revision(account_id,brand_code,model_code,model_year,manufacture_year,interest_day,revision),
      FOREIGN KEY(account_id,brand_code,model_code,model_year,manufacture_year,interest_day)
        REFERENCES chassicore_model_interest(account_id,brand_code,model_code,model_year,manufacture_year,interest_day) ON DELETE CASCADE
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`);
  })().catch(e => { ready = undefined; throw e; });
  await ready;
}
function rows<T>(result: unknown): T[] { return (result as [T[]])[0]; }
function reject(res: Response, status: number, error: string) { res.status(status).json({ error }); }

// This queue records contact and closure only. No status represents ownership
// verification, payment, permission to release credentials, or delivery.
export function registerChassiCoreServiceReview(routes: Router, deps: Deps) {
  const { dbReady, accountForSession, adminOnly, handle } = deps;
  async function storage() { const db = await dbReady(); await ensure(db); return db; }
  const join = sql`LEFT JOIN chassicore_service_review r ON r.account_id=i.account_id AND r.brand_code=i.brand_code
    AND r.model_code=i.model_code AND r.model_year=i.model_year AND r.manufacture_year=i.manufacture_year AND r.interest_day=i.interest_day`;
  const fields = sql`i.account_id,i.brand_code,i.model_code,i.brand_name,i.model_name,i.model_year,i.manufacture_year,
    DATE_FORMAT(i.interest_day,'%Y-%m-%d') AS interest_day,COALESCE(r.status,'pending') AS status,COALESCE(r.revision,0) AS revision`;
  routes.get("/service/requests",handle(async(req,res)=>{
    const db=await storage(),account=await accountForSession(db,req);
    if(!account)return reject(res,401,"Entre novamente na sua conta.");
    const list=rows(await db.execute(sql`SELECT ${fields} FROM chassicore_model_interest i ${join}
      WHERE i.account_id=${account.id} ORDER BY i.created_at DESC,i.brand_code,i.model_code LIMIT 100`));
    res.json({requests:list});
  }));
  routes.get("/admin/service/requests",adminOnly,handle(async(req,res)=>{
    const filter=z.enum(["all","pending","contact","closed"]).default("pending").safeParse(req.query.status);
    if(!filter.success)return reject(res,400,"Filtro inválido.");
    const db=await storage();
    const condition=filter.data==="all"?sql`1=1`:sql`COALESCE(r.status,'pending')=${filter.data}`;
    const list=rows(await db.execute(sql`SELECT ${fields},a.phone,a.blocked FROM chassicore_model_interest i
      JOIN chassicore_accounts a ON a.id=i.account_id ${join} WHERE ${condition}
      ORDER BY i.created_at DESC,i.account_id,i.brand_code,i.model_code LIMIT 100`));
    res.json({requests:list});
  }));
  const historyKey = keySchema.omit({accountId:true}).extend({accountId:z.coerce.number().int().positive().max(4294967295).optional(),year:z.coerce.number().int().min(1980).max(2100),manufacture:z.coerce.number().int().min(1980).max(2100)}).strict();
  function history(admin:boolean){
    return handle(async(req,res)=>{
      const parsed=historyKey.safeParse(req.query);
      if(!parsed.success)return reject(res,400,"Consulta inválida.");
      const db=await storage();
      const account=admin?null:await accountForSession(db,req);
      if(!admin&&!account)return reject(res,401,"Entre novamente na sua conta.");
      const k=parsed.data,accountId=admin?k.accountId:account?.id;
      if(!accountId)return reject(res,400,"Conta inválida.");
      // A customer-supplied accountId never controls the query.
      const where=sql`account_id=${accountId} AND brand_code=${k.brand} AND model_code=${k.model}
        AND model_year=${k.year} AND manufacture_year=${k.manufacture} AND interest_day=${k.day}`;
      const original=rows<{created_at:unknown}>(await db.execute(sql`SELECT created_at FROM chassicore_model_interest WHERE ${where} LIMIT 1`))[0];
      if(!original)return reject(res,404,"Solicitação não encontrada.");
      const entries=rows<{status:string;revision:number;created_at:unknown}>(await db.execute(sql`SELECT status,revision,created_at FROM chassicore_service_review_history
        WHERE ${where} ORDER BY revision DESC LIMIT 100`));
      res.json({createdAt:original.created_at,entries});
    });
  }
  routes.get("/service/history",history(false));
  routes.get("/admin/service/history",adminOnly,history(true));
  routes.post("/admin/service/review",adminOnly,handle(async(req,res)=>{
    const parsed=updateSchema.safeParse(req.body);
    if(!parsed.success)return reject(res,400,"Dados inválidos.");
    const {key:k,status,expectedRevision}=parsed.data;
    const db=await storage();
    const where=sql`account_id=${k.accountId} AND brand_code=${k.brand} AND model_code=${k.model}
      AND model_year=${k.year} AND manufacture_year=${k.manufacture} AND interest_day=${k.day}`;
    const outcome=await db.transaction(async tx=>{
      const original=rows(await tx.execute(sql`SELECT account_id FROM chassicore_model_interest WHERE ${where} FOR UPDATE`))[0];
      if(!original)return "missing";
      const existing=rows<{revision:number}>(await tx.execute(sql`SELECT revision FROM chassicore_service_review WHERE ${where} FOR UPDATE`))[0];
      const revision=Number(existing?.revision??0);
      if(revision!==expectedRevision)return "conflict";
      const next=revision+1;
      await tx.execute(sql`INSERT INTO chassicore_service_review(account_id,brand_code,model_code,model_year,manufacture_year,interest_day,status,revision)
        VALUES(${k.accountId},${k.brand},${k.model},${k.year},${k.manufacture},${k.day},${status},${next})
        ON DUPLICATE KEY UPDATE status=VALUES(status),revision=VALUES(revision)`);
      await tx.execute(sql`INSERT INTO chassicore_service_review_history(account_id,brand_code,model_code,model_year,manufacture_year,interest_day,status,revision)
        VALUES(${k.accountId},${k.brand},${k.model},${k.year},${k.manufacture},${k.day},${status},${next})`);
      return "saved";
    });
    if(outcome==="missing")return reject(res,404,"Solicitação não encontrada.");
    if(outcome==="conflict")return reject(res,409,"Registro atualizado por outra sessão. Atualize a lista.");
    res.json({success:true});
  }));
}
