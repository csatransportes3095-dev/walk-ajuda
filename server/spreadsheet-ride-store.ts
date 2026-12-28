import { and,eq,sql } from "drizzle-orm";
import { TRPCError } from "@trpc/server";
import { spreadsheetClients,spreadsheetEarnings,spreadsheetOperational,spreadsheetExpenses,spreadsheetGoals,type InsertSpreadsheetOperational } from "../drizzle/schema";
import { driverDate,driverNumber } from "../shared/h2DriverCockpit";

const rideFields={uber:"ridesUber",ninetynine:"rides99",indrive:"ridesIndrive",particular:"ridesParticular",deliveries:"ridesDeliveries"} as const;
type Platform=keyof typeof rideFields;
type Ride={date:string;platform:Platform;fareValue:string;pickupKm:string;tripKm:string};
const bad=(message:string):never=>{throw new TRPCError({code:"BAD_REQUEST",message});};
const conflict=(message:string):never=>{throw new TRPCError({code:"CONFLICT",message});};
const maxCents=9_999_999_999;
function cents(value:unknown,optional=false):number{
  const n=driverNumber(value,optional);
  if(n===null||n<0||Math.abs(n*100-Math.round(n*100))>0.0001||Math.round(n*100)>maxCents)bad("Valor ou quilometragem inválida.");
  return Math.round(n!*100);
}
function count(value:unknown):number{
  const n=driverNumber(value,true);
  if(n===null||n<0||!Number.isInteger(n)||n>=2_147_483_647)bad("Contagem de corridas inválida.");
  return n!;
}
export async function lockSpreadsheetRideAccount(tx:any,userId:number,tables:readonly string[]){
  // Read metadata only: never silently change engines or migrate production.
  const result=await tx.execute(sql.raw("SELECT TABLE_NAME AS tableName, ENGINE AS engine FROM information_schema.TABLES WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME IN ('spreadsheetClients','spreadsheetEarnings','spreadsheetOperational','spreadsheetExpenses','spreadsheetGoals','spreadsheetVehicleConfig')"));
  const rows=result[0] as {tableName:string;engine:string|null}[];
  if(!Array.isArray(rows)||["spreadsheetClients",...tables].some(name=>!rows.some(row=>row.tableName===name&&row.engine?.toUpperCase()==="INNODB")))
    throw new TRPCError({code:"INTERNAL_SERVER_ERROR",message:"Não foi possível garantir uma gravação transacional segura."});
  const [account]=await tx.select({id:spreadsheetClients.id}).from(spreadsheetClients).where(eq(spreadsheetClients.id,userId)).limit(1).for("update");
  if(!account)throw new TRPCError({code:"NOT_FOUND",message:"Conta financeira não encontrada."});
}
async function lockDay(tx:any,userId:number,date:string){
  const scope=and(eq(spreadsheetOperational.userId,userId),eq(spreadsheetOperational.date,date));
  // Do not lock an unindexed account/date scan. The account lock serializes
  // all new daily operational writes; lock/revalidate the exact primary key.
  const existing=await tx.select({id:spreadsheetOperational.id}).from(spreadsheetOperational).where(scope).limit(2);
  if(existing.length>1)conflict("Há mais de um registro operacional nesta data. Revise os registros antes de lançar outra corrida.");
  if(!existing.length)return null;
  const [current]=await tx.select().from(spreadsheetOperational).where(and(eq(spreadsheetOperational.id,existing[0].id),scope)).limit(1).for("update");
  if(!current)conflict("O registro operacional mudou. Confira o histórico antes de tentar novamente.");
  return current;
}
export async function registerSpreadsheetRide(db:any,userId:number,input:Ride){
  if(driverDate(input.date)!==input.date||!Object.prototype.hasOwnProperty.call(rideFields,input.platform))bad("Data ou plataforma inválida.");
  const fare=cents(input.fareValue),pickup=cents(input.pickupKm),trip=cents(input.tripKm),distance=pickup+trip;
  if(fare<=0||fare>100_000_000||trip<=0||distance>1_000_000)bad("Informe valor e distância válidos.");
  const field=rideFields[input.platform];
  return db.transaction(async(tx:any)=>{
    await lockSpreadsheetRideAccount(tx,userId,["spreadsheetEarnings","spreadsheetOperational"]);
    const current=await lockDay(tx,userId,input.date);
    let next:Partial<InsertSpreadsheetOperational>;
    if(current){
      const initial=cents(current.kmInitial,true),final=cents(current.kmFinal,true),newFinal=final+distance;
      const rideTotal=Math.max(count(current.rideCount),Object.values(rideFields).reduce((n,key)=>n+count(current[key]),0));
      if(final<initial||newFinal>maxCents||rideTotal>=2_147_483_647)bad("Revise a quilometragem e a contagem operacional antes de registrar.");
      next={kmFinal:(newFinal/100).toFixed(2),rideCount:rideTotal+1,[field]:count(current[field])+1,updatedAt:new Date()};
    }else next={userId,date:input.date,kmInitial:"0.00",kmFinal:(distance/100).toFixed(2),rideCount:1,[field]:1};
    // Each ride is a separate earning; never overwrite other daily entries.
    await tx.insert(spreadsheetEarnings).values({userId,date:input.date,[input.platform]:(fare/100).toFixed(2)});
    if(current)await tx.update(spreadsheetOperational).set(next).where(and(eq(spreadsheetOperational.id,current.id),eq(spreadsheetOperational.userId,userId)));
    else await tx.insert(spreadsheetOperational).values(next);
    return {success:true as const};
  },{isolationLevel:"read committed"});
}
export async function saveSpreadsheetOperationalDay(db:any,data:InsertSpreadsheetOperational){
  // The existing manual daily snapshot retains its replacement semantics,
  // but shares the account lock with ride registration and never overwrites
  // multiple ambiguous rows in a single day.
  return db.transaction(async(tx:any)=>{
    await lockSpreadsheetRideAccount(tx,data.userId,["spreadsheetOperational"]);
    const current=await lockDay(tx,data.userId,data.date);
    return current?tx.update(spreadsheetOperational).set(data).where(and(eq(spreadsheetOperational.id,current.id),eq(spreadsheetOperational.userId,data.userId))):tx.insert(spreadsheetOperational).values(data);
  },{isolationLevel:"read committed"});
}

export async function deleteSpreadsheetLedger(db:any,userId:number){
  return db.transaction(async(tx:any)=>{
    await lockSpreadsheetRideAccount(tx,userId,["spreadsheetEarnings","spreadsheetExpenses","spreadsheetOperational","spreadsheetGoals"]);
    await tx.delete(spreadsheetEarnings).where(eq(spreadsheetEarnings.userId,userId));
    await tx.delete(spreadsheetExpenses).where(eq(spreadsheetExpenses.userId,userId));
    await tx.delete(spreadsheetOperational).where(eq(spreadsheetOperational.userId,userId));
    await tx.delete(spreadsheetGoals).where(eq(spreadsheetGoals.userId,userId));
    // Preserve vehicle settings, as the existing deleteAllData contract does.
    return {success:true as const};
  },{isolationLevel:"read committed"});
}
