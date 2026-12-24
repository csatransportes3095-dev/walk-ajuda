import express,{type Express} from "express";
import { isAdminJwtValid } from "./_core/trpc";
import { destinationChange } from "./validraFinanceDestination";
import { readFinanceDestination,changeFinanceDestination } from "./validraFinanceDestinationStore";

const path="/api/admin/validra-finance/destination-candidate";
const origins=new Set(["https://h2colombiano.com","https://www.h2colombiano.com","https://walk-ajuda.onrender.com"]);
export function registerValidraFinanceDestinationRoute(app:Express,deps={read:readFinanceDestination,change:changeFinanceDestination}){
  app.get(path,async(req,res)=>{
    res.set({"Cache-Control":"private, no-store, max-age=0",Pragma:"no-cache"});
    if(!isAdminJwtValid(req)){res.sendStatus(403);return;}
    try{res.json(await deps.read());}catch{res.status(503).json({error:"destination_storage_unavailable"});}
  });
  app.post(path,(req,res,next)=>{
    res.set({"Cache-Control":"private, no-store, max-age=0",Pragma:"no-cache"});
    if(!isAdminJwtValid(req)||!origins.has(req.get("Origin")??"")||req.get("X-H2-Finance-Control")!=="1"||!req.is("application/json")){
      res.sendStatus(403);return;
    }
    next();
  },express.json({limit:"2kb"}),async(req,res)=>{
    const parsed=destinationChange.safeParse(req.body);
    if(!parsed.success){res.status(400).json({error:"invalid_destination"});return;}
    try{res.json(await deps.change(parsed.data));}
    catch(error){
      const reason=error instanceof Error?error.message:"";
      if(reason==="destination_conflict"){res.status(409).json({error:reason});return;}
      if(reason==="invalid_destination"){res.status(400).json({error:reason});return;}
      res.status(503).json({error:"destination_storage_unavailable"});
    }
  },(err:unknown,_req:express.Request,res:express.Response,_next:express.NextFunction)=>{
    // Do not use the default parser error handler: malformed bodies can contain a full key.
    void err;
    res.status(400).json({error:"invalid_destination"});
  });
}
