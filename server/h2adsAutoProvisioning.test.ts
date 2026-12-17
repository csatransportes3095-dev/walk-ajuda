import { beforeEach, describe, expect, it, vi } from "vitest";

const {
  getDb,
  getH2AdsNetworkProfile,
  recordH2AdsNetworkValidation,
  requestH2AdsBrowserPreparation,
  saveH2AdsNetworkProfile,
  getH2AdsProxyCredential,
  saveH2AdsProxyCredential,
  assignH2AdsInstanceWorkerPortable,
  decryptH2AdsProxy,
  encryptH2AdsProxy,
  classifyH2AdsRouteFailure,
  getH2AdsRouteMismatches,
  validateH2AdsProxyRoute,
  getH2AdsProxyForLiveWorker,
  stageH2AdsProxyActivation,
  markH2AdsProxyFailed,
  markH2AdsOtherAssignedProxiesUsed,
  reserveH2AdsProxyForInstance,
} = vi.hoisted(() => ({
  getDb: vi.fn(),
  getH2AdsNetworkProfile: vi.fn(),
  recordH2AdsNetworkValidation: vi.fn(),
  requestH2AdsBrowserPreparation: vi.fn(),
  saveH2AdsNetworkProfile: vi.fn(),
  getH2AdsProxyCredential: vi.fn(),
  saveH2AdsProxyCredential: vi.fn(),
  assignH2AdsInstanceWorkerPortable: vi.fn(),
  decryptH2AdsProxy: vi.fn(),
  encryptH2AdsProxy: vi.fn(),
  classifyH2AdsRouteFailure: vi.fn(),
  getH2AdsRouteMismatches: vi.fn(),
  validateH2AdsProxyRoute: vi.fn(),
  getH2AdsProxyForLiveWorker: vi.fn(),
  stageH2AdsProxyActivation: vi.fn(),
  markH2AdsProxyFailed: vi.fn(),
  markH2AdsOtherAssignedProxiesUsed: vi.fn(),
  reserveH2AdsProxyForInstance: vi.fn(),
}));

vi.mock("./db", () => ({ getDb }));
vi.mock("./h2ads", () => ({
  getH2AdsNetworkProfile,
  recordH2AdsNetworkValidation,
  requestH2AdsBrowserPreparation,
  saveH2AdsNetworkProfile,
  getH2AdsProxyCredential,
  saveH2AdsProxyCredential,
}));
vi.mock("./h2adsProfilePortability", () => ({
  assignH2AdsInstanceWorkerPortable,
}));
vi.mock("./h2adsProxySecurity", () => ({
  decryptH2AdsProxy,
  encryptH2AdsProxy,
}));
vi.mock("./h2adsProxyValidation", () => ({
  classifyH2AdsRouteFailure,
  getH2AdsRouteMismatches,
  validateH2AdsProxyRoute,
}));
vi.mock("./h2adsProxyActivation", () => ({
  getH2AdsProxyForLiveWorker,
  stageH2AdsProxyActivation,
}));
vi.mock("./h2adsProxyPool", () => ({
  markH2AdsProxyFailed,
  markH2AdsOtherAssignedProxiesUsed,
  reserveH2AdsProxyForInstance,
}));

import {
  autoProvisionH2AdsInstance,
  rotateH2AdsInstanceProxy,
} from "./h2adsAutoProvisioning";

type SelectQueue = unknown[][];

function query(rows: unknown[]) {
  const promise = Promise.resolve(rows);
  const chained: any = {
    from: () => chained,
    where: () => chained,
    limit: () => promise,
    orderBy: () => chained,
    then: promise.then.bind(promise),
    catch: promise.catch.bind(promise),
  };
  return chained;
}

function database(selectRows: SelectQueue) {
  return {
    select: vi.fn(() => query(selectRows.shift() ?? [])),
    update: vi.fn(() => ({
      set: vi.fn(() => ({ where: vi.fn(async () => undefined) })),
    })),
  };
}

const candidate = {
  id: 31,
  encryptedPayload: "candidate-cipher",
  protocol: "http",
};
const parsedProxy = {
  protocol: "http" as const,
  host: "candidate.example",
  port: 3128,
  username: "worker",
  password: "secret",
  rotationMinutes: null,
  proxyMode: "fixed" as const,
};
const observed = {
  ip: "8.8.4.4",
  countryCode: "BR",
  city: "São Paulo",
  asn: "AS64500",
  isp: "ISP de teste",
  latencyMs: 12,
};

function onlineWalk1() {
  return [{ id: 7, name: "WALK1", status: "active", lastSeenAt: new Date() }];
}

describe("auto-provisionamento H2ADS bounded", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    getH2AdsNetworkProfile.mockResolvedValue(null);
    getH2AdsProxyCredential.mockResolvedValue(null);
    getH2AdsProxyForLiveWorker.mockResolvedValue(null);
    getH2AdsRouteMismatches.mockReturnValue([]);
    validateH2AdsProxyRoute.mockResolvedValue(observed);
    decryptH2AdsProxy.mockReturnValue(parsedProxy);
    encryptH2AdsProxy.mockReturnValue("new-cipher");
    classifyH2AdsRouteFailure.mockReturnValue({
      code: "proxy_unreachable",
      message: "proxy failed",
    });
    for (const mock of [
      recordH2AdsNetworkValidation,
      requestH2AdsBrowserPreparation,
      saveH2AdsNetworkProfile,
      saveH2AdsProxyCredential,
      assignH2AdsInstanceWorkerPortable,
      stageH2AdsProxyActivation,
      markH2AdsProxyFailed,
      markH2AdsOtherAssignedProxiesUsed,
    ])
      mock.mockResolvedValue(undefined);
  });

  it("coalesce operações concorrentes da mesma instância sem duplicar reserva ou ativação", async () => {
    const db = database([onlineWalk1()]);
    getDb.mockResolvedValue(db);
    reserveH2AdsProxyForInstance.mockResolvedValue(candidate);

    const [first, second] = await Promise.all([
      autoProvisionH2AdsInstance(44),
      autoProvisionH2AdsInstance(44),
    ]);

    expect(first).toMatchObject({
      status: "preparing",
      instanceId: 44,
      proxyPoolId: 31,
      workerId: 7,
    });
    expect(second).toEqual(first);
    expect(reserveH2AdsProxyForInstance).toHaveBeenCalledTimes(1);
    expect(validateH2AdsProxyRoute).toHaveBeenCalledTimes(1);
    expect(saveH2AdsProxyCredential).toHaveBeenCalledTimes(1);
    expect(stageH2AdsProxyActivation).not.toHaveBeenCalled();
    expect(assignH2AdsInstanceWorkerPortable).toHaveBeenCalledWith(44, 7);
    expect(requestH2AdsBrowserPreparation).toHaveBeenCalledWith(44);
  });

  it("mantém a rota antiga quando o Worker da sessão ao vivo está offline", async () => {
    const db = database([
      [{ state: "browser_open", workerId: 7 }],
      [],
      [],
      [{ state: "browser_open", workerId: 7 }],
      [
        {
          id: 7,
          name: "WALK1",
          status: "active",
          lastSeenAt: new Date(Date.now() - 120_000),
        },
      ],
    ]);
    getDb.mockResolvedValue(db);

    const result = await rotateH2AdsInstanceProxy(44);

    expect(result).toMatchObject({
      status: "worker_unavailable",
      instanceId: 44,
    });
    expect(reserveH2AdsProxyForInstance).not.toHaveBeenCalled();
    expect(getH2AdsProxyForLiveWorker).not.toHaveBeenCalled();
    expect(stageH2AdsProxyActivation).not.toHaveBeenCalled();
    expect(saveH2AdsProxyCredential).not.toHaveBeenCalled();
  });

  it("descarta candidato conclusivamente rejeitado sem attach/stage e preserva a rota atual", async () => {
    const db = database([
      [{ state: "browser_open", workerId: 7 }],
      [],
      [],
      [{ state: "browser_open", workerId: 7 }],
      onlineWalk1(),
    ]);
    getDb.mockResolvedValue(db);
    reserveH2AdsProxyForInstance
      .mockResolvedValueOnce(candidate)
      .mockResolvedValueOnce(null);
    validateH2AdsProxyRoute.mockRejectedValue(new Error("ECONNREFUSED"));

    const result = await rotateH2AdsInstanceProxy(44);

    expect(result).toMatchObject({
      status: "proxy_failed",
      instanceId: 44,
      proxyPoolId: 31,
    });
    expect(markH2AdsProxyFailed).toHaveBeenCalledWith(31, "proxy_unreachable");
    expect(reserveH2AdsProxyForInstance).toHaveBeenCalledTimes(2);
    expect(saveH2AdsProxyCredential).not.toHaveBeenCalled();
    expect(stageH2AdsProxyActivation).not.toHaveBeenCalled();
    expect(markH2AdsOtherAssignedProxiesUsed).not.toHaveBeenCalled();
  });
});

it("descarta reserva inconclusiva com categoria real e prepara somente o segundo candidato aprovado", async () => {
  vi.clearAllMocks();
  getDb.mockResolvedValue(database([onlineWalk1()]));
  getH2AdsNetworkProfile.mockResolvedValue(null);
  getH2AdsProxyCredential.mockResolvedValue(null);
  getH2AdsProxyForLiveWorker.mockResolvedValue(null);
  getH2AdsRouteMismatches.mockReturnValue([]);
  decryptH2AdsProxy.mockReturnValue(parsedProxy);
  encryptH2AdsProxy.mockReturnValue("new-cipher");
  const approvedCandidate = { ...candidate, id: 32 };
  reserveH2AdsProxyForInstance
    .mockReset()
    .mockResolvedValueOnce(candidate)
    .mockResolvedValueOnce(approvedCandidate);
  validateH2AdsProxyRoute
    .mockReset()
    .mockRejectedValueOnce(new Error("verifier unavailable"))
    .mockResolvedValueOnce(observed);
  classifyH2AdsRouteFailure.mockReturnValue({
    code: "verifier_unavailable",
    message: "Sem prova do verificador",
  });
  const result = await autoProvisionH2AdsInstance(45);
  expect(result).toMatchObject({ status: "preparing", proxyPoolId: 32 });
  expect(markH2AdsProxyFailed).toHaveBeenCalledWith(31, "verifier_unavailable");
  expect(reserveH2AdsProxyForInstance).toHaveBeenCalledTimes(2);
  expect(saveH2AdsProxyCredential).toHaveBeenCalledTimes(1);
  expect(stageH2AdsProxyActivation).not.toHaveBeenCalled();
});
