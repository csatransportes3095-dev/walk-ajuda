// Local QA launcher, never imported by production. Builds the actual game
// components and serves only their actual router with synthetic OTP sessions.
// No app-wide server, external payment, mail, admin routes or production DB.
import assert from "node:assert/strict";
import {randomBytes,randomUUID,createHmac} from "node:crypto";
import {createServer as httpServer} from "node:http";
import {createServer as httpsServer} from "node:https";
import {mkdtemp,readFile,rm} from "node:fs/promises";
import {tmpdir} from "node:os";
import path from "node:path";
import {fileURLToPath} from "node:url";
import mysql from "mysql2/promise";
import express from "express";
import {createExpressMiddleware} from "@trpc/server/adapters/express";
import {createTRPCProxyClient,httpLink} from "@trpc/client";
import superjson from "superjson";
import {build} from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),"..");
const verify=process.argv.includes("--verify");
const portNumber=(value:string,allowZero=false)=>{
 const n=Number(value);assert(Number.isInteger(n)&&n>=(allowZero?0:1)&&n<=65535,"Invalid local port");return n;
};
function privateIPv4(host:string){
 const p=host.split(".");if(p.length!==4||p.some(x=>!/^\d{1,3}$/.test(x)||Number(x)>255))return false;
 const [a,b]=p.map(Number);return a===10||a===172&&b>=16&&b<=31||a===192&&b===168;
}
async function main(){
 assert(process.env.H2_PHYSICAL_QA==="1","Explicit H2_PHYSICAL_QA=1 required");
 const bind=process.env.H2_QA_BIND||"127.0.0.1";
 assert(bind==="127.0.0.1"||privateIPv4(bind),"Only loopback or an explicit private IPv4 address is allowed");
 assert(!verify||bind==="127.0.0.1","CI verification must be loopback");
 const dbPort=portNumber(process.env.H2_QA_DB_PORT||"43306"),port=verify?0:portNumber(process.env.H2_QA_PORT||"4182");
 const dbURL="mysql://h2_ci:h2-ci-fixture-only@127.0.0.1:"+dbPort+"/h2_multiplayer_ci";
 assert(!process.env.DATABASE_URL||process.env.DATABASE_URL===dbURL,"Refusing any non-fixture DATABASE_URL");
 const keyFile=process.env.H2_QA_TLS_KEY,certFile=process.env.H2_QA_TLS_CERT;
 assert(bind==="127.0.0.1"||!!(keyFile&&certFile),"LAN requires a trusted HTTPS certificate and key");
 assert(!!keyFile===!!certFile,"Supply both TLS certificate and key");
 assert(!verify||!keyFile,"CI verification uses secure-context loopback HTTP");
 const tls=keyFile&&certFile?{key:await readFile(keyFile),cert:await readFile(certFile)}:null;
 const scratch=await mkdtemp(path.join(tmpdir(),"h2-physical-qa-"));
 let conn:Awaited<ReturnType<typeof mysql.createConnection>>|undefined;
 let server:ReturnType<typeof httpServer>|ReturnType<typeof httpsServer>|undefined;
 let stopTimer:ReturnType<typeof setTimeout>|undefined;
 try{
  process.env.DATABASE_URL=dbURL;
  process.env.NODE_ENV="test";
  process.env.H2_CUSTOMER_OTP_V2_ENABLED="true";
  process.env.H2_SITE_ACCESS_SECRET=randomBytes(48).toString("hex");
  process.env.JWT_SECRET=randomBytes(48).toString("hex");
  conn=await mysql.createConnection(dbURL);
  const [existing]=await conn.query("SELECT TABLE_NAME FROM information_schema.tables WHERE table_schema=DATABASE()");
  assert.equal((existing as unknown[]).length,0,"Refusing a non-empty database; start a fresh disposable MySQL container");
  await conn.query("CREATE TABLE customers(id INT PRIMARY KEY,phone VARCHAR(32) NOT NULL UNIQUE,email VARCHAR(320),name VARCHAR(128) NOT NULL,blocked INT NOT NULL DEFAULT 0,deletedAt TIMESTAMP NULL,createdAt TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,cpf VARCHAR(14),cep VARCHAR(9),street VARCHAR(255),addressNumber VARCHAR(30),neighborhood VARCHAR(150),city VARCHAR(128),uf VARCHAR(2),profilePhotoUrl TEXT)");
  await conn.query("CREATE TABLE customerPasswordSessions(id INT PRIMARY KEY AUTO_INCREMENT,phone VARCHAR(32) NOT NULL,token VARCHAR(255) NOT NULL UNIQUE,expiresAt TIMESTAMP NOT NULL,createdAt TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,lastAccessAt TIMESTAMP NULL)");
  await conn.query("CREATE TABLE siteSettings(id INT PRIMARY KEY AUTO_INCREMENT,settingKey VARCHAR(128) NOT NULL UNIQUE,settingValue TEXT,updatedAt TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP)");
  const games=["truco-paulista","truco-mineiro","poker","domino","tranca","roulette","jacare","blackjack"];
  await conn.execute("INSERT INTO siteSettings(settingKey,settingValue) VALUES('h2_games_lobby_visibility',?)",[JSON.stringify(games)]);
  const {ensureCustomerOtpTables}=await import("../server/customerOtpAccess");
  const {getDb}=await import("../server/db");await ensureCustomerOtpTables(await getDb());
  const {router}=await import("../server/_core/trpc");
  const {jacareDemoRouter}=await import("../server/routers/jacareDemo");
  const qaRouter=router({jacareDemo:jacareDemoRouter});
  const digest=(scope:string,value:string)=>createHmac("sha256",process.env.H2_SITE_ACCESS_SECRET!).update("customer-otp-v2:"+scope+":"+value).digest("hex");
  const tickets=new Map<string,string>();
  for(let id=1;id<=5;id++){
   const phone=String(id).padStart(11,"0"),email="qa-"+id+"@example.invalid",token="h2otp_"+randomBytes(32).toString("hex"),code=randomBytes(16).toString("hex");
   await conn.execute("INSERT INTO customers(id,phone,email,name) VALUES(?,?,?,?)",[id,phone,email,"Cliente QA "+id]);
   await conn.execute("INSERT INTO customerPasswordSessions(phone,token,expiresAt) VALUES(?,?,DATE_ADD(NOW(),INTERVAL 2 HOUR))",[phone,token]);
   await conn.execute("INSERT INTO customerOtpSessions(tokenHash,customerId,phoneKey,emailKey,expiresAt) VALUES(?,?,?,?,?)",[digest("session",token),id,digest("phone",phone),digest("email",email),Date.now()+7200000]);
   tickets.set(code,token);
  }
  // Build only the isolated entry, with no production Vite config or .env.
  const dist=path.join(scratch,"dist");
  process.env.NODE_ENV="production";
  await build({configFile:false,envFile:false,envDir:scratch,envPrefix:"H2_QA_PUBLIC_",root:path.join(root,"scripts/h2-physical-qa"),publicDir:false,mode:"production",plugins:[react(),tailwindcss()],resolve:{alias:{"@":path.join(root,"client/src"),"@shared":path.join(root,"shared"),"@assets":path.join(root,"attached_assets")}},build:{outDir:dist,emptyOutDir:true,sourcemap:false}});
  process.env.NODE_ENV="test";
  const app=express();app.disable("x-powered-by");
  app.use((_req,res,next)=>{
   res.setHeader("Cache-Control","no-store");
   res.setHeader("Referrer-Policy","no-referrer");
   res.setHeader("X-Content-Type-Options","nosniff");
   res.setHeader("Content-Security-Policy","default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self' data:; connect-src 'self'; media-src 'self' blob:; object-src 'none'; base-uri 'self'; frame-ancestors 'none'; form-action 'self'");
   next();
  });
  app.post("/qa/session",express.json({limit:"1kb"}),(req,res)=>{
   const code=typeof req.body?.code==="string"?req.body.code:"",token=tickets.get(code);
   if(!token){res.status(403).json({error:"Invalid or consumed QA code"});return;}
   tickets.delete(code);res.json({token});
  });
  const allowed=new Set(["lobbyVisibility","status","spin","gamePresence","blackjackStatus","blackjackJoin","blackjackAction","humanTruco","humanTable","sharedDraw"].map(n=>"jacareDemo."+n));
  app.use("/api/trpc",(req,res,next)=>{
   const names=req.path.replace(/^\/+/, "").split(",");
   if(!names.length||!names.every(n=>allowed.has(n))){res.sendStatus(404);return;}next();
  },createExpressMiddleware({router:qaRouter,createContext:({req,res})=>({req,res,user:null})}));
  for(const dir of ["jacare-media","blackjack-media"])app.use("/"+dir,express.static(path.join(root,"client/public",dir),{index:false,dotfiles:"deny",redirect:false}));
  app.get("/h2-colombia-background.webp",(_req,res)=>res.sendFile(path.join(root,"client/public/h2-colombia-background.webp")));
  app.use(express.static(dist,{index:"index.html",dotfiles:"deny",redirect:false}));
  app.use((_req,res)=>res.sendStatus(404));
  server=tls?httpsServer(tls,app):httpServer(app);
  await new Promise<void>((resolve,reject)=>{server!.once("error",reject);server!.listen(port,bind,resolve);});
  const address=server.address();assert(address&&typeof address!=="string");
  const origin=(tls?"https":"http")+"://"+bind+":"+address.port;
  if(verify){
   const page=await fetch(origin);assert(page.ok);const source=await page.text();assert(source.includes("Homologação local"));
   const asset=source.match(/src="([^"]+\.js)"/)?.[1];assert(asset);assert((await fetch(new URL(asset,origin))).ok,"Built frontend must be served");
   assert((await fetch(origin+"/jacare-media/h2-approved-croc-cover.svg")).ok);
   assert.equal((await fetch(origin+"/api/trpc/jacareDemo.adminConfig")).status,404);
   const redeem=async(code:string)=>fetch(origin+"/qa/session",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({code})});
   const [a,b]=[...tickets.keys()],ra=await redeem(a),rb=await redeem(b);assert(ra.ok&&rb.ok);
   const {token:ta}=await ra.json(),{token:tb}=await rb.json();assert.notEqual(ta,tb);assert.equal((await redeem(a)).status,403);
   const api=createTRPCProxyClient<typeof qaRouter>({links:[httpLink({url:origin+"/api/trpc",transformer:superjson})]}).jacareDemo;
   assert.equal((await api.lobbyVisibility.query()).games.length,8);
   assert.equal((await api.status.mutate({cpToken:ta})).balance,1000);
   const [one,two]=await Promise.all([ta,tb].map(cpToken=>api.humanTable.mutate({cpToken,game:"poker",command:{kind:"join",requestId:randomUUID()}})));
   assert(one.room&&two.room&&one.room.id===two.room.id);
   const current=await api.humanTable.mutate({cpToken:ta,game:"poker",command:{kind:"status"}});assert(current.room&&current.room.players.length===2);
   const started=await api.humanTable.mutate({cpToken:ta,game:"poker",command:{kind:"start",roomId:current.room.id,revision:current.room.revision}});assert.equal(started.room?.phase,"playing");
   console.log("PASS local physical QA kit: compiled frontend, restricted HTTP routes, OTP sessions, shared room and wallet. NOT a physical device test.");
  }else{
   console.log("\nH2 Games - QA LOCAL, sem produção: "+origin+"\nCódigos individuais, uso único (não use dados reais):");
   let n=0;for(const code of tickets.keys())console.log("Aparelho "+(++n)+": "+code);
   console.log("Sessões válidas por até 2 horas. Ctrl+C encerra o servidor. Descarte o MySQL ao terminar.");
   await new Promise<void>(resolve=>{
    process.once("SIGINT",resolve);process.once("SIGTERM",resolve);stopTimer=setTimeout(resolve,7200000);
   });
  }
 }finally{
  if(stopTimer)clearTimeout(stopTimer);
  if(server?.listening){server.closeAllConnections();await new Promise<void>(resolve=>server!.close(()=>resolve()));}
  if(conn)await conn.end();await rm(scratch,{recursive:true,force:true});
 }
}
main().then(()=>process.exit(0),e=>{console.error(e);process.exit(1);});
