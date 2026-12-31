import { normalizeVipStorefrontTheme, vipStorefrontHref, type VipStorefrontMembership, type VipStorefrontTheme } from "./vipStorefront";

export const VIP_PROTECTION_KEY = "vip_protection_offer_v1";
export const VIP_PROTECTION_MAX_CAMPAIGNS = 12;
export type VipProtectionPlacement = "entry" | "product" | "both";
export type VipProtectionAudience = "all" | "nonactive";
export type VipProtectionCopy = {
  seal: string; title: string; description: string; benefit1: string; benefit2: string; benefit3: string; cta: string; terms: string;
  enabled: boolean; placement: VipProtectionPlacement; audience: VipProtectionAudience;
};
export type VipProtectionTarget = { productId: number; optionId: number | null };
export type VipProtectionCampaign = VipProtectionTarget & VipProtectionCopy;
export type VipProtectionConfig = { version: 1; global: VipProtectionCopy; campaigns: VipProtectionCampaign[]; featured: string | null; theme: VipStorefrontTheme | "inherit" };
export const VIP_PROTECTION_FIELDS = [
  { key: "seal", label: "Selo superior", max: 80 },
  { key: "title", label: "Título principal", max: 150 },
  { key: "description", label: "Descrição", max: 420 },
  { key: "benefit1", label: "Benefício 1", max: 180 },
  { key: "benefit2", label: "Benefício 2", max: 180 },
  { key: "benefit3", label: "Benefício 3", max: 180 },
  { key: "cta", label: "Texto do botão", max: 70 },
  { key: "terms", label: "Condições da cobertura", max: 900 },
] as const;
export const DEFAULT_VIP_PROTECTION_COPY: VipProtectionCopy = {
  enabled: true, placement: "entry", audience: "all",
  seal: "PROTEÇÃO EXCLUSIVA H2",
  title: "Sua tranquilidade vale mais.",
  description: "Conheça o VIP e as condições de garantia dos produtos elegíveis. Acesso por {{dias}} dias.",
  benefit1: "Garantia conforme a cobertura contratada",
  benefit2: "Controle de validade do VIP",
  benefit3: "Consulte as condições de cobertura",
  cta: "QUERO CONHECER A PROTEÇÃO VIP",
  terms: "Consulte os produtos elegíveis, os prazos e as condições de garantia antes da contratação. A validade do VIP não altera automaticamente a garantia de cada produto.",
};
export function defaultVipProtectionConfig(): VipProtectionConfig {
  return {version:1,global:{...DEFAULT_VIP_PROTECTION_COPY},campaigns:[],featured:null,theme:"inherit"};
}
export function vipProtectionKey(t:VipProtectionTarget){return String(t.productId)+":"+String(t.optionId??0);}
const record=(v:unknown):Record<string,unknown>=>v&&typeof v==="object"&&!Array.isArray(v)?v as Record<string,unknown>:{};
function cleanCopy(input:unknown, fallback:VipProtectionCopy):VipProtectionCopy{
  const value=record(input),out={...fallback};
  for(const field of VIP_PROTECTION_FIELDS){
    if(typeof value[field.key]==="string")out[field.key]=(value[field.key] as string).trim().slice(0,field.max);
  }
  if(!out.title)out.title=fallback.title;
  if(!out.cta)out.cta=fallback.cta;
  out.enabled=typeof value.enabled==="boolean"?value.enabled:fallback.enabled;
  out.placement=value.placement==="entry"||value.placement==="product"||value.placement==="both"?value.placement:fallback.placement;
  out.audience=value.audience==="nonactive"||value.audience==="all"?value.audience:fallback.audience;
  return out;
}
export function normalizeVipProtectionConfig(input:unknown):VipProtectionConfig{
  const v=record(input),defaults=defaultVipProtectionConfig();
  if(v.version!==1)return defaults;
  const global=cleanCopy(v.global,defaults.global),campaigns:VipProtectionCampaign[]=[],seen=new Set<string>();
  for(const raw of Array.isArray(v.campaigns)?v.campaigns.slice(0,VIP_PROTECTION_MAX_CAMPAIGNS):[]){
    const c=record(raw);
    if(typeof c.productId!=="number"||!Number.isSafeInteger(c.productId)||c.productId<=0)continue;
    if(c.optionId!==null&&(typeof c.optionId!=="number"||!Number.isSafeInteger(c.optionId)||c.optionId<=0))continue;
    const target={productId:c.productId,optionId:c.optionId as number|null},key=vipProtectionKey(target);
    if(seen.has(key))continue;
    seen.add(key);
    campaigns.push({...cleanCopy(c,{...global,placement:"product"}),...target});
  }
  return {version:1,global,campaigns,featured:typeof v.featured==="string"&&seen.has(v.featured)?v.featured:null,
    theme:v.theme==="inherit"||v.theme==null?"inherit":normalizeVipStorefrontTheme(v.theme)};
}
export function readVipProtectionConfig(settings:Record<string,string>|undefined):VipProtectionConfig{
  const raw=settings?.[VIP_PROTECTION_KEY];
  if(!raw||raw.length>65535)return defaultVipProtectionConfig();
  try{return normalizeVipProtectionConfig(JSON.parse(raw));}catch{return defaultVipProtectionConfig();}
}
export function serializeVipProtectionConfig(config:VipProtectionConfig){
  const value=JSON.stringify(normalizeVipProtectionConfig(config));
  if(new TextEncoder().encode(value).length>60000)throw new Error("As campanhas excedem o limite de armazenamento. Reduza os textos.");
  return value;
}
export function vipProtectionTheme(config:VipProtectionConfig,settings:Record<string,string>|undefined):VipStorefrontTheme{
  return config.theme==="inherit"?normalizeVipStorefrontTheme(settings?.vip_storefront_theme):config.theme;
}
export function vipProtectionText(value:string,days:number){return value.replace(/\{\{dias\}\}/g,String(days));}
export type VipProtectionSelection={copy:VipProtectionCopy; campaignKey:string|null};
type Context={placement:"entry"|"product";membership:VipStorefrontMembership;catalog?:readonly VipProtectionTarget[];target?:VipProtectionTarget;allowCampaigns?:boolean};
function matches(c:VipProtectionTarget,t:VipProtectionTarget){return c.productId===t.productId&&(c.optionId===null||c.optionId===t.optionId);}
function visible(c:VipProtectionCopy,ctx:Context){
  return c.enabled&&(c.placement==="both"||c.placement===ctx.placement)&&
    (c.audience==="all"||(!ctx.membership.membershipActive&&!ctx.membership.isLoading));
}
export function selectVipProtectionOffer(config:VipProtectionConfig,ctx:Context):VipProtectionSelection|null{
  if(ctx.allowCampaigns!==false){
    let campaign:VipProtectionCampaign|undefined;
    if(ctx.placement==="entry"){
      campaign=config.campaigns.find(c=>vipProtectionKey(c)===config.featured&&ctx.catalog?.some(t=>matches(c,t)));
    }else if(ctx.target){
      const t=ctx.target;
      campaign=config.campaigns.find(c=>c.optionId!==null&&matches(c,t)&&visible(c,ctx))
        ||config.campaigns.find(c=>c.optionId===null&&matches(c,t)&&visible(c,ctx));
    }
    if(campaign&&visible(campaign,ctx))return {copy:campaign,campaignKey:vipProtectionKey(campaign)};
  }
  return visible(config.global,ctx)?{copy:config.global,campaignKey:null}:null;
}
export function vipProtectionPageCopy(config:VipProtectionConfig,key:string|null,membership:VipStorefrontMembership):VipProtectionCopy{
  const campaign=config.campaigns.find(c=>vipProtectionKey(c)===key&&c.enabled&&(c.audience==="all"||(!membership.membershipActive&&!membership.isLoading)));
  return campaign||config.global;
}
export function vipProtectionHref(returnTo:string,campaignKey:string|null){
  const base=vipStorefrontHref(returnTo);
  return campaignKey&&/^\d+:\d+$/.test(campaignKey)?base+"&vipCampaign="+encodeURIComponent(campaignKey):base;
}
