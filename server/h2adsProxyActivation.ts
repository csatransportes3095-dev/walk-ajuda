import { and, eq, isNotNull, isNull, ne, sql } from "drizzle-orm";
import {
  h2AdsInstanceBrowserRuns,
  h2AdsInstanceNetworkProfiles,
  h2AdsInstanceProxyCredentials,
  h2AdsInstanceWorkerAssignments,
  h2AdsProxyPendingActivations,
  h2AdsProxyPool,
} from "../drizzle/schema";
import { getDb } from "./db";
import {
  decryptH2AdsProxy,
  encryptH2AdsProxy,
  H2ADS_PROXY_ROTATION_MINUTES_MAX,
  H2ADS_PROXY_ROTATION_MINUTES_MIN,
  type H2AdsProtectedProxy,
} from "./h2adsProxySecurity";
import { getH2AdsRouteMismatches, isH2AdsPublicIpAddress, type H2AdsObservedRoute } from "./h2adsProxyValidation";
import type { H2AdsProxyMode } from "../shared/h2adsProxyInput";

export type H2AdsPendingProxyForWorker = {
  proxy: H2AdsProtectedProxy;
  activationPoolId: number;
  expectedIp: string | null;
} | null;

function parseActivationValue(value: unknown): Record<string, unknown> | null {
  let parsed = value;
  if (typeof value === "string") {
    try {
      parsed = JSON.parse(value);
    } catch {
      return null;
    }
  }
  if (!parsed || typeof parsed !== "object") return null;
  return parsed as Record<string, unknown>;
}

export function parseH2AdsProxyActivationValidation(value: unknown): H2AdsObservedRoute | null {
  const route = parseActivationValue(value);
  if (!route || !isH2AdsPublicIpAddress(route.ip) ||
      typeof route.latencyMs !== "number" || !Number.isSafeInteger(route.latencyMs) || route.latencyMs < 0 ||
      ![route.countryCode, route.city, route.asn, route.isp].every(value => value === null || typeof value === "string")) {
    return null;
  }
  if ([route.countryCode, route.city, route.asn, route.isp].some(value =>
    typeof value === "string" && value.length > 256
  )) return null;
  return {
    ip: route.ip.trim(),
    countryCode: route.countryCode as string | null,
    city: route.city as string | null,
    asn: route.asn as string | null,
    isp: route.isp as string | null,
    latencyMs: route.latencyMs,
  };
}

export function parseH2AdsProxyActivationPolicy(
  value: unknown,
  fallback: Pick<H2AdsProtectedProxy, "proxyMode" | "rotationMinutes"> = { proxyMode: "fixed", rotationMinutes: null },
): { proxyMode: H2AdsProxyMode; rotationMinutes: number | null } | null {
  const parsed = parseActivationValue(value);
  if (!parsed) return null;
  const proxyMode = parsed.proxyMode === undefined ? fallback.proxyMode : parsed.proxyMode;
  const rotationMinutes = parsed.rotationMinutes === undefined ? fallback.rotationMinutes : parsed.rotationMinutes;
  if (proxyMode !== "fixed" && proxyMode !== "rotating") return null;
  if (rotationMinutes !== null && (
    typeof rotationMinutes !== "number" ||
    !Number.isInteger(rotationMinutes) ||
    rotationMinutes < H2ADS_PROXY_ROTATION_MINUTES_MIN ||
    rotationMinutes > H2ADS_PROXY_ROTATION_MINUTES_MAX
  )) return null;
  return { proxyMode, rotationMinutes };
}

export function matchesH2AdsProxyActivationIp(expectedIp: unknown, observedIp: unknown): boolean {
  if (!isH2AdsPublicIpAddress(expectedIp) || !isH2AdsPublicIpAddress(observedIp)) return false;
  return expectedIp.trim().toLowerCase() === observedIp.trim().toLowerCase();
}

export function acceptsH2AdsProxyActivationIp(
  proxyMode: H2AdsProxyMode,
  expectedIp: unknown,
  observedIp: unknown,
): boolean {
  if (!isH2AdsPublicIpAddress(observedIp)) return false;
  if (proxyMode === "rotating") return true;
  return proxyMode === "fixed" && matchesH2AdsProxyActivationIp(expectedIp, observedIp);
}

async function requireDb() {
  const db = await getDb();
  if (!db) throw new Error("Banco indisponível para a ativação de proxy H2ADS.");
  return db;
}

export async function stageH2AdsProxyActivation(input: {
  instanceId: number;
  poolId: number;
  validation: H2AdsObservedRoute;
  proxyMode: H2AdsProxyMode;
  rotationMinutes: number | null;
}): Promise<void> {
  if (!isH2AdsPublicIpAddress(input.validation.ip) ||
      !parseH2AdsProxyActivationPolicy(input, { proxyMode: "fixed", rotationMinutes: null })) {
    throw new Error("A validação do proxy não contém um IP confirmado.");
  }
  const validationResult = JSON.stringify({
    ...input.validation,
    proxyMode: input.proxyMode,
    rotationMinutes: input.rotationMinutes,
  });
  const db = await requireDb();
  await db.transaction(async tx => {
    const lockedInstance = await tx.execute(sql`SELECT id FROM h2ads_instances WHERE id = ${input.instanceId} FOR UPDATE`);
    if (!(lockedInstance[0] as unknown as Array<{ id: number }>)[0]) throw new Error("Instância H2ADS não encontrada para ativação.");
    const reservedRows = await tx.execute(sql`
      SELECT id FROM h2ads_proxy_pool
      WHERE id = ${input.poolId} AND assignedInstanceId = ${input.instanceId} AND status = 'assigned'
      FOR UPDATE
    `);
    if (!(reservedRows[0] as unknown as Array<{ id: number }>)[0]) throw new Error("A reserva do proxy mudou antes do estágio de ativação.");
    await tx.update(h2AdsProxyPool)
      .set({ lastErrorCategory: null, consumedAt: null })
      .where(and(
        eq(h2AdsProxyPool.id, input.poolId),
        eq(h2AdsProxyPool.assignedInstanceId, input.instanceId),
        eq(h2AdsProxyPool.status, "assigned"),
      ));
    const pendingRows = await tx.select({
      proxyPoolId: h2AdsProxyPendingActivations.proxyPoolId,
    }).from(h2AdsProxyPendingActivations)
      .where(eq(h2AdsProxyPendingActivations.instanceId, input.instanceId))
      .limit(1);
    const pending = pendingRows[0];
    if (pending && pending.proxyPoolId !== input.poolId) {
      throw new Error("Outra rota já aguarda confirmação do Worker para esta instância.");
    }
    if (pending) {
      await tx.update(h2AdsProxyPendingActivations)
        .set({ validationResult, updatedAt: new Date() })
        .where(eq(h2AdsProxyPendingActivations.instanceId, input.instanceId));
      return;
    }
    await tx.insert(h2AdsProxyPendingActivations).values({
      instanceId: input.instanceId,
      proxyPoolId: input.poolId,
      validationResult,
    });
  });
}

export async function getH2AdsProxyForLiveWorker(instanceId: number): Promise<{
  proxy: H2AdsProtectedProxy;
  pendingActivation: { poolId: number; expectedIp: string | null } | null;
} | null> {
  const db = await requireDb();
  const pendingRows = await db.select({
    poolId: h2AdsProxyPendingActivations.proxyPoolId,
    validationResult: h2AdsProxyPendingActivations.validationResult,
    encryptedPayload: h2AdsProxyPool.encryptedPayload,
  }).from(h2AdsProxyPendingActivations)
    .innerJoin(h2AdsProxyPool, eq(h2AdsProxyPool.id, h2AdsProxyPendingActivations.proxyPoolId))
    .where(and(
      eq(h2AdsProxyPendingActivations.instanceId, instanceId),
      isNotNull(h2AdsProxyPendingActivations.validationResult),
      eq(h2AdsProxyPool.assignedInstanceId, instanceId),
      eq(h2AdsProxyPool.status, "assigned"),
      isNull(h2AdsProxyPool.lastErrorCategory),
    ))
    .limit(1);
  const pending = pendingRows[0];
  if (pending) {
    const validation = parseH2AdsProxyActivationValidation(pending.validationResult);
    if (!validation?.ip) throw new Error("A validação pendente do proxy está inválida.");
    const candidateProxy = decryptH2AdsProxy(pending.encryptedPayload);
    const policy = parseH2AdsProxyActivationPolicy(pending.validationResult, candidateProxy);
    if (!policy) throw new Error("A política pendente do proxy está inválida.");
    const profiles = await db.select({
      expectedIsp: h2AdsInstanceNetworkProfiles.expectedIsp,
      expectedAsn: h2AdsInstanceNetworkProfiles.expectedAsn,
    }).from(h2AdsInstanceNetworkProfiles)
      .where(eq(h2AdsInstanceNetworkProfiles.instanceId, instanceId))
      .limit(1);
    if (!profiles[0] || getH2AdsRouteMismatches(validation, profiles[0]).length === 0) {
      return {
        proxy: { ...candidateProxy, ...policy },
        pendingActivation: {
          poolId: pending.poolId,
          expectedIp: policy.proxyMode === "fixed" ? validation.ip : null,
        },
      };
    }
  }

  const credentials = await db.select({
    encryptedPayload: h2AdsInstanceProxyCredentials.encryptedPayload,
  }).from(h2AdsInstanceProxyCredentials)
    .where(eq(h2AdsInstanceProxyCredentials.instanceId, instanceId))
    .limit(1);
  if (!credentials[0]) return null;
  return { proxy: decryptH2AdsProxy(credentials[0].encryptedPayload), pendingActivation: null };
}

export async function confirmH2AdsProxyActivation(input: {
  instanceId: number;
  workerId: number;
  poolId: number;
  observedIp: string;
}): Promise<boolean> {
  const db = await requireDb();
  return db.transaction(async tx => {
    const lockedInstance = await tx.execute(sql`SELECT id FROM h2ads_instances WHERE id = ${input.instanceId} FOR UPDATE`);
    if (!(lockedInstance[0] as unknown as Array<{ id: number }>)[0]) return false;

    const assignments = await tx.select({ id: h2AdsInstanceWorkerAssignments.id })
      .from(h2AdsInstanceWorkerAssignments)
      .where(and(
        eq(h2AdsInstanceWorkerAssignments.instanceId, input.instanceId),
        eq(h2AdsInstanceWorkerAssignments.workerId, input.workerId),
      ))
      .limit(1);
    if (!assignments[0]) return false;

    const runs = await tx.select({ state: h2AdsInstanceBrowserRuns.state })
      .from(h2AdsInstanceBrowserRuns)
      .where(and(
        eq(h2AdsInstanceBrowserRuns.instanceId, input.instanceId),
        eq(h2AdsInstanceBrowserRuns.workerId, input.workerId),
      ))
      .limit(1);
    if (runs[0]?.state !== "browser_open") return false;

    const result = await tx.execute(sql`
      SELECT pending.proxyPoolId, pending.validationResult, pool.encryptedPayload
      FROM h2ads_proxy_pending_activations AS pending
      INNER JOIN h2ads_proxy_pool AS pool ON pool.id = pending.proxyPoolId
      WHERE pending.instanceId = ${input.instanceId}
        AND pending.proxyPoolId = ${input.poolId}
        AND pool.assignedInstanceId = ${input.instanceId}
        AND pool.status = 'assigned'
        AND pool.lastErrorCategory IS NULL
      FOR UPDATE
    `);
    const pending = ((result[0] ?? []) as unknown as Array<{
      proxyPoolId: number;
      validationResult: string | null;
      encryptedPayload: string;
    }>)[0];
    if (!pending) return false;
    const validation = parseH2AdsProxyActivationValidation(pending.validationResult);
    const candidateProxy = decryptH2AdsProxy(pending.encryptedPayload);
    const policy = parseH2AdsProxyActivationPolicy(pending.validationResult, candidateProxy);
    if (!validation || !policy ||
        !acceptsH2AdsProxyActivationIp(policy.proxyMode, validation.ip, input.observedIp)) return false;

    const profiles = await tx.select({
      id: h2AdsInstanceNetworkProfiles.id,
      expectedIsp: h2AdsInstanceNetworkProfiles.expectedIsp,
      expectedAsn: h2AdsInstanceNetworkProfiles.expectedAsn,
    }).from(h2AdsInstanceNetworkProfiles)
      .where(eq(h2AdsInstanceNetworkProfiles.instanceId, input.instanceId))
      .limit(1);
    const profile = profiles[0];
    if (profile && getH2AdsRouteMismatches(validation, profile).length > 0) return false;
    const promotedEncryptedPayload = encryptH2AdsProxy(candidateProxy, policy.rotationMinutes, policy.proxyMode);

    const credentials = await tx.select({ id: h2AdsInstanceProxyCredentials.id })
      .from(h2AdsInstanceProxyCredentials)
      .where(eq(h2AdsInstanceProxyCredentials.instanceId, input.instanceId))
      .limit(1);
    if (credentials[0]) {
      await tx.update(h2AdsInstanceProxyCredentials)
        .set({ cipherVersion: "v1", encryptedPayload: promotedEncryptedPayload })
        .where(eq(h2AdsInstanceProxyCredentials.id, credentials[0].id));
    } else {
      await tx.insert(h2AdsInstanceProxyCredentials).values({
        instanceId: input.instanceId,
        cipherVersion: "v1",
        encryptedPayload: promotedEncryptedPayload,
      });
    }

    const now = new Date();
    const profileChanges = {
      providerName: "Fila H2ADS",
      routeLabel: `POOL-${input.poolId}`,
      setupStatus: "metadata_ready" as const,
      healthStatus: "healthy" as const,
      observedIp: input.observedIp,
      observedCountryCode: validation.countryCode,
      observedCity: validation.city,
      observedIsp: validation.isp,
      observedAsn: validation.asn,
      latencyMs: validation.latencyMs,
      lastCheckedAt: now,
      lastCheckMessage: "Proxy confirmado pelo Worker e Chrome.",
    };
    if (profile) {
      await tx.update(h2AdsInstanceNetworkProfiles)
        .set(profileChanges)
        .where(eq(h2AdsInstanceNetworkProfiles.id, profile.id));
    } else {
      await tx.insert(h2AdsInstanceNetworkProfiles).values({
        instanceId: input.instanceId,
        ...profileChanges,
      });
    }

    await tx.update(h2AdsProxyPool)
      .set({ status: "used", consumedAt: now })
      .where(and(
        eq(h2AdsProxyPool.assignedInstanceId, input.instanceId),
        eq(h2AdsProxyPool.status, "assigned"),
        ne(h2AdsProxyPool.id, input.poolId),
      ));
    await tx.delete(h2AdsProxyPendingActivations)
      .where(and(
        eq(h2AdsProxyPendingActivations.instanceId, input.instanceId),
        eq(h2AdsProxyPendingActivations.proxyPoolId, input.poolId),
      ));
    return true;
  });
}
