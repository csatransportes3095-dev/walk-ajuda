import type { Express } from "express";
import path from "node:path";

// Both pages retain the upstream site-access gateway. The admin page and
// API separately require the existing authenticated administrator session.
export function registerChassiCoreDocument(app:Express,distPath:string){
  app.get(/^\/(?:adm\/)?chassicore\/?$/i,(_req,res)=>{
    res.set({"Cache-Control":"private, no-store, max-age=0","CDN-Cache-Control":"no-store"});
    res.sendFile(path.resolve(distPath,"chassicore.html"));
  });
}
