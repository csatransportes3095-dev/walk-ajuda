import { getH2AdsAutoRefreshPolicy } from "./h2adsAutoRefreshPolicy";
import { getH2AdsCustomerCard } from "./h2adsCustomerCard";
import { addSavedLink, consumeSavedLinkGrant, listSavedLinks, savedLinkInput } from "./h2adsSavedLinks";
import { listH2AdsStartupSites } from "./h2adsGlobalStartupSites";
import type { Express, Request, Response } from "express";
import { safeH2AdsWorkerRoute } from "./h2adsWorkerErrorGuard";
import { listH2AdsGlobalExtensions } from "./h2adsGlobalExtensions";
import path from "node:path";
import { readFile } from "node:fs/promises";
import { buildH2AdsPhoneVisualPayload } from "./h2adsPhoneVisualPayload";
import { and, eq, lt } from "drizzle-orm";
import { h2AdsWorkerBrowserCommands, h2AdsWorkerCommands } from "../drizzle/schema";
import { getDb } from "./db";
import { authenticateH2AdsWorker, claimH2AdsWorker, claimNextH2AdsWorkerCloseCommand, claimNextH2AdsWorkerCommand, completeH2AdsWorkerBrowserCommand, completeH2AdsWorkerPreparation, expireH2AdsStalledPreparationsForWorker, getH2AdsInstance, getH2AdsPreparedObservedIp, getH2AdsProxyCredential, recordH2AdsBrowserRuntimeState, recordH2AdsBrowserRuntimeTelemetry, recordH2AdsWorkerHeartbeat } from "./h2ads";
import { recordH2AdsRuntimeIp } from "./h2adsIpHistory";
import { confirmH2AdsLocalRemoval, getNextH2AdsInstanceDeletion } from "./h2adsDeletionState";
import { finalizeH2AdsInstancePermanentDeletion } from "./h2ads";

import { decryptH2AdsProxy } from "./h2adsProxySecurity";
import { openH2AdsProfileSnapshot, recordH2AdsProfileRestoreResult, storeH2AdsProfileSnapshot } from "./h2adsProfileSnapshots";
import { h2AdsMobileBridge, h2AdsMobileRemoteEnabled, MOBILE_REMOTE_MAX_FRAME_BYTES } from "./h2adsMobileRemoteBridge";
import { h2AdsRemoteOwnerForOpenInstance } from "./h2adsMobileRemoteOwner";
import { confirmH2AdsProxyActivation, getH2AdsProxyForLiveWorker, isH2AdsProxyRejectionCategory, rejectH2AdsProxyActivation } from "./h2adsProxyActivation";
import { rotateH2AdsInstanceProxy } from "./h2adsAutoProvisioning";
import { isSystemRestoreLocked } from "./backupRestoreService";
import { areH2AdsWorkerComponentHashesCurrent, getH2AdsServedComponentHashes, H2ADS_MIN_WORKER_VERSION, isH2AdsWorkerVersionAtLeast } from "./h2adsWorkerRevision";

const MAX_NAME_LENGTH = 128;
const STALE_BROWSER_COMMAND_MS = 30_000;
// Windows closes Chrome (15s), then waits for its runner (25s), plus I/O.
// Keep claimed close valid long enough; never requeue it into a new session.
const STALE_CLAIMED_CLOSE_MS = 90_000;
const MIN_BROWSER_AGENT_VERSION = "1.4.3";

function compareVersions(a: string, b: string): number {
  const left = a.split(".").map(part => Number(part));
  const right = b.split(".").map(part => Number(part));
  for (let index = 0; index < Math.max(left.length, right.length); index += 1) {
    const av = Number.isFinite(left[index]) ? left[index] : 0;
    const bv = Number.isFinite(right[index]) ? right[index] : 0;
    if (av !== bv) return av > bv ? 1 : -1;
  }
  return 0;
}

function workerString(value: unknown, maxLength = MAX_NAME_LENGTH): string | null {
  return typeof value === "string" && value.trim().length > 0 && value.trim().length <= maxLength ? value.trim() : null;
}

function workerHash(value: unknown): string | null {
  const hash = workerString(value, 64);
  return hash && /^[a-f0-9]{64}$/i.test(hash) ? hash.toLowerCase() : null;
}

function noStore(res: Response) {
  res.setHeader("Cache-Control", "no-store, private");
}

async function authenticateRequest(req: Request, res: Response) {
  const authorization = req.header("authorization");
  const workerToken = authorization?.startsWith("Bearer ") ? authorization.slice(7).trim() : null;
  const workerKey = workerString(req.header("x-h2ads-worker-key"), 64);
  if (!workerToken || !workerKey) {
    res.status(401).json({ error: "Worker não autorizado." });
    return null;
  }
  const worker = await authenticateH2AdsWorker(workerKey, workerToken);
  if (!worker) {
    res.status(401).json({ error: "Worker não autorizado." });
    return null;
  }
  return worker;
}

async function isCurrentWorkerRevision(req: Request): Promise<boolean> {
  const agentVersion = workerString(req.header("x-h2ads-agent-version"), 32);
  const componentHashes = {
    agentScriptHash: workerHash(req.header("x-h2ads-agent-script-sha256")),
    runnerScriptHash: workerHash(req.header("x-h2ads-runner-script-sha256")),
    sessionScriptHash: workerHash(req.header("x-h2ads-session-script-sha256")),
    sessionIoScriptHash: workerHash(req.header("x-h2ads-session-io-script-sha256")),
  };
  const servedComponentHashes = await getH2AdsServedComponentHashes();
  return isH2AdsWorkerVersionAtLeast(agentVersion, H2ADS_MIN_WORKER_VERSION) &&
    areH2AdsWorkerComponentHashesCurrent(componentHashes, servedComponentHashes);
}

async function requeueStaleWorkerCommands(workerId: number): Promise<void> {
  const db = await getDb();
  if (!db) return;
  const now = Date.now();
  const staleBrowserCutoff = new Date(now - STALE_BROWSER_COMMAND_MS);
  const staleClaimedCloseCutoff = new Date(now - STALE_CLAIMED_CLOSE_MS);

  // Somente abertura pode ser reentregue. Um close antigo nunca deve atingir uma sessão nova.
  await db.update(h2AdsWorkerBrowserCommands)
    .set({ status: "queued", claimedAt: null })
    .where(and(
      eq(h2AdsWorkerBrowserCommands.workerId, workerId),
      eq(h2AdsWorkerBrowserCommands.command, "launch_browser"),
      eq(h2AdsWorkerBrowserCommands.status, "claimed"),
      lt(h2AdsWorkerBrowserCommands.claimedAt, staleBrowserCutoff),
    ));

  // Keep queued close short-lived, but give a claimed close time to finish.
  // Neither case is replayed automatically.
  await db.update(h2AdsWorkerBrowserCommands)
    .set({ status: "cancelled", completedAt: new Date(), errorCategory: "close_timeout" })
    .where(and(
      eq(h2AdsWorkerBrowserCommands.workerId, workerId),
      eq(h2AdsWorkerBrowserCommands.command, "close_browser"),
      eq(h2AdsWorkerBrowserCommands.status, "claimed"),
      lt(h2AdsWorkerBrowserCommands.claimedAt, staleClaimedCloseCutoff),
    ));
  await db.update(h2AdsWorkerBrowserCommands)
    .set({ status: "cancelled", completedAt: new Date() })
    .where(and(
      eq(h2AdsWorkerBrowserCommands.workerId, workerId),
      eq(h2AdsWorkerBrowserCommands.command, "close_browser"),
      eq(h2AdsWorkerBrowserCommands.status, "queued"),
      lt(h2AdsWorkerBrowserCommands.createdAt, staleBrowserCutoff),
    ));

  // Expired preparation must be reconciled with its run state. Never simply
  // requeue a claimed command: a late Windows response could overwrite state.
  await expireH2AdsStalledPreparationsForWorker(workerId);
}

export function registerH2AdsWorkerRoute(app: Express): void {
  // Read-only decoration. Existing Worker authentication and ownership are mandatory.
  app.get("/api/h2ads/worker/customer-card/:instanceId", safeH2AdsWorkerRoute(async (req: Request, res: Response) => {
    noStore(res);
    const worker = await authenticateRequest(req, res);
    if (!worker) return;
    const instanceId = Number(req.params.instanceId);
    if (!Number.isSafeInteger(instanceId) || instanceId < 1) { res.status(400).end(); return; }
    if (isSystemRestoreLocked() || await h2AdsRemoteOwnerForOpenInstance(instanceId) !== worker.id) {
      res.status(403).end(); return;
    }
    const known = typeof req.query?.known === "string" && /^[a-f0-9]{64}$/.test(req.query.known) ? req.query.known : null;
    const data = await getH2AdsCustomerCard(instanceId, known);
    // Recheck after the optional storage request; no information if reassigned/closed.
    if (isSystemRestoreLocked() || await h2AdsRemoteOwnerForOpenInstance(instanceId) !== worker.id) {
      res.status(403).end(); return;
    }
    res.status(200).json(data);
  }));

  // Isolated management traffic. No access to profiles, proxy or browser commands.
  app.get("/api/h2ads/worker/saved-links", safeH2AdsWorkerRoute(async (req: Request, res: Response) => {
    noStore(res);
    const worker = await authenticateRequest(req, res);
    if (!worker) return;
    res.status(200).json((await listSavedLinks()).filter(item => item.enabled));
  }));
  app.post("/api/h2ads/worker/saved-links", safeH2AdsWorkerRoute(async (req: Request, res: Response) => {
    noStore(res);
    const worker = await authenticateRequest(req, res);
    if (!worker) return;
    if (isSystemRestoreLocked()) { res.status(409).json({ error: "Sistema em restauração." }); return; }
    const parsed = savedLinkInput.safeParse(req.body);
    if (!parsed.success) { res.status(400).json({ error: "Nome, grupo ou endereço inválido." }); return; }
    if (!consumeSavedLinkGrant(worker.id, req.header("x-h2ads-links-grant"))) {
      res.status(403).json({ error: "Autorize o cadastro no painel administrativo." }); return;
    }
    try {
      res.status(201).json((await addSavedLink(parsed.data)).filter(item => item.enabled));
    } catch (error) {
      if (error instanceof Error && ["Link já cadastrado.", "Limite de 100 links atingido.", "Catálogo atingiu o limite de armazenamento."].includes(error.message)) {
        res.status(409).json({ error: error.message }); return;
      }
      throw error;
    }
  }));

  // Read-only optional timer policy for the ONE worker that owns this browser.
  // Independent of proxy routes, mobile remote leases and browser commands.
  app.get("/api/h2ads/worker/auto-refresh/:instanceId", safeH2AdsWorkerRoute(async (req: Request, res: Response) => {
    noStore(res);
    const worker = await authenticateRequest(req, res);
    if (!worker) return;
    const instanceId = Number(req.params.instanceId);
    if (!Number.isSafeInteger(instanceId) || instanceId < 1) {
      res.status(400).json({ error: "Instância inválida." }); return;
    }
    const owner = await h2AdsRemoteOwnerForOpenInstance(instanceId);
    if (owner !== worker.id) {
      res.status(403).json({ error: "Instância não pertence a este Worker." }); return;
    }
    const policy = await getH2AdsAutoRefreshPolicy(instanceId);
    res.status(200).json(policy);
  }));

  app.get("/api/h2ads/worker/startup-sites", safeH2AdsWorkerRoute(async (req: Request, res: Response) => {
    noStore(res);
    const worker = await authenticateRequest(req, res);
    if (!worker) return;
    res.status(200).json((await listH2AdsStartupSites()).filter(item => item.enabled).map(item => item.url));
  }));
  app.get("/api/h2ads/worker/proxy/:instanceId/current", safeH2AdsWorkerRoute(async (req: Request, res: Response) => {
    noStore(res);
    const worker = await authenticateRequest(req, res);
    if (!worker) return;
    const instanceId = Number(req.params.instanceId);
    if (!Number.isSafeInteger(instanceId) || instanceId < 1) {
      res.status(400).json({ error: "Instância inválida." });
      return;
    }
    const owner = await h2AdsRemoteOwnerForOpenInstance(instanceId);
    if (owner !== worker.id) {
      res.status(403).json({ error: "Instância não pertence a este Worker." });
      return;
    }
    const route = await getH2AdsProxyForLiveWorker(instanceId);
    if (!route) {
      res.status(404).json({ error: "Proxy não configurado." });
      return;
    }
    if (route.pendingActivation && !await isCurrentWorkerRevision(req)) {
      res.status(426).json({ error: `Atualize o Worker H2 Ads para a versão ${H2ADS_MIN_WORKER_VERSION} e baixe os componentes atuais.` });
      return;
    }
    res.status(200).json({
      proxy: {
        ...route.proxy,
        ...(route.pendingActivation ? {
          activationPoolId: route.pendingActivation.poolId,
        } : {}),
      },
    });
  }));
  app.post("/api/h2ads/worker/proxy/:instanceId/confirm", safeH2AdsWorkerRoute(async (req: Request, res: Response) => {
    noStore(res);
    const worker = await authenticateRequest(req, res);
    if (!worker) return;
    if (!await isCurrentWorkerRevision(req)) {
      res.status(426).json({ error: `Atualize o Worker H2 Ads para a versão ${H2ADS_MIN_WORKER_VERSION} e baixe os componentes atuais.` });
      return;
    }
    const instanceId = Number(req.params.instanceId);
    const poolId = Number(req.body?.activationPoolId);
    const observedIp = workerString(req.body?.observedIp, 64);
    if (!Number.isSafeInteger(instanceId) || instanceId < 1 ||
        !Number.isSafeInteger(poolId) || poolId < 1 || !observedIp) {
      res.status(400).json({ error: "Confirmação de proxy inválida." });
      return;
    }
    const confirmed = await confirmH2AdsProxyActivation({
      instanceId,
      workerId: worker.id,
      poolId,
      observedIp,
    });
    if (!confirmed) {
      res.status(409).json({ error: "A rota pendente não foi confirmada pelo Worker atribuído." });
      return;
    }
    res.status(204).end();
  }));
  app.post("/api/h2ads/worker/proxy/:instanceId/reject", safeH2AdsWorkerRoute(async (req: Request, res: Response) => {
    noStore(res);
    const worker = await authenticateRequest(req, res);
    if (!worker) return;
    if (!await isCurrentWorkerRevision(req)) {
      res.status(426).json({ error: `Atualize o Worker H2 Ads para a versão ${H2ADS_MIN_WORKER_VERSION} e baixe os componentes atuais.` });
      return;
    }
    const instanceId = Number(req.params.instanceId);
    const poolId = Number(req.body?.activationPoolId);
    const errorCategory = workerString(req.body?.errorCategory, 64);
    if (!Number.isSafeInteger(instanceId) || instanceId < 1 ||
        !Number.isSafeInteger(poolId) || poolId < 1 || !isH2AdsProxyRejectionCategory(errorCategory)) {
      res.status(400).json({ error: "Rejeição de candidato H2ADS inválida." });
      return;
    }
    if (await h2AdsRemoteOwnerForOpenInstance(instanceId) !== worker.id) {
      res.status(403).json({ error: "Instância não pertence a este Worker." });
      return;
    }
    const rejected = await rejectH2AdsProxyActivation({ instanceId, workerId: worker.id, poolId, errorCategory });
    if (!rejected) {
      res.status(409).json({ error: "O candidato já não está pendente para esta sessão." });
      return;
    }
    res.status(204).end();
  }));
  app.post("/api/h2ads/worker/proxy/:instanceId/failover", safeH2AdsWorkerRoute(async (req: Request, res: Response) => {
    noStore(res);
    const worker = await authenticateRequest(req, res);
    if (!worker) return;
    if (!await isCurrentWorkerRevision(req)) {
      res.status(426).json({ error: `Atualize o Worker H2 Ads para a versão ${H2ADS_MIN_WORKER_VERSION} e baixe os componentes atuais.` });
      return;
    }
    const instanceId = Number(req.params.instanceId);
    const errorCategory = workerString(req.body?.errorCategory, 64);
    if (!Number.isSafeInteger(instanceId) || instanceId < 1 || !errorCategory || !/^[a-z0-9_]+$/i.test(errorCategory)) {
      res.status(400).json({ error: "Falha de proxy inválida." });
      return;
    }
    if (await h2AdsRemoteOwnerForOpenInstance(instanceId) !== worker.id) {
      res.status(403).json({ error: "Instância não pertence a este Worker." });
      return;
    }
    try {
      const result = await rotateH2AdsInstanceProxy(instanceId);
      res.status(200).json({ ...result, automatic: true, errorCategory });
    } catch {
      res.status(409).json({ error: "Não foi possível reservar a próxima rota autorizada." });
    }
  }));

  app.get("/api/h2ads/worker/extensions/enabled", safeH2AdsWorkerRoute(async (req: Request, res: Response) => {
    noStore(res);
    const worker = await authenticateRequest(req, res);
    if (!worker) return;
    const enabled = (await listH2AdsGlobalExtensions()).filter(item => item.enabled).map(item => ({ id: item.id }));
    res.status(200).json(enabled);
  }));
  app.get("/api/h2ads/worker/windows-extension-sync.mjs", (_req: Request, res: Response) => {
    noStore(res);
    res.download(path.resolve(process.cwd(), "workers", "windows", "h2ads-extension-sync.mjs"), "h2ads-extension-sync.mjs", error => {
      if (error && !res.headersSent) res.status(404).json({ error: "Componente de extensoes indisponivel." });
    });
  });

  app.get("/api/h2ads/worker/windows-agent.ps1", (_req: Request, res: Response) => {
    noStore(res);
    const scriptPath = path.resolve(process.cwd(), "workers", "windows", "H2AdsWorker.ps1");
    res.download(scriptPath, "H2AdsWorker.ps1", (error) => {
      if (error && !res.headersSent) res.status(404).json({ error: "Agente Windows não disponível." });
    });
  });

  app.get("/api/h2ads/worker/windows-browser-runner.mjs", (_req: Request, res: Response) => {
    noStore(res);
    const runnerPath = path.resolve(process.cwd(), "workers", "windows", "browser-runner.mjs");
    res.download(runnerPath, "browser-runner.mjs", (error) => {
      if (error && !res.headersSent) res.status(404).json({ error: "Componente de preparação não disponível." });
    });
  });

  // Optional decorative Windows shell for the actual Chrome instance.
  // Never controls profiles, worker commands, proxy routes or browser sessions.
  app.get("/api/h2ads/worker/windows-phone-window.ps1", async (_req: Request, res: Response) => {
    noStore(res);
    try {
      const source = await readFile(path.resolve(process.cwd(), "workers", "windows", "h2ads-phone-window.ps1"), "utf8");
      const payload = buildH2AdsPhoneVisualPayload(source);
      res.attachment("h2ads-phone-window.ps1").type("application/octet-stream").send(payload);
    } catch {
      if (!res.headersSent) res.status(404).json({ error: "Visual do aparelho indisponivel." });
    }
  });

  app.get("/api/h2ads/worker/windows-browser-session.mjs", (_req: Request, res: Response) => {
    noStore(res);
    const sessionPath = path.resolve(process.cwd(), "workers", "windows", "browser-session.mjs");
    res.download(sessionPath, "browser-session.mjs", (error) => {
      if (error && !res.headersSent) res.status(404).json({ error: "Componente de sessão não disponível." });
    });
  });

  app.get("/api/h2ads/worker/windows-session-json-io.mjs", (_req: Request, res: Response) => {
    noStore(res);
    const componentPath = path.resolve(process.cwd(), "workers", "windows", "session-json-io.mjs");
    res.download(componentPath, "session-json-io.mjs", error => {
      if (error && !res.headersSent) res.status(404).json({ error: "Componente de persistência de sessão não disponível." });
    });
  });


  // Transporte Worker -> servidor: requests autenticadas; quadros somente em RAM.
  // O Worker nunca recebe o token de sessao do ADM e vice-versa.
  app.get("/api/h2ads/worker/windows-mobile-remote.mjs", (_req: Request, res: Response) => {
    noStore(res);
    const remotePath = path.resolve(process.cwd(), "workers", "windows", "mobile-remote.mjs");
    res.download(remotePath, "mobile-remote.mjs", (error) => {
      if (error && !res.headersSent) res.status(404).json({ error: "Complemento mobile nao disponivel." });
    });
  });

  app.post("/api/h2ads/worker/mobile/:instanceId/next", safeH2AdsWorkerRoute(async (req: Request, res: Response) => {
    noStore(res);
    if (!h2AdsMobileRemoteEnabled() || isSystemRestoreLocked()) { res.status(204).end(); return; }
    const worker = await authenticateRequest(req, res);
    if (!worker) return;
    const instanceId = Number(req.params.instanceId);
    if (!Number.isSafeInteger(instanceId) || instanceId < 1) { res.status(400).json({ error: "Instancia invalida." }); return; }
    const owner = await h2AdsRemoteOwnerForOpenInstance(instanceId);
    if (owner !== worker.id) {
      h2AdsMobileBridge.revokeWorker(instanceId, worker.id);
      res.status(204).end();
      return;
    }
    const item = h2AdsMobileBridge.workerNext(instanceId, worker.id);
    if (!item.active) { res.status(204).end(); return; }
    res.status(200).json(item);
  }));

  app.post("/api/h2ads/worker/mobile/:instanceId/tabs", safeH2AdsWorkerRoute(async (req: Request, res: Response) => {
    noStore(res);
    if (!h2AdsMobileRemoteEnabled() || isSystemRestoreLocked()) { res.status(404).end(); return; }
    const worker = await authenticateRequest(req, res);
    if (!worker) return;
    const instanceId = Number(req.params.instanceId);
    const lease = workerString(req.body?.workerLeaseId, 64);
    if (!Number.isSafeInteger(instanceId) || instanceId < 1 || !lease ||
        !Array.isArray(req.body?.tabs) || req.body.tabs.length > 20) {
      res.status(400).json({ error: "Abas invalidas." }); return;
    }
    if (await h2AdsRemoteOwnerForOpenInstance(instanceId) !== worker.id) { res.status(403).end(); return; }
    const accepted = h2AdsMobileBridge.workerTabs(instanceId, worker.id, lease, req.body.tabs);
    res.status(accepted ? 204 : 400).end();
  }));

  app.post("/api/h2ads/worker/mobile/:instanceId/input-result", safeH2AdsWorkerRoute(async (req: Request, res: Response) => {
    noStore(res);
    if (!h2AdsMobileRemoteEnabled() || isSystemRestoreLocked()) { res.status(404).end(); return; }
    const worker = await authenticateRequest(req, res);
    if (!worker) return;
    const instanceId = Number(req.params.instanceId);
    const jobId = req.body?.jobId;
    const lease = workerString(req.body?.workerLeaseId, 64);
    const state = req.body?.state;
    const reason = req.body?.reason ?? null;
    if (!Number.isSafeInteger(instanceId) || instanceId < 1 || !Number.isSafeInteger(jobId) || jobId < 1 || !lease ||
        !["sent", "blocked", "failed"].includes(state) ||
        ![null, "target_unavailable", "target_changed", "chrome_error"].includes(reason)) {
      res.status(400).json({ error: "Resultado remoto invalido." }); return;
    }
    if (await h2AdsRemoteOwnerForOpenInstance(instanceId) !== worker.id) { res.status(403).end(); return; }
    const acknowledged = h2AdsMobileBridge.workerInputResult(instanceId, worker.id, lease, jobId, state, reason);
    res.status(acknowledged ? 204 : 409).end();
  }));

  app.post("/api/h2ads/worker/mobile/:instanceId/frame", safeH2AdsWorkerRoute(async (req: Request, res: Response) => {
    noStore(res);
    if (!h2AdsMobileRemoteEnabled() || isSystemRestoreLocked()) { res.status(404).end(); return; }
    const worker = await authenticateRequest(req, res);
    if (!worker) return;
    const instanceId = Number(req.params.instanceId);
    const lease = workerString(req.body?.workerLeaseId, 64);
    const encoded = typeof req.body?.imageBase64 === "string" ? req.body.imageBase64 : "";
    const targetId = workerString(req.body?.targetId, 128);
    if (!Number.isSafeInteger(instanceId) || instanceId < 1 || !lease ||
        encoded.length < 136 || encoded.length > Math.ceil(MOBILE_REMOTE_MAX_FRAME_BYTES * 4 / 3) + 10 ||
        !/^[A-Za-z0-9+/]+={0,2}$/.test(encoded)) {
      res.status(400).json({ error: "Quadro remoto invalido." }); return;
    }
    const owner = await h2AdsRemoteOwnerForOpenInstance(instanceId);
    if (owner !== worker.id) { res.status(403).end(); return; }
    const accepted = h2AdsMobileBridge.workerFrame(instanceId, worker.id, lease, Buffer.from(encoded, "base64"), Date.now(), targetId ?? undefined);
    res.status(accepted ? 204 : 409).end();
  }));

  app.post("/api/h2ads/worker/claim", safeH2AdsWorkerRoute(async (req: Request, res: Response) => {
    noStore(res);
    const pairingCode = workerString(req.body?.pairingCode, 128);
    const computerName = workerString(req.body?.computerName);
    const agentVersion = workerString(req.body?.agentVersion, 32);
    if (!pairingCode || !computerName || !agentVersion) {
      res.status(400).json({ error: "Dados de pareamento inválidos." });
      return;
    }
    try {
      const claimed = await claimH2AdsWorker({ pairingCode, computerName, agentVersion });
      res.status(201).json(claimed);
    } catch (_error) {
      res.status(401).json({ error: "Código de pareamento inválido ou expirado." });
    }
  }));

  app.post("/api/h2ads/worker/heartbeat", safeH2AdsWorkerRoute(async (req: Request, res: Response) => {
    noStore(res);
    const authorization = req.header("authorization");
    const workerToken = authorization?.startsWith("Bearer ") ? authorization.slice(7).trim() : null;
    const workerKey = workerString(req.header("x-h2ads-worker-key"), 64);
    const computerName = workerString(req.body?.computerName);
    const agentVersion = workerString(req.body?.agentVersion, 32);
    if (!workerToken || !workerKey || !computerName || !agentVersion) {
      res.status(401).json({ error: "Worker não autorizado." });
      return;
    }
    const componentHashes = {
      agentScriptHash: workerHash(req.body?.agentScriptHash),
      runnerScriptHash: workerHash(req.body?.runnerScriptHash),
      sessionScriptHash: workerHash(req.body?.sessionScriptHash),
      sessionIoScriptHash: workerHash(req.body?.sessionIoScriptHash),
    };
    const accepted = await recordH2AdsWorkerHeartbeat({
      workerKey,
      workerToken,
      computerName,
      agentVersion,
      componentHashes,
      diagnostics: req.body?.diagnostics,
    });
    if (!accepted) {
      res.status(401).json({ error: "Worker não autorizado." });
      return;
    }
    res.status(204).end();
  }));

  app.get("/api/h2ads/worker/deletions/next", safeH2AdsWorkerRoute(async (req: Request, res: Response) => {
    noStore(res);
    const worker = await authenticateRequest(req, res);
    if (!worker) return;
    const pending = await getNextH2AdsInstanceDeletion(worker.id);
    if (!pending) { res.status(204).end(); return; }
    res.status(200).json({ instanceId: pending.instanceId, state: pending.state });
  }));

  app.post("/api/h2ads/worker/deletions/:instanceId/local-removed", safeH2AdsWorkerRoute(async (req: Request, res: Response) => {
    noStore(res);
    const worker = await authenticateRequest(req, res);
    if (!worker) return;
    const instanceId = Number(req.params.instanceId);
    if (!Number.isSafeInteger(instanceId) || instanceId < 1) {
      res.status(400).json({ error: "Instância inválida." }); return;
    }
    if (!(await confirmH2AdsLocalRemoval(worker.id, instanceId))) {
      res.status(409).json({ error: "Confirmação de exclusão não pertence a este Worker." }); return;
    }
    try {
      if (await finalizeH2AdsInstancePermanentDeletion(instanceId)) {
        res.status(204).end(); return;
      }
    } catch {
      // Fail closed: keep the deletion fence until storage and SQL are verified.
    }
    res.status(202).json({ pending: true });
  }));

  app.post("/api/h2ads/worker/profiles/:instanceId/snapshot", safeH2AdsWorkerRoute(async (req: Request, res: Response) => {
    noStore(res);
    const worker = await authenticateRequest(req, res);
    if (!worker) return;
    const instanceId = Number(req.params.instanceId);
    const plainBytes = Number(req.header("x-h2ads-snapshot-size"));
    const plainSha256 = workerString(req.header("x-h2ads-snapshot-sha256"), 64);
    if (!Number.isInteger(instanceId) || instanceId < 1 || !Number.isSafeInteger(plainBytes) || plainBytes < 1 || !plainSha256 || !/^[a-f0-9]{64}$/i.test(plainSha256)) {
      res.status(400).json({ error: "Metadados do snapshot H2ADS inválidos." });
      return;
    }
    try {
      const stored = await storeH2AdsProfileSnapshot({ workerId: worker.id, instanceId, body: req, plainBytes, plainSha256 });
      res.status(201).json({ stored: true, bytes: stored.bytes, sha256: stored.sha256 });
    } catch (error) {
      res.status(409).json({ error: error instanceof Error ? error.message : "Não foi possível salvar o snapshot H2ADS." });
    }
  }));

  app.get("/api/h2ads/worker/profiles/:instanceId/snapshot", safeH2AdsWorkerRoute(async (req: Request, res: Response) => {
    noStore(res);
    const worker = await authenticateRequest(req, res);
    if (!worker) return;
    const instanceId = Number(req.params.instanceId);
    if (!Number.isInteger(instanceId) || instanceId < 1) {
      res.status(400).json({ error: "Instância inválida." });
      return;
    }
    try {
      const snapshot = await openH2AdsProfileSnapshot(worker.id, instanceId);
      if (!snapshot) {
        res.status(404).json({ error: "Snapshot H2ADS ainda não disponível." });
        return;
      }
      res.status(200);
      res.setHeader("Content-Type", "application/gzip");
      res.setHeader("Content-Length", String(snapshot.bytes));
      res.setHeader("X-H2ADS-Snapshot-SHA256", snapshot.sha256);
      res.setHeader("X-H2ADS-Profile-Version", String(snapshot.profileVersion));
      snapshot.body.on("error", () => {
        if (!res.headersSent) res.status(500).end(); else res.destroy();
      });
      snapshot.body.pipe(res);
    } catch (error) {
      if (!res.headersSent) res.status(409).json({ error: error instanceof Error ? error.message : "Não foi possível recuperar o snapshot H2ADS." });
    }
  }));

  app.post("/api/h2ads/worker/profiles/:instanceId/restore-result", safeH2AdsWorkerRoute(async (req: Request, res: Response) => {
    noStore(res);
    const worker = await authenticateRequest(req, res);
    if (!worker) return;
    const instanceId = Number(req.params.instanceId);
    const restored = req.body?.state === "restored" ? true : req.body?.state === "failed" ? false : null;
    if (!Number.isInteger(instanceId) || instanceId < 1 || restored === null) {
      res.status(400).json({ error: "Resultado de restauração H2ADS inválido." });
      return;
    }
    try {
      await recordH2AdsProfileRestoreResult({ workerId: worker.id, instanceId, restored });
      res.status(204).end();
    } catch (error) {
      res.status(409).json({ error: error instanceof Error ? error.message : "Não foi possível registrar a restauração H2ADS." });
    }
  }));

  app.post("/api/h2ads/worker/commands/next", safeH2AdsWorkerRoute(async (req: Request, res: Response) => {
    noStore(res);
    const worker = await authenticateRequest(req, res);
    if (!worker) return;
    const revisionCurrent = await isCurrentWorkerRevision(req);
    if (!revisionCurrent) {
      const closeCommand = await claimNextH2AdsWorkerCloseCommand(worker.id);
      if (closeCommand) {
        res.status(200).json({ command: { id: closeCommand.id, instanceId: closeCommand.instanceId, command: closeCommand.command } });
        return;
      }
      res.status(426).json({ error: `Atualize o Worker H2 Ads para a versão ${H2ADS_MIN_WORKER_VERSION} e baixe os componentes atuais.` });
      return;
    }
    try {
      await requeueStaleWorkerCommands(worker.id);
    } catch (_error) {
      // A recuperação é auxiliar; a fila normal continua disponível.
    }
    const command = await claimNextH2AdsWorkerCommand(worker.id);
    if (!command) {
      res.status(204).end();
      return;
    }
    try {
      if (command.command === "close_browser") {
        res.status(200).json({ command: { id: command.id, instanceId: command.instanceId, command: command.command } });
        return;
      }
      const encryptedPayload = await getH2AdsProxyCredential(command.instanceId);
      if (!encryptedPayload) throw new Error("Rota protegida ausente.");
      const proxy = decryptH2AdsProxy(encryptedPayload);
      const instance = await getH2AdsInstance(command.instanceId);
      const instanceName = workerString(instance?.name) ?? `Instância ${command.instanceId}`;
      const preparedObservedIp = command.command === "launch_browser"
        ? await getH2AdsPreparedObservedIp(command.instanceId, worker.id)
        : null;
      if (command.command === "launch_browser" && !preparedObservedIp) throw new Error("Rota precisa ser preparada novamente antes da abertura.");
      res.status(200).json({
        command: { id: command.id, instanceId: command.instanceId, command: command.command },
        proxy: { ...proxy, instanceName, preparedObservedIp },
        mobileRemoteEnabled: command.command === "launch_browser" && h2AdsMobileRemoteEnabled(),
      });
    } catch (_error) {
      if (command.command === "prepare_browser") await completeH2AdsWorkerPreparation({ workerId: worker.id, commandId: command.id, state: "blocked", errorCategory: "route_unavailable" });
      else await completeH2AdsWorkerBrowserCommand({ workerId: worker.id, commandId: command.id, command: "launch_browser", state: "blocked", errorCategory: "route_unavailable" });
      res.status(409).json({ error: "A rota protegida da instância não está disponível." });
    }
  }));

  app.post("/api/h2ads/worker/commands/:commandId/result", safeH2AdsWorkerRoute(async (req: Request, res: Response) => {
    noStore(res);
    const worker = await authenticateRequest(req, res);
    if (!worker) return;
    const commandId = Number(req.params.commandId);
    const command = req.body?.command === "prepare_browser" || req.body?.command === "launch_browser" || req.body?.command === "close_browser" ? req.body.command : null;
    const state = req.body?.state === "proxy_verified" || req.body?.state === "browser_open" || req.body?.state === "closed" || req.body?.state === "blocked" ? req.body.state : null;
    const observedIp = workerString(req.body?.observedIp, 64);
    const errorCategory = workerString(req.body?.errorCategory, 64);
    if (!Number.isInteger(commandId) || commandId < 1 || !command || !state || (state === "proxy_verified" && !observedIp)) {
      res.status(400).json({ error: "Resultado de preparação inválido." });
      return;
    }
    const completed = command === "prepare_browser"
      ? (state === "proxy_verified" || state === "blocked") && await completeH2AdsWorkerPreparation({ workerId: worker.id, commandId, state, observedIp, errorCategory })
      : (state === "browser_open" || state === "closed" || state === "blocked") && await completeH2AdsWorkerBrowserCommand({ workerId: worker.id, commandId, command, state, errorCategory });
    if (!completed) {
      res.status(409).json({ error: "Comando não disponível para este Worker." });
      return;
    }
    res.status(204).end();
  }));

  app.post("/api/h2ads/worker/runs/:instanceId/state", safeH2AdsWorkerRoute(async (req: Request, res: Response) => {
    noStore(res);
    const worker = await authenticateRequest(req, res);
    if (!worker) return;
    const instanceId = Number(req.params.instanceId);
    const state = req.body?.state === "closed" || req.body?.state === "browser_open" ? req.body.state : null;
    const observedIp = workerString(req.body?.observedIp, 64);
    if (!Number.isInteger(instanceId) || instanceId < 1 || !state || (state === "browser_open" && !observedIp)) {
      res.status(400).json({ error: "Estado de execução inválido." });
      return;
    }
    const recoveryValue = req.body?.recoveryBootAt;
    const recoveryBootAt = recoveryValue === undefined ? undefined : new Date(typeof recoveryValue === "string" ? recoveryValue : NaN);
    if (recoveryBootAt && (state !== "closed" || !Number.isFinite(recoveryBootAt.getTime()) || recoveryBootAt.getTime() > Date.now())) {
      res.status(400).json({ error: "Data de recuperação inválida." });
      return;
    }
    const updated = state === "browser_open"
      ? await recordH2AdsRuntimeIp({ workerId: worker.id, instanceId, observedIp: observedIp! })
      : await recordH2AdsBrowserRuntimeState({ workerId: worker.id, instanceId, state: "closed", ...(recoveryBootAt ? { recoveryBootAt } : {}) });
    if (!updated) {
      res.status(409).json({ error: "Execução não disponível para este Worker." });
      return;
    }
    res.status(204).end();
  }));

  app.post("/api/h2ads/worker/runs/:instanceId/telemetry", safeH2AdsWorkerRoute(async (req: Request, res: Response) => {
    noStore(res);
    const worker = await authenticateRequest(req, res);
    if (!worker) return;
    const instanceId = Number(req.params.instanceId);
    const relayStatus = ["unknown", "online", "offline", "suspended"].includes(req.body?.relayStatus) ? req.body.relayStatus : null;
    const chromeStatus = ["unknown", "starting", "open", "closed", "failed"].includes(req.body?.chromeStatus) ? req.body.chromeStatus : null;
    const proxyStatus = ["unknown", "verified", "unverified", "blocked", "suspended"].includes(req.body?.proxyStatus) ? req.body.proxyStatus : null;
    const observedIp = req.body?.observedIp === undefined ? undefined : req.body.observedIp === null ? null : workerString(req.body.observedIp, 64);
    const errorCategory = req.body?.errorCategory === undefined ? undefined : req.body.errorCategory === null ? null : workerString(req.body.errorCategory, 64);
    if (!Number.isSafeInteger(instanceId) || instanceId < 1 || !relayStatus || !chromeStatus || !proxyStatus ||
        (req.body?.observedIp !== undefined && req.body?.observedIp !== null && !observedIp) ||
        (req.body?.errorCategory !== undefined && req.body?.errorCategory !== null && (!errorCategory || !/^[a-z0-9_]+$/i.test(errorCategory)))) {
      res.status(400).json({ error: "Telemetria de execução inválida." });
      return;
    }
    const updated = await recordH2AdsBrowserRuntimeTelemetry({
      workerId: worker.id,
      instanceId,
      relayStatus,
      chromeStatus,
      proxyStatus,
      observedIp,
      errorCategory,
    });
    if (!updated) {
      res.status(409).json({ error: "Execução não disponível para este Worker." });
      return;
    }
    res.status(204).end();
  }));
}
