import type {Router,Request,Response,RequestHandler} from "express";
import {sql} from "drizzle-orm";
import {z} from "zod";
import type {getDb} from "./db";
import type {ServiceAppointment,CapacityItem,FinanceSummary} from "../shared/chassiCoreOperations";
type Db=NonNullable<Awaited<ReturnType<typeof getDb>>>;
type Deps={dbReady:()=>Promise<Db>;accountForSession:(db:Db,req:Request)=>Promise<{id:number;phone:string}|undefined>;adminOnly:RequestHandler;handle:(fn:(req:Request,res:Response)=>Promise<void>)=>RequestHandler};
const id=z.number().int().min(1).max(2147483647);
const routeId=z.string().regex(/^[1-9]\d{0,9}$/).transform(Number).pipe(id);
const rev=z.number().int().min(1).max(2147483646);
const day=z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine(s=>{const d=new Date(s+"T00:00:00Z");return !Number.isNaN(d.getTime())&&d.toISOString().slice(0,10)===s;});
const batch=z.object({items:z.array(z.object({productId:id,quantity:z.number().int().min(1).max(1000)}).strict()).min(1).max(10)}).strict().refine(v=>new Set(v.items.map(i=>i.productId)).size===v.items.length);
const action=z.discriminatedUnion("action",[
  z.object({action:z.literal("schedule"),expectedRevision:rev,method:z.enum(["owner_in_person","representative_in_person"]),identityChecked:z.literal(true),vehicleDocumentsChecked:z.literal(true),authorityChecked:z.literal(true),day}).strict(),
  z.object({action:z.literal("complete"),expectedRevision:rev,performedInPerson:z.literal(true)}).strict(),
  z.object({action:z.literal("cancel"),expectedRevision:rev}).strict(),
  z.object({action:z.literal("receive"),expectedRevision:rev,method:z.enum(["pix","card","cash","transfer"]),fundsConfirmed:z.literal(true)}).strict(),
  z.object({action:z.literal("void_receipt"),expectedRevision:rev,correctionConfirmed:z.literal(true)}).strict()
]);
function rows<T>(result:unknown):T[]{return (result as [T[]])[0];}
function reject(res:Response,status:number,error:string){res.status(status).json({error});}
let ready:Promise<void>|undefined;
async function ensure(db:Db){
  if(!ready)ready=(async()=>{
    await db.execute(sql`CREATE TABLE IF NOT EXISTS chassicore_appointment_capacity(
      product_id INT UNSIGNED PRIMARY KEY,remaining INT UNSIGNED NOT NULL DEFAULT 0,
      FOREIGN KEY(product_id) REFERENCES chassicore_service_products(id) ON DELETE RESTRICT
    ) ENGINE=InnoDB`);
    await db.execute(sql`CREATE TABLE IF NOT EXISTS chassicore_appointments(
      id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
      account_id INT UNSIGNED NOT NULL,product_id INT UNSIGNED NOT NULL,
      price_cents INT UNSIGNED NOT NULL,
      status ENUM('pending','scheduled','completed','cancelled') NOT NULL DEFAULT 'pending',
      verification_method ENUM('owner_in_person','representative_in_person') NULL,
      verified_at TIMESTAMP NULL DEFAULT NULL,appointment_day DATE NULL,
      receipt_method ENUM('pix','card','cash','transfer') NULL,received_at TIMESTAMP NULL DEFAULT NULL,
      revision INT UNSIGNED NOT NULL DEFAULT 1,
      created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
      updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
      INDEX idx_cc_appointment_account(account_id,id),INDEX idx_cc_appointment_status(status,id),
      FOREIGN KEY(account_id) REFERENCES chassicore_accounts(id) ON DELETE RESTRICT,
      FOREIGN KEY(product_id) REFERENCES chassicore_service_products(id) ON DELETE RESTRICT
    ) ENGINE=InnoDB`);
    await db.execute(sql`CREATE TABLE IF NOT EXISTS chassicore_appointment_events(
      order_id INT UNSIGNED NOT NULL,revision INT UNSIGNED NOT NULL,
      action ENUM('requested','scheduled','completed','cancelled','received','receipt_voided') NOT NULL,
      method VARCHAR(32) NULL,created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
      PRIMARY KEY(order_id,revision),
      FOREIGN KEY(order_id) REFERENCES chassicore_appointments(id) ON DELETE RESTRICT
    ) ENGINE=InnoDB`);
    await db.execute(sql`CREATE TABLE IF NOT EXISTS chassicore_capacity_events(
      id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,product_id INT UNSIGNED NOT NULL,
      delta INT NOT NULL,reason ENUM('replenish','reserve','release') NOT NULL,order_id INT UNSIGNED NULL,
      created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY(product_id) REFERENCES chassicore_service_products(id) ON DELETE RESTRICT,
      FOREIGN KEY(order_id) REFERENCES chassicore_appointments(id) ON DELETE RESTRICT
    ) ENGINE=InnoDB`);
  })().catch(error=>{ready=undefined;throw error;});
  await ready;
}
// Capacity counts appointments, never key codes, VINs, or credentials.
export async function chassiCoreAppointmentAvailability(db:Db,productId:number){
  await ensure(db);
  const item=rows<{remaining:number}>(await db.execute(sql`SELECT remaining FROM chassicore_appointment_capacity WHERE product_id=${productId}`))[0];
  return Number(item?.remaining||0)>0;
}
const fields=sql.raw("o.id,o.product_id AS productId,p.brand_name AS brandName,p.model_name AS modelName,p.model_year AS year,p.manufacture_year AS manufacture,o.status,o.price_cents AS priceCents,o.verification_method AS verificationMethod,o.verified_at AS verifiedAt,DATE_FORMAT(o.appointment_day,'%Y-%m-%d') AS appointmentDay,o.receipt_method AS receiptMethod,o.received_at AS receivedAt,o.revision,o.created_at AS createdAt");
const joins=sql.raw("FROM chassicore_appointments o JOIN chassicore_service_products p ON p.id=o.product_id");
const failure=(res:Response,result:string)=>{
  const messages:Record<string,string>={missing:"Registro não encontrado.",conflict:"Registro alterado. Atualize a lista.",unavailable:"Não há vagas disponíveis para este atendimento.",invalid:"Operação incompatível com a situação do pedido.",blocked:"Conta bloqueada ou indisponível.",limit:"Limite de vagas ou solicitações atingido.",disabled:"Solicitações desabilitadas.",duplicate:"Já existe uma solicitação aberta para este atendimento."};
  reject(res,result==="missing"?404:409,messages[result]||"Não foi possível concluir.");
};
export function registerChassiCoreOperations(routes:Router,deps:Deps){
  const {dbReady,accountForSession,adminOnly,handle}=deps;
  const legacyFlowDisabled:RequestHandler=(_req,res)=>reject(res,410,"O fluxo presencial foi desativado. Os registros históricos foram preservados.");
  routes.post("/admin/operations/replenish",adminOnly,legacyFlowDisabled);
  routes.post("/appointments",legacyFlowDisabled);
  routes.post("/appointments/:id/cancel",legacyFlowDisabled);
  routes.post("/admin/operations/orders/:id",adminOnly,legacyFlowDisabled);
  routes.get("/admin/operations/finance",adminOnly,(_req,res)=>reject(res,410,"O financeiro de atendimentos foi desativado. Consulte o painel comercial."));
  async function storage(){const db=await dbReady();await ensure(db);return db;}
  routes.get("/admin/operations/capacity",adminOnly,handle(async(req,res)=>{
    const parsed=z.coerce.number().int().min(0).max(2147483647).safeParse(req.query.after??0);
    if(!parsed.success)return reject(res,400,"Página inválida.");
    const db=await storage();
    const list=rows<CapacityItem>(await db.execute(sql`SELECT p.id AS productId,p.brand_name AS brandName,p.model_name AS modelName,p.model_year AS year,p.manufacture_year AS manufacture,p.availability,COALESCE(c.remaining,0) AS remaining
      FROM chassicore_service_products p LEFT JOIN chassicore_appointment_capacity c ON c.product_id=p.id WHERE p.id>${parsed.data} ORDER BY p.id LIMIT 51`));
    const page=list.slice(0,50);
    res.json({items:page,next:list.length>50?page[49].productId:null});
  }));
  routes.get("/admin/operations/movements",adminOnly,handle(async(_req,res)=>{
    const db=await storage();
    res.json({entries:rows(await db.execute(sql`SELECT e.id,e.product_id AS productId,p.brand_name AS brandName,p.model_name AS modelName,e.delta,e.reason,e.order_id AS orderId,e.created_at AS createdAt FROM chassicore_capacity_events e JOIN chassicore_service_products p ON p.id=e.product_id ORDER BY e.id DESC LIMIT 100`))});
  }));
  routes.post("/admin/operations/replenish",adminOnly,handle(async(req,res)=>{
    const parsed=batch.safeParse(req.body);
    if(!parsed.success)return reject(res,400,"Selecione até 10 produtos distintos e quantidades de vagas válidas.");
    const db=await storage();
    const result=await db.transaction(async tx=>{
      const items=[...parsed.data.items].sort((a,b)=>a.productId-b.productId);
      // Validate and lock every row before making any change, so batches are atomic.
      for(const item of items){
        const product=rows<{id:number}>(await tx.execute(sql`SELECT id FROM chassicore_service_products WHERE id=${item.productId} FOR UPDATE`))[0];
        if(!product)return "missing";
        const current=rows<{remaining:number}>(await tx.execute(sql`SELECT remaining FROM chassicore_appointment_capacity WHERE product_id=${item.productId} FOR UPDATE`))[0];
        if(Number(current?.remaining||0)+item.quantity>100000)return "limit";
      }
      for(const item of items){
        await tx.execute(sql`INSERT INTO chassicore_appointment_capacity(product_id,remaining) VALUES(${item.productId},${item.quantity}) ON DUPLICATE KEY UPDATE remaining=remaining+VALUES(remaining)`);
        await tx.execute(sql`INSERT INTO chassicore_capacity_events(product_id,delta,reason) VALUES(${item.productId},${item.quantity},'replenish')`);
      }
      return "saved";
    });
    if(result!=="saved")return failure(res,result);
    res.json({success:true,items:parsed.data.items.length});
  }));
  routes.post("/appointments",handle(async(req,res)=>{
    const parsed=z.object({productId:id,inPersonService:z.literal(true)}).strict().safeParse(req.body);
    if(!parsed.success)return reject(res,400,"Selecione um atendimento presencial válido.");
    const db=await storage(),account=await accountForSession(db,req);
    if(!account)return reject(res,401,"Entre novamente na sua conta.");
    const productId=parsed.data.productId;
    const result=await db.transaction(async tx=>{
      const customer=rows<{blocked:number}>(await tx.execute(sql`SELECT blocked FROM chassicore_accounts WHERE id=${account.id} FOR UPDATE`))[0];
      if(!customer||customer.blocked)return "blocked";
      const config=rows<{interest_enabled:number}>(await tx.execute(sql`SELECT interest_enabled FROM chassicore_catalog_config WHERE id=1`))[0];
      if(!config?.interest_enabled)return "disabled";
      const product=rows<{price_cents:number;availability:string}>(await tx.execute(sql`SELECT price_cents,availability FROM chassicore_service_products WHERE id=${productId} FOR UPDATE`))[0];
      const capacity=rows<{remaining:number}>(await tx.execute(sql`SELECT remaining FROM chassicore_appointment_capacity WHERE product_id=${productId} FOR UPDATE`))[0];
      if(!product||product.availability!=="available"||!capacity||Number(capacity.remaining)<=0)return "unavailable";
      const existing=rows<{id:number}>(await tx.execute(sql`SELECT id FROM chassicore_appointments WHERE account_id=${account.id} AND product_id=${productId} AND status IN ('pending','scheduled') LIMIT 1`))[0];
      if(existing)return "duplicate";
      const count=rows<{n:number}>(await tx.execute(sql`SELECT COUNT(*) AS n FROM chassicore_appointments WHERE account_id=${account.id} AND created_at>=UTC_DATE()`))[0];
      if(Number(count?.n||0)>=5)return "limit";
      await tx.execute(sql`INSERT INTO chassicore_appointments(account_id,product_id,price_cents) VALUES(${account.id},${productId},${product.price_cents})`);
      const saved=rows<{id:number}>(await tx.execute(sql`SELECT id FROM chassicore_appointments WHERE account_id=${account.id} AND product_id=${productId} ORDER BY id DESC LIMIT 1`))[0];
      if(!saved)throw Error("Appointment not persisted");
      await tx.execute(sql`INSERT INTO chassicore_appointment_events(order_id,revision,action) VALUES(${saved.id},1,'requested')`);
      return {id:saved.id};
    });
    if(typeof result==="string")return failure(res,result);
    res.status(201).json({...result,status:"pending",chargesEnabled:false});
  }));
  routes.get("/appointments",handle(async(req,res)=>{
    const db=await storage(),account=await accountForSession(db,req);
    if(!account)return reject(res,401,"Entre novamente na sua conta.");
    res.json({orders:rows<ServiceAppointment>(await db.execute(sql`SELECT ${fields} ${joins} WHERE o.account_id=${account.id} ORDER BY o.id DESC LIMIT 100`))});
  }));
  routes.get("/admin/operations/orders",adminOnly,handle(async(req,res)=>{
    const parsed=z.enum(["all","pending","scheduled","completed","cancelled"]).default("all").safeParse(req.query.status);
    const cursor=z.coerce.number().int().min(1).max(2147483647).safeParse(req.query.before??2147483647);
    if(!parsed.success||!cursor.success)return reject(res,400,"Filtro inválido.");
    const db=await storage(),where=parsed.data==="all"?sql`1=1`:sql`o.status=${parsed.data}`;
    const items=rows<ServiceAppointment>(await db.execute(sql`SELECT ${fields},a.phone,a.blocked ${joins} JOIN chassicore_accounts a ON a.id=o.account_id WHERE ${where} AND o.id<${cursor.data} ORDER BY o.id DESC LIMIT 51`));
    const page=items.slice(0,50);
    res.json({orders:page,next:items.length>50?page[49].id:null});
  }));
  function history(admin:boolean){return handle(async(req,res)=>{
    const parsed=routeId.safeParse(req.params.id);
    if(!parsed.success)return reject(res,400,"Pedido inválido.");
    const db=await storage(),account=admin?null:await accountForSession(db,req);
    if(!admin&&!account)return reject(res,401,"Entre novamente na sua conta.");
    const scope=admin?sql`1=1`:sql`account_id=${account!.id}`;
    if(!rows(await db.execute(sql`SELECT id FROM chassicore_appointments WHERE id=${parsed.data} AND ${scope}`))[0])return reject(res,404,"Pedido não encontrado.");
    res.json({entries:rows(await db.execute(sql`SELECT revision,action,created_at AS createdAt FROM chassicore_appointment_events WHERE order_id=${parsed.data} ORDER BY revision DESC LIMIT 100`))});
  });}
  routes.get("/appointments/:id/history",history(false));
  routes.get("/admin/operations/orders/:id/history",adminOnly,history(true));
  routes.post("/appointments/:id/cancel",handle(async(req,res)=>{
    const parsed=routeId.safeParse(req.params.id),body=z.object({expectedRevision:rev}).strict().safeParse(req.body);
    if(!parsed.success||!body.success)return reject(res,400,"Pedido inválido.");
    const db=await storage(),account=await accountForSession(db,req);
    if(!account)return reject(res,401,"Entre novamente na sua conta.");
    const result=await db.transaction(async tx=>{
      const order=rows<{status:string;revision:number}>(await tx.execute(sql`SELECT status,revision FROM chassicore_appointments WHERE id=${parsed.data} AND account_id=${account.id} FOR UPDATE`))[0];
      if(!order)return "missing";
      if(order.revision!==body.data.expectedRevision)return "conflict";
      if(order.status!=="pending")return "invalid";
      const next=order.revision+1;
      await tx.execute(sql`UPDATE chassicore_appointments SET status='cancelled',revision=${next} WHERE id=${parsed.data}`);
      await tx.execute(sql`INSERT INTO chassicore_appointment_events(order_id,revision,action) VALUES(${parsed.data},${next},'cancelled')`);
      return "saved";
    });
    if(result!=="saved")return failure(res,result);
    res.json({success:true});
  }));
  routes.post("/admin/operations/orders/:id",adminOnly,handle(async(req,res)=>{
    const parsed=routeId.safeParse(req.params.id),body=action.safeParse(req.body);
    if(!parsed.success||!body.success)return reject(res,400,"Ação ou conferência inválida.");
    const db=await storage(),a=body.data,orderId=parsed.data;
    const result=await db.transaction(async tx=>{
      const order=rows<{status:string;revision:number;product_id:number;account_id:number;verification_method:string|null;receipt_method:string|null}>(await tx.execute(sql`SELECT status,revision,product_id,account_id,verification_method,receipt_method FROM chassicore_appointments WHERE id=${orderId} FOR UPDATE`))[0];
      if(!order)return "missing";
      if(order.revision!==a.expectedRevision)return "conflict";
      const next=order.revision+1;
      let event:string,method:string|null=null;
      if(a.action==="schedule"){
        if(order.status!=="pending")return "invalid";
        const customer=rows<{blocked:number}>(await tx.execute(sql`SELECT blocked FROM chassicore_accounts WHERE id=${order.account_id} FOR UPDATE`))[0];
        if(!customer||customer.blocked)return "blocked";
        const product=rows<{availability:string}>(await tx.execute(sql`SELECT availability FROM chassicore_service_products WHERE id=${order.product_id} FOR UPDATE`))[0];
        const capacity=rows<{remaining:number}>(await tx.execute(sql`SELECT remaining FROM chassicore_appointment_capacity WHERE product_id=${order.product_id} FOR UPDATE`))[0];
        if(!product||product.availability!=="available"||!capacity||Number(capacity.remaining)<=0)return "unavailable";
        await tx.execute(sql`UPDATE chassicore_appointment_capacity SET remaining=remaining-1 WHERE product_id=${order.product_id}`);
        await tx.execute(sql`INSERT INTO chassicore_capacity_events(product_id,delta,reason,order_id) VALUES(${order.product_id},-1,'reserve',${orderId})`);
        await tx.execute(sql`UPDATE chassicore_appointments SET status='scheduled',verification_method=${a.method},verified_at=CURRENT_TIMESTAMP,appointment_day=${a.day},revision=${next} WHERE id=${orderId}`);
        event="scheduled";method=a.method;
      }else if(a.action==="complete"){
        if(order.status!=="scheduled"||!order.verification_method)return "invalid";
        await tx.execute(sql`UPDATE chassicore_appointments SET status='completed',revision=${next} WHERE id=${orderId}`);
        event="completed";
      }else if(a.action==="cancel"){
        if(order.status!=="pending"&&order.status!=="scheduled")return "invalid";
        if(order.status==="scheduled"){
          await tx.execute(sql`SELECT id FROM chassicore_service_products WHERE id=${order.product_id} FOR UPDATE`);
          await tx.execute(sql`UPDATE chassicore_appointment_capacity SET remaining=remaining+1 WHERE product_id=${order.product_id}`);
          await tx.execute(sql`INSERT INTO chassicore_capacity_events(product_id,delta,reason,order_id) VALUES(${order.product_id},1,'release',${orderId})`);
        }
        await tx.execute(sql`UPDATE chassicore_appointments SET status='cancelled',revision=${next} WHERE id=${orderId}`);
        event="cancelled";
      }else if(a.action==="receive"){
        if(order.status!=="completed"||!order.verification_method||order.receipt_method)return "invalid";
        await tx.execute(sql`UPDATE chassicore_appointments SET receipt_method=${a.method},received_at=CURRENT_TIMESTAMP,revision=${next} WHERE id=${orderId}`);
        event="received";method=a.method;
      }else{
        if(order.status!=="completed"||!order.receipt_method)return "invalid";
        method=order.receipt_method;
        await tx.execute(sql`UPDATE chassicore_appointments SET receipt_method=NULL,received_at=NULL,revision=${next} WHERE id=${orderId}`);
        event="receipt_voided";
      }
      await tx.execute(sql`INSERT INTO chassicore_appointment_events(order_id,revision,action,method) VALUES(${orderId},${next},${event},${method})`);
      return "saved";
    });
    if(result!=="saved")return failure(res,result);
    res.json({success:true});
  }));
  routes.get("/admin/operations/finance",adminOnly,handle(async(_req,res)=>{
    const db=await storage();
    const totals=rows<FinanceSummary>(await db.execute(sql`SELECT COUNT(*) AS completed,
      COALESCE(SUM(received_at IS NOT NULL),0) AS receivedCount,
      COALESCE(SUM(CASE WHEN received_at IS NOT NULL THEN price_cents ELSE 0 END),0) AS receivedCents,
      COALESCE(SUM(CASE WHEN received_at IS NULL THEN price_cents ELSE 0 END),0) AS outstandingCents
      FROM chassicore_appointments WHERE status='completed'`))[0];
    const receipts=rows<ServiceAppointment>(await db.execute(sql`SELECT ${fields} ${joins} WHERE o.status='completed' AND o.received_at IS NOT NULL ORDER BY o.received_at DESC,o.id DESC LIMIT 100`));
    res.json({summary:{completed:Number(totals?.completed||0),receivedCount:Number(totals?.receivedCount||0),receivedCents:Number(totals?.receivedCents||0),outstandingCents:Number(totals?.outstandingCents||0)},receipts,automaticCharges:false});
  }));
}
