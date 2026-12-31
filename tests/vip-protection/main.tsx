import React,{useState} from "react";
import {createRoot} from "react-dom/client";
import {VipProtectionEditor} from "@/components/AdminVipProtectionEditor";
import {VipStorefrontBanner,VipProtectionProductOffer} from "@/components/VipStorefrontBanner";
import {defaultVipProtectionConfig,readVipProtectionConfig,serializeVipProtectionConfig,VIP_PROTECTION_KEY} from "@shared/vipProtectionOffer";
import "@vip/production.css";
const settings={vip_membership_enabled:"1",vip_storefront_visible:"1",vip_membership_price:"29,90",vip_membership_days:"30"};
const catalog=[{id:101,name:"Produto de teste A",options:[{id:201,label:"Categoria A"}]},{id:102,name:"Produto de teste B",options:[{id:202,label:"Categoria B"}]}];
const membership={isVipCustomer:false,membershipActive:false,unlimited:false,daysLeft:0,status:"none"};
function Harness(){
 const [config,setConfig]=useState(defaultVipProtectionConfig),[saved,setSaved]=useState(defaultVipProtectionConfig),[dirty,setDirty]=useState(false);
 return <main className="mx-auto max-w-6xl min-w-0 p-3 text-white bg-slate-950">
 <p className="text-sm">Dados fictícios. Nenhuma compra ou gravação real.</p>
 <div data-testid="public-banner"><VipStorefrontBanner settings={settings} membership={membership} config={saved} returnTo="/login" catalog={[{productId:101,optionId:201}]}/></div>
 <div data-testid="public-product"><VipProtectionProductOffer settings={settings} membership={membership} config={saved} returnTo="/login" target={{productId:101,optionId:201}}/></div>
 <VipProtectionEditor settings={settings} catalog={catalog} config={config} onChange={next=>{setConfig(next);setDirty(true)}} dirty={dirty} onSave={()=>{setSaved(readVipProtectionConfig({[VIP_PROTECTION_KEY]:serializeVipProtectionConfig(config)}));setDirty(false)}} onReset={()=>{setConfig(saved);setDirty(false)}}/>
 </main>;
}
createRoot(document.getElementById("root")!).render(<Harness/>);
