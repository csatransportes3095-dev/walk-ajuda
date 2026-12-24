export type FinanceDestinationPreview = {
  revision:string;
  recipient:{name:string;documentMasked:string;institutionName:string};
  ownership:"own"|"third_party";
  amountCents:number;feeCents:number;totalCents:number;
  withinLimits:boolean;balanceCoversFee:boolean|null;
  expiresAt:string;
  payoutEnabled:false;
};
export type FinanceDestinationPreviewResult =
 | {status:"ready";preview:FinanceDestinationPreview}
 | {status:"unavailable";code:string;retryAt:string|null;payoutEnabled:false};
