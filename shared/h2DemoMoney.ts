// Presentation only: one existing fictitious credit is displayed as R$ 1,00.
// Never use these strings for accounting, real money conversion or payment requests.
const brl=new Intl.NumberFormat("pt-BR",{style:"currency",currency:"BRL",minimumFractionDigits:2,maximumFractionDigits:2});
const wholeBRL=new Intl.NumberFormat("pt-BR",{style:"currency",currency:"BRL",minimumFractionDigits:0,maximumFractionDigits:0});
export function formatDemoBRL(credits:number):string{return brl.format(credits===0?0:credits).replace(/\u00a0/g," ");}
// Compact integer-only shortcut buttons and fixed daily grant labels.
export function formatDemoWholeBRL(credits:number):string{return Number.isInteger(credits)?wholeBRL.format(credits===0?0:credits).replace(/\u00a0/g," "):formatDemoBRL(credits);}
