import { describe, expect, it } from "vitest";
import { z } from "zod";
import { decodeH2AutoDiagnostics, normalizeH2AutoAckPayload, h2AutoDiagnosticsSchema } from "./h2-auto-diagnostics";

const h2AutoAckDiagnosticsSchema = z.preprocess((diagnostics) => (normalizeH2AutoAckPayload({diagnostics}) as {diagnostics: unknown}).diagnostics, h2AutoDiagnosticsSchema);

const baseline = {
  apkVersion: "2.27-code-job-recovery",
  apkVersionCode: 127,
  mediaEnabled: false,
  transcribeConfigured: false,
  recordAudioPermission: false,
  listenerConnected: true,
  statusCode: "NOT_CHECKED",
  statusAt: 0,
  androidErrorCode: -1,
  replyStatusCode: "NOT_CHECKED",
  replyStatusAt: 0,
  otpDeliveryStatusAt: 100,
};

describe("H2 AUTO ACK compatibility for website WhatsApp OTP readiness", () => {
  it("retains recognized stages unchanged", () => {
    const d = h2AutoAckDiagnosticsSchema.parse({...baseline, otpDeliveryStatusCode: "OTP_FOREGROUND_NO_VERIFIED_NOTIFICATION"});
    expect(d.otpDeliveryStatusCode).toBe("OTP_FOREGROUND_NO_VERIFIED_NOTIFICATION");
    expect(d.listenerConnected).toBe(true);
  });
  it("normalizes a stale fixed-shape stage without retaining the raw value", () => {
    const input = {...baseline, otpDeliveryStatusCode: "OTP_LEGACY_STAGE"};
    expect(h2AutoDiagnosticsSchema.safeParse(input).success).toBe(false);
    const d = h2AutoAckDiagnosticsSchema.parse(input);
    expect(d.otpDeliveryStatusCode).toBe("NOT_CHECKED");
    expect(d.listenerConnected).toBe(true);
    expect(JSON.stringify(d)).not.toContain("OTP_LEGACY_STAGE");
    expect(decodeH2AutoDiagnostics(JSON.stringify(d))?.listenerConnected).toBe(true);
  });
  it("never fabricates connected readiness", () => {
    const d = h2AutoAckDiagnosticsSchema.parse({...baseline, listenerConnected:false, otpDeliveryStatusCode:"OTP_LEGACY_STAGE"});
    expect(d.listenerConnected).toBe(false);
  });
  it("rejects invalid content and other invalid fields even with a legacy stage", () => {
    for (const status of ["message content", "UNRELATED_STAGE", "123456", "OTP_123456", "OTP_"+"A".repeat(70), null, 12])
      expect(h2AutoAckDiagnosticsSchema.safeParse({...baseline, otpDeliveryStatusCode:status}).success).toBe(false);
    expect(h2AutoAckDiagnosticsSchema.safeParse({...baseline, otpDeliveryStatusCode:"OTP_LEGACY_STAGE", listenerConnected:"true"}).success).toBe(false);
    expect(h2AutoAckDiagnosticsSchema.safeParse({...baseline, otpDeliveryStatusCode:"OTP_LEGACY_STAGE", otpDeliveryStatusAt:-1}).success).toBe(false);
    expect(h2AutoAckDiagnosticsSchema.safeParse({...baseline, otpDeliveryStatusCode:"OTP_LEGACY_STAGE", arbitrary:"private"}).success).toBe(false);
  });
  it("retains the original strict decoder and accepts diagnostics without an OTP stage", () => {
    expect(decodeH2AutoDiagnostics({...baseline, otpDeliveryStatusCode:"OTP_LEGACY_STAGE"})).toBeNull();
    expect(h2AutoAckDiagnosticsSchema.safeParse(baseline).success).toBe(true);
  });
});
