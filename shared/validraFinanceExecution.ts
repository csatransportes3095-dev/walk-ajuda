// Local ceilings: the provider may impose lower limits. Pix amount excludes fees; daily budget includes them.
export const EXECUTION_MAX_PIX_CENTS=100000;
export const EXECUTION_MAX_DAILY_CENTS=300000;
export type ExecutionMode="off"|"prepare"|"auto";
export type ExecutionAmountMode="fixed"|"max";
export type ExecutionState="prepared"|"submitting"|"pending_approval"|"processing"|"settled"|"refused"|"review"|"expired"|"cancelled";
export type ExecutionRecipient={name:string;documentMasked:string;institutionName:string};
export type ExecutionOrder={id:string;state:ExecutionState;recipient:ExecutionRecipient;ownership:"own"|"third_party";newDestination:boolean;amountCents:number;feeCents:number;totalCents:number;expiresAt:string;createdAt:string;confirmationHash:string;bankBalanceConfirmed:boolean;source:"manual"|"auto";reason:string|null;endToEndId:string|null};
export type EditableExecutionLimits={generation:string;settledOrderId:string;recipient:ExecutionRecipient;thresholdCents:number;dailyCapCents:number;needsReauthorization:boolean};
export type ExecutionView={available:boolean;mode:ExecutionMode;restartRequired:boolean;amountCents:number|null;amountMode:ExecutionAmountMode;thresholdCents:number;dailyCapCents:number|null;armed:boolean;editableLimits:EditableExecutionLimits|null;nextPrepareAt:string|null;order:ExecutionOrder|null;orders:ExecutionOrder[];message:string|null};
export type ExecutionAction=
 |{action:"prepare";revision:string;amountCents:number}
 |{action:"confirm";id:string;confirmationHash:string;totalCents:number;confirmed:true}
 |{action:"configure";id:string;confirmationHash:string;totalCents:number;mode:"prepare"|"auto";dailyCapCents:number;amountMode?:ExecutionAmountMode;thresholdCents?:number;confirmed:true}
 |{action:"adjust_limits";generation:string;settledOrderId:string;thresholdCents:number;dailyCapCents:number;confirmed:true}
 |{action:"pause"}
 |{action:"cancel";id:string};
