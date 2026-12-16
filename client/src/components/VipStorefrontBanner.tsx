import React from "react";
import { ArrowRight, CheckCircle2, Crown } from "lucide-react";
import { vipStorefrontAction, vipStorefrontHref, vipStorefrontPlan, type VipStorefrontMembership, type VipStorefrontTheme } from "@shared/vipStorefront";

const themes: Record<VipStorefrontTheme, { surface: string; icon: string; button: string }> = {
  gold: { surface: "border-amber-400/60 from-[#231638] via-[#17132a] to-[#111827]", icon: "bg-amber-400/15 text-amber-300 ring-amber-300/40", button: "bg-amber-300 text-[#251600] hover:bg-amber-200" },
  violet: { surface: "border-violet-400/60 from-[#2c1749] via-[#1c1535] to-[#111827]", icon: "bg-violet-400/15 text-violet-200 ring-violet-300/40", button: "bg-violet-300 text-violet-950 hover:bg-violet-200" },
  emerald: { surface: "border-emerald-400/60 from-[#103b32] via-[#102921] to-[#111827]", icon: "bg-emerald-400/15 text-emerald-200 ring-emerald-300/40", button: "bg-emerald-300 text-emerald-950 hover:bg-emerald-200" },
  blue: { surface: "border-sky-400/60 from-[#15314e] via-[#13263d] to-[#111827]", icon: "bg-sky-400/15 text-sky-200 ring-sky-300/40", button: "bg-sky-300 text-sky-950 hover:bg-sky-200" },
};

/** Independent plan entry. No product, cart, discount or checkout state required. */
export function VipStorefrontBanner({ settings, membership, returnTo }: {
  settings: Record<string, string> | undefined;
  membership: VipStorefrontMembership;
  returnTo: string;
}) {
  const plan = vipStorefrontPlan(settings);
  if (!plan) return null;
  const action = vipStorefrontAction(membership);
  const theme = themes[plan.theme];
  return (
    <section data-testid="storefront-vip-banner" aria-labelledby="storefront-vip-title" className={"mb-4 min-w-0 rounded-2xl border bg-gradient-to-br p-3 text-white shadow-lg sm:mb-6 sm:rounded-3xl sm:p-5 " + theme.surface}>
      <div className="grid min-w-0 gap-3 lg:grid-cols-[minmax(0,1fr)_minmax(220px,280px)] lg:items-center lg:gap-5">
        <div className="min-w-0">
          <div className="flex min-w-0 items-start gap-3">
            <div className={"grid h-12 w-12 shrink-0 place-items-center rounded-2xl ring-1 " + theme.icon}>
              <Crown aria-hidden="true" className="h-7 w-7" />
            </div>
            <div className="min-w-0 flex-1">
              <p className="text-[10px] font-bold uppercase tracking-widest text-slate-300">Clube H2</p>
              <h2 id="storefront-vip-title" className="break-words text-xl font-black leading-tight sm:text-2xl">{plan.title}</h2>
              <p className="mt-1 break-words text-xs leading-relaxed text-slate-200 sm:text-sm">{plan.subtitle}</p>
            </div>
          </div>
          <ul className="mt-3 grid min-w-0 gap-1.5 text-xs text-slate-200 sm:grid-cols-3 sm:text-sm">
            {plan.benefits.map((benefit, index) => (
              <li key={index} className="flex min-w-0 items-start gap-2">
                <CheckCircle2 aria-hidden="true" className="mt-0.5 h-4 w-4 shrink-0 text-emerald-300" />
                <span className="min-w-0 break-words">{benefit}</span>
              </li>
            ))}
          </ul>
        </div>
        <div className="min-w-0 rounded-xl border border-white/10 bg-black/20 p-3">
          {action.status && <p className={"mb-2 break-words text-xs font-bold " + (action.active ? "text-emerald-200" : "text-slate-200")}>{action.status}</p>}
          {action.showOffer && (
            <div className="mb-2 flex flex-wrap items-baseline gap-x-2 gap-y-1">
              <strong className="break-words text-xl font-black tabular-nums sm:text-2xl">{plan.priceLabel || "Consulte o valor"}</strong>
              <span className="text-xs text-slate-300">por {plan.days} {plan.days === 1 ? "dia" : "dias"}</span>
            </div>
          )}
          <a href={vipStorefrontHref(returnTo)} className={"flex min-h-[44px] w-full items-center justify-center gap-2 rounded-xl px-3 py-2 text-center text-sm font-black focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white " + theme.button}>
            <span className="min-w-0 break-words">{action.label}</span><ArrowRight aria-hidden="true" className="h-4 w-4 shrink-0" />
          </a>
          {action.showOffer && <p className="mt-2 text-center text-[11px] leading-4 text-slate-300">Contratação independente dos produtos.</p>}
        </div>
      </div>
    </section>
  );
}
