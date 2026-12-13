export type ServiceVehicle={brand:string;model:string;year:number;manufacture:number};
export type ServiceAvailability="available"|"unavailable"|"inactive";
export type ServiceProduct=ServiceVehicle&{id:number;brandName:string;modelName:string;description:string;priceCents:number;availability:ServiceAvailability;revision:number;updatedAt:string};
export type ServiceProductHistory={revision:number;description:string;priceCents:number;availability:ServiceAvailability;changedAt:string};
export const serviceAvailabilityLabels:Record<ServiceAvailability,string>={available:"Disponível",unavailable:"Indisponível",inactive:"Inativo"};
export function formatServicePrice(cents:number){return (cents/100).toLocaleString("pt-BR",{style:"currency",currency:"BRL"});}
export function parseServicePrice(value:string){const input=value.trim();if(!/^\d{1,7}(?:[,.]\d{1,2})?$/.test(input))return null;const [whole,dec=""]=input.replace(",",".").split(".");const cents=Number(whole)*100+Number(dec.padEnd(2,"0"));return cents>0&&cents<=100000000?cents:null;}
