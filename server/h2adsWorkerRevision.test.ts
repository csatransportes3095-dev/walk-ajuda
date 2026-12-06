import { describe, expect, it } from "vitest";
import {
  areH2AdsWorkerComponentHashesCurrent,
  getH2AdsWorkerRevisionStatus,
  H2ADS_MIN_WORKER_VERSION,
  isH2AdsWorkerVersionAtLeast,
  type H2AdsServedComponentHashes,
} from "./h2adsWorkerRevision";

const served: H2AdsServedComponentHashes = {
  agentScriptHash: "a".repeat(64),
  runnerScriptHash: "b".repeat(64),
  sessionScriptHash: "c".repeat(64),
  sessionIoScriptHash: "d".repeat(64),
};

describe("revisão dos componentes H2 Ads", () => {
  it("exige a versão mínima e todos os hashes servidos", () => {
    expect(H2ADS_MIN_WORKER_VERSION).toBe("1.4.6");
    expect(isH2AdsWorkerVersionAtLeast("1.4.6")).toBe(true);
    expect(isH2AdsWorkerVersionAtLeast("1.4.5")).toBe(false);
    expect(areH2AdsWorkerComponentHashesCurrent(served, served)).toBe(true);
    expect(getH2AdsWorkerRevisionStatus("1.4.6", served, served)).toBe("current");
  });

  it("marca hashes ausentes ou divergentes como incompatíveis", () => {
    expect(getH2AdsWorkerRevisionStatus("1.4.6", {
      agentScriptHash: null,
      runnerScriptHash: null,
      sessionScriptHash: null,
      sessionIoScriptHash: null,
    }, served)).toBe("incomplete");
    expect(getH2AdsWorkerRevisionStatus("1.4.6", {
      ...served,
      sessionScriptHash: "e".repeat(64),
    }, served)).toBe("outdated");
    expect(getH2AdsWorkerRevisionStatus("1.4.5", served, served)).toBe("outdated");
  });
});
