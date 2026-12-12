import type { Express } from "express";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { r2GetObjectBuffer } from "./r2Storage";
import { h2BrowserStorageKey, readH2BrowserIdentityOrDefault } from "./h2BrowserIdentity";
import { isH2BrowserIconKind, isH2BrowserIconVersion, isH2BrowserIconFile, rewriteH2PublicManifest } from "../shared/h2BrowserIdentity";

export function registerH2BrowserIdentityRoutes(app:Express,publicDir:string){
  // Keep the manifest URL and install ID unchanged for existing public PWAs.
  // The separate administrative and module manifests are not touched.
  app.get("/manifest.json",async(_req,res,next)=>{
    try{
      const original=JSON.parse(await readFile(join(publicDir,"manifest.json"),"utf8"));
      const identity=await readH2BrowserIdentityOrDefault();
      res.set({"Cache-Control":"no-store, max-age=0","CDN-Cache-Control":"no-store","Cloudflare-CDN-Cache-Control":"no-store","X-Content-Type-Options":"nosniff"});
      res.type("application/manifest+json").send(JSON.stringify(rewriteH2PublicManifest(original,identity.pwa)));
    }catch(error){next(error)}
  });
  app.get("/h2-browser-identity/:kind/:version/:file",async(req,res)=>{
    const {kind,version,file}=req.params;
    if(!isH2BrowserIconKind(kind)||!isH2BrowserIconVersion(version)||!isH2BrowserIconFile(kind,file)){
      res.status(404).set("Cache-Control","no-store").type("text/plain").send("Icon not found");return;
    }
    try{
      // Only generated PNG keys in the dedicated namespace can be read.
      // Old versions remain valid for already installed PWAs.
      const png=await r2GetObjectBuffer(h2BrowserStorageKey(kind,version,file));
      if(png.length<24||png.length>2*1024*1024||!png.subarray(0,8).equals(Buffer.from([137,80,78,71,13,10,26,10])))throw Error("Invalid icon");
      res.set({"Cache-Control":"public, max-age=31536000, immutable","Content-Type":"image/png","Content-Length":String(png.length),"X-Content-Type-Options":"nosniff"}).send(png);
    }catch{
      res.status(404).set("Cache-Control","no-store").type("text/plain").send("Icon not found");
    }
  });
  // Invalid asset paths must not fall through to HTML.
  app.use("/h2-browser-identity",(_req,res)=>{res.status(404).set("Cache-Control","no-store").type("text/plain").send("Icon not found")});
}
