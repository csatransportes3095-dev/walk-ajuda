import express from "express";
import type { Server } from "node:http";
import { createHash } from "node:crypto";
import { mkdtemp, readFile, writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import mysql from "mysql2/promise";
import jwt from "jsonwebtoken";
import sharp from "sharp";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { adminMediaFiles } from "../drizzle/schema";
import type { TrpcContext } from "./_core/context";
const exec = promisify(execFile);
const digest = (bytes: Buffer) => createHash("sha256").update(bytes).digest("hex");
const secret = "synthetic-audit-secret-not-a-production-credential";
let directory: string;
let origin: string;
let storageOrigin: string;
let appServer: Server;
let storageServer: Server;
let sql: Awaited<ReturnType<typeof mysql.createConnection>>;
let db: NonNullable<Awaited<ReturnType<typeof import("./db").getDb>>>;
let api: typeof import("./videoSharePreview");
let admin: ReturnType<typeof import("./videoSharePreview").videoSharePreviewRouter.createCaller>;
let anonymous: typeof admin;
let video: Buffer;
let initialRows: unknown;
let rejectUpload = false;
const objects = new Map<string, {path:string;mime:string}>();
const listen = async (app: express.Express) => {
  const server = await new Promise<Server>(resolve => {
    const s = app.listen(0,"127.0.0.1",() => resolve(s));
  });
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("Invalid local address");
  return {server, url:"http://127.0.0.1:"+address.port};
};
function context(token?:string):TrpcContext {
  return {req:{headers:{cookie:token?"admin_token="+token:""}} as TrpcContext["req"],res:{} as TrpcContext["res"],user:null};
}
function assertLocalDb() {
  const u = new URL(process.env.DATABASE_URL || "");
  if(u.protocol!=="mysql:"||u.hostname!=="127.0.0.1"||u.pathname!=="/media_audit")throw new Error("Refusing non-fixture database");
}
function localLink(url:string) {
  const u=new URL(url);
  if(u.hostname!=="h2colombiano.com" || u.protocol!=="https:")throw new Error("Unexpected published origin");
  return origin+u.pathname+u.search;
}
async function rows() {
  const [data]=await sql.execute("SELECT id,name,fileKey,url,videoSlug,mimeType,fileSize FROM adminMediaFiles ORDER BY id");
  return data;
}
async function png(color:string) {
  return sharp({create:{width:1080,height:1080,channels:3,background:color}}).png().toBuffer();
}
beforeAll(async()=>{
  assertLocalDb();
  directory=await mkdtemp(join(tmpdir(),"h2-video-audit-"));
  const videoPath=join(directory,"sample.mp4");
  await exec("ffmpeg",["-hide_banner","-loglevel","error","-f","lavfi","-i","color=c=blue:s=320x180:r=24","-t","2","-c:v","libx264","-pix_fmt","yuv420p","-movflags","+faststart","-y",videoPath]);
  video=await readFile(videoPath);
  const storage=express();
  // Local filesystem-backed HTTP fixture. Actual AWS SDK signs and sends PUT.
  // No cloud credentials, no remote bucket, no network access to production.
  storage.put("/audit-bucket/share-preview/:name",express.raw({type:()=>true,limit:"6mb"}),async(req,res)=>{
    try {
      if(!/^video-\d+-[a-f0-9]{32}\.(png|jpg|webp)$/.test(req.params.name)||!req.headers.authorization?.startsWith("AWS4-HMAC-SHA256 "))return res.status(400).end();
      if(rejectUpload)return res.status(403).type("application/xml").send("<Error><Code>AccessDenied</Code></Error>");
      const path=join(directory,req.params.name);
      await writeFile(path,req.body);
      objects.set(req.params.name,{path,mime:String(req.headers["content-type"])});
      res.set("ETag",'"'+digest(req.body)+'"').status(200).end();
    } catch {res.status(500).end();}
  });
  storage.get("/audit-bucket/share-preview/:name",(req,res)=>{
    const entry=objects.get(req.params.name);
    if(!entry)return res.status(404).end();
    res.type(entry.mime).sendFile(entry.path);
  });
  storage.get("/audit-bucket/media/:name",(req,res)=>{
    if(!["alpha.mp4","beta.mp4"].includes(req.params.name))return res.status(404).end();
    res.type("video/mp4").sendFile(videoPath);
  });
  ({server:storageServer,url:storageOrigin}=await listen(storage));
  process.env.R2_ACCESS_KEY_ID="synthetic-audit-access";
  process.env.R2_SECRET_ACCESS_KEY="synthetic-audit-storage-secret";
  process.env.R2_ENDPOINT=storageOrigin;
  process.env.R2_BUCKET_NAME="audit-bucket";
  process.env.R2_PUBLIC_URL=storageOrigin+"/audit-bucket";
  process.env.JWT_SECRET=secret;
  sql=await mysql.createConnection(process.env.DATABASE_URL!);
  await sql.execute("CREATE TABLE siteSettings (id INT AUTO_INCREMENT PRIMARY KEY, settingKey VARCHAR(128) NOT NULL UNIQUE, settingValue TEXT, updatedAt TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP)");
  await sql.execute("CREATE TABLE adminMediaFiles (id INT AUTO_INCREMENT PRIMARY KEY,name VARCHAR(512) NOT NULL,fileKey VARCHAR(512) NOT NULL,url TEXT NOT NULL,videoSlug VARCHAR(128) UNIQUE,mimeType VARCHAR(64) NOT NULL,fileSize BIGINT NOT NULL DEFAULT 0,uploadedAt TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP)");
  for(const [id,name,slug,mime] of [[1,"Alpha.mp4","alpha","video/mp4"],[2,"Beta.mp4","beta","video/mp4"],[3,"Photo.png","photo","image/png"],[4,"No public slug.mp4",null,"video/mp4"]] as const){
    await sql.execute("INSERT INTO adminMediaFiles(id,name,fileKey,url,videoSlug,mimeType,fileSize) VALUES (?,?,?,?,?,?,?)",[id,name,"media/"+name,storageOrigin+"/audit-bucket/media/"+(id===2?"beta.mp4":"alpha.mp4"),slug,mime,video.length]);
  }
  initialRows=await rows();
  const database=await import("./db");
  db=(await database.getDb())!;
  if(!db)throw new Error("No fixture DB");
  api=await import("./videoSharePreview");
  admin=api.videoSharePreviewRouter.createCaller(context(jwt.sign({sub:"fixture-admin",role:"admin"},secret,{expiresIn:"10m"})));
  anonymous=api.videoSharePreviewRouter.createCaller(context());
  const {registerPublicVideoRoutes}=await import("./publicVideoShareRoutes");
  const {getSharePreviewProfile,sharePreviewProxyPath}=await import("./sharePreviewProfiles");
  const {publicSiteUrl}=await import("../shared/publicLinks");
  const app=express();
  app.get("/h2-brand-512.png",(_req,res)=>res.sendFile(resolve("client/public/h2-brand-512.png")));
  registerPublicVideoRoutes(app,{
    getMedia:async slug=>{const [media]=await db.select().from(adminMediaFiles).where(eq(adminMediaFiles.videoSlug,slug)).limit(1);return media||null;},
    getPreview:async canonicalUrl=>{
      const profile=await getSharePreviewProfile("video");
      const base=profile.imageUrl?publicSiteUrl(profile.imageUrl.startsWith("/")?profile.imageUrl:sharePreviewProxyPath("video")):null;
      return {profile,canonicalUrl,imageUrl:base?base+"?v="+encodeURIComponent(profile.imageVersion):null};
    },
    getCover:api.getVideoShareCover,loadCover:api.loadVideoShareCover,
  });
  ({server:appServer,url:origin}=await listen(app));
},60000);
afterAll(async()=>{
  for(const s of [appServer,storageServer])if(s){s.closeAllConnections();await new Promise<void>(resolve=>s.close(()=>resolve()));}
  if(sql)await sql.end();
  const client=(db as any)?.$client;
  if(client?.end)await client.end();
  if(directory)await rm(directory,{recursive:true,force:true});
},20000);
describe("PR898 isolated storage and media acceptance",()=>{
  it("denies unauthorized operations and hides non-video records",async()=>{
    const input={id:1,imageBase64:(await png("red")).toString("base64"),mimeType:"image/png" as const};
    for(const operation of [()=>anonymous.list({page:0}),()=>anonymous.get({id:1}),()=>anonymous.upload(input),()=>anonymous.reset({id:1})]){
      await expect(operation()).rejects.toMatchObject({code:"FORBIDDEN"});
    }
    const nonAdmin=api.videoSharePreviewRouter.createCaller(context(jwt.sign({sub:"fixture-user",role:"user"},secret)));
    await expect(nonAdmin.get({id:1})).rejects.toMatchObject({code:"FORBIDDEN"});
    expect((await admin.list({page:0})).items.map(x=>x.id)).toEqual([2,1]);
    await expect(admin.get({id:3})).rejects.toMatchObject({code:"NOT_FOUND"});
    await expect(admin.get({id:4})).rejects.toMatchObject({code:"NOT_FOUND"});
    expect(objects.size).toBe(0);
    expect(await rows()).toEqual(initialRows);
  });
  it("validates and persists individual cover through actual SDK PUT and DB upsert",async()=>{
    const bytes=await png("red");
    const result=await admin.upload({id:1,imageBase64:bytes.toString("base64"),mimeType:"image/png"});
    const cover=await api.getVideoShareCover(1);
    expect(cover?.width).toBe(1080);
    expect(cover?.height).toBe(1080);
    expect(await api.getVideoShareCover(2)).toBeNull();
    expect((await admin.get({id:1})).coverUrl).toBe(result.coverUrl);
    const publicCover=await fetch(localLink(result.coverUrl));
    expect(publicCover.status).toBe(200);
    expect(publicCover.headers.get("content-type")).toBe("image/png");
    expect(digest(Buffer.from(await publicCover.arrayBuffer()))).toBe(digest(bytes));
    const page=await (await fetch(origin+"/video/alpha",{headers:{"user-agent":"WhatsApp/2.0"}})).text();
    expect(page).toContain('property="og:image" content="'+result.coverUrl+'"');
    const beta=await (await fetch(origin+"/video/beta")).text();
    expect(beta).toContain("/h2-brand-512.png?v=1");
    expect(beta).not.toContain(result.coverUrl);
    const shield=await fetch(origin+"/h2-brand-512.png");
    expect(shield.status).toBe(200);
    expect((await sharp(Buffer.from(await shield.arrayBuffer())).metadata()).width).toBeGreaterThan(0);
    expect(await rows()).toEqual(initialRows);
  });
  it("rejects wrong image format, dimensions, target and failed storage without replacing saved pointer",async()=>{
    const previous=await api.getVideoShareCover(1);
    const bytes=await png("blue");
    const input={id:1,imageBase64:bytes.toString("base64"),mimeType:"image/png" as const};
    await expect(admin.upload({...input,mimeType:"image/jpeg"})).rejects.toMatchObject({code:"BAD_REQUEST"});
    const tiny=await sharp({create:{width:64,height:64,channels:3,background:"black"}}).png().toBuffer();
    await expect(admin.upload({...input,imageBase64:tiny.toString("base64")})).rejects.toMatchObject({code:"BAD_REQUEST"});
    await expect(admin.upload({...input,id:3})).rejects.toMatchObject({code:"NOT_FOUND"});
    rejectUpload=true;
    try{await expect(admin.upload(input)).rejects.toThrow();}finally{rejectUpload=false;}
    expect(await api.getVideoShareCover(1)).toEqual(previous);
    expect(objects.size).toBe(1);
    expect(await rows()).toEqual(initialRows);
  });
  it("changes version, serves new image bytes, and resets to default without altering other media",async()=>{
    const previous=(await admin.get({id:1})).coverUrl;
    const bytes=await sharp({create:{width:1200,height:630,channels:3,background:"green"}}).jpeg().toBuffer();
    const changed=await admin.upload({id:1,imageBase64:bytes.toString("base64"),mimeType:"image/jpeg"});
    expect(changed.coverUrl).not.toBe(previous);
    const res=await fetch(localLink(changed.coverUrl));
    expect(res.headers.get("content-type")).toBe("image/jpeg");
    expect(digest(Buffer.from(await res.arrayBuffer()))).toBe(digest(bytes));
    const page=await (await fetch(origin+"/video/alpha")).text();
    expect(page).toContain(changed.coverUrl);
    expect(page).toContain('property="og:image:width" content="1200"');
    await admin.reset({id:1});
    expect(await api.getVideoShareCover(1)).toBeNull();
    expect((await fetch(localLink(changed.coverUrl))).status).toBe(404);
    expect(await (await fetch(origin+"/video/alpha")).text()).toContain("/h2-brand-512.png?v=1");
    expect(await api.getVideoShareCover(2)).toBeNull();
    expect(await rows()).toEqual(initialRows);
    // Immutable prior objects are retained by candidate; no automatic deletion is claimed.
    expect(objects.size).toBe(2);
  });
  it("preserves exact MP4 bytes, range and actual FFmpeg decoding",async()=>{
    const full=await fetch(origin+"/video/alpha/arquivo");
    expect(full.status).toBe(200);
    expect(digest(Buffer.from(await full.arrayBuffer()))).toBe(digest(video));
    for(const path of ["/video/alpha","/video/alpha/arquivo"]){
      const part=await fetch(origin+path,{headers:{range:"bytes=0-127"}});
      expect(part.status).toBe(206);
      expect(part.headers.get("content-range")).toBe("bytes 0-127/"+video.length);
      expect(Buffer.from(await part.arrayBuffer())).toEqual(video.subarray(0,128));
    }
    await exec("ffmpeg",["-hide_banner","-loglevel","error","-i",origin+"/video/alpha/arquivo","-f","null","-"],{timeout:15000});
    expect(await rows()).toEqual(initialRows);
    console.log("AUDIT: original MP4 sha256="+digest(video)+"; FFmpeg decoded successfully");
  },30000);
});
