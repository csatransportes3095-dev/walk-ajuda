import express,{type Express,type Request} from "express";
import { z } from "zod";
import { isAdminJwtValid } from "./_core/trpc";
import { configureFinanceMonitor,getFinanceMonitorView } from "./validraFinanceReadMonitor";
const input=z.object({enabled:z.boolean(),emailEnabled:z.boolean()}).strict();
const path="/api/admin/validra-finance/monitor";
const allowedOrigins=new Set(["https://h2colombiano.com","https://www.h2colombiano.com","https://walk-ajuda.onrender.com"]);
function sameOrigin(req:Request){return allowedOrigins.has(req.get("Origin")??"")&&req.get("X-H2-Finance-Control")==="1"&&req.is("application/json");}
export function registerValidraFinanceMonitorRoute(app:Express,deps={read:getFinanceMonitorView,configure:configureFinanceMonitor}){
  app.get(path,async(req,res)=>{
    res.set("Cache-Control","private, no-store, max-age=0");
    if(!isAdminJwtValid(req)){res.sendStatus(403);return;}
    try{res.json(await deps.read());}catch{res.status(503).json({error:"monitor_unavailable"});}
  });
  app.post(path,(req,res,next)=>{
    res.set("Cache-Control","private, no-store, max-age=0");
    if(!isAdminJwtValid(req)||!sameOrigin(req)){res.sendStatus(403);return;}
    next();
  },express.json({limit:"2kb"}),async(req,res)=>{
    const parsed=input.safeParse(req.body);if(!parsed.success){res.sendStatus(400);return;}
    try{res.json(await deps.configure(parsed.data));}catch{res.status(503).json({error:"monitor_configuration_unavailable"});}
  });
}
