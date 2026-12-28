import {z} from "zod";
import {buildWhatsappMessageUrl} from "./whatsappUrl";
import {publicTrackingShareUrl} from "./publicLinks";

export const reserveStates=["available","authorized","used","archived"] as const;
export const reserveStateSchema=z.enum(reserveStates);
export type ReserveState=z.infer<typeof reserveStateSchema>;
export const reserveActions=["classify","authorize","withdraw","use","archive","rename"] as const;
export const reserveChangeSchema=z.object({
  registrationId:z.number().int().positive(),id:z.number().int().positive(),
  expectedRevision:z.number().int().nonnegative().max(2147483646),
  action:z.enum(reserveActions),label:z.string().trim().min(1).max(80).optional(),
});
export type ReserveChange=z.infer<typeof reserveChangeSchema>;
export const reserveLabels:Record<ReserveState,string>={available:"Disponível",authorized:"Garantia autorizada",used:"Utilizada",archived:"Arquivada"};
export function nextReserveState(current:ReserveState|null,action:ReserveChange["action"]):ReserveState|null{
  if(current===null)return action==="classify"?"available":null;
  if(action==="rename")return current;
  if(action==="authorize"&&current==="available")return "authorized";
  if(action==="withdraw"&&current==="authorized")return "available";
  if(action==="use"&&current==="authorized")return "used";
  if(action==="archive"&&(current==="available"||current==="used"))return "archived";
  return null;
}
export const reservePhone=(value:string|null|undefined)=>String(value??"").replace(/\D/g,"");
export function reserveWhatsapp(phone:string|null|undefined,state:ReserveState){
  const digits=reservePhone(phone);
  const destination=/^\d{10,11}$/.test(digits)?"55"+digits:/^55\d{10,11}$/.test(digits)?digits:null;
  if(!destination||!["available","authorized"].includes(state))return null;
  const text=state==="authorized"
    ?"Olá! A equipe H2 autorizou o atendimento da garantia vinculada ao seu pedido. Consulte as orientações na área Acompanhar Pedido. A recuperação ou o acesso à conta deve seguir os canais oficiais da plataforma."
    :"Olá! Você possui uma reserva vinculada à garantia do seu pedido H2. Ela permanece protegida até a autorização do atendimento. Consulte o status na área Acompanhar Pedido.";
  return buildWhatsappMessageUrl(destination,"🛡️ *H2 COLOMBIANO — GARANTIA*\n\n"+text+"\n\n"+publicTrackingShareUrl());
}
