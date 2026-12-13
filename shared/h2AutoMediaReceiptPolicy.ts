/** Read-only veto for configured, non-sensitive media acknowledgements.
 * This is not authorization, does not verify a code and cannot grant access.
 * Unknown, pending or expired session states fail closed. */
export type MediaReceiptContext = {
  botEnabled: boolean;
  mediaEnabled: boolean;
  blocked: boolean;
  session: null | { stage: string; updatedAt: number; expiresAt: number; bindingActive: boolean };
  sessionHours: number;
};
export function canSendMediaReceipt(context: MediaReceiptContext,now: number): boolean {
  if (!context.botEnabled || !context.mediaEnabled || context.blocked) return false;
  if (context.session === null) return true;
  const {stage,updatedAt,expiresAt,bindingActive}=context.session;
  if (stage !== "customer" && stage !== "new") return false;
  if (!bindingActive || !Number.isSafeInteger(updatedAt) || !Number.isSafeInteger(expiresAt) ||
      !Number.isSafeInteger(now) || updatedAt <= 0 || updatedAt > now || expiresAt <= now) return false;
  const hours=context.sessionHours;
  if(!Number.isInteger(hours)||hours<1||hours>720)return false;
  return now-updatedAt<hours*3600000;
}
