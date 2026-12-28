// Pure, local driver accounting. No API requests, model or financial writes.
export type DriverPeriod = "day" | "week" | "month" | "year";
export type DriverRow = Record<string, unknown>;
type Rows = readonly DriverRow[] | undefined;
export type DriverRange = { start: string; end: string };
const EARNINGS = ["uber","ninetynine","indrive","particular","deliveries","tips","otherEarnings"] as const;
const EXPENSES = ["fuel","carRental","maintenance","oilChange","washing","insurance","internetPhone","food","parking","tolls","financing","fines","accessories","otherExpenses"] as const;
const RIDES = ["ridesUber","rides99","ridesIndrive","ridesParticular","ridesDeliveries"] as const;

export function driverNumber(value: unknown, optional = false): number | null {
  if (value == null || (typeof value === "string" && value.trim() === "")) return optional ? 0 : null;
  if (typeof value !== "number" && typeof value !== "string") return null;
  const raw = String(value).trim();
  if (!/^-?\d+(?:[.,]\d+)?$/.test(raw)) return null;
  const result = Number(raw.replace(",", "."));
  return Number.isFinite(result) && Math.abs(result) <= 1_000_000_000 ? result : null;
}
export function driverDate(value: unknown): string | null {
  if (value instanceof Date && !Number.isFinite(value.getTime())) return null;
  const raw = value instanceof Date ? value.toISOString().slice(0,10) : typeof value === "string" ? value.slice(0,10) : "";
  if (!/^\d{4}-\d{2}-\d{2}$/.test(raw)) return null;
  const d = new Date(raw + "T00:00:00Z");
  return Number.isFinite(d.getTime()) && d.toISOString().slice(0,10) === raw ? raw : null;
}
export const validDriverMonth = (m: string) => /^\d{4}-\d{2}$/.test(m) && driverDate(m+"-01") !== null;
export function driverToday(now = new Date()): string {
  const parts = new Intl.DateTimeFormat("en-CA",{timeZone:"America/Sao_Paulo",year:"numeric",month:"2-digit",day:"2-digit"}).formatToParts(now);
  const find = (t: string) => parts.find(p=>p.type===t)?.value || "";
  return find("year")+"-"+find("month")+"-"+find("day");
}
function shift(date: string, days: number) {
  const d=new Date(date+"T00:00:00Z"); d.setUTCDate(d.getUTCDate()+days); return d.toISOString().slice(0,10);
}
export const driverPreviousMonth=(m: string)=>shift(m+"-01",-1).slice(0,7);
function monthEnd(m: string) {
  const d=new Date(m+"-01T00:00:00Z");d.setUTCMonth(d.getUTCMonth()+1);d.setUTCDate(0);return d.toISOString().slice(0,10);
}
export function driverRange(period: DriverPeriod, month: string, today: string): DriverRange {
  if(period==="day") return {start:today,end:today};
  if(period==="week") return {start:shift(today,-new Date(today+"T00:00:00Z").getUTCDay()),end:today};
  if(period==="year") return {start:month.slice(0,4)+"-01-01",end:month.slice(0,4)+"-12-31"};
  return {start:month+"-01",end:monthEnd(month)};
}
function selected(rows: Rows, range: DriverRange): DriverRow[] | null {
  if(rows===undefined)return null;
  const result: DriverRow[]=[];
  for(const row of rows){const date=driverDate(row.date);if(date===null)return null;if(date>=range.start&&date<=range.end)result.push(row);}
  return result;
}
function cents(row: DriverRow, keys: readonly string[]): number | null {
  let sum=0;
  for(const key of keys){const n=driverNumber(row[key],true);if(n===null)return null;sum+=Math.sign(n)*Math.round(Math.abs(n)*100+1e-8);if(!Number.isSafeInteger(sum))return null;}
  return sum;
}
function sumLedger(rows: DriverRow[] | null, keys: readonly string[]): number | null {
  if(rows===null)return null;
  let sum=0;
  for(const row of rows){const v=cents(row,keys);if(v===null||!Number.isSafeInteger(sum+v))return null;sum+=v;}
  return sum/100;
}
function clock(value: unknown): number | null {
  const m=/^(\d{1,2}):(\d{2})(?::(\d{2}))?$/.exec(String(value??""));
  if(!m)return null;const h=Number(m[1]),min=Number(m[2]),sec=Number(m[3]||0);
  return h<24&&min<60&&sec<60?h*60+min+sec/60:null;
}
function minutes(row: DriverRow): number | null {
  const a=clock(row.timeInitial),b=clock(row.timeFinal);return a===null||b===null?null:b>=a?b-a:1440-a+b;
}
function km(row: DriverRow): number | null {
  const a=driverNumber(row.kmInitial),b=driverNumber(row.kmFinal);return a!==null&&b!==null&&a>=0&&b>=a?b-a:null;
}
function rides(row: DriverRow): number | null {
  const count=driverNumber(row.rideCount,true);
  if(count===null||count<0||!Number.isInteger(count))return null;
  let total=0;for(const key of RIDES){const n=driverNumber(row[key],true);if(n===null||n<0||!Number.isInteger(n))return null;total+=n;}
  return Math.max(count,total);
}
export function driverOperationalDuplicateDates(rows:readonly DriverRow[]|null|undefined):string[]{
  const seen=new Set<string>(),duplicates=new Set<string>();
  for(const row of rows||[]){const date=driverDate(row.date);if(!date)continue;if(seen.has(date))duplicates.add(date);seen.add(date);}
  return [...duplicates].sort();
}
function operational(rows: DriverRow[]|null,income: DriverRow[]|null,value:(row:DriverRow)=>number|null):number|null{
  if(!rows?.length||!income)return null;
  const required=new Set(income.filter(r=>cents(r,EARNINGS)!==0).map(r=>driverDate(r.date)));
  const covered=new Set<string|null>();
  let total=0;for(const row of rows){const n=value(row);if(n===null)return null;if(n>0)covered.add(driverDate(row.date));total+=n;}
  return Number.isFinite(total)&&total>0&&[...required].every(d=>covered.has(d))?total:null;
}
const divide=(a:number|null,b:number|null)=>a===null||b===null||b<=0?null:a/b;
export function driverMetrics(input:{range:DriverRange;earnings:Rows;expenses:Rows;operational:Rows}){
  const e=selected(input.earnings,input.range),x=selected(input.expenses,input.range),o=selected(input.operational,input.range);
  const revenue=sumLedger(e,EARNINGS),costs=sumLedger(x,EXPENSES);
  const profit=revenue===null||costs===null?null:Math.round((revenue-costs)*100)/100;
  const operationalConflicts=driverOperationalDuplicateDates(o);
  // Daily operational entries are snapshots, not additive financial events.
  const safeOperational=operationalConflicts.length?null:o;
  const distance=operational(safeOperational,e,km),duration=operational(safeOperational,e,minutes),count=operational(safeOperational,e,rides);
  const hours=duration===null?null:duration/60;
  return {revenue,costs,profit,distance,duration,count,operationalConflicts,profitPerKm:divide(profit,distance),profitPerHour:divide(profit,hours),revenuePerKm:divide(revenue,distance),ticket:divide(revenue,count),costPerRide:divide(costs,count)};
}
export function driverGoal(input:{month:string;today:string;earnings:Rows;monthlyGoal:unknown}){
  const goal=driverNumber(input.monthlyGoal),current=input.month===input.today.slice(0,7);
  if(goal===null||goal<=0||input.month>input.today.slice(0,7))return null;
  const end=current?input.today:monthEnd(input.month);
  const revenue=sumLedger(selected(input.earnings,{start:input.month+"-01",end}),EARNINGS);
  if(revenue===null)return null;
  const remaining=Math.max(0,Math.round((goal-revenue)*100)/100);
  const days=current?Number(monthEnd(input.month).slice(8))-Number(input.today.slice(8))+1:0;
  return {goal,revenue,remaining,percent:Math.max(0,Math.min(100,revenue/goal*100)),neededPerDay:days>0?remaining/days:null};
}

export function estimateDriverRide(input:{fare:unknown;pickup:unknown;trip:unknown;minutes:unknown;extras:unknown;costPerKm:unknown;fuelPerKm:unknown;targetPerKm:unknown}){
  const fare=driverNumber(input.fare),pickup=driverNumber(input.pickup,true),trip=driverNumber(input.trip);
  const costPerKm=driverNumber(input.costPerKm),fuelPerKm=driverNumber(input.fuelPerKm),target=driverNumber(input.targetPerKm),extras=driverNumber(input.extras,true);
  const hasTime=input.minutes!=null&&String(input.minutes).trim()!=="",duration=hasTime?driverNumber(input.minutes):null;
  if(fare===null||fare<=0||fare>1_000_000||pickup===null||pickup<0||trip===null||trip<=0||pickup+trip>10000||costPerKm===null||costPerKm<0||fuelPerKm===null||fuelPerKm<0||target===null||target<=0||extras===null||extras<0||(hasTime&&(duration===null||duration<=0||duration>10080)))return null;
  const totalKm=pickup+trip,realCostPerKm=costPerKm;
  const fuelCost=Math.round(totalKm*fuelPerKm*100)/100,operatingCost=Math.round((totalKm*costPerKm+extras)*100)/100;
  const netProfit=Math.round((fare-operatingCost)*100)/100,ratePerKm=fare/totalKm;
  const score=netProfit<=0?0:Math.max(0,Math.min(100,Math.round(ratePerKm/target*100)));
  const label=netProfit<0?"Prejuízo estimado":netProfit===0?"Sem lucro estimado":ratePerKm<target?"Abaixo da meta por km":"Lucro estimado";
  const color=netProfit<0?"#fca5a5":netProfit===0||ratePerKm<target?"#fcd34d":"#86efac";
  return {totalKm,fuelCost,operatingCost,realCostPerKm,netProfit,ratePerKm,netHourly:duration===null?null:netProfit*60/duration,score,label,color};
}

// Validation for new manual entries only. Preserve signed entries for
// explicit reversals, reject malformed amounts and never save all-zero drafts.
export function driverEntryAmounts(entries:readonly {key:string;value:string}[]):Record<string,string>|null{
  const amounts:Record<string,string>={};let nonzero=false;
  for(const {key,value} of entries){
    if(!/^[A-Za-z][A-Za-z0-9]*$/.test(key)||Object.prototype.hasOwnProperty.call(amounts,key))return null;
    const text=value.trim();
    if(text&&!/^-?\d+(?:[.,]\d{1,2})?$/.test(text))return null;
    const n=driverNumber(text,true);
    if(n===null||Math.abs(n)>99_999_999.99)return null;
    amounts[key]=n.toFixed(2);if(n!==0)nonzero=true;
  }
  return nonzero?amounts:null;
}
