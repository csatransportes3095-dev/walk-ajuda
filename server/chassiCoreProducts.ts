import type { Router,Request,Response,RequestHandler } from "express";
import { sql } from "drizzle-orm";
import { z } from "zod";
import type { getDb } from "./db";
import { createFipeCatalogService } from "./fipeCatalogProxy";
import type { ServiceProduct,ServiceProductHistory } from "../shared/chassiCoreProducts";
import { registerChassiCoreOperations, chassiCoreAppointmentAvailability } from "./chassiCoreOperations";

type Db=NonNullable<Awaited<ReturnType<typeof getDb>>>;
type Deps={dbReady:()=>Promise<Db>;accountForSession:(db:Db,req:Request)=>Promise<{id:number;phone:string}|undefined>;adminOnly:RequestHandler;handle:(fn:(req:Request,res:Response)=>Promise<void>)=>RequestHandler};
const uuid=z.string().regex(/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i).transform(s=>s.toLowerCase());
const modelCode=z.string().max(64).regex(/^(?:[0-9]+(?:-[0-9]+)?|[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12})$/i).transform(s=>s.toLowerCase());
const vehicle=z.object({brand:uuid,model:modelCode,year:z.number().int().min(1980).max(2100),manufacture:z.number().int().min(1980).max(2100)}).strict().refine(v=>v.manufacture<=v.year);
const details=z.object({description:z.string().trim().min(3).max(500),priceCents:z.number().int().min(1).max(100000000),availability:z.enum(["available","unavailable","inactive"])}).strict();
const createSchema=z.object({vehicle,details}).strict();
const editSchema=z.object({details,expectedRevision:z.number().int().min(1).max(2147483646)}).strict();
const idSchema=z.string().regex(/^[1-9]\d{0,9}$/).transform(Number).refine(n=>n<=2147483647);
const fipe=createFipeCatalogService();
let ready:Promise<void>|undefined;
async function ensure(db:Db){
  if(!ready)ready=(async()=>{
    await db.execute(sql`CREATE TABLE IF NOT EXISTS chassicore_service_products(
      id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
      brand_code VARCHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
      model_code VARCHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
      brand_name VARCHAR(500) NOT NULL,model_name VARCHAR(500) NOT NULL,
      model_year SMALLINT UNSIGNED NOT NULL,manufacture_year SMALLINT UNSIGNED NOT NULL,
      description VARCHAR(500) NOT NULL,price_cents INT UNSIGNED NOT NULL,
      availability ENUM('available','unavailable','inactive') NOT NULL DEFAULT 'inactive',
      revision INT UNSIGNED NOT NULL DEFAULT 1,
      updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
      UNIQUE KEY uniq_chassicore_service_vehicle(brand_code,model_code,model_year,manufacture_year)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`);
    await db.execute(sql`CREATE TABLE IF NOT EXISTS chassicore_service_product_history(
      product_id INT UNSIGNED NOT NULL,revision INT UNSIGNED NOT NULL,
      description VARCHAR(500) NOT NULL,price_cents INT UNSIGNED NOT NULL,
      availability ENUM('available','unavailable','inactive') NOT NULL,
      changed_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
      PRIMARY KEY(product_id,revision),
      FOREIGN KEY(product_id) REFERENCES chassicore_service_products(id) ON DELETE RESTRICT
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`);
  })().catch(error=>{ready=undefined;throw error;});
  await ready;
}
const columns=sql.raw("id,brand_code AS brand,model_code AS model,brand_name AS brandName,model_name AS modelName,model_year AS year,manufacture_year AS manufacture,description,price_cents AS priceCents,availability,revision,updated_at AS updatedAt");
function rows<T>(result:unknown){return (result as [T[]])[0];}
function reject(res:Response,status:number,error:string){res.status(status).json({error});}
function duplicate(error:unknown){const e=error as {code?:string;cause?:{code?:string}};return e?.code==="ER_DUP_ENTRY"||e?.cause?.code==="ER_DUP_ENTRY";}
export function registerChassiCoreProducts(routes:Router,deps:Deps){
  const {dbReady,accountForSession,adminOnly,handle}=deps;
  async function storage(){const db=await dbReady();await ensure(db);return db;}
  registerChassiCoreOperations(routes,{dbReady:storage,accountForSession,adminOnly,handle});
  const legacyCatalogDisabled:RequestHandler=(_req,res)=>reject(res,410,"O catálogo de atendimentos foi desativado. Os registros históricos foram preservados.");
  routes.get("/admin/products/settings",adminOnly,legacyCatalogDisabled);
  routes.post("/admin/products/settings",adminOnly,legacyCatalogDisabled);
  routes.get("/admin/products",adminOnly,legacyCatalogDisabled);
  routes.post("/admin/products",adminOnly,legacyCatalogDisabled);
  routes.post("/admin/products/:id",adminOnly,legacyCatalogDisabled);
  routes.get("/catalog/product",legacyCatalogDisabled);
  routes.get("/admin/products/settings",adminOnly,handle(async(_req,res)=>{
    const db=await dbReady();
    const result=rows<{interest_enabled:number}>(await db.execute(sql`SELECT interest_enabled FROM chassicore_catalog_config WHERE id=1`))[0];
    res.json({interestEnabled:Boolean(result?.interest_enabled)});
  }));
  routes.post("/admin/products/settings",adminOnly,handle(async(req,res)=>{
    const parsed=z.object({interestEnabled:z.boolean()}).strict().safeParse(req.body);
    if(!parsed.success)return reject(res,400,"Configuração inválida.");
    const db=await dbReady();
    await db.execute(sql`UPDATE chassicore_catalog_config SET interest_enabled=${parsed.data.interestEnabled?1:0} WHERE id=1`);
    res.json({interestEnabled:parsed.data.interestEnabled});
  }));
  routes.get("/admin/products",adminOnly,handle(async(req,res)=>{
    const cursor=z.string().regex(/^\d{1,10}$/).transform(Number).refine(n=>n<=2147483647).safeParse(req.query.after??"0");
    if(!cursor.success)return reject(res,400,"Página inválida.");
    const db=await storage();
    const products=rows<ServiceProduct>(await db.execute(sql`SELECT ${columns} FROM chassicore_service_products WHERE id>${cursor.data} ORDER BY id LIMIT 51`));
    const page=products.slice(0,50);
    res.json({products:page,next:products.length>50?page[49].id:null});
  }));
  routes.post("/admin/products",adminOnly,handle(async(req,res)=>{
    const parsed=createSchema.safeParse(req.body);
    if(!parsed.success)return reject(res,400,"Informe marca, modelo, anos, descrição, preço e disponibilidade válidos.");
    const {vehicle:v,details:d}=parsed.data;
    const brands=await fipe.load({kind:"brands"});
    const brand=brands.data.find(i=>i.code.toLowerCase()===v.brand);
    if(!brand)return reject(res,400,"Marca não localizada na FIPE.");
    const models=await fipe.load({kind:"brandModels",brand:brand.code,year:v.year});
    const model=models.data.find(i=>i.code.toLowerCase()===v.model);
    if(!model)return reject(res,409,"Modelo não localizado para o ano escolhido.");
    const db=await storage();
    try{
      const product=await db.transaction(async tx=>{
        await tx.execute(sql`INSERT INTO chassicore_service_products(brand_code,model_code,brand_name,model_name,model_year,manufacture_year,description,price_cents,availability)
          VALUES(${v.brand},${v.model},${brand.name},${model.name},${v.year},${v.manufacture},${d.description},${d.priceCents},${d.availability})`);
        const saved=rows<ServiceProduct>(await tx.execute(sql`SELECT ${columns} FROM chassicore_service_products WHERE brand_code=${v.brand} AND model_code=${v.model} AND model_year=${v.year} AND manufacture_year=${v.manufacture}`))[0];
        if(!saved)throw Error("Product creation not confirmed");
        await tx.execute(sql`INSERT INTO chassicore_service_product_history(product_id,revision,description,price_cents,availability)
          VALUES(${saved.id},1,${d.description},${d.priceCents},${d.availability})`);
        return saved;
      });
      res.status(201).json({product});
    }catch(error){if(duplicate(error))return reject(res,409,"Já existe um produto para esta marca, modelo e anos. Edite o cadastro existente.");throw error;}
  }));
  routes.post("/admin/products/:id",adminOnly,handle(async(req,res)=>{
    const id=idSchema.safeParse(req.params.id),parsed=editSchema.safeParse(req.body);
    if(!id.success||!parsed.success)return reject(res,400,"Produto ou revisão inválidos.");
    const db=await storage(),{details:d,expectedRevision}=parsed.data;
    const result=await db.transaction(async tx=>{
      const current=rows<ServiceProduct>(await tx.execute(sql`SELECT ${columns} FROM chassicore_service_products WHERE id=${id.data} FOR UPDATE`))[0];
      if(!current)return "missing" as const;
      if(Number(current.revision)!==expectedRevision)return "conflict" as const;
      if(current.description===d.description&&Number(current.priceCents)===d.priceCents&&current.availability===d.availability)return current;
      const revision=expectedRevision+1;
      await tx.execute(sql`UPDATE chassicore_service_products SET description=${d.description},price_cents=${d.priceCents},availability=${d.availability},revision=${revision} WHERE id=${id.data}`);
      await tx.execute(sql`INSERT INTO chassicore_service_product_history(product_id,revision,description,price_cents,availability)
        VALUES(${id.data},${revision},${d.description},${d.priceCents},${d.availability})`);
      return rows<ServiceProduct>(await tx.execute(sql`SELECT ${columns} FROM chassicore_service_products WHERE id=${id.data}`))[0];
    });
    if(result==="missing")return reject(res,404,"Produto não encontrado.");
    if(result==="conflict")return reject(res,409,"Produto alterado por outra sessão. Atualize a lista antes de editar.");
    res.json({product:result});
  }));
  routes.get("/admin/products/:id/history",adminOnly,handle(async(req,res)=>{
    const id=idSchema.safeParse(req.params.id);
    if(!id.success)return reject(res,400,"Produto inválido.");
    const db=await storage();
    const product=rows<{id:number}>(await db.execute(sql`SELECT id FROM chassicore_service_products WHERE id=${id.data}`))[0];
    if(!product)return reject(res,404,"Produto não encontrado.");
    const entries=rows<ServiceProductHistory>(await db.execute(sql`SELECT revision,description,price_cents AS priceCents,availability,changed_at AS changedAt FROM chassicore_service_product_history WHERE product_id=${id.data} ORDER BY revision DESC LIMIT 100`));
    res.json({entries});
  }));
  // Only public service metadata is exposed. No vehicle-specific identifiers,
  // credentials, payment initiation or delivery mechanisms exist in this catalog.
  routes.get("/catalog/product",handle(async(req,res)=>{
    const query=vehicle.safeParse({brand:req.query.brand,model:req.query.model,year:Number(req.query.year),manufacture:Number(req.query.manufacture)});
    if(!query.success)return reject(res,400,"Seleção de veículo inválida.");
    const db=await storage();
    if(!await accountForSession(db,req))return reject(res,401,"Entre novamente na sua conta.");
    const v=query.data;
    const row=rows<Pick<ServiceProduct,"id"|"description"|"priceCents"|"availability">>(await db.execute(sql`SELECT id,description,price_cents AS priceCents,availability FROM chassicore_service_products
      WHERE brand_code=${v.brand} AND model_code=${v.model} AND model_year=${v.year} AND manufacture_year=${v.manufacture} AND availability<>'inactive' LIMIT 1`))[0];
    const open=Boolean(row&&row.availability==="available"&&await chassiCoreAppointmentAvailability(db,row.id));
    res.json({product:row?{description:row.description,priceCents:Number(row.priceCents),availability:row.availability}:null,appointment:open?{productId:row!.id}:null,chargesEnabled:false});
  }));
}
