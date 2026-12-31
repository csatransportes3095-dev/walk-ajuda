import React, { useId } from "react";
import "./VipProtectionOffer.css";
import { ArrowRight, CalendarDays, CheckCircle2, Crown, ShieldCheck } from "lucide-react";
import { vipStorefrontAction, vipStorefrontPlan, type VipStorefrontMembership, type VipStorefrontTheme } from "@shared/vipStorefront";
import { readVipProtectionConfig, selectVipProtectionOffer, vipProtectionHref, vipProtectionText, vipProtectionTheme, type VipProtectionConfig, type VipProtectionSelection, type VipProtectionTarget } from "@shared/vipProtectionOffer";

const themes:Record<VipStorefrontTheme,{surface:string;accent:string;button:string;stroke:string;light:string}>={
  gold:{surface:"border-amber-400/45 bg-[#11101b]",accent:"text-amber-200",button:"bg-amber-300 text-[#251600] hover:bg-amber-200",stroke:"#d6b56f",light:"#fff0b8"},
  violet:{surface:"border-violet-400/45 bg-[#171024]",accent:"text-violet-200",button:"bg-violet-300 text-violet-950 hover:bg-violet-200",stroke:"#ae8ff5",light:"#ede4ff"},
  emerald:{surface:"border-emerald-400/45 bg-[#10201c]",accent:"text-emerald-200",button:"bg-emerald-300 text-emerald-950 hover:bg-emerald-200",stroke:"#72d9ad",light:"#d4ffeb"},
  blue:{surface:"border-sky-400/45 bg-[#111d2d]",accent:"text-sky-200",button:"bg-sky-300 text-sky-950 hover:bg-sky-200",stroke:"#7cc7ef",light:"#ddf6ff"},
};

/** All geometry is code; the two labels are ordinary HTML in a stable grid.
 * No image files, fixed text coordinates, clipping or floating animation. */
export function VipProtectionMark({theme="gold",days=30,active=false}:{theme?:VipStorefrontTheme;days?:number;active?:boolean}){
  const t=themes[theme],id=useId().replace(/:/g,"");
  const duration=active?"ATIVO":String(days)+(days===1?" DIA":" DIAS");
  return <div data-testid="vip-protection-mark" className="mx-auto grid w-full max-w-[172px] min-w-0 items-center justify-items-center" style={{gridTemplateAreas:'"mark"',color:t.stroke}}>
    <svg aria-hidden="true" focusable="false" viewBox="0 0 180 198" className="block h-auto w-full" style={{gridArea:"mark"}} fill="none">
      <defs><linearGradient id={id} x1="0" y1="0" x2="180" y2="198" gradientUnits="userSpaceOnUse"><stop stopColor={t.light}/><stop offset=".5" stopColor={t.stroke}/><stop offset="1" stopColor={t.light}/></linearGradient></defs>
      <circle cx="90" cy="97" r="85" stroke={t.stroke} strokeOpacity=".16"/>
      <path d="M90 7 168 35v59c0 44-30 74-78 96C42 168 12 138 12 94V35L90 7Z" fill="#1b1722" stroke={"url(#"+id+")"} strokeWidth="3"/>
      <path d="M90 21 155 45v49c0 36-25 62-65 82-40-20-65-46-65-82V45L90 21Z" stroke={t.stroke} strokeOpacity=".65"/>
    </svg>
    <div className="flex w-[74%] min-w-0 flex-col items-center gap-1 text-center" style={{gridArea:"mark",paddingBottom:"12%",lineHeight:1.12}}>
      <Crown aria-hidden="true" className="h-8 w-8 shrink-0" fill={t.stroke} fillOpacity=".2"/>
      <span data-testid="vip-mark-title" className="block text-[clamp(1.9rem,5vw,2.75rem)] font-black leading-none tracking-wide">VIP</span>
      <span data-testid="vip-mark-duration" className="block max-w-full break-words text-[clamp(.72rem,2vw,.9rem)] font-bold leading-snug tracking-[.08em]">{duration}</span>
    </div>
  </div>;
}
type OfferProps={settings:Record<string,string>|undefined;membership:VipStorefrontMembership;returnTo:string;config?:VipProtectionConfig};
type ViewProps=OfferProps&{selection:VipProtectionSelection;compact?:boolean;preview?:boolean};
export function VipProtectionOfferView({settings,membership,returnTo,config,selection,compact=false,preview=false}:ViewProps){
  const plan=vipStorefrontPlan(settings),titleId=useId();
  if(!plan)return null;
  const cfg=config??readVipProtectionConfig(settings),theme=vipProtectionTheme(cfg,settings),t=themes[theme];
  const action=vipStorefrontAction(membership),copy=selection.copy;
  const format=(s:string)=>vipProtectionText(s,plan.days);
  const cta=membership.membershipActive||membership.status==="expired"||membership.status==="cancelled"?action.label:format(copy.cta);
  const benefits=[copy.benefit1,copy.benefit2,copy.benefit3].filter(Boolean);
  return <section data-testid={compact?"vip-protection-product-offer":"storefront-vip-banner"} aria-labelledby={titleId} className={"h2-vip-protection-surface min-w-0 rounded-2xl border p-3 text-white "+(compact?"":"mb-4 sm:p-5 ")+t.surface}>
    <div data-testid="vip-protection-layout" className={compact?"grid min-w-0 gap-3":"h2-vip-protection-layout grid min-w-0 items-center gap-4"}>
      {!compact&&<VipProtectionMark theme={theme} days={plan.days} active={membership.membershipActive&&!action.showOffer}/>}
      <div className="min-w-0">
        {copy.seal&&<p className={"flex flex-wrap items-center gap-1.5 text-xs font-bold uppercase tracking-wide "+t.accent}>{compact&&<ShieldCheck aria-hidden="true" className="h-5 w-5 shrink-0"/>}{format(copy.seal)}</p>}
        <h2 id={titleId} className={"mt-1 break-words text-lg font-black leading-tight "+t.accent}>{format(copy.title)}</h2>
        {copy.description&&<p className="mt-2 whitespace-pre-line break-words text-sm leading-relaxed text-slate-200">{format(copy.description)}</p>}
        {(!compact||preview)&&benefits.length>0&&<ul className="mt-3 grid min-w-0 gap-1.5 text-xs text-slate-200">{benefits.map((b,i)=><li key={i} className="flex min-w-0 items-start gap-2"><CheckCircle2 aria-hidden="true" className={"mt-0.5 h-4 w-4 shrink-0 "+t.accent}/><span className="min-w-0 break-words">{format(b)}</span></li>)}</ul>}
      </div>
      <div className="min-w-0 rounded-xl border border-white/10 bg-black/20 p-3">
        {action.status&&<p className={"mb-2 break-words text-xs font-bold "+(action.active?"text-emerald-200":"text-slate-200")}>{action.status}</p>}
        {action.showOffer&&<div className="mb-3 flex flex-wrap items-baseline gap-x-2 gap-y-1"><strong className={"break-words text-2xl font-black tabular-nums "+t.accent}>{plan.priceLabel||"Consulte o valor"}</strong><span className="text-xs text-slate-300">por {plan.days} {plan.days===1?"dia":"dias"} de VIP</span></div>}
        {membership.membershipActive&&!membership.unlimited&&membership.daysLeft>0&&<div className="mb-3"><p className="mb-1 text-xs text-slate-300">{membership.daysLeft} {membership.daysLeft===1?"dia restante":"dias restantes"}</p><div className="h-1.5 rounded-full bg-white/10"><div className="h-full rounded-full" style={{width:Math.min(100,Math.max(0,membership.daysLeft/plan.days*100))+"%",backgroundColor:t.stroke}}/></div></div>}
        <a href={preview?undefined:vipProtectionHref(returnTo,selection.campaignKey)} aria-disabled={preview||undefined} className={"flex min-h-[44px] w-full items-center justify-center gap-2 rounded-xl px-3 py-2 text-center text-sm font-black focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white "+t.button}><span className="min-w-0 break-words">{cta}</span><ArrowRight aria-hidden="true" className="h-4 w-4 shrink-0"/></a>
        {action.showOffer&&<p className="mt-2 text-center text-xs leading-4 text-slate-300">Contratação independente dos produtos.</p>}
        {copy.terms&&<details className="mt-3 text-xs text-slate-300"><summary className="cursor-pointer font-semibold">Condições de cobertura</summary><p className="mt-2 whitespace-pre-line break-words leading-relaxed">{format(copy.terms)}</p></details>}
      </div>
    </div>
  </section>;
}
export function VipStorefrontBanner(props:OfferProps&{catalog?:readonly VipProtectionTarget[];allowCampaigns?:boolean}){
  const cfg=props.config??readVipProtectionConfig(props.settings);
  const selection=selectVipProtectionOffer(cfg,{placement:"entry",membership:props.membership,catalog:props.catalog,allowCampaigns:props.allowCampaigns});
  return selection?<VipProtectionOfferView {...props} config={cfg} selection={selection}/>:null;
}
export function VipProtectionProductOffer(props:OfferProps&{target:VipProtectionTarget;allowCampaigns?:boolean}){
  const cfg=props.config??readVipProtectionConfig(props.settings);
  const selection=selectVipProtectionOffer(cfg,{placement:"product",membership:props.membership,target:props.target,allowCampaigns:props.allowCampaigns});
  return selection?<VipProtectionOfferView {...props} config={cfg} selection={selection} compact/>:null;
}
