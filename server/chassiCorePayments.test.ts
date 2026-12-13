import { describe, expect, it } from "vitest";
import { chassiCoreChargesEnabled } from "./chassiCorePayments";

describe("ChassiCore ValidraPay safety gate", () => {
  const production = {
    NODE_ENV: "production",
    CHASSICORE_VALIDRAPAY_CHARGES_ENABLED: "true",
    CHASSICORE_VALIDRAPAY_RECONCILIATION_ENABLED: "true",
    VALIDRA_API_KEY: "synthetic-key",
    VALIDRA_WEBHOOK_SECRET: "synthetic-secret",
  };

  it("requires production, explicit charge and reconciliation flags, and configured credentials", () => {
    expect(chassiCoreChargesEnabled(production)).toBe(true);
    expect(chassiCoreChargesEnabled({ ...production, NODE_ENV: "development" })).toBe(false);
    expect(chassiCoreChargesEnabled({ ...production, CHASSICORE_VALIDRAPAY_CHARGES_ENABLED: "false" })).toBe(false);
    expect(chassiCoreChargesEnabled({ ...production, CHASSICORE_VALIDRAPAY_RECONCILIATION_ENABLED: "false" })).toBe(false);
    expect(chassiCoreChargesEnabled({ ...production, VALIDRA_API_KEY: "" })).toBe(false);
    expect(chassiCoreChargesEnabled({ ...production, VALIDRA_WEBHOOK_SECRET: "" })).toBe(false);
  });
});
