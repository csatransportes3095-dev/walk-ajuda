import express,{type Express} from "express";
import { z } from "zod";
import { isAdminJwtValid } from "./_core/trpc";
import { validateFinanceDestination } from "./validraFinanceDestinationPreviewStore";
import { unavailable } from "./validraFinanceDestinationPreview";
const path="/api/admin/validra-finance/destination-preview";
const origins=new Set(["https://h2colombiano.com","https://www.h2colombiano.com","https://walk-ajuda.onrender.com"]);
const input=z.object({revision:z.string().uuid(),amountCents:z.number().int().min(500).max(100000).optional()}).strict();
export function registerValidraFinanceDestinationPreviewRoute(app:Express,validate:(revision:string,amountCents?:number)=>ReturnType<typeof validateFinanceDestination>=(revision,amountCents)=>validateFinanceDestination(revision,undefined,amountCents)){
  app.post(path,(req,res,next)=>{
    res.set({"Cache-Control":"private, no-store, max-age=0",Pragma:"no-cache"});
    if(!isAdminJwtValid(req)||!origins.has(req.get("Origin")??"")||req.get("X-H2-Finance-Control")!=="1"||!req.is("application/json")){res.sendStatus(403);return;}
    next();
  },express.json({limit:"1kb"}),async(req,res)=>{
    const parsed=input.safeParse(req.body);
    if(!parsed.success){res.status(400).json(unavailable("invalid_request"));return;}
    try{res.json(await (parsed.data.amountCents===undefined?validate(parsed.data.revision):validate(parsed.data.revision,parsed.data.amountCents)));}catch{res.status(503).json(unavailable("unavailable"));}
  },(_err:unknown,_req:express.Request,res:express.Response,_next:express.NextFunction)=>{
    res.status(400).json(unavailable("invalid_request"));
  });
}
