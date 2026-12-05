import { TRPCError } from "@trpc/server";
import { z } from "zod";
import type { CommercialCheckoutMode } from "./checkoutPaymentProvider";

const positiveId=z.number().int().positive().max(2147483647);
const identity=z.object({cpToken:z.string().trim().min(32).max(256),phone:z.string().min(8).max(32)});
const selection=z.object({productId:positiveId,optionId:positiveId,priceModelId:positiveId.optional(),warrantyTierId:positiveId.optional()}).strict();
const items=z.array(selection).min(1).max(30);
const couponCode=z.string().trim().min(1).max(100).optional();
const externalId=z.string().uuid();
const form=z.object({
  audioFlowId:z.string().uuid().optional(),
  answers:z.array(z.object({questionId:positiveId,answer:z.string().max(2000)}).strict()).max(60),
  documents:z.array(z.object({fieldId:z.string().max(128),fileKey:z.string().regex(new RegExp("^order-docs/[A-Za-z0-9_.-]{1,480}$"))}).strict()).max(30),
}).strict();
export const validraCartPrepareInput=identity.extend({items,couponCode}).strict();
export const validraCartSubmitInput=z.discriminatedUnion("action",[
  identity.extend({action:z.literal("start"),externalId,items,couponCode,forms:z.array(form).min(1).max(30),
    expectedAmountCents:positiveId}).strict(),
  identity.extend({action:z.literal("resume"),externalId}).strict(),
]);
export const validraCartDocumentInput=identity.extend({
  item:selection,externalId,itemIndex:z.number().int().min(0).max(29),fieldId:z.string().min(1).max(128),data:z.string().min(4).max(20971648),
}).strict();
export const validraCartAudioInput=identity.extend({
  item:selection,flowId:z.string().uuid(),itemIndex:z.number().int().min(0).max(29),questionId:positiveId,
  source:z.enum(["recording","file"]),data:z.string().min(4).max(12800100),
}).strict();
type Identity=z.infer<typeof identity>;
type CartAccessDependencies={
  cartReady:boolean;
  exclusiveReady:boolean;
  requireSession:(token:string,phone:string)=>Promise<{phone:string}>;
  assertAccess:(phone:string)=>Promise<void>;
  getMode:()=>Promise<CommercialCheckoutMode>;
};

/** Authentication and blocklists run before any quote, upload, provider call
 * or lookup of an existing payment. Resume in manual mode is GET-only. */
export async function authorizeValidraCart(input:Identity,operation:"start"|"resume",deps:CartAccessDependencies){
  if(!deps.cartReady)throw new TRPCError({code:"PRECONDITION_FAILED",message:"Carrinho ValidraPay em integração. Nenhuma cobrança foi criada."});
  const {phone}=await deps.requireSession(input.cpToken,input.phone);
  await deps.assertAccess(phone);
  const mode=await deps.getMode();
  const allowNew=mode==="validrapay"||(mode==="validrapay_only"&&deps.exclusiveReady);
  if(operation==="start"&&!allowNew)throw new TRPCError({code:"PRECONDITION_FAILED",message:"Novas cobranças do carrinho estão desativadas."});
  return {phone,allowNew};
}

/** Never silently charge a new price after the customer confirmed the quote. */
export function assertValidraConfirmedAmount(expected:number|undefined,actual:number){
  if(!Number.isSafeInteger(expected)||expected!==actual||actual<=0)throw new Error("validra_cart_price_changed");
}
