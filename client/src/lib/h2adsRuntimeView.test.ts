import { describe, expect, it } from "vitest";
import type { H2AdsRuntimeDiagnostic } from "@shared/h2adsRuntimeDiagnostics";
import {
  describeH2AdsRuntimeStatus,
  deriveH2AdsRuntimeView,
  isH2AdsDiagnosticHeartbeatFresh,
  isH2AdsRuntimeTelemetryCurrent,
} from "./h2adsRuntimeView";

const now = Date.parse("2026-12-05T12:00:00Z");
const at = (offset: number) => now + offset;

const goodDiagnostic = (overrides: Partial<H2AdsRuntimeDiagnostic> = {}): H2AdsRuntimeDiagnostic => ({
  instanceId: 1,
  workerId: 7,
  reportedAt: at(-1_000),
  recordAt: at(-2_000),
  startedAt: at(-3_000),
  lastVerifiedAt: at(-1_000),
  networkState: "online",
  failure: null,
  browserVerification: "verified",
  rotationPolicy: "fixed_ip",
  browserConfirmed: true,
  runnerConfirmed: true,
  firewallRulesReported: true,
  recordFresh: true,
  ...overrides,
});

const goodRun = {
  state: "browser_open",
  relayStatus: "online",
  chromeStatus: "open",
  proxyStatus: "verified",
  telemetryAt: at(-1_000),
} as const;

describe("H2 Ads runtime view", () => {
  it("marks every current claim only with a current heartbeat, telemetry and verification", () => {
    const view = deriveH2AdsRuntimeView(goodDiagnostic(), true, goodRun, now);

    expect(view).toMatchObject({
      heartbeatFresh: true,
      recordFresh: true,
      processOwnershipAvailable: true,
      browserProcessConfirmed: true,
      runnerProcessConfirmed: true,
      lastVerifiedRecent: true,
      healthyReported: true,
      telemetryCurrent: true,
      relayCurrent: true,
      chromeCurrent: true,
      proxyCurrent: true,
      firewallCurrent: true,
      runtimeBrowserVerifiedRecent: true,
      proxyRelayCurrent: true,
      webRtcCurrent: false,
    });
    expect(describeH2AdsRuntimeStatus("online", view.relayCurrent)).toEqual({
      text: "Ativo",
      tone: "current",
      current: true,
    });
  });

  it("keeps process ownership booleans visible when the JSON record is old", () => {
    const view = deriveH2AdsRuntimeView(
      goodDiagnostic({ recordFresh: false, recordAt: at(-120_000) }),
      true,
      goodRun,
      now,
    );

    expect(view.heartbeatFresh).toBe(true);
    expect(view.recordFresh).toBe(false);
    expect(view.browserProcessConfirmed).toBe(true);
    expect(view.runnerProcessConfirmed).toBe(true);
    expect(view.healthyReported).toBe(false);
    expect(view.proxyCurrent).toBe(false);
    expect(view.proxyRelayCurrent).toBe(false);
  });

  it("does not confirm the proxy when the latest diagnostic reports a network failure", () => {
    const view = deriveH2AdsRuntimeView(
      goodDiagnostic({ networkState: "suspended", failure: "proxy_connect_denied" }),
      true,
      goodRun,
      now,
    );

    expect(view.healthyReported).toBe(false);
    expect(view.proxyCurrent).toBe(false);
    expect(view.proxyRelayCurrent).toBe(false);
  });

  it("does not confirm a healthy connection without current process ownership", () => {
    const view = deriveH2AdsRuntimeView(
      goodDiagnostic({ browserConfirmed: false, runnerConfirmed: false }),
      true,
      goodRun,
      now,
    );

    expect(view.browserProcessConfirmed).toBe(false);
    expect(view.runnerProcessConfirmed).toBe(false);
    expect(view.healthyReported).toBe(false);
    expect(view.proxyCurrent).toBe(false);
    expect(view.proxyRelayCurrent).toBe(false);
  });

  it("does not treat a closed run as current even when its last telemetry was recent", () => {
    const view = deriveH2AdsRuntimeView(
      goodDiagnostic({ networkState: "closed" }),
      true,
      { ...goodRun, state: "closed" },
      now,
    );

    expect(view.telemetryCurrent).toBe(false);
    expect(view.healthyReported).toBe(false);
    expect(view.proxyRelayCurrent).toBe(false);
    expect(describeH2AdsRuntimeStatus("open", view.chromeCurrent).text).toBe("Último estado: Aberto");
  });

  it("does not show green current claims for an offline worker or stale telemetry", () => {
    const offline = deriveH2AdsRuntimeView(goodDiagnostic(), false, goodRun, now);
    const stale = deriveH2AdsRuntimeView(
      goodDiagnostic({ reportedAt: at(-91_000), lastVerifiedAt: at(-91_000) }),
      true,
      { ...goodRun, telemetryAt: at(-46_000) },
      now,
    );

    expect(offline.heartbeatFresh).toBe(false);
    expect(offline.firewallCurrent).toBe(false);
    expect(offline.proxyRelayCurrent).toBe(false);
    expect(stale.heartbeatFresh).toBe(false);
    expect(stale.telemetryCurrent).toBe(false);
    expect(describeH2AdsRuntimeStatus("online", stale.relayCurrent).tone).toBe("stale");
  });

  it("rejects future heartbeat and telemetry timestamps as current evidence", () => {
    const futureDiagnostic = goodDiagnostic({ reportedAt: at(1), lastVerifiedAt: at(1) });
    const future = deriveH2AdsRuntimeView(
      futureDiagnostic,
      true,
      { ...goodRun, telemetryAt: at(1) },
      now,
    );

    expect(isH2AdsDiagnosticHeartbeatFresh(futureDiagnostic, true, now)).toBe(false);
    expect(isH2AdsRuntimeTelemetryCurrent({ ...goodRun, telemetryAt: at(1) }, true, now)).toBe(false);
    expect(future.heartbeatFresh).toBe(false);
    expect(future.telemetryCurrent).toBe(false);
    expect(future.proxyRelayCurrent).toBe(false);
  });

  it("keeps WebRTC explicitly neutral because no WebRTC measurement is present", () => {
    const view = deriveH2AdsRuntimeView(goodDiagnostic(), true, goodRun, now);

    expect(view.webRtcCurrent).toBe(false);
    expect(view.webRtcLabel).toBe("configurado · não revalidado");
  });
});
