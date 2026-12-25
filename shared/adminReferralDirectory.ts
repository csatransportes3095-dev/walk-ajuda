/** Shared read-only identity rules for the ADM customer cards and referral tree.
 * Never infer a replacement identity from a name when a phone was declared.
 */
export type ReferralDirectoryEntry = {
  id: number;
  name: string;
  phone: string;
  referredBy?: string | null;
  referredByPhone?: string | null;
};

export function referralDirectoryPhone(value: unknown): string {
  let digits=String(value??"").replace(/\D/g,"");
  if((digits.length===12||digits.length===13)&&digits.startsWith("55"))digits=digits.slice(2);
  return /^\d{10,11}$/.test(digits)?digits:"";
}
function nameKey(value:unknown) {
  return String(value??"").normalize("NFD").replace(/[\u0300-\u036f]/g,"").trim().replace(/\s+/g," ").toUpperCase();
}
export function buildReferralDirectory<T extends ReferralDirectoryEntry>(customers:readonly T[]) {
  const byPhone=new Map<string,T|null>(), byName=new Map<string,T|null>();
  function add(index:Map<string,T|null>,key:string,customer:T) {
    if(!key)return;
    const previous=index.get(key);
    index.set(key,index.has(key)&&previous?.id!==customer.id?null:customer);
  }
  for(const customer of customers){add(byPhone,referralDirectoryPhone(customer.phone),customer);add(byName,nameKey(customer.name),customer);}
  function resolve(customer:T):{customer:T;source:"phone"|"legacy-name"}|null {
    const name=nameKey(customer.referredBy);
    if(name==="NAO INFORMOU")return null;
    const declared=String(customer.referredByPhone??"").trim();
    const phone=referralDirectoryPhone(declared);
    const referrer=declared ? (phone?byPhone.get(phone):null) : (name?byName.get(name):null);
    if(!referrer||referrer.id===customer.id)return null;
    return {customer:referrer,source:declared?"phone":"legacy-name"};
  }
  const children=new Map<number,T[]>();
  for(const customer of customers){
    const link=resolve(customer);
    if(!link)continue;
    const group=children.get(link.customer.id)||[];
    group.push(customer);children.set(link.customer.id,group);
  }
  return {byPhone,resolve,children};
}

export type ReferralOrderEvent={
  id:number;registrationId:number;phone:string;status:string;statusLabel:string;
  orderNumber:number|null;serviceName:string|null;serviceOption:string|null;
  pricePaid:string|null;at:number;archived:boolean;deleted:boolean;
};
export type ReferralOrder={
  registrationId:number;subOrderIndex:number;orderNumber:number|null;
  serviceName:string|null;serviceOption:string|null;pricePaid:string|null;
  status:string;statusLabel:string;submittedAt:number;latestAt:number;
  deliveredAt:number|null;archived:boolean;deleted:boolean;events:ReferralOrderEvent[];
};
function present(value:string|null){return value!=null && value.trim()!=="" && value.toLowerCase()!=="null";}
export function groupReferralOrders(events:readonly ReferralOrderEvent[],initialStatus:string):ReferralOrder[]{
  const grouped=new Map<number,ReferralOrderEvent[]>();
  for(const event of events){const group=grouped.get(event.registrationId)||[];group.push(event);grouped.set(event.registrationId,group);}
  const result:ReferralOrder[]=[];
  for(const [registrationId,history] of grouped){
    const sorted=[...history].sort((a,b)=>a.at-b.at||a.id-b.id);
    const groups:ReferralOrderEvent[][]=[];
    for(const event of sorted){
      if(!groups.length||event.status==="recebido"||event.status===initialStatus)groups.push([]);
      groups[groups.length-1].push(event);
    }
    // Same initial-marker grouping and newest-first subOrderIndex as AdminOrders.
    // Do not inherit a previous purchase's price or product when missing.
    groups.reverse().forEach((rows,subOrderIndex)=>{
      const latest=rows[rows.length-1];
      result.push({registrationId,subOrderIndex,
        orderNumber:rows.find(row=>row.orderNumber!=null)?.orderNumber??null,
        serviceName:rows.find(row=>present(row.serviceName))?.serviceName??null,
        serviceOption:rows.find(row=>present(row.serviceOption))?.serviceOption??null,
        pricePaid:rows.find(row=>present(row.pricePaid))?.pricePaid??null,
        status:latest.status,statusLabel:latest.statusLabel,submittedAt:rows[0].at,latestAt:latest.at,
        deliveredAt:[...rows].reverse().find(row=>row.status==="pedido_entregue")?.at??null,
        archived:latest.archived,deleted:latest.deleted,events:rows});
    });
  }
  return result.sort((a,b)=>b.submittedAt-a.submittedAt||b.registrationId-a.registrationId||a.subOrderIndex-b.subOrderIndex);
}
export function summarizeReferralOrders(orders:readonly ReferralOrder[]){
  const visible=orders.filter(order=>!order.deleted);
  return {count:visible.length,delivered:visible.filter(order=>order.status==="pedido_entregue").length,
    latest:visible[0]??null};
}
