import React,{useId,useState} from "react";
import {PackageCheck,Wallet,ChartNoAxesCombined,CreditCard,CalendarDays,ChevronRight,ArrowUpRight,type LucideIcon} from "lucide-react";
import "./StorefrontServiceHub.css";

type Settings=Record<string,string|undefined>|undefined|null;
export type StorefrontSchedule={active:false}|{active:true;token:string;status:"pending"|"confirmed";slotDate?:string|Date|null;slotTime?:string|null};
type ActionKey="orders"|"loan"|"gastos"|"vip";
type ServiceAction={key:ActionKey;label:string;subtitle:string;logo:string;href:string;Icon:LucideIcon};
const presentTitle=(title:string,fallback:string)=>title.trim().toLocaleLowerCase("pt-BR")===fallback.toLocaleLowerCase("pt-BR")?fallback:title;

export function resolveStorefrontServiceHub(settings:Settings,schedule?:StorefrontSchedule|null){
  const label=(key:string,fallback:string)=>settings?.["home_shortcut_"+key+"_title"]?.trim()||fallback;
  const subtitle=(key:string,fallback:string)=>settings?.["home_shortcut_"+key+"_subtitle"]?.trim()||fallback;
  const logo=(key:string)=>settings?.["home_shortcut_"+key+"_logo_url"]?.trim()||"";
  const url=(key:string,fallback:string)=>{
    const configured=settings?.["home_shortcut_"+key+"_url"]?.trim();
    return configured&&/^\/[a-z0-9/_?#=&%-]*$/i.test(configured)&&!configured.startsWith("//")?configured:fallback;
  };
  const orderUrl=settings?.home_btn2_url;
  const actions:ServiceAction[]=[
    {key:"orders",label:presentTitle(settings?.home_btn2_text||"Acompanhar pedido","Acompanhar pedido"),subtitle:settings?.home_btn2_subtitle||"Ver andamento",logo:settings?.home_btn2_logo_url||"",href:orderUrl?.startsWith("/")&&!orderUrl.startsWith("//")?orderUrl:"/acompanhar",Icon:PackageCheck},
    {key:"loan",label:presentTitle(label("loan","Empréstimo"),"Empréstimo"),subtitle:subtitle("loan","Consultar e solicitar"),logo:logo("loan"),href:url("loan","/emprestimo"),Icon:Wallet},
    {key:"gastos",label:presentTitle(label("gastos","Planilha de gastos"),"Planilha de gastos"),subtitle:subtitle("gastos","Controle diário"),logo:logo("gastos"),href:url("gastos","/gastos"),Icon:ChartNoAxesCombined},
    {key:"vip",label:presentTitle(label("vip","Pague suas parcelas"),"Pague suas parcelas"),subtitle:subtitle("vip","Acesse suas parcelas VIP e faça o pagamento"),logo:logo("vip"),href:url("vip","/parcelas-vip"),Icon:CreditCard},
  ];
  const active=schedule?.active===true;
  const confirmed=active&&schedule.status==="confirmed";
  let confirmedDate="";
  if(confirmed&&schedule.slotDate){
    const raw=schedule.slotDate;
    // Date normalizes impossible days (e.g. Feb 30) rather than rejecting
    // them. Never display a different appointment day from the stored one.
    const parsed=raw instanceof Date?new Date(raw.getTime()):/^\d{4}-\d{2}-\d{2}$/.test(raw)?new Date(raw+"T12:00:00Z"):null;
    if(parsed&&Number.isFinite(parsed.getTime())&&(raw instanceof Date||parsed.toISOString().slice(0,10)===raw)){
      confirmedDate=new Intl.DateTimeFormat("pt-BR",{day:"2-digit",month:"2-digit",year:"numeric",timeZone:"UTC"}).format(parsed);
    }
  }
  const title=confirmed?"Agendamento confirmado":active?"Agendamento disponível":label("schedule","Agendamento para foto");
  const description=confirmed?(confirmedDate?"Confirmado: "+confirmedDate+(schedule.slotTime?" às "+schedule.slotTime:""):"Consulte os detalhes do agendamento"):active?"Clique para agendar agora":subtitle("schedule","Aguardando liberação do ADM");
  return {actions,scheduling:{title,description,logo:logo("schedule"),active,state:confirmed?"confirmed":active?"available":"waiting",href:active?"/agendar/"+schedule.token:null} as const};
}
function ServiceIcon({Icon,logo}:{Icon:LucideIcon;logo:string}){
  const [failedLogo,setFailedLogo]=useState<string|null>(null);
  const showLogo=Boolean(logo&&failedLogo!==logo);
  return <span className="h2-service-hub-icon" aria-hidden="true"><Icon strokeWidth={1.85} className={showLogo?"h2-service-hub-glyph h2-service-hub-glyph--with-logo":"h2-service-hub-glyph"}/>{showLogo&&<img className="h2-service-hub-custom-logo" alt="" src={logo} loading="lazy" decoding="async" onError={()=>setFailedLogo(logo)}/>}</span>;
}
/** Only the authenticated storefront's existing five shortcuts. No data fetching or writes. */
export function StorefrontServiceHub({settings,schedule}:{settings?:Settings;schedule?:StorefrontSchedule|null}){
  const id=useId();
  const {actions,scheduling}=resolveStorefrontServiceHub(settings,schedule);
  const go=(href:string)=>{window.location.href=href;};
  return <div data-testid="storefront-quick-services" className="h2-storefront-quick-services h2-service-hub container">
    <nav className="h2-service-hub-surface" aria-labelledby={id+"-heading"} data-h2-service-design="hub-v3">
      <div className="h2-service-hub-heading"><h2 id={id+"-heading"}>Meus serviços</h2><span>Acesso rápido</span></div>
      <div className="h2-service-hub-grid">
        {actions.map(({key,label,subtitle,logo,href,Icon})=><button key={key} type="button" data-h2-service={key} className="h2-service-hub-action" aria-labelledby={id+"-"+key+"-label"} aria-describedby={id+"-"+key+"-description"} onClick={()=>go(href)}>
          <ServiceIcon Icon={Icon} logo={logo}/>
          <span className="h2-service-hub-copy"><span className="h2-service-hub-label" id={id+"-"+key+"-label"}>{label}</span><span className="h2-service-hub-description" id={id+"-"+key+"-description"}>{subtitle}</span></span>
          <ArrowUpRight className="h2-service-hub-arrow" aria-hidden="true" strokeWidth={1.75}/>
        </button>)}
      </div>
      <div className="h2-service-hub-scheduling">
        <button type="button" data-h2-service="schedule" data-schedule-state={scheduling.state} className="h2-service-hub-schedule" disabled={!scheduling.active} aria-labelledby={id+"-schedule-label"} aria-describedby={id+"-schedule-description"} onClick={()=>{if(scheduling.href)go(scheduling.href);}}>
          <ServiceIcon Icon={CalendarDays} logo={scheduling.logo}/>
          <span className="h2-service-hub-copy"><span className="h2-service-hub-label" id={id+"-schedule-label"}>{scheduling.title}</span><span className="h2-service-hub-description" id={id+"-schedule-description"}>{scheduling.description}</span></span>
          <span className="h2-service-hub-status" aria-hidden="true"/>
          {scheduling.active&&<ChevronRight className="h2-service-hub-chevron" aria-hidden="true"/>}
        </button>
      </div>
    </nav>
  </div>;
}
