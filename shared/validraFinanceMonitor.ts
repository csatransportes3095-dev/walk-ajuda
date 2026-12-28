export type FinanceMonitorEvent = { id:string; kind:"threshold"|"payout"|"failure"|"recovered"|"receipts"|"daily"|"history_gap"|"execution_paused"; message:string; occurredAt:string; emailState:"off"|"queued"|"sending"|"accepted"|"review"|"cancelled" };
export type FinanceMonitorView = {
  enabled:boolean; emailEnabled:boolean; emailReady:boolean; lastCheckAt:string|null;
  lastSuccessfulAt:string|null; payoutEnabled:false; destinationConfigured:boolean;
  destinationFormatValid:boolean; events:FinanceMonitorEvent[];
};
export function financeLocalDay(ms:number){return new Date(ms-3*3600_000).toISOString().slice(0,10);}
