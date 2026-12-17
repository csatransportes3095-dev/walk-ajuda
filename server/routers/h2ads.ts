import { getH2AdsAutoRefreshPolicy, saveH2AdsAutoRefreshPolicy, H2ADS_AUTO_REFRESH_MIN_SECONDS, H2ADS_AUTO_REFRESH_MAX_SECONDS } from "../h2adsAutoRefreshPolicy";
import { addH2AdsStartupSite, listH2AdsStartupSites, toggleH2AdsStartupSite, removeH2AdsStartupSite } from "../h2adsGlobalStartupSites";
import { addSavedLink, authorizeSavedLinkWorker, editSavedLink, listSavedLinks, removeSavedLink, savedLinkEdit, savedLinkInput } from "../h2adsSavedLinks";
import { TRPCError } from "@trpc/server";
import { addH2AdsGlobalExtension, listH2AdsGlobalExtensions, removeH2AdsGlobalExtension, setH2AdsGlobalExtension } from "../h2adsGlobalExtensions";
import { z } from "zod";
import { eq } from "drizzle-orm";
import { getDb } from "../db";
import { h2AdsInstanceBrowserRuns } from "../../drizzle/schema";
import {
  createH2AdsGroup,
  createH2AdsInstance,
  deleteH2AdsInstance,
  requestH2AdsInstancePermanentDeletion,
  finalizeH2AdsInstancePermanentDeletion,
  deleteH2AdsGroup,
  createH2AdsWorkerPairingCode,
  getH2AdsGroup,
  getH2AdsInstance,
  getH2AdsNetworkProfile,
  getH2AdsProxyCredential,
  listH2AdsDashboard,
  recordH2AdsNetworkValidation,
  requestH2AdsBrowserClose,
  getH2AdsCloseCommandStatus,
  requestH2AdsBrowserLaunch,
  requestH2AdsBrowserPreparation,
  expireH2AdsStalledPreparation,
  revokeH2AdsBrowserWorker,
  saveH2AdsProxyCredential,
  saveH2AdsNetworkProfile,
  updateH2AdsGroup,
  updateH2AdsInstance,
} from "../h2ads";
import { adminProcedure } from "../_core/trpc";
import { assertH2AdsInstanceNotDeleting, getH2AdsInstanceDeletionIds } from "../h2adsDeletionState";
import { decryptH2AdsProxy, encryptH2AdsProxy, H2ADS_PROXY_ROTATION_MINUTES_MAX, H2ADS_PROXY_ROTATION_MINUTES_MIN, isH2AdsProxyEncryptionReady, parseH2AdsProxyInput, proxyCredentialSummary, type H2AdsProxyMode } from "../h2adsProxySecurity";
import { classifyH2AdsRouteFailure, getH2AdsRouteMismatches, validateH2AdsProxyRoute } from "../h2adsProxyValidation";
import { h2AdsOrderLinkRouterPart } from "../h2adsOrderLinkRouter";
import { listH2AdsOrderLinks, setH2AdsOrderLink } from "../h2adsOrderLink";
import { assignH2AdsInstanceWorkerPortable } from "../h2adsProfilePortability";
import { getH2AdsAutoWorkerStatus, rotateH2AdsInstanceProxy } from "../h2adsAutoProvisioning";
import { provisionH2AdsOrderInstance, assignWalk1ToUnassignedH2AdsInstance } from "../h2adsOrderWorkerAssignment";
import { deleteUnusedH2AdsProxyPool, listH2AdsProxyPool } from "../h2adsProxyPool";
import { importVerifiedH2AdsProxyPool } from "../h2adsProxyImportHealth";
import { h2AdsMobileBridge, h2AdsMobileRemoteEnabled } from "../h2adsMobileRemoteBridge";
import { h2AdsRemoteOwnerForOpenInstance } from "../h2adsMobileRemoteOwner";

export const h2AdsGroupStatusSchema = z.enum(["active", "archived"]);
export const h2AdsInstanceStatusSchema = z.enum(["draft", "paused", "archived"]);
export const h2AdsNetworkSetupStatusSchema = z.enum(["not_configured", "metadata_ready", "blocked"]);

const hasProxyConfigurationFormat = (value: string) => /^[a-zA-Z0-9.-]+:\d{1,5}:[^:\s]+:.+$/.test(value.trim());
const optionalMetadata = (max: number) => z.string().trim().max(max).refine(value => !hasProxyConfigurationFormat(value), {
  message: "Não cole configuração de proxy em campos administrativos visíveis; use o campo protegido da rota.",
}).nullable().optional();

export const h2AdsCreateGroupSchema = z.object({
  name: z.string().trim().min(2).max(128),
  description: z.string().trim().max(2_000).nullable().optional(),
  status: h2AdsGroupStatusSchema.optional().default("active"),
  cardColor: z.string().trim().regex(/^#[0-9A-Fa-f]{6}$/).optional().default("#148CFF"),
  sortOrder: z.number().int().min(0).max(100_000).optional().default(0),
}).strict();

export const h2AdsUpdateGroupSchema = z.object({
  id: z.number().int().positive(),
  name: z.string().trim().min(2).max(128).optional(),
  description: z.string().trim().max(2_000).nullable().optional(),
  status: h2AdsGroupStatusSchema.optional(),
  cardColor: z.string().trim().regex(/^#[0-9A-Fa-f]{6}$/).optional(),
  sortOrder: z.number().int().min(0).max(100_000).optional(),
}).strict().refine(({ id: _id, ...changes }) => Object.values(changes).some(value => value !== undefined), {
  message: "Informe ao menos um campo para atualizar o grupo.",
});

export const h2AdsCreateInstanceSchema = z.object({
  groupId: z.number().int().positive(),
  name: z.string().trim().min(2).max(128),
  status: h2AdsInstanceStatusSchema.optional().default("draft"),
  notes: z.string().trim().max(4_000).nullable().optional(),
  sortOrder: z.number().int().min(0).max(100_000).optional().default(0),
}).strict();

export const h2AdsCreateLinkedInstanceSchema = h2AdsCreateInstanceSchema.extend({
  registrationId: z.number().int().positive(),
  subOrderIndex: z.number().int().min(0).default(0),
}).strict();

// Somente o card exige confirmação extra quando já há instância vinculada.
export const h2AdsCreateLinkedInstanceAutoSchema = h2AdsCreateLinkedInstanceSchema.extend({
  allowAdditionalInstance: z.boolean().optional().default(false),
}).strict();

export const h2AdsUpdateInstanceSchema = z.object({
  id: z.number().int().positive(),
  groupId: z.number().int().positive().optional(),
  name: z.string().trim().min(2).max(128).optional(),
  status: h2AdsInstanceStatusSchema.optional(),
  notes: z.string().trim().max(4_000).nullable().optional(),
  sortOrder: z.number().int().min(0).max(100_000).optional(),
}).strict().refine(({ id: _id, ...changes }) => Object.values(changes).some(value => value !== undefined), {
  message: "Informe ao menos um campo para atualizar a instância.",
});

export const h2AdsDeleteGroupSchema = z.object({
  id: z.number().int().positive(),
}).strict();

export const h2AdsDeleteInstanceSchema = z.object({
  id: z.number().int().positive(),
}).strict();

export const h2AdsSaveNetworkProfileSchema = z.object({
  instanceId: z.number().int().positive(),
  providerName: optionalMetadata(128),
  routeLabel: optionalMetadata(128),
  targetCountryCode: z.string().trim().toUpperCase().regex(/^[A-Z]{2}$/).nullable().optional(),
  targetCity: optionalMetadata(128),
  expectedIsp: optionalMetadata(256),
  expectedAsn: optionalMetadata(32),
  setupStatus: h2AdsNetworkSetupStatusSchema,
}).strict().refine(({ instanceId: _instanceId, ...changes }) => Object.values(changes).some(value => value !== undefined), {
  message: "Informe ao menos um metadado de conectividade para salvar.",
}).refine((input) => input.setupStatus !== "metadata_ready" || Boolean(input.providerName && input.routeLabel), {
  message: "Para marcar metadados como prontos, informe fornecedor e rótulo administrativo.",
});

export const h2AdsSaveProxyCredentialSchema = z.object({
  instanceId: z.number().int().positive(),
  proxyConfig: z.string().trim().min(8).max(2_048),
  proxyProtocol: z.enum(["http", "https", "socks5"]).default("http"),
  rotationMinutes: z.number().int().min(H2ADS_PROXY_ROTATION_MINUTES_MIN).max(H2ADS_PROXY_ROTATION_MINUTES_MAX).nullable().optional(),
  proxyMode: z.enum(["fixed", "rotating"]).optional(),
}).strict();

export const h2AdsUpdateProxyRotationSchema = z.object({
  instanceId: z.number().int().positive(),
  rotationMinutes: z.number().int().min(H2ADS_PROXY_ROTATION_MINUTES_MIN).max(H2ADS_PROXY_ROTATION_MINUTES_MAX).nullable(),
  proxyMode: z.enum(["fixed", "rotating"]).optional(),
}).strict();

export const h2AdsValidateProxySchema = z.object({
  instanceId: z.number().int().positive(),
}).strict();

export const h2AdsProxyPoolImportSchema = z.object({
  proxies: z.string().trim().min(1).max(2_000_000),
  proxyProtocol: z.enum(["http", "https", "socks5"]).default("http"),
}).strict();

export const h2AdsCreateWorkerPairingSchema = z.object({
  name: z.string().trim().min(2).max(128),
  capacity: z.number().int().min(1).max(20).default(1),
}).strict();

export const h2AdsAssignWorkerSchema = z.object({
  instanceId: z.number().int().positive(),
  workerId: z.number().int().positive(),
}).strict();

export const h2AdsRevokeWorkerSchema = z.object({
  workerId: z.number().int().positive(),
}).strict();

export const h2AdsPrepareBrowserSchema = z.object({
  instanceId: z.number().int().positive(),
}).strict();

export const h2AdsBrowserManualCommandSchema = z.object({
  instanceId: z.number().int().positive(),
}).strict();

async function requireWritableGroup(groupId: number) {
  const group = await getH2AdsGroup(groupId);
  if (!group) {
    throw new TRPCError({ code: "NOT_FOUND", message: "Grupo H2 Ads não encontrado." });
  }
  if (group.status === "archived") {
    throw new TRPCError({ code: "CONFLICT", message: "Não é possível adicionar ou mover instâncias para um grupo arquivado." });
  }
  return group;
}

async function requireConfigurableInstance(instanceId: number) {
  await assertH2AdsInstanceNotDeleting(instanceId);
  const instance = await getH2AdsInstance(instanceId);
  if (!instance) {
    throw new TRPCError({ code: "NOT_FOUND", message: "Instância H2 Ads não encontrada." });
  }
  if (instance.status === "archived") {
    throw new TRPCError({ code: "CONFLICT", message: "Não é possível configurar uma instância arquivada." });
  }
  await requireWritableGroup(instance.groupId);
  return instance;
}

export const h2AdsRouter = {
  ...h2AdsOrderLinkRouterPart,
  // Expose the durable deletion fence to the administrative view without
  // removing any operational record or changing the cleanup workflow.
  listDashboard: adminProcedure.query(async () => {
    const dashboard = await listH2AdsDashboard();
    const pendingDeletionInstanceIds = await getH2AdsInstanceDeletionIds();
    return { ...dashboard, pendingDeletionInstanceIds };
  }),
  autoRefreshPolicy: adminProcedure
    .input(z.object({ instanceId: z.number().int().positive() }).strict())
    .query(async ({ input }) => {
      await requireConfigurableInstance(input.instanceId);
      return getH2AdsAutoRefreshPolicy(input.instanceId);
    }),
  setAutoRefreshPolicy: adminProcedure
    .input(z.object({
      instanceId: z.number().int().positive(),
      intervalSeconds: z.number().int().refine(v => v === 0 ||
        (v >= H2ADS_AUTO_REFRESH_MIN_SECONDS && v <= H2ADS_AUTO_REFRESH_MAX_SECONDS),
        "Use 0 (desativado) ou de 30 segundos a 24 horas."),
    }).strict())
    .mutation(async ({ input }) => {
      await requireConfigurableInstance(input.instanceId);
      return saveH2AdsAutoRefreshPolicy(input.instanceId, input.intervalSeconds);
    }),
  // Global copy-only catalog, independent of startup tabs and instance controls.
  savedLinks: adminProcedure.query(async () => listSavedLinks()),
  addSavedLink: adminProcedure.input(savedLinkInput).mutation(async ({ input }) => addSavedLink(input)),
  editSavedLink: adminProcedure.input(savedLinkEdit).mutation(async ({ input }) => editSavedLink(input)),
  removeSavedLink: adminProcedure.input(z.object({ id: z.string().uuid() }).strict()).mutation(async ({ input }) => removeSavedLink(input.id)),
  authorizeSavedLinkWorker: adminProcedure.input(z.object({ workerId: z.number().int().positive() }).strict()).mutation(async ({ input }) => authorizeSavedLinkWorker(input.workerId)),
  startupSites: adminProcedure.query(async () => listH2AdsStartupSites()),
  addStartupSite: adminProcedure.input(z.object({ url: z.string().max(500), name: z.string().trim().min(1).max(90) }).strict()).mutation(async ({ input }) => addH2AdsStartupSite(input.url, input.name)),
  toggleStartupSite: adminProcedure.input(z.object({ id: z.string().uuid(), enabled: z.boolean() }).strict()).mutation(async ({ input }) => toggleH2AdsStartupSite(input.id, input.enabled)),
  removeStartupSite: adminProcedure.input(z.object({ id: z.string().uuid() }).strict()).mutation(async ({ input }) => removeH2AdsStartupSite(input.id)),
  globalExtensions: adminProcedure.query(async () => listH2AdsGlobalExtensions()),
  addGlobalExtension: adminProcedure.input(z.object({ url: z.string().max(500), name: z.string().trim().min(1).max(90) }).strict()).mutation(async ({ input }) => addH2AdsGlobalExtension(input.url, input.name)),
  toggleGlobalExtension: adminProcedure.input(z.object({ id: z.string().regex(/^[a-p]{32}$/), enabled: z.boolean() }).strict()).mutation(async ({ input }) => setH2AdsGlobalExtension(input.id, input.enabled)),
  removeGlobalExtension: adminProcedure.input(z.object({ id: z.string().regex(/^[a-p]{32}$/) }).strict()).mutation(async ({ input }) => removeH2AdsGlobalExtension(input.id)),

  proxySecurityStatus: adminProcedure.query(() => ({ encryptionReady: isH2AdsProxyEncryptionReady() })),
  // Fase 2: visualizacao remota da pagina, disponivel apenas quando o piloto
  // for explicitamente ativado. Sempre requer JWT administrativo vigente.
  mobileRemoteStatus: adminProcedure.query(() => ({ enabled: h2AdsMobileRemoteEnabled() })),
  mobileRemoteStart: adminProcedure.input(z.object({ instanceId: z.number().int().positive() }).strict()).mutation(async ({ input, ctx }) => {
    ctx.res.setHeader("Cache-Control", "private, no-store");
    if (!h2AdsMobileRemoteEnabled()) throw new TRPCError({ code: "PRECONDITION_FAILED", message: "Piloto de visualizacao remota ainda nao ativado." });
    const workerId = await h2AdsRemoteOwnerForOpenInstance(input.instanceId);
    if (!workerId) throw new TRPCError({ code: "CONFLICT", message: "Instancia nao esta aberta em um Worker online." });
    try {
      return h2AdsMobileBridge.start(input.instanceId, workerId);
    } catch (error) {
      throw new TRPCError({ code: "CONFLICT", message: error instanceof Error && error.message === "instance_already_controlled" ? "Instancia ja esta sob controle remoto." : "Limite de sessoes remotas atingido." });
    }
  }),
  mobileRemoteFrame: adminProcedure.input(z.object({
    instanceId: z.number().int().positive(),
    sessionToken: z.string().min(32).max(64),
  }).strict()).mutation(async ({ input, ctx }) => {
    ctx.res.setHeader("Cache-Control", "private, no-store");
    if (!h2AdsMobileRemoteEnabled()) return { active: false as const, image: null, at: null };
    const active = h2AdsMobileBridge.heartbeat(input.instanceId, input.sessionToken);
    if (!active) return { active: false as const, image: null, at: null };
    const frame = h2AdsMobileBridge.readFrame(input.instanceId, input.sessionToken);
    return { active: true as const, image: frame ? `data:image/jpeg;base64,${frame.jpeg.toString("base64")}` : null, at: frame?.at ?? null, lastInput: h2AdsMobileBridge.lastInputStatus(input.instanceId, input.sessionToken), tabStatus: h2AdsMobileBridge.tabStatus(input.instanceId, input.sessionToken) };
  }),
  mobileRemoteSelectTab: adminProcedure.input(z.object({
    instanceId: z.number().int().positive(), sessionToken: z.string().min(32).max(64),
    targetId: z.string().min(1).max(128),
  }).strict()).mutation(({ input }) => {
    if (!h2AdsMobileRemoteEnabled() || !h2AdsMobileBridge.selectTab(input.instanceId, input.sessionToken, input.targetId)) {
      throw new TRPCError({ code: "CONFLICT", message: "Aba nao disponivel nesta sessao." });
    }
    return { selected: true };
  }),
  mobileRemoteInput: adminProcedure.input(z.object({
    instanceId: z.number().int().positive(),
    sessionToken: z.string().min(32).max(64),
    command: z.discriminatedUnion("kind", [
      z.object({ kind: z.literal("tap"), x: z.number().min(0).max(1), y: z.number().min(0).max(1) }).strict(),
      z.object({ kind: z.literal("scroll"), deltaY: z.number().min(-800).max(800), x: z.number().min(0).max(1).optional(), y: z.number().min(0).max(1).optional() }).strict(),
      z.object({ kind: z.literal("text"), text: z.string().min(1).max(180) }).strict(),
      z.object({ kind: z.literal("key"), key: z.enum(["Enter", "Backspace", "Tab", "Escape"]) }).strict(),
    ]),
  }).strict()).mutation(async ({ input }) => {
    if (!h2AdsMobileRemoteEnabled() || !h2AdsMobileBridge.input(input.instanceId, input.sessionToken, input.command)) {
      throw new TRPCError({ code: "CONFLICT", message: "Sessao indisponivel, expirada ou ocupada." });
    }
    return { queued: true };
  }),
  mobileRemoteStop: adminProcedure.input(z.object({
    instanceId: z.number().int().positive(),
    sessionToken: z.string().min(32).max(64),
  }).strict()).mutation(async ({ input }) => ({
    stopped: h2AdsMobileBridge.stop(input.instanceId, input.sessionToken),
  })),

  proxyPool: adminProcedure.query(async () => ({
    ...(await listH2AdsProxyPool()),
    autoWorker: await getH2AdsAutoWorkerStatus(),
  })),
  deleteUnusedProxyPool: adminProcedure.mutation(async () => {
    try {
      const result = await deleteUnusedH2AdsProxyPool();
      return { success: true, ...result };
    } catch (error) {
      // Never return decrypted credentials, even on failure.
      console.error("[H2ADS proxy cleanup] Erro ao excluir proxies sem uso:", error instanceof Error ? error.name : "unknown");
      throw new TRPCError({ code: "PRECONDITION_FAILED", message: "Não foi possível conferir com segurança quais proxies estão livres. Nenhuma proxy deve ser excluída. Verifique o serviço e tente novamente." });
    }
  }),
  importProxyPool: adminProcedure.input(h2AdsProxyPoolImportSchema).mutation(async ({ input }) => {
    if (!isH2AdsProxyEncryptionReady()) {
      throw new TRPCError({ code: "PRECONDITION_FAILED", message: "A chave segura de proxy não está disponível no ambiente." });
    }
    try {
      return { success: true, ...(await importVerifiedH2AdsProxyPool(input)) };
    } catch (error) {
      const message = error instanceof Error ? error.message : "Não foi possível adicionar proxies à fila.";
      throw new TRPCError({ code: "BAD_REQUEST", message });
    }
  }),

  createWorkerPairing: adminProcedure.input(h2AdsCreateWorkerPairingSchema).mutation(async ({ input }) => {
    const pairing = await createH2AdsWorkerPairingCode(input);
    return { success: true, pairingCode: pairing.pairingCode, expiresAt: pairing.expiresAt };
  }),

  revokeWorker: adminProcedure.input(h2AdsRevokeWorkerSchema).mutation(async ({ input }) => {
    const revoked = await revokeH2AdsBrowserWorker(input.workerId);
    if (!revoked) throw new TRPCError({ code: "NOT_FOUND", message: "Worker H2 Ads não encontrado ou já revogado." });
    return { success: true };
  }),

  assignWorker: adminProcedure.input(h2AdsAssignWorkerSchema).mutation(async ({ input }) => {
    await requireConfigurableInstance(input.instanceId);
    try {
      await assignH2AdsInstanceWorkerPortable(input.instanceId, input.workerId);
    } catch (error) {
      const message = error instanceof Error ? error.message : "Não foi possível atribuir o Worker à instância.";
      throw new TRPCError({ code: "CONFLICT", message });
    }
    return { success: true };
  }),

  assignWalk1Unassigned: adminProcedure.input(h2AdsPrepareBrowserSchema).mutation(async ({input})=>{
    await requireConfigurableInstance(input.instanceId);
    try {return {success:true,...(await assignWalk1ToUnassignedH2AdsInstance(input.instanceId))};}
    catch(error){throw new TRPCError({code:"CONFLICT",message:error instanceof Error?error.message:"Não foi possível atribuir WALK1."});}
  }),

  prepareBrowser: adminProcedure.input(h2AdsPrepareBrowserSchema).mutation(async ({ input }) => {
    await requireConfigurableInstance(input.instanceId);
    try {
      return { success: true, ...(await requestH2AdsBrowserPreparation(input.instanceId)) };
    } catch (error) {
      const message = error instanceof Error ? error.message : "Não foi possível preparar o browser desta instância.";
      throw new TRPCError({ code: "CONFLICT", message });
    }
  }),

  recoverStalledPreparation: adminProcedure.input(h2AdsPrepareBrowserSchema).mutation(async ({ input }) => {
    await requireConfigurableInstance(input.instanceId);
    try {
      const recovered = await expireH2AdsStalledPreparation(input.instanceId);
      if (!recovered) {
        // Um poll autenticado pode ter acabado de reconciliar o comando expirado.
        const db = await getDb();
        if (!db) throw new Error("Banco H2ADS indisponível.");
        const [run] = await db.select({
          state: h2AdsInstanceBrowserRuns.state,
          lastErrorCategory: h2AdsInstanceBrowserRuns.lastErrorCategory,
        }).from(h2AdsInstanceBrowserRuns)
          .where(eq(h2AdsInstanceBrowserRuns.instanceId, input.instanceId)).limit(1);
        if (run?.state !== "blocked" || run.lastErrorCategory !== "preparation_timeout") {
          throw new Error("A preparação ainda está ativa ou a sessão mudou. Nenhum comando foi alterado.");
        }
      }
      // Reutiliza o Worker e o proxy aprovados. Nenhuma nova instância/proxy.
      const command = await requestH2AdsBrowserPreparation(input.instanceId);
      return { success: true, recovered: true, ...command };
    } catch (error) {
      throw new TRPCError({
        code: "CONFLICT",
        message: error instanceof Error ? error.message : "Não foi possível recuperar a preparação H2ADS.",
      });
    }
  }),

  launchBrowser: adminProcedure.input(h2AdsBrowserManualCommandSchema).mutation(async ({ input }) => {
    await requireConfigurableInstance(input.instanceId);
    try {
      return { success: true, ...(await requestH2AdsBrowserLaunch(input.instanceId)) };
    } catch (error) {
      const message = error instanceof Error ? error.message : "Não foi possível solicitar a abertura manual do browser.";
      throw new TRPCError({ code: "CONFLICT", message });
    }
  }),

  closeBrowser: adminProcedure.input(h2AdsBrowserManualCommandSchema).mutation(async ({ input }) => {
    await requireConfigurableInstance(input.instanceId);
    try {
      return { success: true, ...(await requestH2AdsBrowserClose(input.instanceId)) };
    } catch (error) {
      const message = error instanceof Error ? error.message : "Não foi possível solicitar o encerramento manual do browser.";
      throw new TRPCError({ code: "CONFLICT", message });
    }
  }),

  closeCommandStatus: adminProcedure.input(z.object({
    instanceId: z.number().int().positive(),
    commandId: z.number().int().positive(),
  }).strict()).query(async ({ input }) => {
    return await getH2AdsCloseCommandStatus(input.instanceId, input.commandId);
  }),

  createGroup: adminProcedure.input(h2AdsCreateGroupSchema).mutation(async ({ input }) => {
    const id = await createH2AdsGroup(input);
    return { success: true, id };
  }),

  updateGroup: adminProcedure.input(h2AdsUpdateGroupSchema).mutation(async ({ input }) => {
    const { id, ...changes } = input;
    const updated = await updateH2AdsGroup(id, changes);
    if (!updated) throw new TRPCError({ code: "NOT_FOUND", message: "Grupo H2 Ads não encontrado." });
    return { success: true };
  }),

  deleteGroup: adminProcedure.input(h2AdsDeleteGroupSchema).mutation(async ({ input }) => {
    try {
      const deleted = await deleteH2AdsGroup(input.id);
      if (!deleted) throw new TRPCError({ code: "NOT_FOUND", message: "Grupo H2 Ads não encontrado." });
      return { success: true };
    } catch (error) {
      if (error instanceof TRPCError) throw error;
      const message = error instanceof Error ? error.message : "Não foi possível excluir o grupo.";
      throw new TRPCError({ code: "CONFLICT", message });
    }
  }),

  createInstance: adminProcedure.input(h2AdsCreateInstanceSchema).mutation(async ({ input }) => {
    await requireWritableGroup(input.groupId);
    const id = await createH2AdsInstance(input);
    return { success: true, id };
  }),

  createInstanceLinkedOrder: adminProcedure.input(h2AdsCreateLinkedInstanceSchema).mutation(async ({ input }) => {
    const { registrationId, subOrderIndex, ...instanceInput } = input;
    await requireWritableGroup(instanceInput.groupId);
    const id = await createH2AdsInstance(instanceInput);
    try {
      await setH2AdsOrderLink(id, registrationId, subOrderIndex);
      return { success: true, id };
    } catch (error) {
      try { await deleteH2AdsInstance(id); } catch { }
      const message = error instanceof Error ? error.message : "Não foi possível criar a instância já vinculada ao pedido.";
      throw new TRPCError({ code: message.includes("outra instância") ? "CONFLICT" : "BAD_REQUEST", message });
    }
  }),

  createInstanceLinkedOrderAuto: adminProcedure.input(h2AdsCreateLinkedInstanceAutoSchema).mutation(async ({ input }) => {
    const { registrationId, subOrderIndex, allowAdditionalInstance, ...instanceInput } = input;
    await requireWritableGroup(instanceInput.groupId);
    if (!allowAdditionalInstance && (await listH2AdsOrderLinks()).some(link =>
      link.registrationId === registrationId && link.subOrderIndex === subOrderIndex
    )) throw new TRPCError({
      code: "CONFLICT",
      message: "Este pedido já possui uma instância H2ADS. Use a existente ou confirme a criação adicional.",
    });
    const id = await createH2AdsInstance(instanceInput);
    try {
      await setH2AdsOrderLink(id, registrationId, subOrderIndex);
    } catch (error) {
      try { await deleteH2AdsInstance(id); } catch { }
      const message = error instanceof Error ? error.message : "Não foi possível criar a instância já vinculada ao pedido.";
      throw new TRPCError({ code: message.includes("outra instância") ? "CONFLICT" : "BAD_REQUEST", message });
    }

    try {
      const provision = await provisionH2AdsOrderInstance(id);
      return { success: true, id, provision };
    } catch (error) {
      const message = error instanceof Error ? error.message : "Instância criada, mas a preparação automática não foi concluída.";
      return {
        success: true,
        id,
        provision: {
          status: "worker_unavailable" as const,
          instanceId: id,
          message,
        },
      };
    }
  }),

  rotateProxyAuto: adminProcedure.input(h2AdsValidateProxySchema).mutation(async ({ input }) => {
    await requireConfigurableInstance(input.instanceId);
    try {
      return { success: true, ...(await rotateH2AdsInstanceProxy(input.instanceId)) };
    } catch (error) {
      const message = error instanceof Error ? error.message : "Não foi possível trocar o proxy desta instância.";
      throw new TRPCError({ code: "CONFLICT", message });
    }
  }),

  updateInstance: adminProcedure.input(h2AdsUpdateInstanceSchema).mutation(async ({ input }) => {
    const { id, groupId, ...changes } = input;
    if (groupId !== undefined) await requireWritableGroup(groupId);
    const updated = await updateH2AdsInstance(id, { ...changes, ...(groupId === undefined ? {} : { groupId }) });
    if (!updated) throw new TRPCError({ code: "NOT_FOUND", message: "Instância H2 Ads não encontrada." });
    return { success: true };
  }),

  deleteInstance: adminProcedure.input(h2AdsDeleteInstanceSchema).mutation(async ({ input }) => {
    try {
      const state = await requestH2AdsInstancePermanentDeletion(input.id);
      if (state === "not_found") throw new TRPCError({ code: "NOT_FOUND", message: "Instância H2 Ads não encontrada." });
      if (state === "ready_remote") {
        const complete = await finalizeH2AdsInstancePermanentDeletion(input.id);
        return { success: complete, pending: !complete };
      }
      return { success: false, pending: true };
    } catch (error) {
      if (error instanceof TRPCError) throw error;
      const message = error instanceof Error ? error.message : "Não foi possível excluir a instância.";
      throw new TRPCError({ code: "CONFLICT", message });
    }
  }),

  saveNetworkProfile: adminProcedure.input(h2AdsSaveNetworkProfileSchema).mutation(async ({ input }) => {
    const { instanceId, ...profile } = input;
    await requireConfigurableInstance(instanceId);
    await saveH2AdsNetworkProfile(instanceId, profile);
    return { success: true };
  }),

  saveProxyCredential: adminProcedure.input(h2AdsSaveProxyCredentialSchema).mutation(async ({ input }) => {
    await requireConfigurableInstance(input.instanceId);
    try {
      const proxyMode: H2AdsProxyMode = input.proxyMode ?? "fixed";
      const encryptedPayload = encryptH2AdsProxy(
        parseH2AdsProxyInput(input.proxyConfig, input.proxyProtocol),
        input.rotationMinutes ?? null,
        proxyMode,
      );
      await saveH2AdsProxyCredential(input.instanceId, encryptedPayload);
    } catch (error) {
      const message = error instanceof Error ? error.message : "Não foi possível proteger a configuração de proxy.";
      throw new TRPCError({ code: "BAD_REQUEST", message });
    }
    return { success: true, summary: proxyCredentialSummary(), rotationMinutes: input.rotationMinutes ?? null, proxyMode: input.proxyMode ?? "fixed" };
  }),

updateProxyRotation: adminProcedure.input(h2AdsUpdateProxyRotationSchema).mutation(async ({ input }) => {
  await requireConfigurableInstance(input.instanceId);
  const encryptedPayload = await getH2AdsProxyCredential(input.instanceId);
  if (!encryptedPayload) throw new TRPCError({ code: "NOT_FOUND", message: "Nenhuma credencial protegida foi configurada para esta instância." });
  try {
    const protectedProxy = decryptH2AdsProxy(encryptedPayload);
    const proxyMode = input.proxyMode ?? protectedProxy.proxyMode;
    await saveH2AdsProxyCredential(input.instanceId, encryptH2AdsProxy(protectedProxy, input.rotationMinutes, proxyMode));
    return { success: true, rotationMinutes: input.rotationMinutes, proxyMode };
  } catch (error) {
    const message = error instanceof Error ? error.message : "Não foi possível atualizar a política do proxy.";
    throw new TRPCError({ code: "BAD_REQUEST", message });
  }
}),

validateProxy: adminProcedure.input(h2AdsValidateProxySchema).mutation(async ({ input }) => {

    await requireConfigurableInstance(input.instanceId);
    const encryptedPayload = await getH2AdsProxyCredential(input.instanceId);
    if (!encryptedPayload) throw new TRPCError({ code: "NOT_FOUND", message: "Nenhuma credencial protegida foi configurada para esta instância." });
    const profile = await getH2AdsNetworkProfile(input.instanceId);
    try {
      const observed = await validateH2AdsProxyRoute(decryptH2AdsProxy(encryptedPayload));
      const mismatches = getH2AdsRouteMismatches(observed, {
        expectedIsp: profile?.expectedIsp ?? null,
        expectedAsn: profile?.expectedAsn ?? null,
      });
      const blocked = mismatches.length > 0;
      await recordH2AdsNetworkValidation(input.instanceId, {
        healthStatus: blocked ? "blocked" : "healthy",
        observedIp: observed.ip,
        observedCountryCode: observed.countryCode,
        observedCity: observed.city,
        observedIsp: observed.isp,
        observedAsn: observed.asn,
        latencyMs: observed.latencyMs,
        lastCheckMessage: blocked ? `Divergência em ${mismatches.join(", ")}.` : "Validação concluída.",
      });
      if (blocked) throw new TRPCError({ code: "CONFLICT", message: "A rota diverge dos metadados esperados; a instância foi bloqueada." });
      return { success: true, observed };
    } catch (error) {
      if (error instanceof TRPCError) throw error;
      const failure = classifyH2AdsRouteFailure(error);
      if (failure.code === "verifier_unavailable") {
        const previousFailure = profile?.healthStatus === "blocked" || profile?.healthStatus === "failed"
          ? profile.healthStatus
          : null;
        await saveH2AdsNetworkProfile(input.instanceId, {
          healthStatus: previousFailure ?? "degraded",
          setupStatus: previousFailure ? "blocked" : "metadata_ready",
          lastCheckedAt: new Date(),
          lastCheckMessage: failure.message,
        });
        throw new TRPCError({ code: "SERVICE_UNAVAILABLE", message: failure.message });
      }
      await recordH2AdsNetworkValidation(input.instanceId, {
        healthStatus: "failed",
        observedIp: null,
        observedCountryCode: null,
        observedCity: null,
        observedIsp: null,
        observedAsn: null,
        latencyMs: null,
        lastCheckMessage: failure.message,
      });
      throw new TRPCError({ code: "CONFLICT", message: `${failure.message} A instância foi bloqueada.` });
    }
  }),
};
