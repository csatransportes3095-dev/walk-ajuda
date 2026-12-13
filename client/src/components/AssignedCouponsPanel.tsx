import type {AutomaticCoupon} from "@shared/automaticCouponPolicy";
export function giftDiscount(c:AutomaticCoupon) {
  return c.discountType==="percentage"?c.discountValue+"% de desconto":new Intl.NumberFormat("pt-BR",{style:"currency",currency:"BRL"}).format(c.discountValue)+" de desconto";
}
export function AssignedCouponsPanel({coupons,suspended=false,orders=false,failed=false,onRetry}:{coupons:readonly AutomaticCoupon[];suspended?:boolean;orders?:boolean;failed?:boolean;onRetry?:()=>void}) {
  if(!coupons.length&&!orders&&!failed)return null;
  return <section className="rounded-2xl border border-amber-400/50 bg-amber-950/40 p-4 text-white space-y-2" aria-label="Meus cupons" data-testid="assigned-coupons-panel">
    <h2 className="text-base font-black text-amber-200">{orders?"🎁 Meus cupons disponíveis":"🎁 Você ganhou um presente!"}</h2>
    {failed?<p className="text-sm">Não foi possível consultar seus cupons. <button type="button" onClick={onRetry} className="underline text-amber-200">Tentar novamente</button></p>:!coupons.length?<p className="text-sm text-white/70">Nenhum cupom privado disponível no momento.</p>:<>
      <p className="text-sm text-white/85">{suspended?"Os presentes estão suspensos durante a promoção geral ou enquanto o Pix automático estiver indisponível.":"O desconto é aplicado automaticamente no Pix dos produtos elegíveis. Confira o total antes de pagar."}</p>
      {coupons.map(c=><div key={c.id} className="rounded-xl border border-amber-300/25 bg-black/20 p-2.5">
        <p className="font-bold text-emerald-300">{giftDiscount(c)}</p>
        <p className="text-sm">{c.productName||"Todos os produtos"}{c.optionName?" — "+c.optionName:""}</p>
        {c.expiresAt&&<p className="text-xs text-white/70">Válido até {new Date(c.expiresAt).toLocaleString("pt-BR",{timeZone:"America/Sao_Paulo"})}</p>}
      </div>)}
      {orders?<a className="inline-block text-sm font-bold text-amber-200 underline" href="/login">Ver produtos elegíveis</a>:<a className="inline-block text-sm font-bold text-amber-200 underline" href="/acompanhar">Consultar meus cupons nos pedidos</a>}
    </>}
  </section>;
}
