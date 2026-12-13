import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { beforeEach, describe, expect, it, vi } from "vitest";

const { authenticateH2AdsWorker, claimH2AdsWorker, claimNextH2AdsWorkerCloseCommand, claimNextH2AdsWorkerCommand, completeH2AdsWorkerBrowserCommand, completeH2AdsWorkerPreparation, confirmH2AdsProxyActivation, rejectH2AdsProxyActivation, expireH2AdsStalledPreparationsForWorker, decryptH2AdsProxy, getH2AdsInstance, getH2AdsPreparedObservedIp, getH2AdsProxyCredential, getH2AdsProxyForLiveWorker, h2AdsRemoteOwnerForOpenInstance, recordH2AdsBrowserRuntimeState, recordH2AdsWorkerHeartbeat, rotateH2AdsInstanceProxy, getDb } = vi.hoisted(() => ({
  authenticateH2AdsWorker: vi.fn(),
  claimH2AdsWorker: vi.fn(),
  claimNextH2AdsWorkerCloseCommand: vi.fn(),
  claimNextH2AdsWorkerCommand: vi.fn(),
  completeH2AdsWorkerBrowserCommand: vi.fn(),
  completeH2AdsWorkerPreparation: vi.fn(),
  confirmH2AdsProxyActivation: vi.fn(),
  rejectH2AdsProxyActivation: vi.fn(),
  expireH2AdsStalledPreparationsForWorker: vi.fn(),
  decryptH2AdsProxy: vi.fn(),
  getH2AdsInstance: vi.fn(),
  getH2AdsPreparedObservedIp: vi.fn(),
  getH2AdsProxyCredential: vi.fn(),
  getH2AdsProxyForLiveWorker: vi.fn(),
  h2AdsRemoteOwnerForOpenInstance: vi.fn(),
  recordH2AdsBrowserRuntimeState: vi.fn(),
  recordH2AdsWorkerHeartbeat: vi.fn(),
  rotateH2AdsInstanceProxy: vi.fn(),
  getDb: vi.fn(),
}));

vi.mock("./h2ads", () => ({ authenticateH2AdsWorker, claimH2AdsWorker, claimNextH2AdsWorkerCloseCommand, claimNextH2AdsWorkerCommand, completeH2AdsWorkerBrowserCommand, completeH2AdsWorkerPreparation, expireH2AdsStalledPreparationsForWorker, getH2AdsInstance, getH2AdsPreparedObservedIp, getH2AdsProxyCredential, recordH2AdsBrowserRuntimeState, recordH2AdsWorkerHeartbeat }));
vi.mock("./h2adsProxySecurity", () => ({ decryptH2AdsProxy }));
vi.mock("./h2adsProxyActivation", async importOriginal => ({
  ...await importOriginal<typeof import("./h2adsProxyActivation")>(),
  confirmH2AdsProxyActivation, getH2AdsProxyForLiveWorker, rejectH2AdsProxyActivation,
}));
vi.mock("./h2adsMobileRemoteOwner", () => ({ h2AdsRemoteOwnerForOpenInstance }));
vi.mock("./h2adsAutoProvisioning", () => ({ rotateH2AdsInstanceProxy }));
vi.mock("./db", () => ({ getDb }));

import { registerH2AdsWorkerRoute } from "./h2adsWorkerRoute";

type Handler = (req: any, res: any) => Promise<void> | void;
type RouteMap = Record<string, Handler>;

function setupRoutes(): RouteMap {
  const routes: RouteMap = {};
  registerH2AdsWorkerRoute({
    get: (path: string, handler: Handler) => { routes[`GET ${path}`] = handler; },
    post: (path: string, handler: Handler) => { routes[`POST ${path}`] = handler; },
  } as any);
  return routes;
}

function response() {
  const state = { statusCode: 200, body: undefined as unknown, headers: {} as Record<string, string>, ended: false };
  const res = {
    headersSent: false,
    setHeader: (name: string, value: string) => { state.headers[name] = value; },
    status: (code: number) => { state.statusCode = code; return res; },
    json: (body: unknown) => { state.body = body; return res; },
    end: () => { state.ended = true; return res; },
    download: vi.fn(),
  };
  return { res, state };
}

const workerHashHeaders = Object.fromEntries([
  ["x-h2ads-agent-script-sha256", "H2AdsWorker.ps1"],
  ["x-h2ads-runner-script-sha256", "browser-runner.mjs"],
  ["x-h2ads-session-script-sha256", "browser-session.mjs"],
  ["x-h2ads-session-io-script-sha256", "session-json-io.mjs"],
].map(([header, file]) => [
  header,
  createHash("sha256").update(fs.readFileSync(path.resolve(process.cwd(), "workers", "windows", file))).digest("hex"),
]));

function workerHeader(name: string, includeVersion = true) {
  if (name === "authorization") return "Bearer h2wt_synthetic";
  if (name === "x-h2ads-worker-key") return "h2w_synthetic";
  if (name === "x-h2ads-agent-version" && includeVersion) return "1.4.6";
  return workerHashHeaders[name];
}

describe("endpoints do Browser Worker H2 Ads", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    getDb.mockResolvedValue(null);
  });

  it("rejeita pareamento incompleto sem consultar a camada de Worker", async () => {
    const routes = setupRoutes();
    const { res, state } = response();
    await routes["POST /api/h2ads/worker/claim"]({ body: { pairingCode: "" } }, res);
    expect(state.statusCode).toBe(400);
    expect(state.headers["Cache-Control"]).toBe("no-store, private");
    expect(claimH2AdsWorker).not.toHaveBeenCalled();
  });

  it("aceita o código somente pela rota de claim e devolve a credencial apenas ao Worker recém-pareado", async () => {
    claimH2AdsWorker.mockResolvedValue({ workerKey: "h2w_synthetic", workerToken: "h2wt_synthetic", workerName: "Windows principal", capacity: 1 });
    const routes = setupRoutes();
    const { res, state } = response();
    await routes["POST /api/h2ads/worker/claim"]({ body: { pairingCode: "H2W-synthetic", computerName: "WORKSTATION", agentVersion: "1.0.0" } }, res);
    expect(state.statusCode).toBe(201);
    expect(claimH2AdsWorker).toHaveBeenCalledWith({ pairingCode: "H2W-synthetic", computerName: "WORKSTATION", agentVersion: "1.0.0" });
    expect(state.body).toMatchObject({ workerKey: "h2w_synthetic", workerName: "Windows principal" });
  });

  it("rejeita heartbeat sem Bearer token e aceita somente o Worker autenticado", async () => {
    const routes = setupRoutes();
    const missing = response();
    await routes["POST /api/h2ads/worker/heartbeat"]({ body: { computerName: "WORKSTATION", agentVersion: "1.0.0" }, header: () => undefined }, missing.res);
    expect(missing.state.statusCode).toBe(401);
    expect(recordH2AdsWorkerHeartbeat).not.toHaveBeenCalled();

    recordH2AdsWorkerHeartbeat.mockResolvedValue(true);
    const accepted = response();
    const componentHashes = {
      agentScriptHash: workerHashHeaders["x-h2ads-agent-script-sha256"],
      runnerScriptHash: workerHashHeaders["x-h2ads-runner-script-sha256"],
      sessionScriptHash: workerHashHeaders["x-h2ads-session-script-sha256"],
      sessionIoScriptHash: workerHashHeaders["x-h2ads-session-io-script-sha256"],
    };
    await routes["POST /api/h2ads/worker/heartbeat"]({
      body: {
        computerName: "WORKSTATION",
        agentVersion: "1.3.0",
        agentScriptHash: componentHashes.agentScriptHash,
        runnerScriptHash: componentHashes.runnerScriptHash,
        sessionScriptHash: componentHashes.sessionScriptHash,
        sessionIoScriptHash: componentHashes.sessionIoScriptHash,
      },
      header: (name: string) => workerHeader(name),
    }, accepted.res);
    expect(recordH2AdsWorkerHeartbeat).toHaveBeenCalledWith({
      workerKey: "h2w_synthetic",
      workerToken: "h2wt_synthetic",
      computerName: "WORKSTATION",
      agentVersion: "1.3.0",
      componentHashes,
    });
    expect(accepted.state.statusCode).toBe(204);
    expect(accepted.state.ended).toBe(true);
  });

  it("não entrega comandos sem Worker autenticado", async () => {
    const routes = setupRoutes();
    const { res, state } = response();
    await routes["POST /api/h2ads/worker/commands/next"]({ body: {}, header: () => undefined }, res);
    expect(state.statusCode).toBe(401);
    expect(claimNextH2AdsWorkerCommand).not.toHaveBeenCalled();
  });

  it("impede agente antigo de capturar comandos de navegador", async () => {
    authenticateH2AdsWorker.mockResolvedValue({ id: 7, workerKey: "h2w_synthetic", name: "Windows", status: "active", capacity: 1 });
    claimNextH2AdsWorkerCloseCommand.mockResolvedValue(null);
    const routes = setupRoutes();
    const outdated = response();
    await routes["POST /api/h2ads/worker/commands/next"]({ body: {}, header: (name: string) => workerHeader(name, false) }, outdated.res);
    expect(outdated.state.statusCode).toBe(426);
    expect(outdated.state.body).toEqual({ error: "Atualize o Worker H2 Ads para a versão 1.4.6 e baixe os componentes atuais." });
    expect(claimNextH2AdsWorkerCloseCommand).toHaveBeenCalledWith(7);
    expect(claimNextH2AdsWorkerCommand).not.toHaveBeenCalled();
  });

  it("não aceita rejeição de candidato sem autenticação ou com componentes antigos", async () => {
    const routes = setupRoutes();
    const missing = response();
    await routes["POST /api/h2ads/worker/proxy/:instanceId/reject"]({ params: { instanceId: "9" }, body: { activationPoolId: 55, errorCategory: "proxy_connect_denied" }, header: () => undefined }, missing.res);
    expect(missing.state.statusCode).toBe(401);
    authenticateH2AdsWorker.mockResolvedValue({ id: 7 });
    const outdated = response();
    await routes["POST /api/h2ads/worker/proxy/:instanceId/reject"]({ params: { instanceId: "9" }, body: { activationPoolId: 55, errorCategory: "proxy_connect_denied" }, header: (name: string) => workerHeader(name, false) }, outdated.res);
    expect(outdated.state.statusCode).toBe(426);
    expect(rejectH2AdsProxyActivation).not.toHaveBeenCalled();
  });

  it("rejeita categoria arbitrária e Worker de outra instância antes do descarte", async () => {
    authenticateH2AdsWorker.mockResolvedValue({ id: 7 });
    const routes = setupRoutes();
    const invalid = response();
    await routes["POST /api/h2ads/worker/proxy/:instanceId/reject"]({ params: { instanceId: "9" }, body: { activationPoolId: 55, errorCategory: "password_or_url" }, header: workerHeader }, invalid.res);
    expect(invalid.state.statusCode).toBe(400);
    h2AdsRemoteOwnerForOpenInstance.mockResolvedValue(8);
    const foreign = response();
    await routes["POST /api/h2ads/worker/proxy/:instanceId/reject"]({ params: { instanceId: "9" }, body: { activationPoolId: 55, errorCategory: "proxy_connect_denied" }, header: workerHeader }, foreign.res);
    expect(foreign.state.statusCode).toBe(403);
    expect(rejectH2AdsProxyActivation).not.toHaveBeenCalled();
  });

  it("descarta somente o candidato exacto e não selecciona outro antes da resposta", async () => {
    authenticateH2AdsWorker.mockResolvedValue({ id: 7 });
    h2AdsRemoteOwnerForOpenInstance.mockResolvedValue(7);
    rejectH2AdsProxyActivation.mockResolvedValue(true);
    const routes = setupRoutes();
    const accepted = response();
    await routes["POST /api/h2ads/worker/proxy/:instanceId/reject"]({ params: { instanceId: "9" }, body: { activationPoolId: 55, errorCategory: "proxy_connect_denied" }, header: workerHeader }, accepted.res);
    expect(accepted.state.statusCode).toBe(204);
    expect(accepted.state.ended).toBe(true);
    expect(rejectH2AdsProxyActivation).toHaveBeenCalledWith({ instanceId: 9, workerId: 7, poolId: 55, errorCategory: "proxy_connect_denied" });
    expect(rotateH2AdsInstanceProxy).not.toHaveBeenCalled();
    expect(confirmH2AdsProxyActivation).not.toHaveBeenCalled();
    expect(recordH2AdsBrowserRuntimeState).not.toHaveBeenCalled();
  });

  it("não confirma rejeição de candidato que já deixou de estar pendente", async () => {
    authenticateH2AdsWorker.mockResolvedValue({ id: 7 });
    h2AdsRemoteOwnerForOpenInstance.mockResolvedValue(7);
    rejectH2AdsProxyActivation.mockResolvedValue(false);
    const routes = setupRoutes();
    const stale = response();
    await routes["POST /api/h2ads/worker/proxy/:instanceId/reject"]({ params: { instanceId: "9" }, body: { activationPoolId: 55, errorCategory: "verifier_unavailable" }, header: workerHeader }, stale.res);
    expect(stale.state.statusCode).toBe(409);
    expect(rotateH2AdsInstanceProxy).not.toHaveBeenCalled();
  });

  it("entrega uma rota candidata sem substituir a credencial ativa no servidor", async () => {
    authenticateH2AdsWorker.mockResolvedValue({ id: 7, workerKey: "h2w_synthetic", name: "Windows", status: "active", capacity: 1 });
    h2AdsRemoteOwnerForOpenInstance.mockResolvedValue(7);
    getH2AdsProxyForLiveWorker.mockResolvedValue({
      proxy: { protocol: "http", host: "candidate.example", port: 3128, username: "worker", password: "secret", rotationMinutes: null, proxyMode: "fixed" },
      pendingActivation: { poolId: 55 },
    });
    const routes = setupRoutes();
    const current = response();

    await routes["GET /api/h2ads/worker/proxy/:instanceId/current"]({ params: { instanceId: "32" }, header: (name: string) => workerHeader(name) }, current.res);

    expect(current.state.statusCode).toBe(200);
    expect(current.state.body).toEqual({
      proxy: {
        protocol: "http",
        host: "candidate.example",
        port: 3128,
        username: "worker",
        password: "secret",
        rotationMinutes: null,
        proxyMode: "fixed",
        activationPoolId: 55,
      },
    });
  });

  it("promove a candidata somente com confirmação do Worker atualizado", async () => {
    authenticateH2AdsWorker.mockResolvedValue({ id: 7, workerKey: "h2w_synthetic", name: "Windows", status: "active", capacity: 1 });
    confirmH2AdsProxyActivation.mockResolvedValue(true);
    const routes = setupRoutes();
    const confirmed = response();

    await routes["POST /api/h2ads/worker/proxy/:instanceId/confirm"]({
      params: { instanceId: "32" },
      body: { activationPoolId: 55, observedIp: "203.0.113.9" },
      header: (name: string) => workerHeader(name),
    }, confirmed.res);

    expect(confirmH2AdsProxyActivation).toHaveBeenCalledWith({
      instanceId: 32,
      workerId: 7,
      poolId: 55,
      observedIp: "203.0.113.9",
    });
    expect(confirmed.state.statusCode).toBe(204);
    expect(confirmed.state.ended).toBe(true);
  });

  it("reserva a próxima rota autorizada quando o Worker detecta falha definitiva", async () => {
    authenticateH2AdsWorker.mockResolvedValue({ id: 7, workerKey: "h2w_synthetic", name: "Windows", status: "active", capacity: 1 });
    h2AdsRemoteOwnerForOpenInstance.mockResolvedValue(7);
    rotateH2AdsInstanceProxy.mockResolvedValue({ status: "reconnecting", instanceId: 32, proxyPoolId: 56, workerId: 7, message: "aguarda confirmação" });
    const routes = setupRoutes();
    const result = response();

    await routes["POST /api/h2ads/worker/proxy/:instanceId/failover"]({
      params: { instanceId: "32" },
      body: { errorCategory: "proxy_connection_refused" },
      header: (name: string) => workerHeader(name),
    }, result.res);

    expect(rotateH2AdsInstanceProxy).toHaveBeenCalledWith(32);
    expect(result.state.statusCode).toBe(200);
    expect(result.state.body).toMatchObject({ automatic: true, status: "reconnecting", proxyPoolId: 56 });
  });

  it("protege o failover contra Worker ausente, revisão antiga e instância alheia", async () => {
    const routes = setupRoutes();

    const unauthenticated = response();
    await routes["POST /api/h2ads/worker/proxy/:instanceId/failover"]({
      params: { instanceId: "32" }, body: { errorCategory: "proxy_connection_refused" }, header: () => undefined,
    }, unauthenticated.res);
    expect(unauthenticated.state.statusCode).toBe(401);
    expect(rotateH2AdsInstanceProxy).not.toHaveBeenCalled();

    authenticateH2AdsWorker.mockResolvedValue({ id: 7, workerKey: "h2w_synthetic", name: "Windows", status: "active", capacity: 1 });
    const outdated = response();
    await routes["POST /api/h2ads/worker/proxy/:instanceId/failover"]({
      params: { instanceId: "32" }, body: { errorCategory: "proxy_connection_refused" }, header: (name: string) => workerHeader(name, false),
    }, outdated.res);
    expect(outdated.state.statusCode).toBe(426);
    expect(rotateH2AdsInstanceProxy).not.toHaveBeenCalled();

    h2AdsRemoteOwnerForOpenInstance.mockResolvedValue(8);
    const foreign = response();
    await routes["POST /api/h2ads/worker/proxy/:instanceId/failover"]({
      params: { instanceId: "32" }, body: { errorCategory: "proxy_connection_refused" }, header: (name: string) => workerHeader(name),
    }, foreign.res);
    expect(foreign.state.statusCode).toBe(403);
    expect(rotateH2AdsInstanceProxy).not.toHaveBeenCalled();
  });

  it("nega confirmação de proxy a um Worker com revisão antiga", async () => {
    authenticateH2AdsWorker.mockResolvedValue({ id: 7, workerKey: "h2w_synthetic", name: "Windows", status: "active", capacity: 1 });
    const routes = setupRoutes();
    const outdated = response();

    await routes["POST /api/h2ads/worker/proxy/:instanceId/confirm"]({
      params: { instanceId: "32" },
      body: { activationPoolId: 55, observedIp: "203.0.113.9" },
      header: (name: string) => workerHeader(name, false),
    }, outdated.res);

    expect(outdated.state.statusCode).toBe(426);
    expect(confirmH2AdsProxyActivation).not.toHaveBeenCalled();
  });

  it("envia o nome da instância junto da rota protegida para rotular a janela do browser", async () => {
    authenticateH2AdsWorker.mockResolvedValue({ id: 7, workerKey: "h2w_synthetic", name: "Windows", status: "active", capacity: 1 });
    claimNextH2AdsWorkerCommand.mockResolvedValue({ id: 10, workerId: 7, instanceId: 32, command: "launch_browser" });
    getH2AdsProxyCredential.mockResolvedValue("encrypted-proxy");
    decryptH2AdsProxy.mockReturnValue({ protocol: "http", host: "127.0.0.1", port: 8080, username: "worker", password: "secret", rotationMinutes: null });
    getH2AdsInstance.mockResolvedValue({ id: 32, name: "460 LEANDRO DE MORAES DOS SANTOS" });
    getH2AdsPreparedObservedIp.mockResolvedValue("198.51.100.42");
    const routes = setupRoutes();
    const next = response();

    await routes["POST /api/h2ads/worker/commands/next"]({ body: {}, header: (name: string) => workerHeader(name) }, next.res);

    expect(next.state.statusCode).toBe(200);
    expect(next.state.body).toMatchObject({
      command: { id: 10, instanceId: 32, command: "launch_browser" },
      proxy: { instanceName: "460 LEANDRO DE MORAES DOS SANTOS", preparedObservedIp: "198.51.100.42" },
    });
    expect(getH2AdsInstance).toHaveBeenCalledWith(32);
    expect(getH2AdsPreparedObservedIp).toHaveBeenCalledWith(32, 7);
  });

  it("mantém o componente de sessão válido e identifica a instância sem instrumentar páginas externas", () => {
    const sessionPath = path.resolve(import.meta.dirname, "..", "workers", "windows", "browser-session.mjs");
    const syntax = spawnSync(process.execPath, ["--check", sessionPath], { encoding: "utf8" });
    expect(syntax.status, syntax.stderr).toBe(0);
    const source = fs.readFileSync(sessionPath, "utf8");
    expect(source).toContain("instanceWindowTitle");
    expect(source).toContain("instanceId");
    expect(source).toContain("let startupSites = [];");
    expect(source).toContain('startupSites.length ? startupSites : ["about:blank"]');
    expect(source).not.toContain("h2ads-instance-label.html");
    expect(source).not.toContain("pathToFileURL");
    expect(source).toContain('"--user-data-dir=" + profileDirectory');
    expect(source).toContain('"--proxy-server=http://127.0.0.1:" + relayPort');
    expect(source).toContain("--disable-quic");
    expect(source).toContain("--dns-prefetch-disable");
    expect(source).toContain("--force-webrtc-ip-handling-policy=disable_non_proxied_udp");
    expect(source).not.toContain("MutationObserver");
    expect(source).not.toContain("Page.addScriptToEvaluateOnNewDocument");
    expect(source).not.toContain("--remote-debugging-port");
  });

  it("entrega encerramento sem carregar a rota e registra estado fechado apenas para Worker atualizado", async () => {
    authenticateH2AdsWorker.mockResolvedValue({ id: 7, workerKey: "h2w_synthetic", name: "Windows", status: "active", capacity: 1 });
    claimNextH2AdsWorkerCommand.mockResolvedValue({ id: 9, workerId: 7, instanceId: 32, command: "close_browser" });
    const routes = setupRoutes();
    const next = response();
    await routes["POST /api/h2ads/worker/commands/next"]({ body: {}, header: (name: string) => workerHeader(name) }, next.res);
    expect(next.state.statusCode).toBe(200);
    expect(next.state.body).toEqual({ command: { id: 9, instanceId: 32, command: "close_browser" } });
    expect(getH2AdsProxyCredential).not.toHaveBeenCalled();

    recordH2AdsBrowserRuntimeState.mockResolvedValue(true);
    const closed = response();
    await routes["POST /api/h2ads/worker/runs/:instanceId/state"]({ params: { instanceId: "32" }, body: { state: "closed" }, header: (name: string) => workerHeader(name) }, closed.res);
    expect(recordH2AdsBrowserRuntimeState).toHaveBeenCalledWith({ workerId: 7, instanceId: 32, state: "closed" });
    expect(closed.state.statusCode).toBe(204);
  });
  it("validates reboot recovery timestamps and preserves the authenticated worker scope", async () => {
    authenticateH2AdsWorker.mockResolvedValue({ id: 7, workerKey: "h2w_synthetic", name: "Windows", status: "active", capacity: 1 });
    recordH2AdsBrowserRuntimeState.mockResolvedValue(true);
    const route = setupRoutes()["POST /api/h2ads/worker/runs/:instanceId/state"];
    const request = (recoveryBootAt: unknown) => ({ params: { instanceId: "32" }, body: { state: "closed", recoveryBootAt }, header: (name: string) => workerHeader(name) });
    for (const invalid of ["not-a-date", null, 123, "2999-01-01T00:00:00Z"]) {
      const rejected = response();
      await route(request(invalid), rejected.res);
      expect(rejected.state.statusCode).toBe(400);
    }
    expect(recordH2AdsBrowserRuntimeState).not.toHaveBeenCalled();
    const accepted = response();
    const boot = "2025-01-01T00:00:00.000Z";
    await route(request(boot), accepted.res);
    expect(recordH2AdsBrowserRuntimeState).toHaveBeenCalledWith({ workerId: 7, instanceId: 32, state: "closed", recoveryBootAt: new Date(boot) });
    expect(accepted.state.statusCode).toBe(204);
    recordH2AdsBrowserRuntimeState.mockResolvedValue(false);
    const stale = response();
    await route(request(boot), stale.res);
    expect(stale.state.statusCode).toBe(409);
  });

});
