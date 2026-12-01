export const CHECKOUT_PROVIDER_KEY = "checkout_payment_provider_v1";
export type CheckoutProvider = "manual" | "validrapay";
export function parseCheckoutProvider(value: string | null): CheckoutProvider {
  if (value === null || value === "manual") return "manual";
  if (value === "validrapay") return "validrapay";
  throw new Error("Invalid checkout payment configuration");
}
// Activation remains locked until durable checkout and reconciliation are connected.
export const VALIDRA_CHECKOUT_READY = false;

// Explicit fail-closed commercial mode; legacy provider keys remain unchanged.
export type CommercialCheckoutMode = CheckoutProvider | "validrapay_only";
export function parseCommercialCheckoutMode(value: string | null): CommercialCheckoutMode {
  return value === "validrapay_only" ? value : parseCheckoutProvider(value);
}
export function allowsManualCheckout(mode: CommercialCheckoutMode): boolean {
  return mode !== "validrapay_only";
}

// Separate release gates: do not unlock the existing individual pilot or
// disable the manual fallback until the entire cart and guided checkout pass.
export const VALIDRA_CART_READY: boolean = false;
export const VALIDRA_EXCLUSIVE_READY: boolean = false;

/** Both gates are required before the admin may disable the manual fallback. */
export function canActivateValidraExclusive(cartReady=VALIDRA_CART_READY,exclusiveReady=VALIDRA_EXCLUSIVE_READY):boolean {
  return cartReady&&exclusiveReady;
}
