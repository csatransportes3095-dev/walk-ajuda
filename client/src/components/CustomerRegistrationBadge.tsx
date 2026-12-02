import React from "react";

/** Read-only: show the customer registration number, never the order ID. */
export default function CustomerRegistrationBadge({number,size="large"}:{number:number;size?:"large"|"compact"}){
  return <span
    title="Número de cadastro do cliente"
    data-customer-registration={number}
    className={size==="large"
      ?"inline-flex shrink-0 flex-col items-center justify-center gap-0.5 rounded-lg border-2 border-amber-300 bg-amber-300 px-3 py-1.5 text-slate-950 shadow-sm"
      :"inline-flex shrink-0 items-center rounded-md border border-amber-300 bg-amber-300 px-2 py-1 text-slate-950"}
  >
    {size==="large"&&<span className="text-[10px] font-extrabold leading-tight tracking-wide">CADASTRO</span>}
    <span className={size==="large"?"whitespace-nowrap text-[24px] sm:text-[28px] font-black leading-none tabular-nums":"whitespace-nowrap text-[16px] font-black leading-none tabular-nums"}>*{number}</span>
  </span>;
}
