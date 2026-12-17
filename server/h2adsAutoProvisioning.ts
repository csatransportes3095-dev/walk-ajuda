import { and, eq, inArray } from "drizzle-orm";
import {
  h2AdsBrowserWorkers,
  h2AdsInstanceWorkerAssignments,
  h2AdsInstanceBrowserRuns,
  h2AdsProxyPool,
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
import {
  classifyH2AdsRouteFailure,
  getH2AdsRouteMismatches,
  validateH2AdsProxyRoute,
  type H2AdsObservedRoute,
} from "./h2adsProxyValidation";
import {
  getH2AdsProxyForLiveWorker,
  stageH2AdsProxyActivation,
} from "./h2adsProxyActivation";
import {
  markH2AdsProxyFailed,
  markH2AdsOtherAssignedProxiesUsed,
  reserveH2AdsProxyForInstance,
} from "./h2adsProxyPool";
import {
  selectH2AdsCandidate,
  type H2AdsBoundedSelectionResult,
} from "./h2adsBoundedSelection";

export type H2AdsAutoProvisionResult = {
  status:
    | "preparing"
    | "reconnecting"
    | "awaiting_proxy"
    | "proxy_failed"
    | "verifier_unavailable"
    | "worker_unavailable";
  instanceId: number;
  proxyPoolId?: number;
  workerId?: number;
  message: string;
};

export const H2ADS_AUTO_PROVISION_MAX_CANDIDATES = 8;
export const H2ADS_AUTO_PROVISION_BUDGET_MS = 10_000;
export const H2ADS_AUTO_PROVISION_CANDIDATE_MAX_MS = 4_000;

type H2AdsReservedProxy = {
  id: number;
  encryptedPayload: string;
  protocol: string;
};

type H2AdsValidatedProxy = {
  observed: H2AdsObservedRoute;
};

type H2AdsProxySelection = H2AdsBoundedSelectionResult<
  H2AdsReservedProxy,
  H2AdsValidatedProxy
>;

const activeH2AdsProvisioning = new Map<
  number,
  Promise<H2AdsAutoProvisionResult>
>();

async function requireDb() {
  const db = await getDb();
  if (!db)
    throw new Error(
      "Banco indisponível para o provisionamento automático H2ADS."
    );
  return db;
}

async function resolveWalk1Worker() {
  const db = await requireDb();
  const workers = await db
    .select()
    .from(h2AdsBrowserWorkers)
    .where(eq(h2AdsBrowserWorkers.status, "active"));

  const worker = workers.find(
    item => item.name.trim().toLocaleLowerCase("pt-BR") === "walk1"
  );
  if (!worker) return null;

  const online = Boolean(
    worker.lastSeenAt && Date.now() - worker.lastSeenAt.getTime() <= 70_000
  );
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
  if (state === "queued" || state === "preparing")
    throw new Error("A preparação desta instância ainda está em andamento.");

  const [prep, browser] = await Promise.all([
    db
      .select({ id: h2AdsWorkerCommands.id })
      .from(h2AdsWorkerCommands)
      .where(
        and(
          eq(h2AdsWorkerCommands.instanceId, instanceId),
          inArray(h2AdsWorkerCommands.status, ["queued", "claimed"])
        )
      )
      .limit(1),
    db
      .select({ id: h2AdsWorkerBrowserCommands.id })
      .from(h2AdsWorkerBrowserCommands)
      .where(
        and(
          eq(h2AdsWorkerBrowserCommands.instanceId, instanceId),
          inArray(h2AdsWorkerBrowserCommands.status, ["queued", "claimed"])
        )
      )
      .limit(1),
  ]);

  if (prep[0] || browser[0])
    throw new Error(
      "Existe um comando H2ADS em andamento. Aguarde antes de trocar o proxy."
    );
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

async function releaseUnapprovedProxy(
  poolId: number,
  category: string,
  instanceId: number
) {
  const db = await requireDb();
  // Return only an untested reservation; tested but unapproved candidates are
  // removed from the active queue without inventing evidence that they are dead.
  await db
    .update(h2AdsProxyPool)
    .set({
      status: "available",
      assignedInstanceId: null,
      assignedAt: null,
      consumedAt: null,
      lastErrorCategory: category.slice(0, 64),
    })
    .where(
      and(
        eq(h2AdsProxyPool.id, poolId),
        eq(h2AdsProxyPool.status, "assigned"),
        eq(h2AdsProxyPool.assignedInstanceId, instanceId)
      )
    );
}

async function validateReservedProxy(
  instanceId: number,
  reserved: H2AdsReservedProxy,
  context: { signal: AbortSignal; remainingMs: () => number }
): Promise<
  | { approved: true; value: H2AdsValidatedProxy }
  | {
      approved: false;
      category: string;
      message: string;
      inconclusive?: boolean;
    }
> {
  const profile = await getH2AdsNetworkProfile(instanceId);
  try {
    const observed = await validateH2AdsProxyRoute(
      decryptH2AdsProxy(reserved.encryptedPayload),
      {
        signal: context.signal,
        timeoutMs: Math.min(
          H2ADS_AUTO_PROVISION_CANDIDATE_MAX_MS,
          context.remainingMs()
        ),
        preflightTcp: true,
      }
    );
    const mismatches = getH2AdsRouteMismatches(observed, {
      expectedIsp: profile?.expectedIsp ?? null,
      expectedAsn: profile?.expectedAsn ?? null,
    });
    if (mismatches.length) {
      return {
        approved: false,
        category: "route_mismatch",
        message: "O novo proxy divergiu da rota esperada.",
      };
    }
    return { approved: true, value: { observed } };
  } catch (error) {
    const failure = classifyH2AdsRouteFailure(error);
    return {
      approved: false,
      category: failure.code,
      message: failure.message,
      ...(failure.code === "verifier_unavailable"
        ? { inconclusive: true }
        : {}),
    };
  }
}

async function getInstanceProxyPolicy(instanceId: number) {
  const encryptedPayload = await getH2AdsProxyCredential(instanceId);
  if (!encryptedPayload)
    return { proxyMode: "fixed" as const, rotationMinutes: null };
  const proxy = decryptH2AdsProxy(encryptedPayload);
  return { proxyMode: proxy.proxyMode, rotationMinutes: proxy.rotationMinutes };
}

async function attachValidatedProxy(
  instanceId: number,
  reserved: H2AdsReservedProxy,
  observed: H2AdsObservedRoute
) {
  const policy = await getInstanceProxyPolicy(instanceId);
  const candidateProxy = decryptH2AdsProxy(reserved.encryptedPayload);
  await saveH2AdsProxyCredential(
    instanceId,
    encryptH2AdsProxy(candidateProxy, policy.rotationMinutes, policy.proxyMode)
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
}

async function selectAndValidateProxy(
  instanceId: number
): Promise<H2AdsProxySelection> {
  return selectH2AdsCandidate<H2AdsReservedProxy, H2AdsValidatedProxy>({
    maxCandidates: H2ADS_AUTO_PROVISION_MAX_CANDIDATES,
    budgetMs: H2ADS_AUTO_PROVISION_BUDGET_MS,
    candidateKey: candidate => candidate.id,
    takeCandidate: async context => {
      if (context.remainingMs() <= 0 || context.signal.aborted) return null;
      // Never consume the current assignment before a new route is approved.
      // Staging is intentionally deferred until after validateReservedProxy.
      return reserveH2AdsProxyForInstance(
        instanceId,
        true,
        false
      ) as Promise<H2AdsReservedProxy | null>;
    },
    validateCandidate: async (candidate, context) =>
      validateReservedProxy(instanceId, candidate, context),
    onRejected: async (candidate, decision) => {
      await markH2AdsProxyFailed(candidate.id, decision.category);
    },
    onInconclusive: async (candidate, decision) => {
      // A completed test without proof cannot be offered forever to this or
      // another instance. Keep verifier_unavailable, discard it and try next.
      await markH2AdsProxyFailed(candidate.id, decision.category);
    },
    onUntested: async (candidate, reason) => {
      const category =
        reason === "aborted"
          ? "validation_aborted"
          : reason === "deadline"
            ? "validation_timeout"
            : "duplicate_candidate";
      await releaseUnapprovedProxy(candidate.id, category, instanceId);
    },
  });
}

function selectionFailureResult(
  instanceId: number,
  selection: H2AdsProxySelection
): H2AdsAutoProvisionResult {
  const proxyPoolId = selection.lastCandidate?.id;
  if (selection.reason === "empty" && selection.attempts === 0) {
    return {
      status: "awaiting_proxy",
      instanceId,
      message: "Instância criada. A fila de proxies está vazia.",
    };
  }

  if (selection.reason === "inconclusive") {
    return {
      status: "verifier_unavailable",
      instanceId,
      ...(proxyPoolId ? { proxyPoolId } : {}),
      message: `${selection.lastMessage ?? "Os verificadores externos estão indisponíveis; a rota não foi declarada inválida."} A rota atual foi preservada e nenhum resultado inconclusivo foi ativado.`,
    };
  }

  const reason =
    selection.reason === "max_attempts"
      ? `o limite de ${H2ADS_AUTO_PROVISION_MAX_CANDIDATES} candidatos foi atingido`
      : selection.reason === "budget_exhausted" ||
          selection.reason === "aborted"
        ? `o orçamento de validação de ${H2ADS_AUTO_PROVISION_BUDGET_MS / 1_000}s terminou`
        : "a fila de proxies foi esgotada";
  return {
    status: "proxy_failed",
    instanceId,
    ...(proxyPoolId ? { proxyPoolId } : {}),
    message: `Nenhum proxy foi aprovado: ${reason}, após ${selection.attempts} candidato(s) testado(s). Candidatos ainda não testados foram preservados.`,
  };
}

async function provisionValidatedProxy(
  instanceId: number,
  browserAlreadyOpen: boolean,
  initialWorkerId?: number
): Promise<H2AdsAutoProvisionResult> {
  const selection = await selectAndValidateProxy(instanceId);
  if (!selection.selected) {
    const result = selectionFailureResult(instanceId, selection);
    return initialWorkerId === undefined ? result : {
      ...result, workerId: initialWorkerId,
      message: result.message + " WALK1 já atribuído; preparação aguardando proxy aprovado.",
    };
  }

  const { candidate, value } = selection.selected;
  const observed = value.observed;
  if (browserAlreadyOpen) {
    const policy = await getInstanceProxyPolicy(instanceId);
    await stageH2AdsProxyActivation({
      instanceId,
      poolId: candidate.id,
      validation: observed,
      ...policy,
    });
  } else {
    await attachValidatedProxy(instanceId, candidate, observed);
    await markH2AdsOtherAssignedProxiesUsed(instanceId, candidate.id);
    await resetPreparationState(instanceId);
  }

  const worker = await resolveWalk1Worker();
  if (!worker || !worker.online) {
    return {
      status: browserAlreadyOpen ? "reconnecting" : "worker_unavailable",
      instanceId,
      proxyPoolId: candidate.id,
      workerId: worker?.id,
      message: browserAlreadyOpen
        ? `A nova rota foi validada e aguarda confirmação; a rota atual permanece ativa. ${worker ? "WALK1 está offline." : "Worker WALK1 não foi encontrado."}`
        : worker
          ? "Novo proxy validado, mas WALK1 está offline."
          : "Novo proxy validado, mas WALK1 não foi encontrado.",
    };
  }

  if (browserAlreadyOpen) {
    const db = await requireDb();
    // The old credential and pool assignment remain active until Worker/Chrome confirm.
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
      proxyPoolId: candidate.id,
      workerId: worker.id,
      message:
        "Novo proxy validado pelo servidor. A rota atual permanece ativa até o Worker e o Chrome confirmarem a troca.",
    };
  }

  if (initialWorkerId !== undefined && worker.id !== initialWorkerId) {
    return { status: "worker_unavailable", instanceId, proxyPoolId: candidate.id,
      workerId: initialWorkerId, message: "O cadastro do WALK1 mudou durante a validação. A atribuição original foi preservada." };
  }
  if (initialWorkerId === undefined) await assignH2AdsInstanceWorkerPortable(instanceId, worker.id);
  await requestH2AdsBrowserPreparation(instanceId);

  return {
    status: "preparing",
    instanceId,
    proxyPoolId: candidate.id,
    workerId: worker.id,
    message: "Proxy validado, WALK1 atribuído e preparação enviada.",
  };
}

function coalesceH2AdsInstanceOperation(
  instanceId: number,
  operation: () => Promise<H2AdsAutoProvisionResult>
) {
  const active = activeH2AdsProvisioning.get(instanceId);
  if (active) return active;
  const current = Promise.resolve().then(operation);
  activeH2AdsProvisioning.set(instanceId, current);
  void current.then(
    () => {
      if (activeH2AdsProvisioning.get(instanceId) === current)
        activeH2AdsProvisioning.delete(instanceId);
    },
    () => {
      if (activeH2AdsProvisioning.get(instanceId) === current)
        activeH2AdsProvisioning.delete(instanceId);
    }
  );
  return current;
}

export async function autoProvisionH2AdsInstance(
  instanceId: number
): Promise<H2AdsAutoProvisionResult> {
  return coalesceH2AdsInstanceOperation(instanceId, async () => {
    // Creation and Worker assignment are independent from network validation.
    // An assignment never queues preparation or starts a browser.
    const worker = await resolveWalk1Worker();
    if (worker) await assignH2AdsInstanceWorkerPortable(instanceId, worker.id);
    return provisionValidatedProxy(instanceId, false, worker?.id);
  });
}

export async function rotateH2AdsInstanceProxy(
  instanceId: number
): Promise<H2AdsAutoProvisionResult> {
  return coalesceH2AdsInstanceOperation(instanceId, async () => {
    await assertProxySwapAllowed(instanceId);
    const db = await requireDb();
    const runRows = await db
      .select({
        state: h2AdsInstanceBrowserRuns.state,
        workerId: h2AdsInstanceBrowserRuns.workerId,
      })
      .from(h2AdsInstanceBrowserRuns)
      .where(eq(h2AdsInstanceBrowserRuns.instanceId, instanceId))
      .limit(1);
    const browserAlreadyOpen = runRows[0]?.state === "browser_open";

    // For live swaps, don't reserve a proxy unless the same running Worker is online.
    if (browserAlreadyOpen) {
      const activeWorker = await resolveWalk1Worker();
      if (!activeWorker?.online || activeWorker.id !== runRows[0]?.workerId) {
        return {
          status: "worker_unavailable",
          instanceId,
          message:
            "O Worker desta sessão não está disponível. A rota atual foi preservada.",
        };
      }
      const existingActivation = await getH2AdsProxyForLiveWorker(instanceId);
      if (existingActivation?.pendingActivation) {
        return {
          status: "reconnecting",
          instanceId,
          proxyPoolId: existingActivation.pendingActivation.poolId,
          workerId: runRows[0]?.workerId,
          message:
            "Já existe uma rota pendente para esta instância. A reserva existente será confirmada pelo Worker.",
        };
      }
    }

    return provisionValidatedProxy(instanceId, browserAlreadyOpen);
  });
}

export async function assignWalk1ToUnassignedH2AdsInstance(instanceId: number) {
  const db = await requireDb();
  const worker = await resolveWalk1Worker();
  if (!worker) throw new Error("Worker WALK1 ativo não encontrado.");
  const [existing] = await db.select({workerId:h2AdsInstanceWorkerAssignments.workerId})
    .from(h2AdsInstanceWorkerAssignments).where(eq(h2AdsInstanceWorkerAssignments.instanceId,instanceId)).limit(1);
  if (existing) {
    if (existing.workerId !== worker.id) throw new Error("A instância já possui outro Worker. A atribuição foi preservada.");
    return {workerId:worker.id,online:worker.online};
  }
  const [run] = await db.select({id:h2AdsInstanceBrowserRuns.id})
    .from(h2AdsInstanceBrowserRuns).where(eq(h2AdsInstanceBrowserRuns.instanceId,instanceId)).limit(1);
  if (run) throw new Error("A instância possui histórico operacional. Revise a atribuição no H2ADS.");
  await db.insert(h2AdsInstanceWorkerAssignments).values({instanceId,workerId:worker.id})
    .onDuplicateKeyUpdate({set:{instanceId}});
  const [assigned] = await db.select({workerId:h2AdsInstanceWorkerAssignments.workerId})
    .from(h2AdsInstanceWorkerAssignments).where(eq(h2AdsInstanceWorkerAssignments.instanceId,instanceId)).limit(1);
  if (assigned?.workerId !== worker.id) throw new Error("A atribuição mudou. Nenhum Worker existente foi substituído.");
  return {workerId:worker.id,online:worker.online};
}

export async function getH2AdsAutoWorkerStatus() {
  const worker = await resolveWalk1Worker();
  if (!worker)
    return {
      found: false as const,
      online: false as const,
      id: null,
      name: "WALK1",
    };
  return {
    found: true as const,
    online: worker.online,
    id: worker.id,
    name: worker.name,
  };
}
