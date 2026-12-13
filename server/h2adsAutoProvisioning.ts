import { and, eq, inArray } from "drizzle-orm";
import {
  h2AdsBrowserWorkers,
  h2AdsInstanceBrowserRuns,
  h2AdsWorkerBrowserCommands,
  h2AdsWorkerCommands,
} from "../drizzle/schema";
import { getDb } from "./db";
import {
  getH2AdsNetworkProfile,
  recordH2AdsNetworkValidation,
  requestH2AdsBrowserPreparation,
  saveH2AdsNetworkProfile,
  getH2AdsProxyCredential,
  saveH2AdsProxyCredential,
} from "./h2ads";
import { assignH2AdsInstanceWorkerPortable } from "./h2adsProfilePortability";
import { decryptH2AdsProxy, encryptH2AdsProxy } from "./h2adsProxySecurity";
import { classifyH2AdsRouteFailure, getH2AdsRouteMismatches, validateH2AdsProxyRoute } from "./h2adsProxyValidation";
import { getH2AdsProxyForLiveWorker, stageH2AdsProxyActivation } from "./h2adsProxyActivation";
import {
  markH2AdsProxyFailed,
  markH2AdsOtherAssignedProxiesUsed,
  markH2AdsProxyVerificationPending,
  reserveH2AdsProxyForInstance,
} from "./h2adsProxyPool";

export type H2AdsAutoProvisionResult = {
  status: "preparing" | "reconnecting" | "awaiting_proxy" | "proxy_failed" | "verifier_unavailable" | "worker_unavailable";
  instanceId: number;
  proxyPoolId?: number;
  workerId?: number;
  message: string;
};

async function requireDb() {
  const db = await getDb();
  if (!db) throw new Error("Banco indisponível para o provisionamento automático H2ADS.");
  return db;
}

async function resolveWalk1Worker() {
  const db = await requireDb();
  const workers = await db
    .select()
    .from(h2AdsBrowserWorkers)
    .where(eq(h2AdsBrowserWorkers.status, "active"));

  const worker = workers.find((item) => item.name.trim().toLocaleLowerCase("pt-BR") === "walk1");
  if (!worker) return null;

  const online = Boolean(worker.lastSeenAt && Date.now() - worker.lastSeenAt.getTime() <= 70_000);
  return { ...worker, online };
}

async function assertProxySwapAllowed(instanceId: number) {
  const db = await requireDb();
  const runs = await db
    .select({ state: h2AdsInstanceBrowserRuns.state })
    .from(h2AdsInstanceBrowserRuns)
    .where(eq(h2AdsInstanceBrowserRuns.instanceId, instanceId))
    .limit(1);

  const state = runs[0]?.state;
  if (state === "queued" || state === "preparing") throw new Error("A preparação desta instância ainda está em andamento.");

  const [prep, browser] = await Promise.all([
    db.select({ id: h2AdsWorkerCommands.id })
      .from(h2AdsWorkerCommands)
      .where(and(
        eq(h2AdsWorkerCommands.instanceId, instanceId),
        inArray(h2AdsWorkerCommands.status, ["queued", "claimed"]),
      ))
      .limit(1),
    db.select({ id: h2AdsWorkerBrowserCommands.id })
      .from(h2AdsWorkerBrowserCommands)
      .where(and(
        eq(h2AdsWorkerBrowserCommands.instanceId, instanceId),
        inArray(h2AdsWorkerBrowserCommands.status, ["queued", "claimed"]),
      ))
      .limit(1),
  ]);

  if (prep[0] || browser[0]) throw new Error("Existe um comando H2ADS em andamento. Aguarde antes de trocar o proxy.");
}

async function resetPreparationState(instanceId: number) {
  const db = await requireDb();
  await db
    .update(h2AdsInstanceBrowserRuns)
    .set({
      state: "not_prepared",
      observedIp: null,
      lastErrorCategory: null,
      preparedAt: null,
      lastChangedAt: new Date(),
    })
    .where(eq(h2AdsInstanceBrowserRuns.instanceId, instanceId));
}

async function validateReservedProxy(instanceId: number, reserved: { id: number; encryptedPayload: string }) {
  const profile = await getH2AdsNetworkProfile(instanceId);
  let observed;
  try {
    observed = await validateH2AdsProxyRoute(decryptH2AdsProxy(reserved.encryptedPayload));
    const mismatches = getH2AdsRouteMismatches(observed, {
      expectedIsp: profile?.expectedIsp ?? null,
      expectedAsn: profile?.expectedAsn ?? null,
    });
    if (mismatches.length) {
      await markH2AdsProxyFailed(reserved.id, "route_mismatch");
      return { ok: false as const, category: "route_mismatch", error: "O novo proxy divergiu da rota esperada." };
    }
  } catch (error) {
    const failure = classifyH2AdsRouteFailure(error);
    if (failure.code === "verifier_unavailable") {
      await markH2AdsProxyVerificationPending(reserved.id);
    } else {
      await markH2AdsProxyFailed(reserved.id, failure.code);
    }
    return { ok: false as const, category: failure.code, error: failure.message };
  }
  return { ok: true as const, observed };
}

async function getInstanceProxyPolicy(instanceId: number) {
  const encryptedPayload = await getH2AdsProxyCredential(instanceId);
  if (!encryptedPayload) return { proxyMode: "fixed" as const, rotationMinutes: null };
  const proxy = decryptH2AdsProxy(encryptedPayload);
  return { proxyMode: proxy.proxyMode, rotationMinutes: proxy.rotationMinutes };
}

async function attachAndValidateReservedProxy(instanceId: number, reserved: { id: number; encryptedPayload: string }) {
  const checked = await validateReservedProxy(instanceId, reserved);
  if (!checked.ok) return checked;
  const { observed } = checked;
  const policy = await getInstanceProxyPolicy(instanceId);
  const candidateProxy = decryptH2AdsProxy(reserved.encryptedPayload);
  await saveH2AdsProxyCredential(
    instanceId,
    encryptH2AdsProxy(candidateProxy, policy.rotationMinutes, policy.proxyMode),
  );
  await saveH2AdsNetworkProfile(instanceId, {
    providerName: "Fila H2ADS",
    routeLabel: `POOL-${reserved.id}`,
    setupStatus: "metadata_ready",
  });
  await recordH2AdsNetworkValidation(instanceId, {
    healthStatus: "healthy",
    observedIp: observed.ip,
    observedCountryCode: observed.countryCode,
    observedCity: observed.city,
    observedIsp: observed.isp,
    observedAsn: observed.asn,
    latencyMs: observed.latencyMs,
    lastCheckMessage: "Novo proxy validado. Sincronizando com o Worker.",
  });
  return { ok: true as const, observed };
}

export async function autoProvisionH2AdsInstance(instanceId: number): Promise<H2AdsAutoProvisionResult> {
  const reserved = await reserveH2AdsProxyForInstance(instanceId);
  if (!reserved) {
    return {
      status: "awaiting_proxy",
      instanceId,
      message: "Instância criada. A fila de proxies está vazia.",
    };
  }

  const checked = await attachAndValidateReservedProxy(instanceId, reserved);
  if (!checked.ok) {
    return {
      status: checked.category === "verifier_unavailable" ? "verifier_unavailable" : "proxy_failed",
      instanceId,
      proxyPoolId: reserved.id,
      message: checked.category === "verifier_unavailable"
        ? `${checked.error} O proxy foi preservado para nova verificação.`
        : checked.error,
    };
  }

  const worker = await resolveWalk1Worker();
  if (!worker || !worker.online) {
    return {
      status: "worker_unavailable",
      instanceId,
      proxyPoolId: reserved.id,
      workerId: worker?.id,
      message: worker ? "WALK1 está offline." : "Worker WALK1 não foi encontrado.",
    };
  }

  await assignH2AdsInstanceWorkerPortable(instanceId, worker.id);
  await requestH2AdsBrowserPreparation(instanceId);

  return {
    status: "preparing",
    instanceId,
    proxyPoolId: reserved.id,
    workerId: worker.id,
    message: "Proxy validado, WALK1 atribuído e preparação enviada.",
  };
}

export async function rotateH2AdsInstanceProxy(instanceId: number): Promise<H2AdsAutoProvisionResult> {
  await assertProxySwapAllowed(instanceId);
  const db = await requireDb();
  const runRows = await db
    .select({ state: h2AdsInstanceBrowserRuns.state, workerId: h2AdsInstanceBrowserRuns.workerId })
    .from(h2AdsInstanceBrowserRuns)
    .where(eq(h2AdsInstanceBrowserRuns.instanceId, instanceId))
    .limit(1);
  const browserAlreadyOpen = runRows[0]?.state === "browser_open";
  // For live swaps, don't consume a proxy or migrate the local profile
  // unless the very same running Worker is online.
  if (browserAlreadyOpen) {
    const activeWorker = await resolveWalk1Worker();
    if (!activeWorker?.online || activeWorker.id !== runRows[0]?.workerId) {
      return {
        status: "worker_unavailable",
        instanceId,
        message: "O Worker desta sessão não está disponível. A rota atual foi preservada.",
      };
    }
    const existingActivation = await getH2AdsProxyForLiveWorker(instanceId);
    if (existingActivation?.pendingActivation) {
      return {
        status: "reconnecting",
        instanceId,
        proxyPoolId: existingActivation.pendingActivation.poolId,
        workerId: runRows[0]?.workerId,
        message: "Já existe uma rota pendente para esta instância. A reserva existente será confirmada pelo Worker.",
      };
    }
  }

  const reserved = await reserveH2AdsProxyForInstance(instanceId, true, browserAlreadyOpen);
  if (!reserved) {
    return {
      status: "awaiting_proxy",
      instanceId,
      message: "Nenhum proxy disponível. O proxy atual foi mantido.",
    };
  }

  const checked = browserAlreadyOpen
    ? await validateReservedProxy(instanceId, reserved)
    : await attachAndValidateReservedProxy(instanceId, reserved);
  if (!checked.ok) {
    return {
      status: checked.category === "verifier_unavailable" ? "verifier_unavailable" : "proxy_failed",
      instanceId,
      proxyPoolId: reserved.id,
      message: checked.category === "verifier_unavailable"
        ? `${checked.error} O proxy foi preservado para nova verificação.`
        : checked.error,
    };
  }

  if (browserAlreadyOpen) {
    const policy = await getInstanceProxyPolicy(instanceId);
    await stageH2AdsProxyActivation({
      instanceId,
      poolId: reserved.id,
      validation: checked.observed,
      ...policy,
    });
  } else {
    await markH2AdsOtherAssignedProxiesUsed(instanceId, reserved.id);
    await resetPreparationState(instanceId);
  }

  const worker = await resolveWalk1Worker();
  if (!worker || !worker.online) {
    return {
      status: "worker_unavailable",
      instanceId,
      proxyPoolId: reserved.id,
      workerId: worker?.id,
      message: browserAlreadyOpen
        ? `A nova rota foi validada e aguarda confirmação; a rota atual permanece ativa. ${worker ? "WALK1 está offline." : "Worker WALK1 não foi encontrado."}`
        : worker ? "Novo proxy validado, mas WALK1 está offline." : "Novo proxy validado, mas WALK1 não foi encontrado.",
    };
  }

  if (browserAlreadyOpen) {
    // Keep the current credential and pool assignment until the live Worker
    // verifies this candidate through its relay and Chrome.
    await db
      .update(h2AdsInstanceBrowserRuns)
      .set({
        state: "browser_open",
        lastErrorCategory: null,
        lastChangedAt: new Date(),
      })
      .where(eq(h2AdsInstanceBrowserRuns.instanceId, instanceId));

    return {
      status: "reconnecting",
      instanceId,
      proxyPoolId: reserved.id,
      workerId: worker.id,
      message: "Novo proxy validado pelo servidor. A rota atual permanece ativa até o Worker e o Chrome confirmarem a troca.",
    };
  }

  await assignH2AdsInstanceWorkerPortable(instanceId, worker.id);
  await requestH2AdsBrowserPreparation(instanceId);

  return {
    status: "preparing",
    instanceId,
    proxyPoolId: reserved.id,
    workerId: worker.id,
    message: "Proxy trocado, validado e enviado para preparação no WALK1.",
  };
}

export async function getH2AdsAutoWorkerStatus() {
  const worker = await resolveWalk1Worker();
  if (!worker) return { found: false as const, online: false as const, id: null, name: "WALK1" };
  return { found: true as const, online: worker.online, id: worker.id, name: worker.name };
}
