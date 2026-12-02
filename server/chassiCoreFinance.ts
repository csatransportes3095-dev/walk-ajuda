import type { Router, Request, Response, RequestHandler } from "express";
import { sql } from "drizzle-orm";
import { z } from "zod";
import { getDb } from "./db";
import { commercialCheckoutMode } from "./validraCommercial";
import { validraCartOperationalReady } from "./checkoutPaymentProvider";

type Db=NonNullable<Awaited<ReturnType<typeof getDb>>>;
type Deps={
  dbReady:()=>Promise<Db>;
  adminOnly:RequestHandler;
  handle:(fn:(req:Request,res:Response)=>Promise<void>)=>RequestHandler;
};
const settingsSchema=z.object({ consultationEstimateCents:z.number().int().min(0).max(100000000).nullable(), expectedRevision:z.number().int().min(0).max(2147483646) }).strict();
type Settings={consultation_estimate_cents:number|null;revision:number};
let ready:Promise<void>|undefined;
async function ensure(db:Db){
  if(!ready)ready=(async()=>{
    await db.execute(sql`CREATE TABLE IF NOT EXISTS chassicore_finance_settings (
      id TINYINT UNSIGNED PRIMARY KEY,
      consultation_estimate_cents INT UNSIGNED NULL,
      revision INT UNSIGNED NOT NULL DEFAULT 0,
      updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
    ) ENGINE=InnoDB`);
    await db.execute(sql`INSERT IGNORE INTO chassicore_finance_settings(id) VALUES(1)`);
  })().catch(e=>{ready=undefined;throw e;});
  await ready;
}
async function readSettings(db:Db){
  const [rows]=await db.execute(sql`SELECT consultation_estimate_cents,revision FROM chassicore_finance_settings WHERE id=1`);
  const row=(rows as unknown as Settings[])[0];
  if(!row)throw new Error("CHASSICORE_FINANCE_UNAVAILABLE");
  return {consultationEstimateCents:row.consultation_estimate_cents===null?null:Number(row.consultation_estimate_cents),revision:Number(row.revision)};
}
// Read-only inspection of the existing provider. Never invokes the checkout,
// creates payment attempts, stores provider secrets, or releases vehicle data.
export function registerChassiCoreFinance(routes:Router,deps:Deps){
  const {dbReady,adminOnly,handle}=deps;
  async function storage(){const db=await dbReady();await ensure(db);return db;}
  routes.get("/admin/finance/config",adminOnly,handle(async(_req,res)=>{
    const db=await storage();
    let provider:"manual"|"validrapay"|"validrapay_only"|"unavailable"="unavailable";
    try{provider=await commercialCheckoutMode();}catch{/* Never infer manual on configuration error. */}
    res.json({...await readSettings(db),provider,providerConfigurationReady:provider!=="unavailable"&&(provider==="manual"||validraCartOperationalReady()),chargesEnabled:false,paymentIntegration:"not_connected"});
  }));
  routes.post("/admin/finance/config",adminOnly,handle(async(req,res)=>{
    const parsed=settingsSchema.safeParse(req.body);
    if(!parsed.success){res.status(400).json({error:"Valor ou revisão inválidos."});return;}
    const db=await storage(),{consultationEstimateCents,expectedRevision}=parsed.data;
    const [result]=await db.execute(sql`UPDATE chassicore_finance_settings SET consultation_estimate_cents=${consultationEstimateCents},revision=revision+1 WHERE id=1 AND revision=${expectedRevision}`);
    if(Number((result as unknown as {affectedRows:number}).affectedRows)!==1){res.status(409).json({error:"Configuração alterada por outra sessão. Atualize antes de salvar."});return;}
    res.json({...await readSettings(db),chargesEnabled:false});
  }));
}
