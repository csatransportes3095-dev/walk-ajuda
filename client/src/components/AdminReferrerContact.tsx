import React from "react";
import { Copy, MessageCircle } from "lucide-react";
import { toast } from "sonner";
import { buildWhatsappMessageUrl } from "@shared/whatsappUrl";

export function getAdminReferrerContact(value: string | null | undefined) {
  const raw=String(value||"").trim();
  if(!raw || !/^[+\d().\s-]+$/.test(raw)) return null;
  let digits=raw.replace(/\D/g,"");
  if(raw.startsWith("+") && !digits.startsWith("55")) return null;
  if((digits.length===14||digits.length===15)&&digits.startsWith("0055")) digits=digits.slice(4);
  else if((digits.length===12||digits.length===13)&&digits.startsWith("55")) digits=digits.slice(2);
  if(!/^[1-9]\d{9,10}$/.test(digits)) return null;
  const formatted="("+digits.slice(0,2)+") "+digits.slice(2,-4)+"-"+digits.slice(-4);
  return { digits, formatted, whatsappUrl:buildWhatsappMessageUrl("55"+digits) };
}

export default function AdminReferrerContact({label,phone,hasName=false,compact=false}:{
  label:string;phone:string|null|undefined;hasName?:boolean;compact?:boolean;
}) {
  const contact=getAdminReferrerContact(phone);
  const copy=async(event:React.MouseEvent<HTMLButtonElement>)=>{
    event.stopPropagation();
    if(!contact)return;
    try{
      await navigator.clipboard.writeText(contact.digits);
      toast.success("Telefone do indicador copiado!");
    }catch{
      toast.error("Não foi possível copiar o telefone do indicador.");
    }
  };
  return <div className={compact?"mt-2 rounded-lg border border-emerald-500/20 bg-emerald-500/5 p-2":"space-y-1 text-xs"}>
    <p className={"text-xs font-medium "+(hasName||contact?"text-green-400":"text-muted-foreground")}>👤 {label}</p>
    {contact ? <div className="mt-1 flex flex-wrap items-center gap-2">
      <span className="text-xs font-medium tabular-nums text-slate-200">{contact.formatted}</span>
      <button type="button" onClick={copy} aria-label="Copiar telefone do indicador" title="Copiar telefone do indicador" className="inline-flex min-h-8 items-center gap-1 rounded-md border border-white/15 px-2 text-xs text-slate-200 hover:bg-white/10"><Copy className="h-3.5 w-3.5"/>Copiar</button>
      <a href={contact.whatsappUrl} target="_blank" rel="noopener noreferrer" onClick={event=>event.stopPropagation()} aria-label="Abrir WhatsApp do indicador" title="Abrir WhatsApp do indicador" className="inline-flex min-h-8 items-center gap-1 rounded-md border border-emerald-500/40 bg-emerald-500/10 px-2 text-xs font-semibold text-emerald-300 hover:bg-emerald-500/20"><MessageCircle className="h-3.5 w-3.5"/>WhatsApp</a>
    </div> : (hasName||phone) && <p className="mt-1 text-xs text-muted-foreground">Telefone do indicador {phone?"inválido":"não informado"}</p>}
  </div>;
}
