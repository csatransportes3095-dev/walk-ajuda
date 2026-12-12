/** A private gift coupon is valid only for its authenticated customer.
 * Public/legacy coupons keep the existing behavior. Never pass browser-supplied IDs. */
export function couponOwnerAllows(assignedCustomerId:number|null|undefined, authenticatedCustomerId?:number|null):boolean {
  return assignedCustomerId == null || (Number.isSafeInteger(authenticatedCustomerId) && authenticatedCustomerId === assignedCustomerId);
}

export type AutomaticCoupon = {
  id:number; code:string; discountType:"percentage"|"fixed"; discountValue:number;
  productId:number|null; productName:string|null; optionId:number|null; optionName:string|null;
  expiresAt:string|null;
};
export type CouponSelection = { productId:number; optionId:number };
/** A restricted coupon must match EVERY cart item, consistent with the existing checkout. */
export function automaticCouponMatches(coupon:Pick<AutomaticCoupon,"productId"|"optionId">,items:readonly CouponSelection[]):boolean {
  return items.length>0 && items.every(item=>(coupon.productId==null||coupon.productId===item.productId)
    &&(coupon.optionId==null||coupon.optionId===item.optionId));
}
/** No stacking. Prefer the earliest expiration; use ID as a stable tie-breaker. */
export function pickAutomaticCoupon(coupons:readonly AutomaticCoupon[],items:readonly CouponSelection[],now=Date.now()):AutomaticCoupon|undefined {
  return coupons.filter(c=>automaticCouponMatches(c,items)&&(!c.expiresAt||Date.parse(c.expiresAt)>now))
    .sort((a,b)=>(a.expiresAt?Date.parse(a.expiresAt):Infinity)-(b.expiresAt?Date.parse(b.expiresAt):Infinity)||a.id-b.id)[0];
}
