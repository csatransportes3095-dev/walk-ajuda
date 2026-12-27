import express,{type Express} from "express";
import {z} from "zod";
import {isAdminJwtValid} from "./_core/trpc";
import {changeFinanceExecution,financeExecutionError,getFinanceExecutionView} from "./validraFinanceExecutionStore";
import {EXECUTION_MAX_DAILY_CENTS,EXECUTION_MAX_PIX_CENTS,type ExecutionAction} from "../shared/validraFinanceExecution";
const path="/api/admin/validra-finance/execution";
const origins=new Set(["https://h2colombiano.com","https://www.h2colombiano.com","https://walk-ajuda.onrender.com"]);
const cents=z.number().int().min(500).max(EXECUTION_MAX_PIX_CENTS);
const dailyCents=z.number().int().min(550).max(EXECUTION_MAX_DAILY_CENTS);
const proof={id:z.string().uuid(),confirmationHash:z.string().regex(/^[a-f0-9]{64}$/),totalCents:z.number().int().min(500).max(EXECUTION_MAX_DAILY_CENTS),confirmed:z.literal(true)};
const input=z.discriminatedUnion("action",[
 z.object({action:z.literal("prepare"),revision:z.string().uuid(),amountCents:cents}).strict(),
 z.object({action:z.literal("confirm"),...proof}).strict(),
 z.object({action:z.literal("configure"),...proof,mode:z.enum(["prepare","auto"]),dailyCapCents:dailyCents,amountMode:z.enum(["fixed","max"]).optional(),thresholdCents:z.number().int().min(550).max(100000).optional()}).strict(),
 z.object({action:z.literal("adjust_limits"),generation:z.string().uuid(),settledOrderId:z.string().uuid(),thresholdCents:z.number().int().min(550).max(100000),dailyCapCents:dailyCents,confirmed:z.literal(true)}).strict(),
 z.object({action:z.literal("pause")}).strict(),z.object({action:z.literal("cancel"),id:z.string().uuid()}).strict()
]);
export function registerValidraFinanceExecutionRoute(app:Express,deps={read:getFinanceExecutionView,change:changeFinanceExecution}){
  app.get(path,async(req,res)=>{
    res.set({"Cache-Control":"private, no-store, max-age=0",Pragma:"no-cache"});
    if(!isAdminJwtValid(req)){res.sendStatus(403);return;}
    try{res.json(await deps.read());}catch{res.status(503).json({error:"unavailable"});}
  });
  app.post(path,(req,res,next)=>{
    res.set({"Cache-Control":"private, no-store, max-age=0",Pragma:"no-cache"});
    if(!isAdminJwtValid(req)||!origins.has(req.get("Origin")??"")||req.get("X-H2-Finance-Control")!=="1"||!req.is("application/json")){res.sendStatus(403);return;}next();
  },express.json({limit:"2kb"}),async(req,res)=>{
    const parsed=input.safeParse(req.body);if(!parsed.success){res.status(400).json({error:"invalid_request"});return;}
    try{res.json(await deps.change(parsed.data as ExecutionAction));}catch(e){res.status(409).json({error:financeExecutionError(e)});}
  },(_err:unknown,_req:express.Request,res:express.Response,_next:express.NextFunction)=>{res.status(400).json({error:"invalid_request"});});
}
