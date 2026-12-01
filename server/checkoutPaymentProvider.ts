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
/** Release only on an explicitly confirmed isolated private document bucket.
 * Never infer that a public bucket is private or write credentials here. */
export function validraPrivateR2Ready(env:Record<string,string|undefined>=process.env):boolean{
  const bucket=env.VALIDRA_PRIVATE_R2_BUCKET_NAME?.trim();
  return Boolean(bucket&&bucket!==env.R2_BUCKET_NAME?.trim()&&env.R2_ENDPOINT?.trim()&&
    env.VALIDRA_PRIVATE_R2_ACCESS_KEY_ID?.trim()&&env.VALIDRA_PRIVATE_R2_SECRET_ACCESS_KEY?.trim()&&
    env.VALIDRA_PRIVATE_R2_CONFIRMED==="true");
}
export function validraCartOperationalReady(env:Record<string,string|undefined>=process.env):boolean{
  return Boolean(env.VALIDRA_CART_ENABLED!=="false"&&env.VALIDRA_API_KEY?.trim()&&env.VALIDRA_WEBHOOK_SECRET?.trim()&&
    (validraPrivateR2Ready(env)||env.DATABASE_URL?.trim()));
}
export const VALIDRA_CART_READY: boolean = validraCartOperationalReady();
// The admin explicitly chooses whether unsupported modes are blocked rather
// than using manual Pix. Provider and private storage are checked on activation.
export const VALIDRA_EXCLUSIVE_READY: boolean = true;

/** Both gates are required before the admin may disable the manual fallback. */
export function canActivateValidraExclusive(cartReady=VALIDRA_CART_READY,exclusiveReady=VALIDRA_EXCLUSIVE_READY):boolean {
  return cartReady&&exclusiveReady;
}
