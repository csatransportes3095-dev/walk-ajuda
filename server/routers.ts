import { ensureCommissionBatchSchema, releaseCommissionBatch, confirmCommissionBatchPayment, withCommissionWriteLock, assertCommissionNotInBatch, undoCommissionBatchRelease, confirmLegacyCommissionPayment, undoLegacyCommissionRelease, attachCommissionPixRequestMarks, markCommissionPixRequested, authorizeCommissionException, ensureCommissionExceptionSchema, attachCommissionExceptionMetadata, logCommissionReadFailure } from "./referralCommissionBatch";
import { videoSharePreviewRouter } from "./videoSharePreview";
import { validateShareImageUpload } from "./shareImageUpload";
import { getH2BrowserIdentity, publishH2BrowserIcon, restoreH2BrowserIcon } from "./h2BrowserIdentity";
import { H2_BROWSER_ICON_KINDS } from "../shared/h2BrowserIdentity";
import { reserveValidraRecovery,loadOwnedValidraRecovery,completeValidraRecovery,type ValidraRecoverySnapshot,type ValidraPricing } from "./validraPaymentRecovery";
import { getStatusVisibilityRule, listStatusVisibilityRules, saveStatusVisibilityRule, getOrderStatusVisibilityForClient } from "./orderStatusVisibility";
import { siteSecurityRouter } from "./siteSecurityRouter";
import { jacareDemoRouter } from "./routers/jacareDemo";
import { vinRegistryRouter } from "./routers/vinRegistry";
import { vehicleUsageRouter } from "./routers/vehicleUsage";
import { cpfVaultRouter } from "./routers/cpfVault";
import { getCpfVaultOrderMetadata } from "./cpfVault";
import { vehicleVaultRouter } from "./routers/vehicleVault";
import { sql } from "drizzle-orm";
import { hasRegisteredCpf } from "../shared/broadcastCpfFilter";
import { cnhCodeSchema, clientCnhCode, globalOrderGroupSchema, resolveOrderGroupLink, loginOptionalFields, cleanLoginText } from '../shared/orderLoginPresentation';
import { readOrderLoginDefaults, saveOrderGroupDefault, canReadOrderLoginExtras } from './orderLoginDefaults';
import { changeOrderReserve, listOrderReserves, readOrderReserveHistory, customerReserveSummary, getOrderReserveNotice } from './orderReserve';
import { reserveChangeSchema, reserveStates } from '../shared/orderReserve';
import { isAdminJwtValid } from './_core/trpc';
import {
  listZohoUsers,
  listAllZohoUsersGrouped,
  createZohoUser,
  createZohoUserInConfig,
  listZohoUsersForConfig,
  deleteZohoUser,
  resetZohoPassword,
  toggleZohoUser,
  listMailAccounts,
  listInboxMessages,
  getMessageContent,
  markMessageRead,
  listFolders,
} from "./zoho";
import { resolveZohoProvisioningDomain } from "./zohoProvisioning";
import fs from "fs";
import path from "path";
import { randomUUID } from "crypto";
import { COOKIE_NAME } from "@shared/const";
import { getSessionCookieOptions } from "./_core/cookies";
import { systemRouter } from "./_core/systemRouter";
import { resellersRouter } from "./routers/resellers";
import { scheduleRouter } from "./routers/schedule";
import { spreadsheetRouter } from "./routers/spreadsheet";
import { loanRouter } from "./routers/loans";
import { apkRouter } from "./routers/apk";
import { customerPasswordRouter } from "./routers/customerPassword";
import { customerUpdateRouter } from "./routers/customerUpdate";
import { syncUnifiedCustomerRegistry } from "./customerIdentity";
import { getRegistrationReviewMode, setRegistrationReviewMode, registerNewCustomerForReview, listRegistrationReviews, approveRegistration } from "./customerRegistrationReview";
import { adjustCustomerH2Score, getCustomerH2ScoreSummary, getH2ScoreCustomerDirectory, setCustomerCommercialProfileMode } from "./loans/h2Score";
import { CUSTOMER_ROUTES, ensureCustomerIdentityInfrastructure, findMainCustomerByIdentity, getRouteAccess, getRouteReleaseMode, listRouteReleaseModes, normalizeCustomerCpf, normalizeCustomerEmail, normalizeCustomerPhone, requestCustomerRouteAccess, setCustomerRoutePermissions, setRouteReleaseMode } from "./customerAccess";
import { adCampaignsRouter } from "./routers/adCampaigns";
import { globalPromotionRouter } from "./routers/globalPromotion";
import { hasActiveProductPromotion, isPromotionWithoutCommission, REFERRAL_PROMOTION_LABEL } from "../shared/referralPromotionPolicy";
import { parseGlobalPromotionConfig, globalPromotionOverridesIndividual, calculateGlobalPromotionPrice, globalPromotionPrice } from "../shared/globalPromotion";
import { isAllowedStorefrontBackgroundImageUrl } from "../shared/storefrontCardBackground";
import { optionPriceModelsRouter, checkOptionPriceModelCheckoutAccess, cloneOptionPriceModelsComplete } from "./routers/optionPriceModels";
import { vipMembershipsRouter, getVipMembershipSnapshotMap, isVipMemberByPhone } from "./routers/vipMemberships";
import { vipInstallmentsRouter } from "./routers/vipInstallments";
import { bindVipInstallmentCheckoutOrder } from "./vipInstallmentContracts";
import { publicProcedure, router, adminProcedure } from "./_core/trpc";
import { TRPCError } from "@trpc/server";
import { isValidCPF, normalizeCpf } from "@shared/cpf";
import { z } from "zod";
import { chatRouter } from "./routers/chat";
import { chatUsersRouter } from "./routers/chat-users";
import { onlineSupportRouter } from "./routers/online-support";
import { chatFlowRouter } from "./routers/chat-flow";
import { consultasRouter } from "./routers/consultas";
import { whatsappTemplatesRouter } from "./routers/whatsappTemplates";
import { h2AutoAdminRouter } from "./h2-auto-remote";
import { confirmGroupMonitorCorrection } from "./h2-auto-group-monitor";
import { preRegistrationsRouter } from "./routers/preRegistrations";
import { preCadastroQuestionsRouter } from "./routers/preCadastroQuestions";
import { cartoesRouter } from "./routers/cartoes";
import { mercadoRouter } from "./routers/mercado";
import { privateTransportRouter } from "./routers/privateTransport";
import { transportesRouter } from "./routers/transportes";
import { locadoraRouter } from "./routers/locadora";
import { h2AssistantRouter } from "./routers/h2Assistant";
import { h2AdsRouter } from "./routers/h2ads";
import { h2AndroidRouter } from "./routers/h2Android";
import { adminAuthenticatorRouter } from "./routers/adminAuthenticator";
import { h2bicoRouter } from "./routers/h2bico";
import { photoConfirmationRouter } from "./routers/photoConfirmation";
import { orderConfirmationRouter } from "./routers/orderConfirmation";
import { deliveredOrderGuideRouter, canReleaseOrderLoginAfterGuide } from "./routers/deliveredOrderGuide";
import { orderPhotoAttemptsRouter } from "./routers/orderPhotoAttempts";
import { h2bicoReviewRouter } from "./h2bicoReview";
import { h2bicoIntelligenceRouter } from "./h2bicoReviewIntelligence";
import { createSqlOrderPersistenceStore, isPersistedPublicOrder, notifyOnlyAfterPersistence, persistPublicOrder } from "./orderPersistence";
import { colombiaBotDiagnosticsRouter } from "./routers/colombiaBotDiagnostics";
import { claimColombiaBotSubmission, confirmColombiaBotSubmission, flagColombiaBotSubmissionForReview } from "./colombiaBotReliability";
import { ensureAutomaticScheduleForOrder, regenerateAutomaticScheduleForOrder } from "./autoSchedule";
import { resolveLegacyCommissionValue, type CommissionCandidate } from "./commissionResolver";
import { resolveReferralCommissionState } from "../shared/referralCommissionPolicy";
import { backupRouter } from "./routers/backup";
import { MAINTENANCE_ROUTE_OPTIONS, parseMaintenanceManifest } from "../shared/maintenanceManifest";
import { getConfiguredGlobalProgressKeys, sanitizeGlobalProgressKeys } from "../shared/orderProgressSequence";
import { isRecoveredCustomerName } from "../shared/customerProfile";
import { getCustomerProfileUpdatePolicy, getCustomerProfileUpdateState, getCustomerProfileUpdateStatesBatch, hasCustomerProfilePhotoSubmission, markCustomerProfilePhotoSubmitted, markCustomerProfileUpdateCompleted, saveCustomerProfileUpdatePolicy } from "./customerProfileUpdatePolicy";
import { isLoanEditPasswordValid } from "./loanEditAuthorization";
import bcrypt from "bcryptjs";
import nodemailer from "nodemailer";
import { sendMailDirect } from "./_core/sendMailDirect";
import { emailStatusCliente, emailStatusAdmin, emailNovoPedidoAdmin, emailPedidoRecebidoCliente, emailCadastroFinalizadoAdmin, emailInicioCadastroAdmin, emailIndicacaoSucesso, emailComprovantePix, nl2br } from "./emailTemplates";
import { parse as parseCookieHeader } from "cookie";
import jwt from "jsonwebtoken";

function stripLegacyOrderPinTemplate(text: string | null | undefined): string | null {
  if (!text) return text ?? null;
  return text
    .split(/\r?\n/)
    .filter(line => !line.includes('{senha}') && !/senha de acesso/i.test(line) && !/senha de 4 d[ií]gitos/i.test(line))
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

const GLOBAL_ORDER_VIDEOS_SETTING = 'order_tracking_global_videos_v1';

type GlobalOrderVideo = {
  id: string;
  title: string;
  description: string;
  url: string;
  active: boolean;
  statusScopes: string[];
  sortOrder: number;
  createdAt: string;
  updatedAt: string;
};

function sanitizeGlobalOrderVideos(raw: string | null | undefined): GlobalOrderVideo[] {
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .map((item: any, index: number) => ({
        id: String(item?.id || '').trim(),
        title: String(item?.title || '').trim().slice(0, 160),
        description: String(item?.description || '').trim().slice(0, 1200),
        url: String(item?.url || '').trim().slice(0, 2000),
        active: item?.active !== false,
        statusScopes: Array.isArray(item?.statusScopes)
          ? item.statusScopes.map((value: any) => String(value || '').trim()).filter(Boolean)
          : (item?.statusScope ? [String(item.statusScope).trim()].filter(Boolean) : []),
        sortOrder: Number.isFinite(Number(item?.sortOrder)) ? Number(item.sortOrder) : index,
        createdAt: String(item?.createdAt || ''),
        updatedAt: String(item?.updatedAt || ''),
      }))
      .filter((item: GlobalOrderVideo) => item.id && item.title && /^https?:\/\//i.test(item.url))
      .sort((a: GlobalOrderVideo, b: GlobalOrderVideo) => a.sortOrder - b.sortOrder || a.title.localeCompare(b.title));
  } catch {
    return [];
  }
}

async function readGlobalOrderVideos(): Promise<GlobalOrderVideo[]> {
  return sanitizeGlobalOrderVideos(await getSetting(GLOBAL_ORDER_VIDEOS_SETTING));
}

async function writeGlobalOrderVideos(videos: GlobalOrderVideo[]): Promise<void> {
  const normalized = videos
    .map((item, index) => ({ ...item, sortOrder: index }))
    .sort((a, b) => a.sortOrder - b.sortOrder);
  await upsertSetting(GLOBAL_ORDER_VIDEOS_SETTING, JSON.stringify(normalized));
}

import {
  validateAccessCode, createAccessCode, listAccessCodes, toggleAccessCode,
  deleteAccessCode, renewAccessCode, checkAccessCodeCanSubmit, consumeAccessCode,
  listAccessCodePhones, listAllAccessCodePhones,
  createCoupon, listCoupons, deleteCoupon, toggleCoupon, validateCoupon, consumeCoupon, listAssignedCouponsForPhone,
  createProduct, listProducts, listActiveProducts, updateProduct, deleteProduct, toggleProduct, cloneProductComplete,
  listHomeButtons, listActiveHomeButtons, createHomeButton, updateHomeButton, deleteHomeButton, reorderHomeButtons,
  listProductOptions, createProductOption, updateProductOption, deleteProductOption,
  listProductQuestions, listOptionQuestions, createProductQuestion, updateProductQuestion, deleteProductQuestion,
  getProductQuestionById, getQuestionAudioDraftByFlowQuestion, replaceQuestionAudioDraft,
  getQuestionAudioDraftsByIds, deleteQuestionAudioDrafts, createOrderQuestionAudioAnswers, getOrderQuestionAudioAnswers,
  listOptionDocuments, createOptionDocument, updateOptionDocument, deleteOptionDocument, deleteOptionDocumentsByOptionId,
  getAllSettings, upsertSettings, upsertSetting, getSetting, getSettings,
  getCustomerByPhone, getCustomerByPhoneNormalized, getCustomerByCpf, createCustomer, listCustomers, updateCustomer, deleteCustomer, updateCustomerLastAccess, validateMainCustomerProfile,
  createRaffle, getAllRaffles, getRaffleById, updateRaffle, deleteRaffle,
  getRaffleEntries, createRaffleEntry, checkNumberTaken, getActiveRaffle, getLatestDrawnRaffle,
  getAdminCredential, updateAdminPassword,
  addOrderStatus, getOrderStatusHistory, getLatestOrderStatus, getOrderStatusHistoryByPhone,
  addOrderFile, getOrderFiles, getOrderFilesByPhone, getOrderFilesByPhoneGrouped, deleteOrderFile,
  getStatusLabelFromDb,
  getStatusInfoFromDb,
  resolveConfirmedScheduleOrderStatusKey,
  listOrderStatusTypes, setGlobalOrderProgressSequence, getGlobalOrderProgressAlternativeRules, setGlobalOrderProgressAlternativeRules,
  generateOrderNumber,
  updateLastOrderStatus,
  completeOpenAppointmentsForOrder,
  createDocRequest, getDocRequestsByRegistration, getDocRequestsByPhone,
  updateDocRequestStatus, deleteDocRequest,
  getBlocklist, addToBlocklist, removeFromBlocklist, checkBlocklist,
  getSystemConfig, setSystemConfig, getAllSystemConfigs,
  isIpBlocked, getIpBlocklist, blockIp, unblockIp, logIpAccess, getIpAccessLogs, getIpAccessLogsByIp,
  logVpnAttempt, getVpnAttempts, checkVpnIp,
  createBroadcast, listBroadcasts, deleteBroadcast, markBroadcastSent,
  createBroadcastQueue, getBroadcastById, markBroadcastSending, markBroadcastCancelled,
  countBroadcastQueueStatus, updateBroadcastCronTaskUid,
  logBlockedAttempt, getBlockedAttempts, clearBlockedAttempts,
  listPixAccounts, getActivePixAccount, createPixAccount, updatePixAccount, setActivePixAccount, deletePixAccount,
  createFinancialSale, updateFinancialSale, deleteFinancialSale, getFinancialSaleByRegistrationId,
  listFinancialSales, getFinancialSummary, getCashFlow, resetFinancialData,
  createReferralLink, listReferralLinksByCustomer, listAllReferralLinks, getReferralLinkByCode,
  deleteReferralLink, toggleReferralLink, recordReferralUsage, listReferralUsagesByLink,
  markReferralCommissionPaid, isPhoneNewCustomer,
  listTrackingQuestions, listActiveTrackingQuestions, createTrackingQuestion,
  updateTrackingQuestion, deleteTrackingQuestion, toggleTrackingQuestion,
  saveTrackingAnswer, getTrackingAnswersByOrder,
  recordAdminLoginAttempt, isAdminLoginBlocked, resetAdminLoginAttempts,
  unblockAllAdminIps, listBlockedAdminIps,
  restoreCustomer, listDeletedCustomers, permanentlyDeleteCustomer,
  assignTrackingQuestion, getAssignmentsByOrder, saveAssignmentAnswer, deleteAssignment,
  getActiveProtectedPhoto, listProtectedPhotos, createProtectedPhoto, deleteProtectedPhoto,
  toggleProtectedPhoto, reorderProtectedPhoto, isPhoneRegistered,
  logPhotoAccess, listPhotoAccessLogs, clearPhotoAccessLogs,
  getOrderProgressConfig, setOrderProgressConfig,
  getFaqConfig, updateFaqConfig, listFaqItems, createFaqItem, updateFaqItem, deleteFaqItem, reorderFaqItems,
  listWarrantyTiers, createWarrantyTier, updateWarrantyTier, deleteWarrantyTier, deleteWarrantyTiersByOptionId,
  getCustomerDocuments, createCustomerDocument, deleteCustomerDocument,
  listInternalStages, createInternalStage, updateInternalStage, deleteInternalStage, reorderInternalStages,
  setOrderStage, getOrderCurrentStage, getOrderCurrentStagesBatch,
  setOrderStageForOrder, getOrderCurrentStagesBatchByOrder,
  getViewedOrderKeys, markOrderAsViewed,
} from "./db";
import { storagePut } from "./storage";
import { r2DeleteObjects, r2GetObjectBuffer } from "./r2Storage";
import { getAdminJwtSecret } from "./adminJwt";
import { configureRaffleAutomation, performRaffleDraw, updateRafflePrizeStatus } from "./raffleAutomation";
import { MAX_RAFFLE_PRIZES, MAX_PRIZE_DESCRIPTION_LENGTH, readPrizeDescriptions, readPrizeWinners, publicPrizeWinners } from "../shared/rafflePrizes";
import { requireCustomerSession } from "./customerSession";
import { readOrderStatusReceipt } from "./orderStatusReceipt";
import { authorizeValidraCart,validraCartPrepareInput,validraCartSubmitInput,validraCartDocumentInput,validraCartAudioInput } from "./validraCartApi";
import { clientReferralsRouter } from "./clientReferralsRouter";
import { resolveReferralDeclaration, restrictedReferralAccessError } from "./referral";
import {
  SHARE_PREVIEW_H2_SHIELD,
  SHARE_PREVIEW_PROFILE_IDS,
  getSharePreviewProfile,
  getSharePreviewProfiles,
  getSharePreviewProfileSettingKeys,
  inferImageType,
} from "./sharePreviewProfiles";

/**
 * Verifica se um telefone está na blocklist.
 * Se estiver e o IP for fornecido, bloqueia o IP automaticamente.
 * Retorna { blocked: true, reason } se bloqueado, ou { blocked: false } se livre.
 */
async function checkPhoneBlockedAndBlockIp(
  phone: string,
  clientIp?: string,
  action?: string
): Promise<{ blocked: boolean; reason?: string }> {
  const normalizedPhone = phone.replace(/\D/g, '');
  const result = await checkBlocklist('', normalizedPhone);
  if (result.blocked) {
    // Registrar tentativa de acesso bloqueado
    logBlockedAttempt(normalizedPhone, action || 'acesso', clientIp, result.reason).catch(() => {});
    // Bloquear IP automaticamente se disponível
    if (clientIp && clientIp !== 'unknown') {
      blockIp(clientIp, `Bloqueio automático: telefone ${normalizedPhone} na lista negra`).catch(() => {});
    }
    return { blocked: true, reason: result.reason || 'Acesso bloqueado' };
  }
  return { blocked: false };
}

function resolveFileExt(mime: string | undefined | null): { ext: string; contentType: string } {
  if (!mime) return { ext: 'pdf', contentType: 'application/pdf' };
  const m = mime.toLowerCase().trim();
  if (m === 'application/pdf') return { ext: 'pdf', contentType: 'application/pdf' };
  if (m === 'image/jpeg' || m === 'image/jpg') return { ext: 'jpg', contentType: 'image/jpeg' };
  if (m === 'image/png') return { ext: 'png', contentType: 'image/png' };
  if (m === 'image/webp') return { ext: 'webp', contentType: 'image/webp' };
  if (m.startsWith('image/')) return { ext: 'jpg', contentType: m };
  // Vídeos
  if (m === 'video/mp4') return { ext: 'mp4', contentType: 'video/mp4' };
  if (m === 'video/webm') return { ext: 'webm', contentType: 'video/webm' };
  if (m === 'video/quicktime') return { ext: 'mov', contentType: 'video/quicktime' };
  if (m === 'video/x-msvideo') return { ext: 'avi', contentType: 'video/x-msvideo' };
  if (m.startsWith('video/')) return { ext: 'mp4', contentType: m };
  return { ext: 'pdf', contentType: 'application/pdf' };
}

const QUESTION_AUDIO_MIME_TYPES = new Set(['audio/webm', 'audio/ogg', 'audio/mp4', 'audio/mpeg']);

function inspectQuestionAudio(buffer: Buffer, declaredMime: string): { mimeType: string; ext: string } | null {
  if (buffer.length < 4) return null;
  const isWebm = buffer.subarray(0, 4).equals(Buffer.from([0x1a, 0x45, 0xdf, 0xa3]));
  const isOgg = buffer.subarray(0, 4).toString('ascii') === 'OggS';
  const isMp4 = buffer.length >= 12 && buffer.subarray(4, 8).toString('ascii') === 'ftyp';
  const isMp3 = buffer.subarray(0, 3).toString('ascii') === 'ID3' || (buffer[0] === 0xff && (buffer[1] & 0xe0) === 0xe0);
  if (isWebm && (declaredMime === 'audio/webm' || declaredMime === '')) return { mimeType: 'audio/webm', ext: 'webm' };
  if (isOgg && (declaredMime === 'audio/ogg' || declaredMime === '')) return { mimeType: 'audio/ogg', ext: 'ogg' };
  if (isMp4 && (declaredMime === 'audio/mp4' || declaredMime === '')) return { mimeType: 'audio/mp4', ext: 'm4a' };
  if (isMp3 && (declaredMime === 'audio/mpeg' || declaredMime === '')) return { mimeType: 'audio/mpeg', ext: 'mp3' };
  return null;
}

async function authorizeValidraCartRequest(input:{cpToken:string;phone:string},operation:"start"|"resume",req:import("express").Request){
  const {VALIDRA_CART_READY,VALIDRA_EXCLUSIVE_READY}=await import("./checkoutPaymentProvider");
  const {commercialCheckoutMode}=await import("./validraCommercial");
  return authorizeValidraCart(input,operation,{
    cartReady:VALIDRA_CART_READY,exclusiveReady:VALIDRA_EXCLUSIVE_READY,
    requireSession:requireCustomerSession,
    getMode:commercialCheckoutMode,
    assertAccess:async(phone)=>{
      const clientIp=(String(req.headers["x-forwarded-for"]||"")).split(",")[0].trim()||req.socket?.remoteAddress||"unknown";
      if(clientIp!=="unknown"&&await isIpBlocked(clientIp))throw new TRPCError({code:"FORBIDDEN",message:"Acesso bloqueado."});
      if((await checkPhoneBlockedAndBlockIp(phone,clientIp,"fazer_pedido")).blocked)
        throw new TRPCError({code:"FORBIDDEN",message:"Acesso bloqueado."});
    },
  });
}

async function validateQuestionAudioAccess(input: { phone?: string; accessCode?: string; cpToken?: string }): Promise<{ phone: string }> {
  if (input.cpToken?.trim()) {
    return requireCustomerSession(input.cpToken, input.phone);
  }

  const phone = String(input.phone || '').replace(/\D/g, '');
  if (!phone || !input.accessCode?.trim()) {
    throw new TRPCError({ code: 'UNAUTHORIZED', message: 'Sessão expirada. Faça login novamente.' });
  }
  const access = await checkAccessCodeCanSubmit(input.accessCode.trim(), phone);
  if (!access.canSubmit) {
    throw new TRPCError({ code: 'FORBIDDEN', message: access.reason || 'Esta sessão não pode enviar áudio.' });
  }
  return { phone };
}

function normalizeQuestionAudioBase64(value: string): Buffer {
  const base64 = value.includes(',') ? value.slice(value.indexOf(',') + 1) : value;
  if (!base64 || base64.length > 16 * 1024 * 1024) {
    throw new TRPCError({ code: 'BAD_REQUEST', message: 'Arquivo de áudio inválido ou muito grande.' });
  }
  const buffer = Buffer.from(base64, 'base64');
  if (buffer.length === 0 || buffer.length > 12 * 1024 * 1024) {
    throw new TRPCError({ code: 'BAD_REQUEST', message: 'Arquivo de áudio vazio ou acima do limite permitido.' });
  }
  return buffer;
}

function questionPromptAudioMimeFromKey(key: string): { mimeType: string; ext: string } | null {
  const ext = key.split('.').pop()?.toLowerCase();
  if (ext === 'webm') return { mimeType: 'audio/webm', ext };
  if (ext === 'ogg') return { mimeType: 'audio/ogg', ext };
  if (ext === 'm4a' || ext === 'mp4') return { mimeType: 'audio/mp4', ext: 'm4a' };
  if (ext === 'mp3') return { mimeType: 'audio/mpeg', ext };
  return null;
}

async function copyQuestionPromptAudio(source: { questionPresentation: string; questionAudioStorageKey: string | null }, targetQuestionId: number): Promise<{ questionPresentation: 'text' | 'audio'; questionAudioUrl: string | null; questionAudioStorageKey: string | null }> {
  if (source.questionPresentation !== 'audio' || !source.questionAudioStorageKey) {
    return { questionPresentation: 'text', questionAudioUrl: null, questionAudioStorageKey: null };
  }
  const descriptor = questionPromptAudioMimeFromKey(source.questionAudioStorageKey);
  if (!descriptor) return { questionPresentation: 'text', questionAudioUrl: null, questionAudioStorageKey: null };
  const buffer = await r2GetObjectBuffer(source.questionAudioStorageKey);
  const storageKey = `question-prompts/${targetQuestionId}/${randomUUID()}.${descriptor.ext}`;
  const { url } = await storagePut(storageKey, buffer, descriptor.mimeType);
  return { questionPresentation: 'audio', questionAudioUrl: url, questionAudioStorageKey: storageKey };
}

function normalizeDomainValue(raw: string | null | undefined): string {
  if (!raw) return '';
  let value = String(raw).trim().toLowerCase();
  if (!value) return '';
  value = value.replace(/^https?:\/\//i, '');
  value = value.split('/')[0] || value;
  if (value.includes('@')) value = value.split('@')[1] || value;
  return value.trim();
}

function normalizeBaseUrlValue(raw: string | null | undefined): string {
  if (!raw) return '';
  let value = String(raw).trim();
  if (!value) return '';
  if (!/^https?:\/\//i.test(value)) value = `https://${value}`;
  try {
    const parsed = new URL(value);
    return `${parsed.protocol}//${parsed.host}`;
  } catch {
    return '';
  }
}

async function getEmailBranding(): Promise<{ siteTitle: string; siteDomain: string; siteBaseUrl: string }> {
  const [siteTitleRaw, siteDomainRaw, siteUrlRaw, siteBaseUrlRaw] = await Promise.all([
    getSetting('site_title'),
    getSetting('site_domain'),
    getSetting('site_url'),
    getSetting('site_base_url'),
  ]);

  const siteTitle = (siteTitleRaw || 'H2 COLOMBIANO').toString().trim() || 'H2 COLOMBIANO';
  const siteBaseUrl =
    normalizeBaseUrlValue(siteBaseUrlRaw) ||
    normalizeBaseUrlValue(siteUrlRaw) ||
    normalizeBaseUrlValue(process.env.APP_URL) ||
    '';
  const domainFromBaseUrl = siteBaseUrl ? normalizeDomainValue(siteBaseUrl) : '';
  const domainFromSmtp = normalizeDomainValue(process.env.SMTP_USER || process.env.SMTP_FROM || '');
  const siteDomain =
    normalizeDomainValue(siteDomainRaw) ||
    domainFromBaseUrl ||
    domainFromSmtp ||
    'h2colombiano.com';

  return {
    siteTitle,
    siteDomain,
    siteBaseUrl: siteBaseUrl || `https://${siteDomain}`,
  };
}

async function getNotificationEmailTo(): Promise<string> {
  const [emailToRaw, contactEmailRaw] = await Promise.all([
    getSetting('email_to'),
    getSetting('contact_email'),
  ]);
  return emailToRaw || contactEmailRaw || 'h2@h2colombiano.com';
}

function hasMailChannel(): boolean {
  return !!(process.env.RESEND_API_KEY || process.env.SMTP_PASS || process.env.ZOHO_EMAIL_PASSWORD);
}

let commissionReferralStatusSchemaReady = false;

async function ensureCommissionReferralStatusColumns(db: any): Promise<void> {
  if (commissionReferralStatusSchemaReady) return;
  try {
    await db.execute(sql.raw('SELECT referralInvalid, referralInvalidReason, referralInvalidAt FROM orderStatusHistory LIMIT 0'));
    commissionReferralStatusSchemaReady = true;
  } catch (error: any) {
    console.error('[commissions] estrutura de validade indisponivel:', error?.message || error);
    throw new TRPCError({
      code: 'INTERNAL_SERVER_ERROR',
      message: 'Estrutura de comissoes ainda nao foi inicializada. Tente novamente em instantes.',
    });
  }
}

async function loadCommissionCandidates(db: any): Promise<CommissionCandidate[]> {
  const result = await db.execute(sql`
    SELECT
      po.id,
      po.productId,
      p.name AS productName,
      po.label AS optionLabel,
      po.commissionValue
    FROM productOptions po
    LEFT JOIN products p ON p.id = po.productId
    WHERE po.commissionValue > 0
  `);
  return ((result[0] as unknown as any[]) || []).map((row: any) => ({
    id: Number(row.id),
    productId: Number(row.productId),
    productName: row.productName ? String(row.productName) : null,
    optionLabel: row.optionLabel ? String(row.optionLabel) : null,
    commissionValue: Number(row.commissionValue || 0),
  }));
}

async function withResolvedRaffleWinnerPhoto<T extends any>(raffle: T): Promise<T> {
  if (!raffle || raffle.status !== "drawn" || raffle.winnerProfilePhotoUrl || !raffle.winnerPhone) return raffle;
  try {
    const customer = await getCustomerByPhoneNormalized(String(raffle.winnerPhone));
    const photoUrl = customer?.profilePhotoUrl ? String(customer.profilePhotoUrl).trim() : "";
    if (!photoUrl) return raffle;
    await updateRaffle(Number(raffle.id), { winnerProfilePhotoUrl: photoUrl });
    return { ...raffle, winnerProfilePhotoUrl: photoUrl };
  } catch (error) {
    console.warn("[Raffle] não foi possível reparar foto histórica do ganhador:", error);
    return raffle;
  }
}

const storefrontCardBackgroundInput = {
  cardBackgroundImageUrl: z.string().trim().max(2048)
    .refine(value => value === "" || isAllowedStorefrontBackgroundImageUrl(value), "Use uma URL HTTP(S) sem credenciais ou um caminho local válido para a imagem.")
    .nullable().optional(),
  cardBackgroundOpacity: z.number().int().min(0).max(100).nullable().optional(),
};

async function listAdminReferralCommissions(db: NonNullable<Awaited<ReturnType<typeof import('./db').getDb>>>) {
      await ensureCommissionReferralStatusColumns(db);
      await ensureCommissionBatchSchema(db);
      const commissionCandidates = await loadCommissionCandidates(db);
      const { getCommissionManualOverrides, applyManualCommissionOverride } = await import('./referralCommissionManual');
      const rows = await db.execute(`
        SELECT
          acp.id as registrationId,
          acp.cartCouponCode as cartCouponCode,
          rca.referrerPhone as frozenReferrerPhone,
          bi.batchId as batchId,
          b.totalCents as batchTotal,
          b.itemCount as batchCount,
          b.status as batchStatus,
          b.referrerPhone as batchReferrerPhone,
          (SELECT CAST(MAX(a.id) AS CHAR) FROM referralCommissionManualAudit a WHERE a.registrationId=acp.id) AS manualAuditRevision,
          (SELECT MAX(reversed.batchId) FROM referralCommissionBatchReversedItems reversed WHERE reversed.registrationId=acp.id) as lastReversedBatchId,
          acp.phone,
          c.name as customerName,
          c.customerNumber as customerNumber,
          COALESCE(
            NULLIF(TRIM(c.referredBy), ''),
            (
              SELECT NULLIF(TRIM(cr.name), '') FROM customers cr
              WHERE RIGHT(REGEXP_REPLACE(cr.phone, '[^0-9]', ''), 11) = RIGHT(REGEXP_REPLACE(c.referredByPhone, '[^0-9]', ''), 11)
              LIMIT 1
            ),
            c.referredByPhone
          ) as referredBy,
          c.referredByPhone,
          rca.status as frozenCommissionStatus,
          rca.commissionRule as frozenCommissionRule,
          rca.commissionValue as frozenCommissionValue,
          rca.invalidReason as frozenCommissionInvalidReason,
          rca.orderNumber as frozenOrderNumber,
          rca.serviceName as frozenServiceName,
          rca.serviceOption as frozenServiceOption,
          rca.createdAt as frozenCreatedAt,
          (SELECT sa.status FROM scheduleAppointments sa
             WHERE sa.registrationId=acp.id AND sa.subOrderIndex=0
             ORDER BY sa.id DESC LIMIT 1) AS appointmentStatus,
          (SELECT sa.confirmedAt FROM scheduleAppointments sa
             WHERE sa.registrationId=acp.id AND sa.subOrderIndex=0
             ORDER BY sa.id DESC LIMIT 1) AS appointmentConfirmedAt,
          (SELECT st2.label FROM orderStatusHistory osh2
             LEFT JOIN orderStatusTypes st2 ON st2.\`key\`=osh2.status
             WHERE osh2.registrationId=acp.id
             ORDER BY osh2.createdAt DESC,osh2.id DESC LIMIT 1) AS latestStatusLabel,
          (
            SELECT osh.status FROM orderStatusHistory osh
            WHERE osh.registrationId = acp.id
            ORDER BY osh.createdAt DESC LIMIT 1
          ) as latestStatus,
          (
            SELECT osh.serviceName FROM orderStatusHistory osh
            WHERE osh.registrationId = acp.id AND osh.serviceName IS NOT NULL AND osh.serviceName != ''
            ORDER BY osh.createdAt ASC LIMIT 1
          ) as serviceName,
          (
            SELECT osh.serviceOption FROM orderStatusHistory osh
            WHERE osh.registrationId = acp.id AND osh.serviceOption IS NOT NULL AND osh.serviceOption != ''
            ORDER BY osh.createdAt ASC LIMIT 1
          ) as serviceOption,
          (
            SELECT NULLIF(TRIM(osh.pricePaid), '') FROM orderStatusHistory osh
            WHERE osh.registrationId = acp.id AND osh.pricePaid IS NOT NULL AND TRIM(osh.pricePaid) != ''
            ORDER BY osh.createdAt ASC, osh.id ASC LIMIT 1
          ) as productPurchasePrice,
          (
            SELECT UNIX_TIMESTAMP(osh.createdAt) * 1000 FROM orderStatusHistory osh
            WHERE osh.registrationId = acp.id
            ORDER BY osh.createdAt ASC LIMIT 1
          ) as submittedAt,
          COALESCE((
            SELECT MAX(osh.commissionPaid) FROM orderStatusHistory osh
            WHERE osh.registrationId = acp.id
          ), 0) as commissionPaid,
          COALESCE((
            SELECT MAX(osh.referralInvalid) FROM orderStatusHistory osh
            WHERE osh.registrationId = acp.id
          ), 0) as referralInvalid,
          (
            SELECT osh.referralInvalidReason FROM orderStatusHistory osh
            WHERE osh.registrationId = acp.id AND osh.referralInvalid = 1
            ORDER BY osh.createdAt DESC LIMIT 1
          ) as referralInvalidReason,
          (
            SELECT osh.orderNumber FROM orderStatusHistory osh
            WHERE osh.registrationId = acp.id AND osh.orderNumber IS NOT NULL
            ORDER BY osh.createdAt ASC LIMIT 1
          ) as orderNumber,
          (
            SELECT COUNT(DISTINCT RIGHT(REGEXP_REPLACE(acp2.phone, '[^0-9]', ''), 11))
            FROM accessCodePhones acp2
            LEFT JOIN customers c2 ON RIGHT(REGEXP_REPLACE(c2.phone, '[^0-9]', ''), 11) = RIGHT(REGEXP_REPLACE(acp2.phone, '[^0-9]', ''), 11)
            WHERE c2.referredBy = c.referredBy
              AND COALESCE(c2.referredByPhone, '') = COALESCE(c.referredByPhone, '')
              AND EXISTS (SELECT 1 FROM orderStatusHistory osh3 WHERE osh3.registrationId = acp2.id)
          ) as totalReferrals,
          (
            SELECT cr.profilePhotoUrl FROM customers cr
            WHERE RIGHT(REGEXP_REPLACE(cr.phone, '[^0-9]', ''), 11) = RIGHT(REGEXP_REPLACE(c.referredByPhone, '[^0-9]', ''), 11)
            LIMIT 1
          ) as referrerPhotoUrl,
          (
            SELECT cr.customerNumber FROM customers cr
            WHERE RIGHT(REGEXP_REPLACE(cr.phone, '[^0-9]', ''), 11) = RIGHT(REGEXP_REPLACE(c.referredByPhone, '[^0-9]', ''), 11)
            LIMIT 1
          ) as referrerCustomerNumber
        FROM accessCodePhones acp
        LEFT JOIN customers c ON RIGHT(REGEXP_REPLACE(c.phone, '[^0-9]', ''), 11) = RIGHT(REGEXP_REPLACE(acp.phone, '[^0-9]', ''), 11)
        LEFT JOIN referralCommissionAttributions rca ON rca.registrationId = acp.id
        LEFT JOIN referralCommissionBatchItems bi ON bi.registrationId = acp.id
        LEFT JOIN referralCommissionBatches b ON b.id = bi.batchId
        WHERE c.referredByPhone IS NOT NULL
          AND TRIM(c.referredByPhone) != ''
          AND EXISTS (SELECT 1 FROM orderStatusHistory osh WHERE osh.registrationId = acp.id)
          -- Primeiro REGISTRO QUE TEM PEDIDO. Sessoes antigas sem pedido nao podem esconder a indicacao.
          AND acp.id = (
            SELECT MIN(acp2.id) FROM accessCodePhones acp2
            WHERE RIGHT(REGEXP_REPLACE(acp2.phone, '[^0-9]', ''), 11) = RIGHT(REGEXP_REPLACE(acp.phone, '[^0-9]', ''), 11)
              AND EXISTS (SELECT 1 FROM orderStatusHistory firstOrder WHERE firstOrder.registrationId = acp2.id)
          )
        ORDER BY c.referredBy, acp.id DESC
      `);

      const manualOverrides = await getCommissionManualOverrides(db,
        (rows[0] as unknown as any[]).map(r => Number(r.registrationId)));

      const mappedRows = (rows[0] as unknown as any[]).map((r: any) => {
        const legacyResolution = r.frozenCommissionStatus
          ? null
          : resolveLegacyCommissionValue({
              serviceName: r.serviceName,
              serviceOption: r.serviceOption,
              candidates: commissionCandidates,
            });
        const commissionValue = r.frozenCommissionStatus
          ? Number(r.frozenCommissionValue ?? 0)
          : Number(legacyResolution?.value ?? 0);
        const currentState = resolveReferralCommissionState({
          frozenStatus: r.frozenCommissionStatus,
          paid: r.frozenCommissionStatus ? r.frozenCommissionStatus === "paga" : Number(r.commissionPaid) === 1,
          invalid: r.frozenCommissionStatus ? ["nao_elegivel","cancelada"].includes(String(r.frozenCommissionStatus)) : Number(r.referralInvalid || 0) === 1,
          appointmentStatus: r.appointmentStatus,
          appointmentConfirmedAt: r.appointmentConfirmedAt,
          latestOrderStatus: r.latestStatus,
          latestOrderStatusLabel: r.latestStatusLabel,
        });
        const promotionNoCommission = r.frozenCommissionRule === 'promotion_no_commission';
        const manualResult = promotionNoCommission ? {
          commissionValue: 0, paymentState: 'nao_elegivel', paymentLabel: '🏷️ PROMOÇÃO — SEM COMISSÃO', paymentReady: false, manualStatus: null
        } : applyManualCommissionOverride({
          commissionValue, paymentState: currentState.state,
          paymentLabel: currentState.label, paymentReady: currentState.paymentReady,
        }, manualOverrides.get(Number(r.registrationId)));
        return {
          promotionNoCommission,
          frozenCommissionRule: r.frozenCommissionRule ? String(r.frozenCommissionRule) : null,
          paymentReady: manualResult.paymentReady,
          paymentState: manualResult.paymentState,
          paymentLabel: manualResult.paymentLabel,
          manualStatus: manualResult.manualStatus,
          appointmentStatus: r.appointmentStatus ?? null,
          registrationId: Number(r.registrationId),
          cartCouponCode: String(r.cartCouponCode || '').trim() ? 'present' : null,
          frozenReferrerPhone: r.frozenReferrerPhone ? String(r.frozenReferrerPhone) : null,
          batchId: r.batchId ? Number(r.batchId) : null,
          batchTotal: r.batchTotal ? Number(r.batchTotal) : null,
          batchCount: r.batchCount ? Number(r.batchCount) : null,
          batchStatus: r.batchStatus ? String(r.batchStatus) : null,
          batchReferrerPhone: r.batchReferrerPhone ? String(r.batchReferrerPhone) : null,
          lastReversedBatchId: r.lastReversedBatchId ? Number(r.lastReversedBatchId) : null,
          manualAuditRevision: r.manualAuditRevision ? String(r.manualAuditRevision) : null,
          hasRecordedPayment: Number(r.commissionPaid||0)===1 || r.frozenCommissionStatus==='paga',
          consolidationBlocked: Number(r.commissionPaid || 0) === 1 || Number(r.referralInvalid || 0) === 1,
          phone: r.phone as string,
          customerName: r.customerName as string | null,
          customerNumber: r.customerNumber ? Number(r.customerNumber) : null,
          referredBy: r.referredBy as string,
          referredByPhone: r.referredByPhone as string | null,
          latestStatus: r.latestStatus as string | null,
          serviceName: (r.frozenServiceName || r.serviceName) as string | null,
          serviceOption: (r.frozenServiceOption || r.serviceOption) as string | null,
          productPurchasePrice: r.productPurchasePrice ? String(r.productPurchasePrice) : null,
          submittedAt: r.frozenCreatedAt ? new Date(r.frozenCreatedAt).getTime() : (r.submittedAt ? Number(r.submittedAt) : null),
          commissionPaid: r.frozenCommissionStatus ? (r.frozenCommissionStatus === 'paga' ? 1 : 0) : Number(r.commissionPaid),
          referralInvalid: promotionNoCommission || (r.frozenCommissionStatus ? (r.frozenCommissionStatus === 'nao_elegivel' || r.frozenCommissionStatus === 'cancelada') : Number(r.referralInvalid || 0) === 1),
          referralInvalidReason: r.frozenCommissionStatus ? (r.frozenCommissionInvalidReason ? String(r.frozenCommissionInvalidReason) : null) : (r.referralInvalidReason ? String(r.referralInvalidReason) : null),
          commissionValue: manualResult.commissionValue,
          commissionStatus: r.frozenCommissionStatus ? String(r.frozenCommissionStatus) : (Number(r.referralInvalid || 0) === 1 ? 'nao_elegivel' : (Number(r.commissionPaid) === 1 ? 'paga' : 'legado')),
          commissionResolution: r.frozenCommissionStatus ? 'frozen' : (legacyResolution?.reason || 'not_found'),
          orderNumber: r.frozenOrderNumber ? Number(r.frozenOrderNumber) : (r.orderNumber ? Number(r.orderNumber) : null),
          totalReferrals: Number(r.totalReferrals ?? 0),
          referrerPhotoUrl: r.referrerPhotoUrl as string | null,
          referrerCustomerNumber: r.referrerCustomerNumber ? Number(r.referrerCustomerNumber) : null,
        };
      });
      return attachCommissionPixRequestMarks(db,await attachCommissionExceptionMetadata(db,mappedRows));
}

export const appRouter = router({
  siteSecurity: siteSecurityRouter,
  jacareDemo: jacareDemoRouter,
  colombiaBotDiagnostics: colombiaBotDiagnosticsRouter,
  vinRegistry: vinRegistryRouter,
  vehicleUsage: vehicleUsageRouter,
  cpfVault: cpfVaultRouter,
  vehicleVault: vehicleVaultRouter,
  system: systemRouter,
  optionPriceModels: optionPriceModelsRouter,
  globalPromotion: globalPromotionRouter,
  vipMemberships: vipMembershipsRouter,
  vipInstallments: vipInstallmentsRouter,
  resellers: resellersRouter,
  schedule: scheduleRouter,
  photoConfirmation: photoConfirmationRouter,
  orderConfirmation: orderConfirmationRouter,
  deliveredOrderGuide: deliveredOrderGuideRouter,
  orderPhotoAttempts: orderPhotoAttemptsRouter,
  spreadsheet: spreadsheetRouter,
  privateTransport: privateTransportRouter,
  transportes: transportesRouter,
  locadora: locadoraRouter,
  h2Assistant: h2AssistantRouter,
  h2Ads: h2AdsRouter,
  h2Android: h2AndroidRouter,
  loans: loanRouter,
  apk: apkRouter,
  customerPassword: customerPasswordRouter,
  clientReferrals: clientReferralsRouter,
  customerUpdate: customerUpdateRouter,
  adCampaigns: adCampaignsRouter,
  preRegistrations: preRegistrationsRouter,
  preCadastroQuestions: preCadastroQuestionsRouter,
  attention: router({
    // Listar todos os pedidos em atendimento (ativos, não expirados)
    list: adminProcedure.query(async () => {
      const { listAttentions } = await import('./db');
      return await listAttentions();
    }),
    // Marcar pedido como "em atendimento"
    mark: adminProcedure
      .input(z.object({ registrationId: z.number(), adminName: z.string().default('Admin') }))
      .mutation(async ({ input }) => {
        const { markAttention } = await import('./db');
        await markAttention(input.registrationId, input.adminName);
        return { success: true };
      }),
    // Remover marcação
    clear: adminProcedure
      .input(z.object({ registrationId: z.number() }))
      .mutation(async ({ input }) => {
        const { clearAttention } = await import('./db');
        await clearAttention(input.registrationId);
        return { success: true };
      }),
  }),
  auth: router({
    me: publicProcedure.query(opts => opts.ctx.user),
    logout: publicProcedure.mutation(({ ctx }) => {
      const cookieOptions = getSessionCookieOptions(ctx.req);
      ctx.res.clearCookie(COOKIE_NAME, { ...cookieOptions, maxAge: -1 });
      return { success: true } as const;
    }),
  }),

  // Solicitações de liberação de rota. A identidade vem sempre do cadastro principal.
  accessRequests: router({
    request: publicProcedure
      .input(z.object({ phone: z.string().min(10), route: z.enum(['site', 'acompanhar', 'gastos', 'emprestimo']) }))
      .mutation(async ({ input }) => {
        await ensureCustomerIdentityInfrastructure();
        const customer = await findMainCustomerByIdentity({ phone: input.phone });
        if (!customer) throw new TRPCError({ code: 'NOT_FOUND', message: 'Cadastro não encontrado.' });
        const access = await getRouteAccess(customer.id);
        if (!access.restricted || access.routes.includes(input.route)) {
          return { success: true, alreadyAllowed: true, pending: false };
        }
        const requested = await requestCustomerRouteAccess(customer.id, input.route);
        return { success: true, alreadyAllowed: false, ...requested };
      }),

    listPending: adminProcedure.query(async () => {
      await ensureCustomerIdentityInfrastructure();
      const { getDb } = await import('./db');
      const db = await getDb() as any;
      if (!db) return [];
      const [rows] = await db.execute(sql`
        SELECT r.id, r.customerId, r.route, r.status, r.createdAt, c.customerNumber, c.name, c.phone
        FROM customerAccessRequests r
        JOIN customers c ON c.id=r.customerId
        WHERE r.status='pending' AND r.pendingKey=1
        ORDER BY r.createdAt ASC
      `);
      return rows as any[];
    }),

    decide: adminProcedure
      .input(z.object({ id: z.number(), approved: z.boolean(), adminName: z.string().min(1).default('Administrador') }))
      .mutation(async ({ input }) => {
        await ensureCustomerIdentityInfrastructure();
        const { getDb } = await import('./db');
        const db = await getDb() as any;
        if (!db) throw new TRPCError({ code: 'INTERNAL_SERVER_ERROR', message: 'Banco indisponível.' });
        const [rows] = await db.execute(sql`SELECT customerId, route FROM customerAccessRequests WHERE id=${input.id} AND status='pending' AND pendingKey=1 LIMIT 1`) as any;
        const request = rows?.[0];
        if (!request) throw new TRPCError({ code: 'NOT_FOUND', message: 'Solicitação pendente não encontrada.' });
        if (input.approved) {
          const access = await getRouteAccess(Number(request.customerId), db);
          await setCustomerRoutePermissions(Number(request.customerId), [...access.routes, String(request.route)], input.adminName, db);
        }
        await db.execute(sql`
          UPDATE customerAccessRequests
          SET status=${input.approved ? 'approved' : 'denied'}, pendingKey=NULL, analyzedAt=NOW(), analyzedBy=${input.adminName}
          WHERE id=${input.id}
        `);
        return { success: true };
      }),
  }),

  // === SENHAS VIP ===
  access: router({
    validate: publicProcedure
      .input(z.object({ code: z.string().min(1), phone: z.string().optional() }))
      .mutation(async ({ input }) => {
        // Verificar se é senha do sorteio
        const raffleEnabled = await getSetting('raffle_password_enabled');
        const rafflePassword = await getSetting('raffle_password');
        if (raffleEnabled === '1' && rafflePassword && rafflePassword.trim() !== '' && input.code.trim() === rafflePassword.trim()) {
          if (input.phone) await updateCustomerLastAccess(input.phone);
          return { valid: true as const, type: 'raffle', clientName: null, expiresAt: null };
        }
        const result = await validateAccessCode(input.code, input.phone);
        if (result.valid && input.phone) {
          await updateCustomerLastAccess(input.phone);
        }
        return result;
      }),

    create: adminProcedure
      .input(z.object({ code: z.string().min(3), clientName: z.string().optional(), maxUses: z.number().min(1).optional(), timeOnly: z.boolean().optional(), allowedProductIds: z.array(z.number()).optional() }))
      .mutation(async ({ input }) => {
        try {
          const accessCode = await createAccessCode(input.code, input.clientName, input.maxUses || 1, input.timeOnly || false, input.allowedProductIds);
          return { success: true, accessCode };
        } catch (error) {
          return { success: false, message: 'Erro ao criar senha. Código já existe?' };
        }
      }),

    list: adminProcedure.query(async () => await listAccessCodes()),

    toggle: adminProcedure
      .input(z.object({ id: z.number(), status: z.enum(['active', 'disabled']) }))
      .mutation(async ({ input }) => {
        await toggleAccessCode(input.id, input.status);
        return { success: true };
      }),

    delete: adminProcedure
      .input(z.object({ id: z.number() }))
      .mutation(async ({ input }) => {
        await deleteAccessCode(input.id);
        return { success: true };
      }),

    renew: adminProcedure
      .input(z.object({ id: z.number(), minutes: z.number().min(1).optional() }))
      .mutation(async ({ input }) => {
        const updated = await renewAccessCode(input.id, input.minutes);
        if (!updated) return { success: false, message: 'Senha não encontrada' };
        return { success: true, accessCode: updated };
      }),

    listPhones: adminProcedure
      .input(z.object({ codeId: z.number() }))
      .query(async ({ input }) => {
        return await listAccessCodePhones(input.codeId);
      }),

    listAllPhones: adminProcedure
      .query(async () => {
        return await listAllAccessCodePhones();
      }),
  }),

  // === CUPONS ===
  coupons: router({
    create: adminProcedure
      .input(z.object({
        code: z.string().min(2),
        discountType: z.enum(['percentage', 'fixed']),
        discountValue: z.number().min(1),
        productId: z.number().int().positive().nullable().optional(),
        optionId: z.number().int().positive().nullable().optional(),
        assignedCustomerId: z.number().int().positive().nullable().optional(),
        maxUses: z.number().min(1).default(1),
        startsAt: z.string().optional(),
        expiresAt: z.string().optional(),
      }))
      .mutation(async ({ input }) => {
        try {
          const startsAt = input.startsAt ? new Date(input.startsAt) : null;
          const expiresAt = input.expiresAt ? new Date(input.expiresAt) : null;
          if ((startsAt && Number.isNaN(startsAt.getTime())) || (expiresAt && Number.isNaN(expiresAt.getTime()))) {
            return { success: false, message: 'Data ou hora inválida.' };
          }
          if (startsAt && expiresAt && expiresAt <= startsAt) {
            return { success: false, message: 'O fim deve ser posterior ao início.' };
          }
          if (input.optionId != null && input.productId == null) {
            return { success: false, message: "Selecione o produto antes da opção." };
          }
          if (input.productId != null) {
            const allowedProducts = await listActiveProducts();
            if (!allowedProducts.some(product => product.id === input.productId)) {
              return { success: false, message: "Selecione um produto ativo da vitrine." };
            }
            if (input.optionId != null) {
              const options = await listProductOptions(input.productId);
              if (!options.some(option => option.id === input.optionId && option.isActive === 1)) {
                return { success: false, message: "Selecione uma opção ativa deste produto." };
              }
            }
          }
          const coupon = await createCoupon({
            code: input.code, productId: input.productId ?? null, optionId: input.optionId ?? null, discountType: input.discountType,
            discountValue: input.discountValue, maxUses: input.maxUses, assignedCustomerId: input.assignedCustomerId ?? null,
            startsAt, expiresAt,
          });
          return { success: true, coupon };
        } catch (error) {
          const outer = error as { message?: string; code?: string; errno?: number; cause?: unknown };
          const cause = (outer?.cause || {}) as { message?: string; code?: string; errno?: number };
          const code = outer?.code || cause?.code;
          const errno = outer?.errno || cause?.errno;
          if (code === 'ER_DUP_ENTRY' || errno === 1062) {
            return { success: false, message: 'Já existe um cupom com este código.' };
          }
          console.error('[coupons.create] Falha ao criar cupom:', error);
          return {
            success: false,
            message: cause?.message || outer?.message || 'Erro ao criar cupom.',
          };
        }
      }),

    findGiftRecipient: adminProcedure
      .input(z.object({phone:z.string().regex(/^\d{10,13}$/)}))
      .mutation(async ({input})=>{
        const c=await getCustomerByPhone(input.phone);
        return c&&!c.blocked&&!c.deletedAt?{id:c.id,name:c.name,phone:c.phone}:null;
      }),

    products: adminProcedure.query(async () => {
      const active = await listActiveProducts();
      return await Promise.all(active.map(async product => ({
        id: product.id,
        name: product.name,
        options: (await listProductOptions(product.id))
          .filter(option => option.isActive === 1)
          .map(option => ({ id: option.id, label: option.label })),
      })));
    }),

    list: adminProcedure.query(async () => {
      const [allCoupons, allProducts] = await Promise.all([listCoupons(), listProducts()]);
      const names = new Map(allProducts.map(product => [product.id, product.name]));
      const scopedProductIds = Array.from(new Set(allCoupons
        .filter(coupon => coupon.optionId != null && coupon.productId != null)
        .map(coupon => Number(coupon.productId))));
      const matchingOptions = (await Promise.all(scopedProductIds.map(id => listProductOptions(id)))).flat();
      const optionNames = new Map(matchingOptions.map(option => [option.id, option.label]));
      return allCoupons.map(coupon => ({
        ...coupon,
        productName: coupon.productId == null ? null : names.get(coupon.productId) || "Produto não encontrado",
        optionName: coupon.optionId == null ? null : optionNames.get(coupon.optionId) || "Opção não encontrada",
      }));
    }),

    delete: adminProcedure
      .input(z.object({ id: z.number() }))
      .mutation(async ({ input }) => { await deleteCoupon(input.id); return { success: true }; }),

    toggle: adminProcedure
      .input(z.object({ id: z.number(), status: z.enum(['active', 'disabled']) }))
      .mutation(async ({ input }) => { await toggleCoupon(input.id, input.status); return { success: true }; }),

    // POST: the customer session token is never placed in a GET URL.
    myAutomatic: publicProcedure
      .input(z.object({cpToken:z.string().min(32).max(512),phone:z.string().max(32).optional()}))
      .mutation(async ({input}) => {
        const identity=await requireCustomerSession(input.cpToken,input.phone);
        return listAssignedCouponsForPhone(identity.phone);
      }),

    validate: publicProcedure
      .input(z.object({
        code: z.string().min(1),
        productId: z.number().int().positive().optional(),
        productIds: z.array(z.number().int().positive()).min(1).max(20).optional(),
        optionId: z.number().int().positive().optional(),
        optionIds: z.array(z.number().int().positive()).min(1).max(20).optional(),
      }))
      .mutation(async ({ input }) => await validateCoupon(
        input.code,
        input.productIds ?? (input.productId ? [input.productId] : undefined),
        input.optionIds ?? (input.optionId ? [input.optionId] : undefined),
      )),
  }),

  // === PRODUTOS / CARDS DE SERVIÍ"¡O ===
  products: router({
    // Público: listar produtos ativos com opções, perguntas, documentos e tiers de garantia por opção
    listActive: publicProcedure.query(async () => {
      const prods = await listActiveProducts();
      const now = Date.now();
      const result = [];
      for (const p of prods) {
        const options = await listProductOptions(p.id);
        const activeOptions = options.filter(o => o.isActive === 1);
        const optionsWithRelations = [];
        for (const opt of activeOptions) {
          // Auto-expirar promoção: se promoEndsAt já passou, reverter preço
          if (opt.promoEndsAt && Number(opt.promoEndsAt) > 0 && Number(opt.promoEndsAt) <= now && opt.originalPrice) {
            await updateProductOption(opt.id, { price: opt.originalPrice, originalPrice: '', promoEndsAt: null });
            opt.price = opt.originalPrice;
            opt.originalPrice = '';
            opt.promoEndsAt = null;
          }
          const questions = await listOptionQuestions(opt.id);
          const documents = await listOptionDocuments(opt.id);
          const tiers = await listWarrantyTiers(opt.id);
          optionsWithRelations.push({ ...opt, questions, documents, warrantyTiers: tiers.filter(t => t.isActive === 1) });
        }
        result.push({ ...p, options: optionsWithRelations });
      }
      return result;
    }),

    // Admin: listar todos os produtos com opções, perguntas, documentos e tiers de garantia por opção
    list: adminProcedure.query(async () => {
      const prods = await listProducts();
      const now = Date.now();
      const result = [];
      for (const p of prods) {
        const options = await listProductOptions(p.id);
        const optionsWithRelations = [];
        for (const opt of options) {
          // Auto-expirar promoção: se promoEndsAt já passou, reverter preço
          if (opt.promoEndsAt && Number(opt.promoEndsAt) > 0 && Number(opt.promoEndsAt) <= now && opt.originalPrice) {
            await updateProductOption(opt.id, { price: opt.originalPrice, originalPrice: '', promoEndsAt: null });
            opt.price = opt.originalPrice;
            opt.originalPrice = '';
            opt.promoEndsAt = null;
          }
          const questions = await listOptionQuestions(opt.id);
          const documents = await listOptionDocuments(opt.id);
          const tiers = await listWarrantyTiers(opt.id);
          optionsWithRelations.push({ ...opt, questions, documents, warrantyTiers: tiers });
        }
        result.push({ ...p, options: optionsWithRelations });
      }
      return result;
    }),

    create: adminProcedure
      .input(z.object({
        name: z.string().min(1), description: z.string().optional(),
        iconUrl: z.string().optional(), buttonText: z.string().optional(),
        requireProfilePhoto: z.boolean().optional(), requireCarDocument: z.boolean().optional(),
        requireAlvara: z.boolean().optional(), requireCondutaxi: z.boolean().optional(),
        requireVehicle2016: z.boolean().optional(), isPdfOnly: z.boolean().optional(),
        showYearField: z.boolean().optional(), sortOrder: z.number().optional(),
        cardColor: z.string().optional(),
        cardBgColor: z.string().optional(),
        ...storefrontCardBackgroundInput,
        cardTextColor: z.string().optional(),
        cardBtnColor: z.string().optional(),
      }))
      .mutation(async ({ input }) => {
        try {
          const product = await createProduct(input);
          return { success: true, product };
        } catch (error) {
          return { success: false, message: 'Erro ao criar produto' };
        }
      }),

    update: adminProcedure
      .input(z.object({
        id: z.number(),
        name: z.string().optional(), description: z.string().nullable().optional(),
        iconUrl: z.string().nullable().optional(), buttonText: z.string().optional(),
        requireProfilePhoto: z.number().optional(), requireCarDocument: z.number().optional(),
        requireAlvara: z.number().optional(), requireCondutaxi: z.number().optional(),
        requireVehicle2016: z.number().optional(), isPdfOnly: z.number().optional(),
        showYearField: z.number().optional(), cardColor: z.string().nullable().optional(),
        cardBgColor: z.string().nullable().optional(),
        ...storefrontCardBackgroundInput,
        cardTextColor: z.string().nullable().optional(),
        cardBtnColor: z.string().nullable().optional(),
        badgeBgColor: z.string().regex(/^#[0-9a-fA-F]{6}$/).nullable().optional(),
        badgeTextColor: z.string().regex(/^#[0-9a-fA-F]{6}$/).nullable().optional(),
        badgeBorderColor: z.string().regex(/^#[0-9a-fA-F]{6}$/).nullable().optional(),
        badgeSize: z.enum(["small", "medium", "large"]).nullable().optional(),
        badgeAlign: z.enum(["left", "center", "right"]).nullable().optional(),
        isActive: z.number().optional(), sortOrder: z.number().optional(),
        resellerDiscount: z.number().nullable().optional(), // % de desconto por produto para revendedores
        deliveryDays: z.string().nullable().optional(), // Ex: "2 a 5 dias úteis"
      }))
      .mutation(async ({ input }) => {
        const { id, resellerDiscount, ...data } = input;
        const updateData: any = { ...data };
        if (resellerDiscount !== undefined) {
          updateData.resellerDiscount = resellerDiscount !== null ? String(resellerDiscount) : null;
        }
        await updateProduct(id, updateData);
        return { success: true };
      }),

    delete: adminProcedure
      .input(z.object({ id: z.number() }))
      .mutation(async ({ input }) => { await deleteProduct(input.id); return { success: true }; }),

    toggle: adminProcedure
      .input(z.object({ id: z.number(), isActive: z.boolean() }))
      .mutation(async ({ input }) => { await toggleProduct(input.id, input.isActive); return { success: true }; }),

    cloneComplete: adminProcedure
      .input(z.object({ id: z.number().int().positive() }))
      .mutation(async ({ input }) => {
        const clone = await cloneProductComplete(input.id);
        await cloneOptionPriceModelsComplete(clone.optionIdMap);

        let copiedAudios = 0;
        for (const sourceQuestion of clone.sourceQuestions) {
          const targetId = clone.questionIdMap[sourceQuestion.id];
          if (!targetId || sourceQuestion.questionPresentation !== 'audio') continue;
          try {
            const promptAudio = await copyQuestionPromptAudio(sourceQuestion, targetId);
            if (promptAudio.questionPresentation === 'audio') {
              await updateProductQuestion(targetId, promptAudio);
              copiedAudios++;
            }
          } catch (error) {
            console.error('[Products] Falha ao duplicar áudio da pergunta', sourceQuestion.id, error);
          }
        }

        const rulesKey = 'question_blocking_manifest_rules_v1';
        const rawRules = await getSetting(rulesKey);
        if (rawRules) {
          try {
            const rules = JSON.parse(rawRules);
            if (Array.isArray(rules)) {
              const clonedRules = rules.flatMap((rule: any) => {
                const newQuestionId = clone.questionIdMap[Number(rule?.questionId)];
                if (!newQuestionId) return [];
                return [{ ...rule, id: `${newQuestionId}:${String(rule?.answer || '').trim().toLocaleUpperCase('pt-BR')}`, questionId: newQuestionId }];
              });
              if (clonedRules.length) await upsertSetting(rulesKey, JSON.stringify([...rules, ...clonedRules]));
            }
          } catch (error) {
            console.error('[Products] Regras de bloqueio inválidas; card clonado sem duplicá-las.', error);
          }
        }

        return {
          success: true,
          product: clone.product,
          counts: {
            options: Object.keys(clone.optionIdMap).length,
            questions: Object.keys(clone.questionIdMap).length,
            promptAudios: copiedAudios,
          },
        };
      }),

    reorder: adminProcedure
      .input(z.object({ orderedIds: z.array(z.number()) }))
      .mutation(async ({ input }) => {
        for (let i = 0; i < input.orderedIds.length; i++) {
          await updateProduct(input.orderedIds[i], { sortOrder: i });
        }
        return { success: true };
      }),

    uploadImage: adminProcedure
      .input(z.object({
        productId: z.number(),
        imageBase64: z.string().min(1),
        mimeType: z.string().optional(),
      }))
      .mutation(async ({ input }) => {
        try {
          const mime = input.mimeType || 'image/png';
          const ext = mime.includes('jpeg') || mime.includes('jpg') ? 'jpg' : mime.includes('webp') ? 'webp' : 'png';
          const randomSuffix = Math.random().toString(36).substring(2, 10);
          const fileKey = `product-images/card-${input.productId}-${randomSuffix}.${ext}`;
          const { url } = await storagePut(fileKey, Buffer.from(input.imageBase64, 'base64'), mime);
          await updateProduct(input.productId, { iconUrl: url });
          return { success: true, url };
        } catch (error) {
          console.error('[Products] Erro ao fazer upload da imagem:', error);
          return { success: false, message: 'Erro ao fazer upload da imagem' };
        }
      }),
  }),

  // === OPÍ"¡Í"¢ES DE PRODUTO ===
  productOptions: router({
    list: adminProcedure
      .input(z.object({ productId: z.number() }))
      .query(async ({ input }) => await listProductOptions(input.productId)),

    create: adminProcedure
      .input(z.object({
        productId: z.number(), label: z.string().min(1),
        price: z.string().min(1), originalPrice: z.string().optional(), promoEndsAt: z.number().nullable().optional(), type: z.string().optional(),
        sortOrder: z.number().optional(),
        requireProfilePhoto: z.boolean().optional(),
        requireCarDocument: z.boolean().optional(),
        requireAlvara: z.boolean().optional(),
        requireCondutaxi: z.boolean().optional(),
        requireVehicle2016: z.boolean().optional(),
        isPdfOnly: z.boolean().optional(),
        showYearField: z.boolean().optional(),
        docNameMode: z.string().optional(),
        docCustomName: z.string().optional(),
        cardBorderColor: z.string().nullable().optional(),
        cardBgColor: z.string().nullable().optional(),
        ...storefrontCardBackgroundInput,
        cardTextColor: z.string().nullable().optional(),
        cardButtonColor: z.string().nullable().optional(),
        cardAccentColor: z.string().nullable().optional(),
        autoScheduleEnabled: z.boolean().optional(),
      }))
      .mutation(async ({ input }) => {
        try {
          const option = await createProductOption(input);
          return { success: true, option };
        } catch (error) {
          return { success: false, message: 'Erro ao criar opção' };
        }
      }),

    update: adminProcedure
      .input(z.object({
        id: z.number(), label: z.string().optional(), price: z.string().optional(),
        originalPrice: z.string().optional(),
        type: z.string().optional(),
        sortOrder: z.number().optional(), isActive: z.number().optional(),
        requireProfilePhoto: z.number().optional(),
        requireCarDocument: z.number().optional(),
        requireAlvara: z.number().optional(),
        requireCondutaxi: z.number().optional(),
        requireVehicle2016: z.number().optional(),
        isPdfOnly: z.number().optional(),
        showYearField: z.number().optional(),
        docNameMode: z.string().optional(),
        docCustomName: z.string().optional(),
        warranty: z.string().optional(),
        commissionValue: z.number().int().min(0).optional(), // valor em centavos
        description: z.string().optional(),
        promoEndsAt: z.number().nullable().optional(), // timestamp ms UTC
        cardBorderColor: z.string().nullable().optional(),
        cardBgColor: z.string().nullable().optional(),
        ...storefrontCardBackgroundInput,
        cardTextColor: z.string().nullable().optional(),
        cardButtonColor: z.string().nullable().optional(),
        cardAccentColor: z.string().nullable().optional(),
        autoScheduleEnabled: z.number().int().min(0).max(1).optional(),
      }))
      .mutation(async ({ input }) => {
        const { id, ...data } = input;
        await updateProductOption(id, data);

        // Ao ATIVAR o agendamento automático, faz o retroativo imediatamente.
        // A rotina é idempotente: pedidos que já possuem link não recebem outro.
        // Falha no retroativo não desfaz a configuração da opção nem afeta pedidos.
        let autoScheduleBackfill: any = null;
        if (data.autoScheduleEnabled === 1) {
          try {
            const { backfillAutomaticSchedulesForOption } = await import("./autoSchedule");
            autoScheduleBackfill = await backfillAutomaticSchedulesForOption(id);
          } catch (error) {
            console.error("[AutoSchedule] Falha isolada no retroativo da opção:", id, error);
          }
        }

        return { success: true, autoScheduleBackfill };
      }),

        delete: adminProcedure
      .input(z.object({ id: z.number() }))
      .mutation(async ({ input }) => {
        // Deletar documentos associados Â  opção
        await deleteOptionDocumentsByOptionId(input.id);
        // Deletar tiers de garantia associados
        await deleteWarrantyTiersByOptionId(input.id);
        await deleteProductOption(input.id);
        return { success: true };
      }),
    reorder: adminProcedure
      .input(z.object({ orderedIds: z.array(z.number()) }))
      .mutation(async ({ input }) => {
        for (let i = 0; i < input.orderedIds.length; i++) {
          await updateProductOption(input.orderedIds[i], { sortOrder: i });
        }
        return { success: true };
      }),
  }),
  // === TIERS DE GARANTIA POR OPÍ"¡ÍÆ’O ===
  warrantyTiers: router({
    list: adminProcedure
      .input(z.object({ optionId: z.number() }))
      .query(async ({ input }) => await listWarrantyTiers(input.optionId)),

    create: adminProcedure
      .input(z.object({
        optionId: z.number(),
        warrantyType: z.string().min(1),
        warrantyValue: z.number().int().min(0),
        warrantyLabel: z.string().optional(),
        price: z.string().min(1),
        originalPrice: z.string().optional(),
        sortOrder: z.number().optional(),
      }))
      .mutation(async ({ input }) => {
        const tier = await createWarrantyTier(input);
        return { success: true, tier };
      }),

    update: adminProcedure
      .input(z.object({
        id: z.number(),
        warrantyType: z.string().optional(),
        warrantyValue: z.number().int().min(0).optional(),
        warrantyLabel: z.string().optional(),
        price: z.string().optional(),
        originalPrice: z.string().optional(),
        sortOrder: z.number().optional(),
        isActive: z.number().optional(),
      }))
      .mutation(async ({ input }) => {
        const { id, ...data } = input;
        await updateWarrantyTier(id, data);
        return { success: true };
      }),

    delete: adminProcedure
      .input(z.object({ id: z.number() }))
      .mutation(async ({ input }) => {
        await deleteWarrantyTier(input.id);
        return { success: true };
      }),
  }),

  // === DOCUMENTOS DINÂMICOS POR OPÍ"¡ÍÆ’O ===
  optionDocuments: router({
    list: adminProcedure
      .input(z.object({ optionId: z.number() }))
      .query(async ({ input }) => await listOptionDocuments(input.optionId)),

    create: adminProcedure
      .input(z.object({
        optionId: z.number(),
        label: z.string().min(1),
        exampleImageUrl: z.string().optional(),
        sortOrder: z.number().optional(),
        instruction: z.string().optional(),
      }))
      .mutation(async ({ input }) => {
        try {
          const doc = await createOptionDocument(input);
          return { success: true, document: doc };
        } catch (error) {
          return { success: false, message: 'Erro ao criar documento' };
        }
      }),

    update: adminProcedure
      .input(z.object({
        id: z.number(),
        label: z.string().min(1).optional(),
        exampleImageUrl: z.string().nullable().optional(),
        inputSource: z.enum(["camera", "gallery", "both"]).optional(),
        sortOrder: z.number().optional(),
        instruction: z.string().nullable().optional(),
        exampleText: z.string().nullable().optional(),
      }))
      .mutation(async ({ input }) => {
        try {
          const { id, ...data } = input;
          const doc = await updateOptionDocument(id, data);
          return { success: true, document: doc };
        } catch (error) {
          return { success: false, message: 'Erro ao atualizar documento' };
        }
      }),

    uploadExampleImage: adminProcedure
      .input(z.object({
        docId: z.number(),
        imageBase64: z.string().min(1),
        mimeType: z.string().optional(),
      }))
      .mutation(async ({ input }) => {
        try {
          const mime = input.mimeType || 'image/png';
          const ext = mime.includes('jpeg') || mime.includes('jpg') ? 'jpg' : mime.includes('webp') ? 'webp' : 'png';
          const randomSuffix = Math.random().toString(36).substring(2, 10);
          const fileKey = `doc-examples/doc-${input.docId}-${randomSuffix}.${ext}`;
          const { url } = await storagePut(fileKey, Buffer.from(input.imageBase64, 'base64'), mime);
          await updateOptionDocument(input.docId, { exampleImageUrl: url });
          return { success: true, url };
        } catch (error) {
          console.error('[OptionDocuments] Erro ao fazer upload da imagem exemplo:', error);
          return { success: false, message: 'Erro ao fazer upload da imagem' };
        }
      }),

    removeExampleImage: adminProcedure
      .input(z.object({ docId: z.number() }))
      .mutation(async ({ input }) => {
        await updateOptionDocument(input.docId, { exampleImageUrl: null });
        return { success: true };
      }),

    delete: adminProcedure
      .input(z.object({ id: z.number() }))
      .mutation(async ({ input }) => {
        await deleteOptionDocument(input.id);
        return { success: true };
      }),
  }),

  // === PERGUNTAS POR OPÍ"¡ÍÆ’O DE COMPRA ===
  productQuestions: router({
    listByOption: adminProcedure
      .input(z.object({ optionId: z.number() }))
      .query(async ({ input }) => await listOptionQuestions(input.optionId)),

    // Mantém compatibilidade
    list: adminProcedure
      .input(z.object({ productId: z.number() }))
      .query(async ({ input }) => await listProductQuestions(input.productId)),

    create: adminProcedure
      .input(z.object({
        productId: z.number(), optionId: z.number().optional(), question: z.string().min(1),
        fieldType: z.enum(['text', 'select', 'textarea', 'audio']).optional(),
        options: z.string().optional(), isRequired: z.boolean().optional(),
        sortOrder: z.number().optional(),
        helpText: z.string().max(1000).nullable().optional(),
        audioMinDurationSeconds: z.number().int().min(1).max(300).optional(),
        audioMaxDurationSeconds: z.number().int().min(1).max(300).optional(),
        allowAudioRerecord: z.number().int().min(0).max(1).optional(),
        allowAudioFileUpload: z.number().int().min(0).max(1).optional(),
        questionPresentation: z.enum(['text', 'audio']).optional(),
        showQuestionTextWithAudio: z.number().int().min(0).max(1).optional(),
        parentQuestionId: z.number().nullable().optional(),
        triggerOption: z.string().nullable().optional(),
      }))
      .mutation(async ({ input }) => {
        try {
          const q = await createProductQuestion(input);
          return { success: true, question: q };
        } catch (error) {
          return { success: false, message: 'Erro ao criar pergunta' };
        }
      }),

    update: adminProcedure
      .input(z.object({
        id: z.number(), question: z.string().optional(),
        fieldType: z.enum(['text', 'select', 'textarea', 'audio']).optional(),
        options: z.string().nullable().optional(),
        isRequired: z.number().optional(), sortOrder: z.number().optional(),
        helpText: z.string().max(1000).nullable().optional(),
        audioMinDurationSeconds: z.number().int().min(1).max(300).optional(),
        audioMaxDurationSeconds: z.number().int().min(1).max(300).optional(),
        allowAudioRerecord: z.number().int().min(0).max(1).optional(),
        allowAudioFileUpload: z.number().int().min(0).max(1).optional(),
        questionPresentation: z.enum(['text', 'audio']).optional(),
        showQuestionTextWithAudio: z.number().int().min(0).max(1).optional(),
        parentQuestionId: z.number().nullable().optional(),
        triggerOption: z.string().nullable().optional(),
      }))
      .mutation(async ({ input }) => {
        const { id, ...data } = input;
        await updateProductQuestion(id, data);
        return { success: true };
      }),

    uploadPromptAudio: adminProcedure
      .input(z.object({
        questionId: z.number().int().positive(),
        mimeType: z.string().max(128),
        data: z.string().min(1).max(16 * 1024 * 1024),
      }))
      .mutation(async ({ input }) => {
        const question = await getProductQuestionById(input.questionId);
        if (!question) throw new TRPCError({ code: 'NOT_FOUND', message: 'Pergunta não encontrada.' });
        const declaredMime = input.mimeType.trim().toLowerCase();
        if (!QUESTION_AUDIO_MIME_TYPES.has(declaredMime)) {
          throw new TRPCError({ code: 'BAD_REQUEST', message: 'Formato de áudio não permitido. Use WEBM, OGG, M4A ou MP3.' });
        }
        const buffer = normalizeQuestionAudioBase64(input.data);
        const inspected = inspectQuestionAudio(buffer, declaredMime);
        if (!inspected) throw new TRPCError({ code: 'BAD_REQUEST', message: 'O conteúdo enviado não é um áudio válido.' });
        const storageKey = `question-prompts/${question.id}/${randomUUID()}.${inspected.ext}`;
        const { url } = await storagePut(storageKey, buffer, inspected.mimeType);
        try {
          await updateProductQuestion(question.id, {
            questionPresentation: 'audio',
            questionAudioUrl: url,
            questionAudioStorageKey: storageKey,
          });
        } catch (error) {
          await r2DeleteObjects([storageKey]).catch(() => {});
          throw error;
        }
        if (question.questionAudioStorageKey) await r2DeleteObjects([question.questionAudioStorageKey]).catch(() => {});
        return { success: true, audioUrl: url };
      }),

    removePromptAudio: adminProcedure
      .input(z.object({ questionId: z.number().int().positive() }))
      .mutation(async ({ input }) => {
        const question = await getProductQuestionById(input.questionId);
        if (!question) throw new TRPCError({ code: 'NOT_FOUND', message: 'Pergunta não encontrada.' });
        await updateProductQuestion(question.id, {
          questionPresentation: 'text',
          questionAudioUrl: null,
          questionAudioStorageKey: null,
          showQuestionTextWithAudio: 0,
        });
        if (question.questionAudioStorageKey) await r2DeleteObjects([question.questionAudioStorageKey]).catch(() => {});
        return { success: true };
      }),

    delete: adminProcedure
      .input(z.object({ id: z.number() }))
      .mutation(async ({ input }) => {
        const question = await getProductQuestionById(input.id);
        await deleteProductQuestion(input.id);
        if (question?.questionAudioStorageKey) await r2DeleteObjects([question.questionAudioStorageKey]).catch(() => {});
        return { success: true };
      }),

    reorder: adminProcedure
      .input(z.object({ items: z.array(z.object({ id: z.number(), sortOrder: z.number() })) }))
      .mutation(async ({ input }) => {
        await Promise.all(input.items.map(item => updateProductQuestion(item.id, { sortOrder: item.sortOrder })));
        return { success: true };
      }),

    // Copia todas as perguntas de uma opção de origem para uma opção de destino (substituindo as existentes)
    copyFromOption: adminProcedure
      .input(z.object({ fromOptionId: z.number().int().positive(), toOptionId: z.number().int().positive(), toProductId: z.number().int().positive(),
        expectedSourceSignature:z.string(),expectedDestinationSignature:z.string(),expectedBlockingManifest:z.string(),confirmReplaceRules:z.boolean().default(false),
      }))
      .mutation(async ({ input }) => {
        // Atomic database replacement; no destination question is deleted on a failed copy.
        const { copyOptionQuestionsIndependently } = await import('./db');
        const result = await copyOptionQuestionsIndependently(input.fromOptionId, input.toOptionId, input.toProductId,input);
        const audioFailures:number[]=[];
        // Audio assets are copied to fresh keys; never share the source question audio object.
        for (const original of result.sourceQuestions) {
          const targetId = result.questionIdMap[original.id];
          if (!targetId || original.questionPresentation !== 'audio') continue;
          try {
            const audio = await copyQuestionPromptAudio(original, targetId);
            if (audio.questionPresentation === 'audio') await updateProductQuestion(targetId, audio);
            else audioFailures.push(targetId);
          } catch (error) {
            audioFailures.push(targetId);
            console.error('[ProductQuestions] Áudio não copiado, pergunta permanece independente', original.id, error);
          }
        }
        return { success: true, count: result.count, copiedRules:result.copiedRules,audioFailures };
      }),
  }),

  // === RESPOSTAS EM ÁUDIO DAS PERGUNTAS ===
  questionAudio: router({
    uploadDraft: publicProcedure
      .input(z.object({
        flowId: z.string().uuid(),
        productId: z.number().int().positive(),
        optionId: z.number().int().positive(),
        questionId: z.number().int().positive(),
        phone: z.string().optional(),
        accessCode: z.string().optional(),
        cpToken: z.string().optional(),
        source: z.enum(['recording', 'file']),
        mimeType: z.string().max(128),
        durationSeconds: z.number().finite().min(0).max(300),
        data: z.string().min(1),
      }))
      .mutation(async ({ input }) => {
        const access = await validateQuestionAudioAccess(input);
        const question = await getProductQuestionById(input.questionId);
        if (!question || question.fieldType !== 'audio' || question.productId !== input.productId || question.optionId !== input.optionId) {
          throw new TRPCError({ code: 'FORBIDDEN', message: 'Esta pergunta de áudio não pertence ao produto ou opção informados.' });
        }
        if (input.source === 'file' && question.allowAudioFileUpload !== 1) {
          throw new TRPCError({ code: 'FORBIDDEN', message: 'O envio de arquivo de áudio não está habilitado nesta pergunta.' });
        }
        const minDuration = Math.max(1, question.audioMinDurationSeconds || 1);
        const maxDuration = Math.min(300, Math.max(minDuration, question.audioMaxDurationSeconds || 120));
        if (input.durationSeconds < minDuration || input.durationSeconds > maxDuration) {
          throw new TRPCError({ code: 'BAD_REQUEST', message: `O áudio deve ter entre ${minDuration} e ${maxDuration} segundos.` });
        }
        const declaredMime = input.mimeType.trim().toLowerCase();
        if (!QUESTION_AUDIO_MIME_TYPES.has(declaredMime)) {
          throw new TRPCError({ code: 'BAD_REQUEST', message: 'Formato de áudio não permitido.' });
        }
        const buffer = normalizeQuestionAudioBase64(input.data);
        const inspected = inspectQuestionAudio(buffer, declaredMime);
        if (!inspected) {
          throw new TRPCError({ code: 'BAD_REQUEST', message: 'O conteúdo do arquivo não corresponde a um áudio válido.' });
        }
        const previous = await getQuestionAudioDraftByFlowQuestion(input.flowId, input.questionId);
        if (previous && previous.customerPhone !== access.phone) {
          throw new TRPCError({ code: 'FORBIDDEN', message: 'O rascunho não pertence ao cliente autenticado.' });
        }
        if (previous && question.allowAudioRerecord !== 1) {
          throw new TRPCError({ code: 'FORBIDDEN', message: 'Esta pergunta não permite substituir o áudio.' });
        }
        const draftId = randomUUID();
        const storageKey = `question-audio/${input.flowId}/${randomUUID()}.${inspected.ext}`;
        const { url } = await storagePut(storageKey, buffer, inspected.mimeType);
        try {
          await replaceQuestionAudioDraft({
            id: draftId,
            flowId: input.flowId,
            customerPhone: access.phone,
            productId: input.productId,
            optionId: input.optionId,
            questionId: input.questionId,
            storageKey,
            audioUrl: url,
            mimeType: inspected.mimeType,
            fileSize: buffer.length,
            durationSeconds: Math.round(input.durationSeconds),
            expiresAt: new Date(Date.now() + 24 * 60 * 60 * 1000),
          });
        } catch (error) {
          await r2DeleteObjects([storageKey]).catch(() => {});
          throw error;
        }
        if (previous?.storageKey) {
          await r2DeleteObjects([previous.storageKey]).catch(() => {});
        }
        return { id: draftId, audioUrl: url, mimeType: inspected.mimeType, durationSeconds: Math.round(input.durationSeconds) };
      }),
  }),

  maintenanceManifest: router({
    get: publicProcedure.query(async () => {
      const stored = await getSetting("maintenance_manifest");
      const config = parseMaintenanceManifest(stored);
      if (config.enabled && config.autoDisableAtExpectedReturn && config.expectedReturnAt) {
        const cutoff = new Date(config.expectedReturnAt).getTime();
        if (Number.isFinite(cutoff) && cutoff <= Date.now()) {
          const disabled = { ...config, enabled: false };
          await upsertSetting("maintenance_manifest", JSON.stringify(disabled));
          return disabled;
        }
      }
      return config;
    }),
    update: adminProcedure
      .input(z.object({
        enabled: z.boolean(),
        requireCompleteProfileForSchedule: z.boolean(),
        autoDisableAtExpectedReturn: z.boolean(),
        routeIds: z.array(z.enum(["home", "login", "loan", "gastos", "tracking"])),
        eyebrow: z.string().max(64),
        title: z.string().max(120),
        message: z.string().max(600),
        startsAt: z.string().max(32),
        expectedReturnAt: z.string().max(32),
      }))
      .mutation(async ({ input }) => {
        const sanitized = parseMaintenanceManifest(JSON.stringify(input));
        await upsertSetting("maintenance_manifest", JSON.stringify(sanitized));
        return sanitized;
      }),
    availableRoutes: publicProcedure.query(() => MAINTENANCE_ROUTE_OPTIONS),
  }),

  // === CONFIGURAÍ"¡Í"¢ES DO SITE ===
  settings: router({
    getAll: publicProcedure.query(async () => await getAllSettings()),

    update: adminProcedure
      .input(z.object({ settings: z.record(z.string(), z.string()) }))
      .mutation(async ({ input }) => {
        // Formata numero do WhatsApp para garantir que tenha codigo do pais (55)
        if (input.settings.whatsapp_number) {
          const digits = input.settings.whatsapp_number.replace(/\D/g, '');
          if (digits && !digits.startsWith('55')) {
            input.settings.whatsapp_number = '55' + digits;
          }
        }
        await upsertSettings(input.settings);
        return { success: true };
      }),

    // Template editável da mensagem WhatsApp de atualização de pedido
    getWhatsappOrderTemplate: adminProcedure.query(async () => {
      const value = await getSetting('whatsapp_order_template');
      return { template: stripLegacyOrderPinTemplate(value) };
    }),

        saveWhatsappOrderTemplate: adminProcedure
      .input(z.object({ template: z.string() }))
      .mutation(async ({ input }) => {
        await upsertSetting('whatsapp_order_template', stripLegacyOrderPinTemplate(input.template) || '');
        return { success: true };
      }),
    // Template editável da mensagem WhatsApp de dados de login
    getWhatsappLoginTemplate: adminProcedure.query(async () => {
      const value = await getSetting('whatsapp_login_template');
      return { template: stripLegacyOrderPinTemplate(value) };
    }),
    saveWhatsappLoginTemplate: adminProcedure
      .input(z.object({ template: z.string() }))
      .mutation(async ({ input }) => {
        await upsertSetting('whatsapp_login_template', stripLegacyOrderPinTemplate(input.template) || '');
        return { success: true };
      }),
  }),
  // === UPLOADS / ENVIO DE PEDIDO ===
  uploads: router({
    submitFiles: publicProcedure
      .input(z.object({
        clientName: z.string(), service: z.string(), nameOption: z.string(),
        referrerName: z.string().optional(), referrerPhone: z.string().optional(),
        bypassCode: z.string().optional(),
        // Documentos dinâmicos: array de { label, data (base64), mime } OU { label, url, mime } (já enviados)
        documents: z.array(z.object({
          label: z.string(),
          data: z.string().optional(),   // base64 (legado)
          url: z.string().optional(),    // URL já enviada via /api/upload/client-file
          fileKey: z.string().optional(),
          mime: z.string().optional(),
        })).optional(),
        // Campos legados mantidos para compatibilidade
        profilePhoto: z.string().optional(), carDocument: z.string().optional(),
        carDocumentMime: z.string().optional(), carDocumentYear: z.string().optional(),
        alvara: z.string().optional(), alvaraMime: z.string().optional(),
        condutaxi: z.string().optional(), condutaxiMime: z.string().optional(),
        phone: z.string().optional(), city: z.string().optional(),
        email: z.string().email('Email inválido').optional(),
        accessCode: z.string().optional(),
        cpToken: z.string().optional(), // Novo sistema de senha de cliente
        couponCode: z.string().optional(),
        paymentProof: z.string().optional(),       // base64 (legado)
        paymentProofUrl: z.string().optional(),    // URL já enviada via /api/upload/client-file
        paymentProofMime: z.string().optional(),
        vipInstallmentCheckoutToken: z.string().min(16).max(80).optional(),
        botSubmissionKey: z.string().uuid().optional(),
        validraAttemptId: z.string().uuid().optional(),
        answers: z.string().optional(),
        // Referências aditivas de respostas em áudio: usadas somente pelo novo tipo de pergunta.
        productId: z.number().int().positive().optional(),
        optionId: z.number().int().positive().optional(),
        // Campo isolado do fluxo de áudio/comissão. Serve somente para decidir
        // se esta opção da vitrine libera agendamento automático.
        autoScheduleOptionId: z.number().int().positive().optional(),
        questionAudioFlowId: z.string().uuid().optional(),
        audioDraftIds: z.array(z.string().uuid()).max(20).optional(),
        docNameMode: z.string().optional(),
        docCustomName: z.string().optional(),
        price: z.string().optional(), // valor final pago pelo cliente
        originalPrice: z.string().optional(), // valor antes do cupom; servidor recalcula o desconto
        priceModelId: z.number().int().positive().optional(), // modelo/categoria de preço escolhido
        thirdPartyName: z.string().optional(), // nome do cliente final (revendedor)
        thirdPartyPhone: z.string().optional(), // telefone do cliente final (revendedor)
        resellerDiscountApplied: z.number().optional(), // valor do desconto aplicado em R$
        // Agrupamento de carrinho
        cartGroupId: z.string().optional(), // ID único do grupo de carrinho
        cartTotal: z.number().optional(), // total bruto do carrinho em R$
        cartCouponCode: z.string().optional(), // cupom aplicado no carrinho
        cartCouponDiscount: z.number().optional(), // valor do desconto do cupom em R$
        cartItemIndex: z.number().optional(), // índice do item no carrinho (0 = primeiro)
        warrantyTierId: z.number().int().positive().optional(),
        cartItemCount: z.number().optional(), // total de itens no carrinho
        cartItems: z.string().optional(), // JSON com todos os itens do carrinho (para email/notificação)
      }))
      .mutation(async ({ input, ctx }) => {
        // Capturar IP do cliente
        const clientIp = (ctx.req.headers['x-forwarded-for'] as string || '').split(',')[0].trim() || ctx.req.socket?.remoteAddress || 'unknown';
        if (clientIp && clientIp !== 'unknown') {
          const ipBlocked = await isIpBlocked(clientIp);
          if (ipBlocked) return { success: false, message: 'Acesso bloqueado. Entre em contato pelo WhatsApp.' };
        }
        // Verificar blocklist por telefone
        if (input.phone) {
          const phoneBlock = await checkPhoneBlockedAndBlockIp(input.phone, clientIp, 'fazer_pedido');
          if (phoneBlock.blocked) return { success: false, message: 'Acesso bloqueado. Entre em contato pelo WhatsApp.' };
        }
        logIpAccess(clientIp, 'order', input.phone, undefined).catch(() => {});
        let claimedBotDb: any;
        let claimedBotRequestKey: string | undefined;
        try {
          const { CHECKOUT_PROVIDER_KEY, parseCheckoutProvider, VALIDRA_CHECKOUT_READY } = await import("./checkoutPaymentProvider");
          const paymentProvider = VALIDRA_CHECKOUT_READY ? parseCheckoutProvider(await getSystemConfig(CHECKOUT_PROVIDER_KEY)) : "manual";
          const usingValidra = paymentProvider === "validrapay" || Boolean(input.validraAttemptId);
          const pilot = !VALIDRA_CHECKOUT_READY && Boolean(input.validraAttemptId);
          if(!usingValidra && !(await (await import("./validraCommercial")).manualCheckoutAllowed())) return {success:false,message:"PIX manual desativado. Consulte o pagamento anterior ou fale com o suporte."};
          if (usingValidra && !input.validraAttemptId) {
            return { success: false, message: "Checkout ValidraPay ainda não disponível. Nenhuma cobrança foi criada." };
          }
          let recoverySnapshot:ValidraRecoverySnapshot|undefined=ctx.validraRecovery?.snapshot;
          if(usingValidra&&input.validraAttemptId&&!recoverySnapshot){
            const identity=await (await import("./customerSession")).requireCustomerSession(input.cpToken,input.phone);
            if(pilot){
              const {validraPilotEnabled,hasOwnedValidraPilotAttempt}=await import("./validraPilot");
              if(!validraPilotEnabled()&&!(await (await import("./validraCommercial")).commercialActive())&&!(await hasOwnedValidraPilotAttempt(input.validraAttemptId,identity.phone)))
                return {success:false,message:"Piloto ValidraPay não habilitado. Nenhuma cobrança foi criada."};
            }
            const prior=await loadOwnedValidraRecovery(input.validraAttemptId,identity.phone);
            if(pilot&&prior&&!(await (await import("./validraPilot")).hasOwnedValidraPilotAttempt(input.validraAttemptId,identity.phone)))
              return {success:false,message:"Tentativa não autorizada no piloto."};
            if(prior?.kind==="terminal")return {success:false,validraExpired:true,message:"Pix vencido sem pagamento. Inicie uma nova compra."};
            if(prior?.kind==="consumed"){
              if(!prior.complete)return {success:false,pendingReview:true,message:"Pagamento recebido. Consulte seu pedido; não pague novamente."};
              return {success:true,persisted:true,registrationId:prior.registrationId,message:"Pedido já registrado."};
            }
            if(prior?.kind==="pending")recoverySnapshot=prior.snapshot;
          }
          // A stored recovery snapshot comes only from an authenticated lookup
          // or the internal worker, never from a public input field.
          let cpTokenValid = false;
          let cpTokenPhone = '';
          let promotionalOrderAtCheckout = false;
          let couponAppliedAtCheckout = false;
          let validraContext:ValidraPricing|null=null;
          if(recoverySnapshot){
            if(!usingValidra||recoverySnapshot.input.validraAttemptId!==input.validraAttemptId)throw new Error("validra_attempt_conflict");
            input=recoverySnapshot.input as typeof input;
            validraContext=recoverySnapshot.pricing;
            cpTokenValid=true;cpTokenPhone=validraContext.phone;
            promotionalOrderAtCheckout=recoverySnapshot.promotionalOrderAtCheckout;
            couponAppliedAtCheckout=recoverySnapshot.couponAppliedAtCheckout;
          }else{
          // Validar acesso: aceitar accessCode (sistema antigo) OU cpToken (novo sistema)
          if (input.cpToken) {
            // Verificar se o cpToken é válido via banco
            try {
              const dbInst = await (await import('./db')).getDb();
              const { eq: eqDrizzle } = await import('drizzle-orm');
              const { customerPasswordSessions: cpSessions } = await import('../drizzle/schema');
              const sessRows = await (dbInst as any).select().from(cpSessions).where(eqDrizzle(cpSessions.token, input.cpToken.trim())).limit(1);
              const sess = sessRows?.[0];
              if (!sess || new Date(sess.expiresAt) < new Date()) {
                return { success: false, message: 'Sessão expirada. Faça login novamente.' };
              }
              cpTokenValid = true;
              // Extrair phone da sessão para garantir que está disponível mesmo quando input.phone vier vazio
              cpTokenPhone = sess.phone?.replace(/\D/g, '') || '';
              // Identidade autoritativa: não permitir que o navegador escolha outro telefone.
              if (input.botSubmissionKey && cpTokenPhone) input.phone = cpTokenPhone;
            } catch {
              return { success: false, message: 'Erro ao verificar sessão. Tente novamente.' };
            }
          }
          if (input.botSubmissionKey && !cpTokenValid) {
            return { success: false, message: 'Sessão do cliente expirada. Entre novamente no ColombiaBot.' };
          }
          if (!cpTokenValid) {
            // Sistema antigo: validar via accessCode
            const accessCodeToUse = input.accessCode || '';
            if (!accessCodeToUse) {
              return { success: false, message: 'Sessão expirada. Faça login novamente.' };
            }
            const canSubmit = await checkAccessCodeCanSubmit(accessCodeToUse, input.phone);
            if (!canSubmit.canSubmit) {
              return { success: false, message: canSubmit.reason || 'Esta senha já foi utilizada.' };
            }
          }

          // Modelo/Categoria com acesso exclusivo VIP é validado também no servidor.
          // O navegador não consegue liberar um item apenas alterando HTML/localStorage.
          let isVipModelAccess = false;
          if (input.accessCode) {
            try {
              const vipProbe = await checkAccessCodeCanSubmit(input.accessCode, input.phone);
              isVipModelAccess = vipProbe.canSubmit && vipProbe.type === 'vip';
            } catch { /* sessão principal já foi validada acima */ }
          }
          if (!isVipModelAccess && input.phone) {
            isVipModelAccess = await isVipMemberByPhone(input.phone);
          }
          if (input.priceModelId) {
            const modelAccess = await checkOptionPriceModelCheckoutAccess(input.priceModelId, isVipModelAccess);
            if (!modelAccess.allowed) return { success: false, message: modelAccess.reason || 'Modelo/categoria indisponível.' };
            // Preco do Modelo/Categoria e recalculado no servidor conforme a sessao VIP validada.
            if (modelAccess.effectivePrice) input.price = modelAccess.effectivePrice;
          }

          // Promoção geral sempre vence os descontos de cupom, VIP e revendedor.
          // O backend não confia no valor enviado pelo navegador.
          const globalPromo = parseGlobalPromotionConfig(await getSetting("global_promotion_config_v1"));
          if (globalPromotionOverridesIndividual(globalPromo)) {
            if (!input.optionId || !input.productId) {
              return { success: false, message: "Seleção do produto ausente. Reabra a compra para confirmar a promoção geral." };
            }
            const availableOptions = await listProductOptions(input.productId);
            const option = availableOptions.find(row => row.id === input.optionId && row.isActive === 1);
            if (!option) return { success: false, message: "Este produto não está disponível para a promoção geral." };
            let source: { price: string; originalPrice?: string | null } = option;
            if (input.priceModelId) {
              const models = await import("./routers/optionPriceModels");
              const rows = await models.getActiveOptionPriceModelsForPromotion([input.optionId]);
              const selected = rows.find(row => row.id === input.priceModelId);
              if (!selected) return { success: false, message: "Categoria de preço indisponível." };
              source = selected;
            } else if (input.warrantyTierId) {
              const tiers = await listWarrantyTiers(input.optionId);
              const tier = tiers.find(row => row.id === input.warrantyTierId && row.isActive === 1);
              if (!tier) return { success: false, message: "Garantia de preço indisponível." };
              source = tier;
            }
            const promotionalPricing = calculateGlobalPromotionPrice(source, globalPromo);
            input.price = promotionalPricing.final;
            promotionalOrderAtCheckout = promotionalPricing.applied && promotionalPricing.savingsCents > 0;
            input.couponCode = undefined;
            input.cartCouponCode = undefined;
            input.cartCouponDiscount = undefined;
            input.resellerDiscountApplied = undefined;
            // O total do carrinho deve ser recomputado no cliente e validado pelo
            // servidor de cada item, sem aceitar um desconto complementar.
          }

          if (!globalPromotionOverridesIndividual(globalPromo) && input.optionId && input.productId) {
            const options = await listProductOptions(input.productId);
            const opt = options.find(o=>o.id===input.optionId && o.isActive===1);
            if (opt) {
              if (input.priceModelId) {
                const models=await import("./routers/optionPriceModels");
                const rows=await models.getActiveOptionPriceModelsForPromotion([input.optionId]);
                promotionalOrderAtCheckout=hasActiveProductPromotion(rows.find(m=>m.id===input.priceModelId));
              } else if (input.warrantyTierId) {
                const tiers=await listWarrantyTiers(input.optionId);
                promotionalOrderAtCheckout=hasActiveProductPromotion(tiers.find(t=>t.id===input.warrantyTierId));
              } else promotionalOrderAtCheckout=hasActiveProductPromotion(opt);
            }
          }
          // Cupom: o servidor é a fonte oficial do valor final.
          // Nunca confia no desconto calculado pelo navegador.
          if (!usingValidra && !globalPromotionOverridesIndividual(globalPromo) && input.couponCode) {
            // Mesmo que o navegador omita o produto, um cupom restrito nao passa.
            const couponCheck = await validateCoupon(input.couponCode, [input.productId || 0], [input.optionId || 0]);
            if (!couponCheck.valid || !couponCheck.discountType || couponCheck.discountValue == null) {
              return { success: false, message: couponCheck.reason || 'Cupom inválido ou indisponível.' };
            }
            if (couponCheck.productId != null) {
              const selectedOptions = input.optionId ? await listProductOptions(couponCheck.productId) : [];
              if (!selectedOptions.some(option => option.id === input.optionId && option.isActive === 1)) {
                return { success: false, message: 'Este cupom só pode ser usado com uma opção do produto ' + (couponCheck.productName || 'selecionado') + '.' };
              }
            }
            // Qualquer compra com cupom valido segue a regra de promocao: sem indicacao.
            // A atribuicao sera congelada como nao_elegivel, impedindo pagamento posterior.
            couponAppliedAtCheckout = true;
            promotionalOrderAtCheckout = true;

            const parseMoney = (value?: string | null) => {
              if (!value) return 0;
              const cleaned = String(value).replace(/[^0-9,.-]/g, '');
              if (cleaned.includes(',')) return Number(cleaned.replace(/\./g, '').replace(',', '.')) || 0;
              return Number(cleaned) || 0;
            };
            const formatMoney = (value: number) => `R$ ${Math.max(0, value).toFixed(2).replace('.', ',')}`;
            const calcDiscount = (base: number) => {
              if (base <= 0) return 0;
              const raw = couponCheck.discountType === 'percentage'
                ? base * Number(couponCheck.discountValue) / 100
                : Number(couponCheck.discountValue);
              return Math.min(base, Math.max(0, raw));
            };

            if (input.cartGroupId) {
              const officialCartBase = Math.max(0, Number(input.cartTotal || 0));
              if (officialCartBase <= 0) {
                return { success: false, message: 'Não foi possível validar o total do carrinho para aplicar o cupom.' };
              }
              const officialDiscount = calcDiscount(officialCartBase);
              input.cartTotal = officialCartBase;
              input.cartCouponCode = input.couponCode.trim().toUpperCase();
              input.cartCouponDiscount = officialDiscount;
            } else {
              // Preservar checkout manual. Somente o ColombiaBot valida o preço-base
              // pelo catálogo, evitando desconto duplicado no próprio assistente.
              let officialBase = parseMoney(input.originalPrice || input.price);
              if (input.botSubmissionKey) {
                let botCatalogPrice = input.price || '';
                if (input.productId && input.optionId) {
                  const availableOptions = await listProductOptions(input.productId);
                  const selectedOption = availableOptions.find(row => row.id === input.optionId && row.isActive === 1);
                  if (!selectedOption) return { success: false, message: 'Produto indisponível para o cupom.' };
                  if (!input.priceModelId) botCatalogPrice = String(selectedOption.price || '');
                }
                officialBase = parseMoney(botCatalogPrice);
              }
              if (officialBase <= 0) {
                return { success: false, message: 'Não foi possível validar o valor do pedido para aplicar o cupom.' };
              }
              const officialDiscount = calcDiscount(officialBase);
              const officialFinal = Math.max(0, officialBase - officialDiscount);
              input.price = formatMoney(officialFinal);
              // Reutiliza os campos já existentes para o ADM exibir a composição do preço.
              input.cartTotal = officialBase;
              input.cartCouponCode = input.couponCode.trim().toUpperCase();
              input.cartCouponDiscount = officialDiscount;
            }
          }

          validraContext = usingValidra ? await (await import("./validraCheckoutPricing")).resolveValidraSingleCheckout(input, isVipModelAccess) : null;
          if (validraContext) {
            input.phone = validraContext.phone;
            input.service = validraContext.service;
            input.nameOption = validraContext.nameOption;
            input.price = validraContext.price;
            if (validraContext.coupon) {
              input.couponCode = validraContext.coupon.code;
              input.originalPrice = "R$ " + (validraContext.coupon.baseCents / 100).toFixed(2).replace(".", ",");
              input.cartTotal = validraContext.coupon.baseCents / 100;
              input.cartCouponCode = validraContext.coupon.code;
              input.cartCouponDiscount = validraContext.coupon.discountCents / 100;
              couponAppliedAtCheckout = true;
              promotionalOrderAtCheckout = true;
            }
            input.paymentProof = undefined;
            input.paymentProofUrl = undefined;
            input.paymentProofMime = undefined;
          }
          }

          const emailTo = await getSetting('email_to') || 'h2@h2colombiano.com';
          const whatsappNumberRaw = await getSetting('whatsapp_number') || '5511978307371';
          const whatsappNumber = whatsappNumberRaw.replace(/[^\d+]/g, '');

          // Helper para enviar email com timeout de 20s (evita travar a requisição)















          const sendEmailWithTimeout = async (mailOptions: { from?: string; to: string; subject: string; html: string; text?: string; attachments?: any[] }, label: string): Promise<boolean> => {
            try {
              await Promise.race([
                sendMailDirect(mailOptions),
                new Promise<never>((_, reject) => setTimeout(() => reject(new Error(`Timeout: ${label}`)), 20000)),
              ]);
              return true;
            } catch (e) {
              console.error(`[Email] ${label} falhou:`, e);
              return false;
            }
          };







          // URL já enviada pelo fluxo novo; o upload base64 legado só ocorre após persistência.
          let paymentProofUrl = input.paymentProofUrl || '';

          // Parse e normaliza respostas. Áudios nunca recebem URL confiada do navegador:
          // a referência é construída a partir dos rascunhos validados no banco.
          let parsedAnswers: Array<{ question: string; answer: string; questionId?: number; answerType?: string; depth?: number; optionsMeta?: string; audioUrl?: string; durationSeconds?: number }> = [];
          if (input.answers) {
            try { parsedAnswers = JSON.parse(input.answers); } catch { /* ignore */ }
          }
          // As mesmas respostas bloqueadas pelo ADM devem ser recusadas no servidor.
          // Proteção exclusiva do ColombiaBot; não alterar checkout manual.
          if (input.botSubmissionKey && input.optionId && parsedAnswers.length > 0) {
            const normalizeAnswer = (value: unknown) => String(value || '')
              .normalize('NFD').replace(/[\u0300-\u036f]/g, '')
              .trim().replace(/\s+/g, ' ').toUpperCase();
            const configured = await getSetting('question_blocking_manifest_rules_v1');
            let blockingRules: any[] = [];
            try {
              const parsed = JSON.parse(String(configured || '[]'));
              if (Array.isArray(parsed)) blockingRules = parsed;
            } catch { /* reter regras legadas armazenadas nas opções */ }
            const optionQuestions = await listOptionQuestions(input.optionId);
            for (const answer of parsedAnswers) {
              const questionId = Number(answer.questionId);
              if (!Number.isInteger(questionId) || questionId <= 0) continue;
              const question = optionQuestions.find(q => q.id === questionId && q.fieldType === 'select');
              if (!question) continue;
              const choice = normalizeAnswer(answer.answer);
              const restricted = blockingRules.some(rule => rule?.enabled !== false &&
                Number(rule?.questionId) === questionId &&
                normalizeAnswer(rule?.answer) === choice);
              let legacyRestricted = false;
              try {
                const opts = JSON.parse(String(question.options || '[]'));
                if (Array.isArray(opts)) legacyRestricted = opts.some((item: any) =>
                  item && typeof item === 'object' && item.blocking === true &&
                  normalizeAnswer(item.label) === choice);
              } catch { /* opções legadas sem metadados */ }
              if (restricted || legacyRestricted) {
                return { success: false, message: 'Uma resposta não permite continuar com este pedido. Volte e revise as opções.' };
              }
            }
          }
          let audioDraftsForOrder: Awaited<ReturnType<typeof getQuestionAudioDraftsByIds>> = [];
          // Produto e opção são usados também por pedidos comuns. Só iniciar a
          // validação de áudio quando o cliente efetivamente enviou uma referência
          // de fluxo ou rascunho de áudio.
          const hasAudioSubmission = Boolean(input.questionAudioFlowId || input.audioDraftIds?.length);
          if(recoverySnapshot){
            audioDraftsForOrder=recoverySnapshot.audioDrafts;
          }else if (hasAudioSubmission) {
            if (!input.productId || !input.optionId || !input.questionAudioFlowId) {
              return { success: false, message: 'Dados incompletos para validar a resposta em áudio.' };
            }
            const audioAccess = await validateQuestionAudioAccess({ phone: input.phone, accessCode: input.accessCode, cpToken: input.cpToken });
            audioDraftsForOrder = await getQuestionAudioDraftsByIds(input.audioDraftIds || []);
            const uniqueDraftIds = Array.from(new Set(input.audioDraftIds || []));
            if (audioDraftsForOrder.length !== uniqueDraftIds.length) {
              return { success: false, message: 'Uma resposta de áudio não foi encontrada ou expirou. Grave novamente.' };
            }
            const questions = await listOptionQuestions(input.optionId);
            const answersByQuestion = new Map(parsedAnswers.filter(a => a?.questionId).map(a => [a.questionId!, String(a.answer || '')]));
            const draftByQuestion = new Map(audioDraftsForOrder.map(d => [d.questionId, d]));
            for (const draft of audioDraftsForOrder) {
              const question = questions.find(q => q.id === draft.questionId);
              if (!question || question.fieldType !== 'audio' || question.productId !== input.productId || draft.flowId !== input.questionAudioFlowId || draft.customerPhone !== audioAccess.phone || draft.productId !== input.productId || draft.optionId !== input.optionId || new Date(draft.expiresAt) < new Date()) {
                return { success: false, message: 'A resposta em áudio não corresponde ao pedido atual.' };
              }
            }
            for (const question of questions.filter(q => q.fieldType === 'audio' && q.isRequired === 1)) {
              const parentAnswer = question.parentQuestionId ? (answersByQuestion.get(question.parentQuestionId) || '') : '';
              const visible = !question.parentQuestionId || (!question.triggerOption ? !!parentAnswer : parentAnswer === question.triggerOption);
              if (visible && !draftByQuestion.has(question.id)) {
                return { success: false, message: `Grave o áudio obrigatório: ${question.question}` };
              }
            }
            const audioByQuestion = new Map(audioDraftsForOrder.map(d => [d.questionId, d]));
            parsedAnswers = parsedAnswers.map(answer => {
              const draft = answer.questionId ? audioByQuestion.get(answer.questionId) : undefined;
              return draft ? { ...answer, answer: 'Áudio anexado', answerType: 'audio', audioUrl: draft.audioUrl, durationSeconds: draft.durationSeconds } : answer;
            });
            for (const draft of audioDraftsForOrder) {
              if (!parsedAnswers.some(a => a.questionId === draft.questionId)) {
                const question = questions.find(q => q.id === draft.questionId);
                if (question) parsedAnswers.push({ question: question.question, questionId: question.id, answer: 'Áudio anexado', answerType: 'audio', audioUrl: draft.audioUrl, durationSeconds: draft.durationSeconds, depth: 0 });
              }
            }
            input.answers = parsedAnswers.length > 0 ? JSON.stringify(parsedAnswers) : undefined;
          }

          // Gerar prefixo do nome do documento baseado no docNameMode
          const docPrefix = (() => {
            const mode = input.docNameMode || 'none';
            const name = input.clientName || 'cliente';
            if (mode === 'first_name') return name.split(' ')[0].toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]/gi, '');
            if (mode === 'full_name') return name.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/\s+/g, '-').replace(/[^a-z0-9-]/gi, '');
            if (mode === 'random') return Math.random().toString(36).substring(2, 10);
            if (mode === 'custom' && input.docCustomName) return input.docCustomName.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/\s+/g, '-').replace(/[^a-z0-9-]/gi, '');
            return '';
          })();
          const prefix = docPrefix ? `${docPrefix}-` : '';

          // Salvar todos os documentos no S3 e registrar no banco (orderFiles)
          const docListHtml: string[] = [];
          // Função auxiliar para salvar arquivo no S3 e no banco
          const saveDocToStorage = async (label: string, data: string, mime: string, regId: number, phone: string) => {
            try {
              const r = resolveFileExt(mime);
              const safeLabel = label.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/\s+/g, '-').replace(/[^a-z0-9-]/gi, '');
              const randomSuffix = Math.random().toString(36).substring(2, 10);
              const fileKey = `order-docs/${phone}-${safeLabel}-${randomSuffix}.${r.ext}`;
              const { url } = await storagePut(fileKey, Buffer.from(data, 'base64'), r.contentType);
              await addOrderFile({ registrationId: regId, customerPhone: phone, label, fileUrl: url, fileKey, mimeType: r.contentType });
              docListHtml.push(`<li>${label}: <a href="${url}">Ver</a></li>`);
            } catch (e) {
              console.error(`[S3] Erro ao salvar documento "${label}":`, e);
              docListHtml.push(`<li>${label}: erro ao salvar</li>`);
            }
          };

          // Obter registrationId para associar os arquivos
          // Garantir que temos o phone: usar input.phone ou extrair do cpToken
          const effectivePhone = (input.phone || cpTokenPhone || '').replace(/\D/g, '');

          // O lock é adquirido somente após as validações de produto, sessão, cupom e áudios.
          // Uma segunda instância nunca deve executar persistência nem efeitos colaterais.
          if (input.botSubmissionKey) {
            const botDb = await (await import('./db')).getDb();
            if (!botDb) return { success: false, message: 'Serviço temporariamente indisponível. Seu pedido não foi enviado.' };
            const claim = await claimColombiaBotSubmission(botDb, input.botSubmissionKey, {
              phone: input.phone || cpTokenPhone || '',
              productId: input.productId,
              optionId: input.optionId,
              priceModelId: input.priceModelId,
            });
            if (claim.kind === "duplicate") {
              return {
                success: true,
                message: 'Este pedido já foi registrado anteriormente. Nenhum pedido duplicado foi criado.',
                registrationId: claim.registrationId,
                finalPrice: claim.pricePaid,
                scheduleUrl: null,
              };
            }
            if (claim.kind === "pending") {
              return { success: false, message: 'Seu pedido já está em processamento ou precisa de conferência. Consulte /acompanhar antes de tentar novamente.', pendingReview: true };
            }
            if (claim.kind === "conflict") {
              return { success: false, message: 'Os dados desta tentativa mudaram. Recomece o atendimento para gerar uma nova solicitação.' };
            }
            claimedBotDb = botDb;
            claimedBotRequestKey = input.botSubmissionKey;
          }

          let persistedOrder: Awaited<ReturnType<typeof persistPublicOrder>> | undefined;
          let persistenceDb: any;
          let outerRegId: number | undefined;
          try {
            persistenceDb = await (await import('./db')).getDb();
            if (persistenceDb && effectivePhone) {
              if (validraContext && input.validraAttemptId) {
                const { runValidraCheckout } = await import("./validraCheckout");
                if(!recoverySnapshot){
                  const {cpToken:_token,accessCode:_code,...purchase}=input;
                  recoverySnapshot={version:1,input:purchase,pricing:validraContext,audioDrafts:audioDraftsForOrder,promotionalOrderAtCheckout,couponAppliedAtCheckout};
                }
                const purchaseDigest=await reserveValidraRecovery(recoverySnapshot,VALIDRA_CHECKOUT_READY&&paymentProvider==="validrapay"&&!ctx.validraRecovery,pilot);
                const paymentInput={
                  externalId:input.validraAttemptId,customerId:validraContext.customerId,purchaseDigest,amountCents:validraContext.amountCents,coupon:validraContext.coupon,
                  order:{effectivePhone,clientName:input.clientName,serviceName:input.service,serviceOption:input.nameOption,productId:input.productId,answers:input.answers},
                };
                const outcome=ctx.validraRecovery?await (async()=>{
                  const paid=await (await import("./validraOrderPersistence")).persistPaidValidraOrder(paymentInput,undefined,ctx.validraRecovery!.charge);
                  return paid.duplicate?{kind:"duplicate" as const,registrationId:paid.registrationId}:{kind:"persisted" as const,order:paid};
                })():await runValidraCheckout(paymentInput,VALIDRA_CHECKOUT_READY&&paymentProvider==="validrapay",undefined,pilot);
                if(outcome.kind==="terminal")return {success:false,validraExpired:true,message:"Pix vencido sem pagamento. Inicie uma nova compra."};
                if(outcome.kind==="payment")return {success:false,message:"Aguardando confirmação do PIX.",validraPayment:outcome.payment};
                if(outcome.kind==="duplicate")return {success:false,pendingReview:true,message:"Pagamento recebido. Consulte o pedido; não pague novamente."};
                persistedOrder=outcome.order;
              } else persistedOrder = await persistPublicOrder({
                effectivePhone,
                cpTokenValid,
                accessCode: input.accessCode,
                generalPassword: process.env.SITE_GENERAL_PASSWORD || '',
                clientName: input.clientName,
                serviceName: input.service,
                serviceOption: input.nameOption,
                productId: input.productId ?? null,
                pricePaid: input.price || null,
                answers: input.answers,
              }, {
                store: createSqlOrderPersistenceStore(persistenceDb),
                addOrderStatus,
                generateOrderNumber,
              });
              outerRegId = persistedOrder.registrationId;
              if (input.vipInstallmentCheckoutToken && outerRegId) {
                try {
                  await bindVipInstallmentCheckoutOrder({
                    checkoutToken: input.vipInstallmentCheckoutToken,
                    registrationId: outerRegId,
                    customerPhone: effectivePhone,
                  });
                } catch (vipBindError) {
                  console.error('[VIP Installments] Pedido persistido, mas vínculo imediato da reserva falhou:', vipBindError);
                }
              }
              console.log('[OrderStatus] Pedido persistido antes das notificações - regId:', outerRegId, 'status:', persistedOrder.initialStatus, 'orderStatusId:', persistedOrder.orderStatusId);
            }
          } catch (e) {
            console.error('[OrderStatus] Erro ao persistir pedido antes das notificações:', e);
            if (validraContext?.coupon && ["validra_coupon_unavailable","validra_coupon_terminal"].includes(String((e as Error)?.message))) return { success:false, validraCouponRetry:true as const, message:"Cupom indisponível ou PIX expirado/cancelado. Revise o cupom antes de iniciar uma nova tentativa." };
            if (validraContext) return { success: false, message: String((e as Error)?.message) === "validra_wait_before_retry" ? "Aguarde 5 segundos para consultar novamente." : "Não foi possível confirmar esta tentativa. Não faça outro PIX; consulte novamente ou fale com o suporte." };
          }
          if (!isPersistedPublicOrder(persistedOrder)) {
            console.error('[OrderStatus] Pedido rejeitado: registrationId/status inicial não foram persistidos.');
            if (claimedBotDb && claimedBotRequestKey) {
              await flagColombiaBotSubmissionForReview(claimedBotDb, claimedBotRequestKey);
            }
            if (claimedBotRequestKey) {
              return { success: false, message: 'Não foi possível confirmar o registro. Consulte /acompanhar antes de fazer outra tentativa.', pendingReview: true };
            }
            return { success: false, message: 'Não foi possível registrar o pedido. Tente novamente; nenhum pedido foi confirmado.' };
          }
          // Registrar os IDs idempotentes imediatamente após a gravação do status.
          // Uma falha nos e-mails ou no financeiro nunca poderá reabrir o pedido.
          if (claimedBotDb && claimedBotRequestKey) {
            await confirmColombiaBotSubmission(claimedBotDb, claimedBotRequestKey, {
              registrationId: persistedOrder.registrationId,
              orderStatusId: persistedOrder.orderStatusId,
              pricePaid: input.price || null,
            });
          }
          try {
            if (!cpTokenValid) await consumeAccessCode(input.accessCode || '', input.phone);
          } catch (e) { console.error('[AccessCode] Erro ao consumir após persistência:', e); }

          const docRegId = persistedOrder.registrationId;

          // Declarado aqui para ser devolvido ao cliente; a criação da agenda é
          // executada somente depois de todas as rotinas existentes do pedido.
          let automaticScheduleUrl: string | undefined;

          // Comprovante PIX legado: só enviar ao R2 depois da persistência confirmada.
          if (!paymentProofUrl && input.paymentProof) {
            try {
              const proofMime = input.paymentProofMime || 'image/jpeg';
              const proofExt = proofMime === 'application/pdf' ? 'pdf' : proofMime === 'image/png' ? 'png' : 'jpg';
              const randomSuffix = Math.random().toString(36).substring(2, 10);
              const fileKey = `comprovantes/${input.clientName.replace(/\s+/g, '-')}-${randomSuffix}.${proofExt}`;
              const { url } = await storagePut(fileKey, Buffer.from(input.paymentProof, 'base64'), proofMime);
              paymentProofUrl = url;
            } catch (uploadError) {
              console.error('[S3] Erro ao fazer upload do comprovante:', uploadError);
            }
          }

          // Documentos dinâmicos (novo sistema)
          // Suporta tanto base64 (legado) quanto URL já enviada via /api/upload/client-file
          if (input.documents && input.documents.length > 0) {
            for (const doc of input.documents) {
              if (doc.url) {
                // Arquivo já enviado: apenas registrar no banco
                try {
                  const proofKey = doc.fileKey || doc.url.replace('/manus-storage/', '');
                  await addOrderFile({ registrationId: docRegId, customerPhone: effectivePhone || 'desconhecido', label: doc.label, fileUrl: doc.url, fileKey: proofKey, mimeType: doc.mime || 'image/jpeg' });
                  docListHtml.push(`<li>${doc.label}: <a href="${doc.url}">Ver</a></li>`);
                } catch (e) { console.error(`[OrderFiles] Erro ao registrar doc "${doc.label}":`, e); }
              } else if (doc.data) {
                // Arquivo em base64: fazer upload
                await saveDocToStorage(doc.label, doc.data, doc.mime || 'image/jpeg', docRegId, effectivePhone || 'desconhecido');
              }
            }
          }

          // Campos legados (compatibilidade com dados antigos)
          if (input.profilePhoto) {
            await saveDocToStorage('Foto de Perfil', input.profilePhoto, 'image/jpeg', docRegId, input.phone || 'desconhecido');
          }
          if (input.carDocument) {
            await saveDocToStorage('Documento do Carro', input.carDocument, input.carDocumentMime || 'image/jpeg', docRegId, input.phone || 'desconhecido');
          }
          if (input.alvara) {
            await saveDocToStorage('Alvará', input.alvara, input.alvaraMime || 'image/jpeg', docRegId, input.phone || 'desconhecido');
          }
          if (input.condutaxi) {
            await saveDocToStorage('Condutaxi', input.condutaxi, input.condutaxiMime || 'image/jpeg', docRegId, input.phone || 'desconhecido');
          }

          // Comprovante PIX: registrar no banco (URL já obtida acima)
          if (paymentProofUrl) {
            try {
              const proofMime2 = input.paymentProofMime || 'image/jpeg';
              const proofKey = paymentProofUrl.replace('/manus-storage/', '');
              await addOrderFile({ registrationId: docRegId, customerPhone: effectivePhone || 'desconhecido', label: 'Comprovante PIX', fileUrl: paymentProofUrl, fileKey: proofKey, mimeType: proofMime2 });
              docListHtml.push(`<li>Comprovante PIX: <a href="${paymentProofUrl}">Ver</a></li>`);
            } catch (e) { console.error('[OrderFiles] Erro ao registrar comprovante:', e); }
          }

          // Montar seção de serviços (carrinho ou item único)
          const isCartOrder = !!(input.cartGroupId && (input.cartItemCount ?? 1) > 1);
          let servicoHtml = '';
          if (isCartOrder && input.cartItems) {
            try {
              const cartItemsList = JSON.parse(input.cartItems) as Array<{ service: string; nameOption: string; price: string }>;
              servicoHtml = `<h3>CARRINHO (${cartItemsList.length} itens)</h3>` +
                cartItemsList.map((ci, idx) => `<p><strong>${idx + 1}. ${ci.service}</strong> — ${ci.nameOption} — ${ci.price}</p>`).join('') +
                (input.cartCouponCode ? `<p><strong>Cupom:</strong> ${input.cartCouponCode} (desconto: R$ ${(input.cartCouponDiscount ?? 0).toFixed(2).replace('.', ',')})</p>` : '') +
                (input.cartTotal ? `<p><strong>Total Pago:</strong> R$ ${(input.cartTotal - (input.cartCouponDiscount ?? 0)).toFixed(2).replace('.', ',')}</p>` : '');
            } catch { servicoHtml = `<p><strong>Serviço:</strong> ${input.service}</p><p><strong>Opção:</strong> ${input.nameOption}</p>`; }
          } else {
            servicoHtml = `<p><strong>Serviço:</strong> ${input.service}</p><p><strong>Opção:</strong> ${input.nameOption}</p>`;
          }

          // Extrair URLs dos documentos para o template
          const docLinks: { label: string; url: string }[] = [];
          for (const html of docListHtml) {
            const labelMatch = html.match(/^<li>([^:]+):/);
            const urlMatch = html.match(/href="([^"]+)"/);
            if (labelMatch && urlMatch) docLinks.push({ label: labelMatch[1], url: urlMatch[1] });
          }

          const emailBranding = await getEmailBranding();

          const emailContent = emailNovoPedidoAdmin({
            ...emailBranding,
            clientName: input.clientName,
            phone: input.phone || 'Não informado',
            service: input.service,
            option: input.nameOption,
            email: input.email,
            city: input.city || undefined,
            referrer: input.referrerName ? `${input.referrerName}${input.referrerPhone ? ` (${input.referrerPhone})` : ''}` : undefined,
            carDocumentYear: input.carDocumentYear || undefined,
            paymentProofUrl: paymentProofUrl || undefined,
            answers: parsedAnswers.length > 0 ? parsedAnswers : undefined,
            documents: docLinks.length > 0 ? docLinks : undefined,
          });

          // As notificações só podem ser disparadas depois da persistência confirmada.
          let emailSent = false;
          const notifyAdminAfterPersistence = async () => {
            // Enviar email admin com timeout (não-bloqueante)
            emailSent = await sendEmailWithTimeout({
            from: '"H2 COLOMBIANO" <h2@h2colombiano.com>',
            to: emailTo,
            subject: `Novo Pedido - ${input.service} - ${input.clientName}`,
            html: emailContent,
          }, 'email admin');
          if (emailSent) console.log('[Email] Enviado com sucesso para:', emailTo);

          // WhatsApp notification
          try {
            // Montar mensagem completa do WhatsApp
            let whatsappMsg = `NOVO PEDIDO - H2 COLOMBIANO`;

            // Quem indicou (apenas se preenchido)
            if (input.referrerName || input.referrerPhone) {
              whatsappMsg += `\nQUEM INDICOU:`;
              if (input.referrerName) whatsappMsg += `\nNome: ${input.referrerName}`;
              if (input.referrerPhone) whatsappMsg += `\nTelefone: ${input.referrerPhone}`;
            }

            // Dados do cliente
            whatsappMsg += `\nCLIENTE:`;
            whatsappMsg += `\nNome: ${input.clientName}`;
            if (input.phone) whatsappMsg += `\nTelefone: ${input.phone}`;
            if (input.city) whatsappMsg += `\nCidade: ${input.city}`;

            // Serviços (carrinho ou item único)
            if (isCartOrder && input.cartItems) {
              try {
                const cartItemsList2 = JSON.parse(input.cartItems) as Array<{ service: string; nameOption: string; price: string }>;
                const totalItens = cartItemsList2.length;
                cartItemsList2.forEach((ci, idx) => {
                  whatsappMsg += `\n\n====== PEDIDO ${idx + 1} DE ${totalItens} ======`;
                  whatsappMsg += `\nServico: ${ci.service}`;
                  whatsappMsg += `\nOpcao: ${ci.nameOption}`;
                  whatsappMsg += `\nValor: ${ci.price}`;
                });
                const totalPago = (input.cartTotal ?? 0) - (input.cartCouponDiscount ?? 0);
                if (totalPago > 0) whatsappMsg += `\n\nValor Total: ${totalPago.toFixed(2).replace('.', ',')}` ;
                if (input.cartCouponCode) whatsappMsg += `\nCupom: ${input.cartCouponCode}`;
              } catch (_e) {
                whatsappMsg += `\n\nServico: ${input.service}\nOpcao: ${input.nameOption}`;
                if (input.price) whatsappMsg += `\nValor: ${input.price}`;
              }
            } else {
              whatsappMsg += `\n\nServico: ${input.service}`;
              whatsappMsg += `\nOpcao: ${input.nameOption}`;
              if (input.price) whatsappMsg += `\nValor: ${input.price}`;
            }

            // Comprovante PIX
            whatsappMsg += `\nComprovante PIX: ${paymentProofUrl ? 'Enviado' : 'Nao enviado'}`;

            // Respostas do formulário
            if (input.answers) {
              try {
                const answersArr = JSON.parse(input.answers) as { question: string; answer: string; depth?: number }[];
                if (answersArr.length > 0) {
                  whatsappMsg += `\n\nRESPOSTAS DO FORMULARIO:`;
                  answersArr.forEach(a => {
                    const depth = a.depth || 0;
                    whatsappMsg += `\n-------------------------`;
                    if (depth === 0) {
                      whatsappMsg += `\n*************************`;
                      whatsappMsg += `\n${a.question}`;
                      whatsappMsg += `\n${a.answer}`;
                    } else {
                      // Sub-pergunta: indentar com seta para mostrar hierarquia
                      const indent = '  '.repeat(depth);
                      whatsappMsg += `\n${indent}\u21b3 ${a.question}`;
                      whatsappMsg += `\n${indent}  ${a.answer}`;
                    }
                  });
                  whatsappMsg += `\n-------------------------`;
                  whatsappMsg += `\n*************************`;
                }
              } catch { /* ignore */ }
            }

            // Documentos
            if (docListHtml.length > 0) {
              whatsappMsg += `\n\nARQUIVOS:`;
              // Extrair URLs do HTML dos documentos
              docListHtml.forEach(docHtml => {
                const labelMatch = docHtml.match(/<li>([^:]+):/i);
                const urlMatch = docHtml.match(/href="([^"]+)"/);
                if (labelMatch && urlMatch) {
                  whatsappMsg += `\n-------------------------`;
                  whatsappMsg += `\n*************************`;
                  whatsappMsg += `\n${labelMatch[1].trim()}`;
                  whatsappMsg += `\n${urlMatch[1]}`;
                }
              });
              whatsappMsg += `\n-------------------------`;
              whatsappMsg += `\n*************************`;
            }

                        const whatsappUrl = `https://wa.me/${whatsappNumber}?text=${encodeURIComponent(whatsappMsg)}`;
            console.log('[WhatsApp] Notificacao disponivel em:', whatsappUrl);
          } catch (whatsappError) {
            console.error('[WhatsApp] Erro:', whatsappError);
          }
          };

          // A persistência e o status inicial já foram confirmados antes dos side effects restantes.
          const regId = persistedOrder.registrationId;
          const createdOrderStatus = { id: persistedOrder.orderStatusId };

          // Congelar a sequência escolhida pelo produto no nascimento do pedido.
          // Falha nesta camada não cancela o pedido: o fluxo padrão permanece como fallback.
          try {
            const { assignOrderStatusFlow } = await import('./db');
            await assignOrderStatusFlow({
              registrationId: regId,
              orderStatusId: persistedOrder.orderStatusId,
              orderNumber: persistedOrder.orderNumber ?? null,
              productId: input.productId ?? null,
              optionId: input.optionId ?? null,
            });
            console.log('[StatusFlow] sequência congelada para o pedido', persistedOrder.orderNumber ?? regId);
          } catch (flowError) {
            console.error('[StatusFlow] falha ao congelar sequência:', flowError);
          }

          const previousOrderCount = persistedOrder.previousOrderCount;
          const orderNum = persistedOrder.orderNumber;
          const phoneDigits = effectivePhone;
          const db2 = persistenceDb;
                if (previousOrderCount === 0 && input.optionId) {
                  try {
                    const referredCustomer = await getCustomerByPhone(phoneDigits);
                    const referrerPhone = String(referredCustomer?.referredByPhone || '').replace(/\D/g, '');
                    if (referredCustomer && referrerPhone && referrerPhone !== phoneDigits) {
                      const referrer = await getCustomerByPhone(referrerPhone);
                      const optionRows = await db2.execute(sql`
                        SELECT id, productId, label, commissionValue
                        FROM productOptions WHERE id = ${input.optionId} LIMIT 1
                      `);
                      const option = (optionRows[0] as unknown as Array<{ id: number; productId: number; label: string; commissionValue: number }>)[0];
                      if (referrer && option && (promotionalOrderAtCheckout || Number(option.commissionValue || 0) > 0)) {
                        const { createReferralCommissionAttribution } = await import('./db');
                        await createReferralCommissionAttribution({
                          referrerCustomerId: referrer.id,
                          referrerPhone,
                          referrerName: referrer.name || referredCustomer.referredBy || null,
                          referredCustomerId: referredCustomer.id,
                          referredPhone: phoneDigits,
                          referredName: referredCustomer.name || input.clientName || null,
                          source: input.accessCode ? 'link_ou_codigo' : 'cadastro',
                          sourceReference: input.accessCode || null,
                          registrationId: regId,
                          orderStatusId: createdOrderStatus.id,
                          orderNumber: orderNum || null,
                          productId: option.productId,
                          optionId: option.id,
                          serviceName: input.service,
                          serviceOption: option.label || input.nameOption,
                          commissionValue: promotionalOrderAtCheckout ? 0 : Number(option.commissionValue),
                          promotionNoCommission: promotionalOrderAtCheckout,
                          couponApplied: couponAppliedAtCheckout,
                        });
                      }
                    }
                  } catch (commissionError) {
                    // O pedido não pode falhar se a atribuição de comissão encontrar uma inconsistência.
                    console.error('[ReferralCommission] Falha ao congelar comissão:', commissionError);
                  }
                }
                if (audioDraftsForOrder.length > 0) {
                  await createOrderQuestionAudioAnswers(audioDraftsForOrder.map(draft => ({
                    registrationId: regId,
                    orderStatusId: createdOrderStatus.id,
                    customerPhone: phoneDigits,
                    productId: draft.productId,
                    optionId: draft.optionId,
                    questionId: draft.questionId,
                    storageKey: draft.storageKey,
                    audioUrl: draft.audioUrl,
                    mimeType: draft.mimeType,
                    fileSize: draft.fileSize,
                    durationSeconds: draft.durationSeconds,
                  })));
                  await deleteQuestionAudioDrafts(audioDraftsForOrder.map(draft => draft.id));
                }
                // Persistência crítica de preço/cupom fica isolada dos campos opcionais.
                // Uma falha em revendedor nunca mais pode apagar o histórico do desconto.
                const hasPricingAudit = input.cartGroupId || input.cartTotal !== undefined || input.cartCouponCode || input.cartCouponDiscount !== undefined || input.cartItemIndex !== undefined;
                if (hasPricingAudit) {
                  try {
                    const cartGroupIdSql = input.cartGroupId ? `'${input.cartGroupId.replace(/'/g, "''")}'` : 'NULL';
                    const cartTotalSql = input.cartTotal !== undefined ? String(input.cartTotal) : 'NULL';
                    const cartCouponCodeSql = input.cartCouponCode ? `'${input.cartCouponCode.replace(/'/g, "''")}'` : 'NULL';
                    const cartCouponDiscountSql = input.cartCouponDiscount !== undefined ? String(input.cartCouponDiscount) : 'NULL';
                    const cartItemIndexSql = input.cartItemIndex !== undefined ? String(input.cartItemIndex) : '0';
                    await db2.execute(`UPDATE accessCodePhones SET cartGroupId = ${cartGroupIdSql}, cartTotal = ${cartTotalSql}, cartCouponCode = ${cartCouponCodeSql}, cartCouponDiscount = ${cartCouponDiscountSql}, cartItemIndex = ${cartItemIndexSql} WHERE id = ${regId}`);
                    console.log('[CouponAudit] preço/cupom persistidos', {
                      registrationId: regId,
                      orderNumber: orderNum,
                      cartTotal: input.cartTotal ?? null,
                      couponCode: input.cartCouponCode ?? null,
                      couponDiscount: input.cartCouponDiscount ?? null,
                      pricePaid: input.price ?? null,
                    });
                  } catch (e) {
                    console.error('[CouponAudit] FALHA CRÍTICA ao salvar preço/cupom:', e);
                  }
                }

                const hasResellerFields = input.thirdPartyName || input.thirdPartyPhone || input.resellerDiscountApplied !== undefined;
                if (hasResellerFields) {
                  try {
                    const thirdPartyNameSql = input.thirdPartyName ? `'${input.thirdPartyName.replace(/'/g, "''")}'` : 'NULL';
                    const thirdPartyPhoneSql = input.thirdPartyPhone ? `'${input.thirdPartyPhone.replace(/'/g, "''")}'` : 'NULL';
                    await db2.execute(`UPDATE accessCodePhones SET thirdPartyName = ${thirdPartyNameSql}, thirdPartyPhone = ${thirdPartyPhoneSql}, resellerDiscountApplied = ${input.resellerDiscountApplied ?? 'NULL'} WHERE id = ${regId}`);
                  } catch (e) {
                    console.error('[Reseller] Erro ao salvar dados opcionais do revendedor:', e);
                  }
                }

          await notifyOnlyAfterPersistence(persistedOrder, notifyAdminAfterPersistence);
          // Salvar/atualizar todos os dados do cliente ao finalizar pedido
          if (input.phone) {
            try {
              const existingCustomer = await getCustomerByPhone(input.phone);
              const customerData: { name?: string; email?: string; city?: string } = {};
              if (input.clientName) customerData.name = input.clientName;
              if (input.email) customerData.email = input.email;
              if (input.city) customerData.city = input.city;
              if (existingCustomer) {
                // Atualizar nome, cidade e email (sobrescreve apenas se fornecido)
                await updateCustomer(existingCustomer.id, customerData);
              } else {
                // Pedido não cria cadastro principal incompleto. O perfil principal
                // é criado somente pelo fluxo obrigatório (foto, e-mail, CPF e telefone).
                console.warn('[Customer] Pedido recebido sem cadastro principal completo; nenhum cliente técnico foi criado.', { phone: input.phone });
              }
            } catch (e) { console.error('[Customer] Erro ao salvar dados do cliente:', e); }
          }
          if (input.couponCode && !validraContext?.coupon) {
            const isSingleOrder = !input.cartGroupId;
            const isLastCartItem = !!input.cartGroupId
              && Number(input.cartItemCount || 0) > 0
              && Number(input.cartItemIndex ?? -1) === Number(input.cartItemCount) - 1;
            if (isSingleOrder || isLastCartItem) {
              try { await consumeCoupon(input.couponCode, input.clientName); } catch (e) { console.error('[Coupon] Erro:', e); }
            }
          }

          // O acompanhamento usa exclusivamente customerPassword (senha universal).
          // PINs antigos permanecem no banco apenas como histórico; nenhum novo PIN é gerado.

          // Manual keeps the original pending financial sale; the confirmed
          // Validra Pix was already recorded as paid in the order transaction.
          if (outerRegId && !validraContext) {
            try {
              // Extrair preço do nameOption (que pode conter tier de garantia)
              // Formato: "Nome Opção - Garantia: X corridas" ou apenas "Nome Opção"
              let saleValueCents = 0;
              // Usar input.price (enviado pelo frontend no momento da compra) como fonte primária
              if (input.price) {
                const priceFromInput = parseFloat(input.price.replace(/[^0-9,\.]/g, '').replace(',', '.'));
                if (priceFromInput > 0) saleValueCents = Math.round(priceFromInput * 100);
              }
              const dbFin = await (await import('./db')).getDb();
              if (dbFin && saleValueCents === 0) {
                // Extrair nome base da opção (antes do " - Garantia:")
                const baseOptionName = input.nameOption.split(' - Garantia:')[0].trim();
                const optRows = await dbFin.execute(sql.raw(
                  `SELECT price FROM productOptions WHERE label = '${baseOptionName.replace(/'/g, "''")}' LIMIT 1`
                ));
                const optArr = (optRows[0] as unknown as Array<{ price: string }>);
                if (optArr && optArr.length > 0) {
                  const priceStr = optArr[0].price || '0';
                  const numericPrice = parseFloat(priceStr.replace(/[^0-9,\.]/g, '').replace(',', '.'));
                  saleValueCents = Math.round(numericPrice * 100);
                }
                // Se há tier de garantia, buscar preço do tier
                if (input.nameOption.includes(' - Garantia:')) {
                  const tierPart = input.nameOption.split(' - Garantia:')[1]?.trim();
                  if (tierPart && baseOptionName) {
                    // Buscar tier pelo optionId e label
                    const tierRows = await dbFin.execute(sql.raw(
                      `SELECT wt.price FROM warrantyTiers wt
                       INNER JOIN productOptions po ON po.id = wt.optionId
                       WHERE po.label = '${baseOptionName.replace(/'/g, "''")}'
                       AND CONCAT(wt.warrantyValue, ' ', wt.warrantyType) LIKE '${tierPart.replace(/'/g, "''").substring(0, 30)}%'
                       LIMIT 1`
                    ));
                    const tierArr = (tierRows[0] as unknown as Array<{ price: string }>);
                    if (tierArr && tierArr.length > 0) {
                      const tierPriceStr = tierArr[0].price || '0';
                      const tierNumericPrice = parseFloat(tierPriceStr.replace(/[^0-9,\.]/g, '').replace(',', '.'));
                      if (tierNumericPrice > 0) saleValueCents = Math.round(tierNumericPrice * 100);
                    }
                  }
                }
              }
              await createFinancialSale({
                registrationId: outerRegId,
                customerName: input.clientName,
                customerPhone: input.phone ? input.phone.replace(/\D/g, '') : '',
                productName: input.service,
                productOption: input.nameOption,
                saleValue: saleValueCents,
                costValue: 0,
                paymentMethod: 'pix',
                status: 'pendente',
                saleDate: Date.now(),
                receivedDate: null,
                notes: null,
              });
              console.log('[Financeiro] Venda registrada automaticamente - regId:', outerRegId);
            } catch (e) { console.error('[Financeiro] Erro ao registrar venda:', e); }
          }

          // Somente após pedido, indicação/comissão, cupom, PIN e financeiro:
          // cria a agenda como efeito aditivo. Qualquer falha fica isolada e não
          // reverte nem interfere nas rotinas anteriores.
          if (input.autoScheduleOptionId && effectivePhone) {
            try {
              const automaticSchedule = await ensureAutomaticScheduleForOrder({
                registrationId: persistedOrder.registrationId,
                customerPhone: effectivePhone,
                optionId: input.autoScheduleOptionId,
                customerName: input.clientName || null,
                customerEmail: input.email || null,
                serviceName: input.service || null,
                subOrderIndex: 0,
              });
              automaticScheduleUrl = automaticSchedule.url;
            } catch (autoScheduleError) {
              console.error('[AutoSchedule] Pedido salvo, mas a liberação automática do agendamento falhou:', autoScheduleError);
            }
          }

          // Enviar email de confirmação ao cliente
          if (input.email) {
            try {
              const emailBranding = await getEmailBranding();
              let answersClientHtml = '';
              if (input.answers) {
                try {
                  const ans = JSON.parse(input.answers) as { question: string; answer: string; depth?: number }[];
                  if (ans.length > 0) {
                    answersClientHtml = `
                      <div style="margin:16px 0;">
                        <p style="color:#a855f7;font-weight:bold;font-size:14px;margin-bottom:8px;">📋 RESPOSTAS DO FORMULÂRIO</p>
                        ${ans.map(a => {
                          const d = a.depth || 0;
                          const ml = d * 16;
                          const prefix = d > 0 ? 'â" ³ ' : '';
                          return `<p style="color:#ccc;font-size:13px;margin:4px 0;margin-left:${ml}px;"><strong style="color:#ddd;">${prefix}${a.question}:</strong> ${a.answer}</p>`;
                        }).join('')}
                      </div>`;
                  }
                } catch { /* ignore */ }
              }
              await sendEmailWithTimeout({
                from: '"H2 COLOMBIANO" <h2@h2colombiano.com>',
                to: input.email,
                subject: `âÅ“"¦ Pedido Recebido — ${emailBranding.siteTitle}`,
                html: emailPedidoRecebidoCliente({
                  ...emailBranding,
                  customerName: input.clientName,
                  service: input.service,
                  orderNumber: undefined,
                  scheduleUrl: automaticScheduleUrl,
                }),
              }, 'email cliente');
              console.log('[Email] Confirmação enviada ao cliente:', input.email);
            } catch (clientEmailError) {
              console.error('[Email] Erro ao enviar confirmação ao cliente:', clientEmailError);
            }
          }

          if(validraContext&&input.validraAttemptId)await completeValidraRecovery(input.validraAttemptId);
          return {
            success: true,
            message: emailSent ? 'Pedido enviado com sucesso!' : 'Pedido registrado! (email será reenviado em breve)',
            registrationId: outerRegId ?? null,
            ...(input.botSubmissionKey ? { finalPrice: input.price ?? null } : {}),
            scheduleUrl: automaticScheduleUrl ?? null,
          };
        } catch (error) {
          console.error('Erro geral ao processar pedido:', error);
          if (claimedBotDb && claimedBotRequestKey) {
            try { await flagColombiaBotSubmissionForReview(claimedBotDb, claimedBotRequestKey); }
            catch (flagError) { console.error('[ColombiaBot] Falha ao sinalizar conferência:', flagError); }
            return { success: false, message: 'Não foi possível confirmar o pedido. Verifique /acompanhar; não reenvie automaticamente.', pendingReview: true };
          }
          return { success: false, message: 'Erro ao processar pedido' };
        }
      }),

    submitPaymentProof: publicProcedure
      .input(z.object({
        clientName: z.string(), service: z.string(),
        phone: z.string().optional(), city: z.string().optional(),
        paymentProof: z.string().min(1, 'Comprovante obrigatório'),
        paymentProofMime: z.string().optional(),
      }))
      .mutation(async ({ input }) => {
        try {
          const emailTo = await getSetting('email_to') || 'h2@h2colombiano.com';
          const spMime = input.paymentProofMime || 'image/jpeg';
          const spExt = spMime === 'application/pdf' ? 'pdf' : spMime === 'image/png' ? 'png' : 'jpg';
          let paymentProofUrl = '';
          try {
            const randomSuffix = Math.random().toString(36).substring(2, 10);
            const fileKey = `comprovantes/${input.clientName.replace(/\s+/g, '-')}-${randomSuffix}.${spExt}`;
            const { url } = await storagePut(fileKey, Buffer.from(input.paymentProof, 'base64'), spMime);
            paymentProofUrl = url;
          } catch (uploadError) { console.error('[S3] Erro:', uploadError); }
          const emailBranding = await getEmailBranding();
          await sendMailDirect({
            from: '"H2 COLOMBIANO" <h2@h2colombiano.com>',
            to: emailTo,
            subject: `COMPROVANTE PIX - ${input.service} - ${input.clientName}`,
            html: emailComprovantePix({
              ...emailBranding,
              clientName: input.clientName,
              phone: input.phone || 'Não informado',
              service: input.service,
              extra: [
                input.city ? `Cidade: ${input.city}` : '',
                paymentProofUrl ? `Comprovante: ${paymentProofUrl}` : '',
              ].filter(Boolean).join('\n'),
            }),
            attachments: [{ filename: `comprovante-pix.${spExt}`, content: Buffer.from(input.paymentProof, 'base64'), contentType: spMime }],
          });
          return { success: true, message: 'Comprovante enviado!', paymentProofUrl };
        } catch (error) {
          console.error('Erro ao enviar comprovante:', error);
          return { success: false, message: 'Erro ao enviar comprovante' };
        }
      }),

    uploadLoginImage: adminProcedure
      .input(z.object({ imageBase64: z.string().min(1), mimeType: z.string().optional() }))
      .mutation(async ({ input }) => {
        try {
          const mime = input.mimeType || 'image/jpeg';
          const ext = mime === 'image/png' ? 'png' : mime === 'image/webp' ? 'webp' : 'jpg';
          const suffix = Math.random().toString(36).substring(2, 10);
          const fileKey = `login/login-image-${suffix}.${ext}`;
          const { url } = await storagePut(fileKey, Buffer.from(input.imageBase64, 'base64'), mime);
          // Salvar no banco automaticamente
          await upsertSettings({ login_image_url: url });
          return { success: true, url };
        } catch (err) {
          console.error('[uploadLoginImage]', err);
          return { success: false, url: '' };
        }
      }),

    uploadGastosLogo: adminProcedure
      .input(z.object({ imageBase64: z.string().min(1), mimeType: z.string().optional() }))
      .mutation(async ({ input }) => {
        try {
          const mime = input.mimeType || 'image/jpeg';
          const ext = mime === 'image/png' ? 'png' : mime === 'image/webp' ? 'webp' : 'jpg';
          const suffix = Math.random().toString(36).substring(2, 10);
          const fileKey = `gastos/gastos-logo-${suffix}.${ext}`;
          const { url } = await storagePut(fileKey, Buffer.from(input.imageBase64, 'base64'), mime);
          await upsertSettings({ gastos_logo_url: url });
          return { success: true, url };
        } catch (err) {
          console.error('[uploadGastosLogo]', err);
          return { success: false, url: '' };
        }
      }),
    uploadHomeButtonLogo: adminProcedure
      .input(z.object({
        imageBase64: z.string().min(1).max(7_000_000),
        mimeType: z.enum(['image/jpeg', 'image/png', 'image/webp']).optional(),
        target: z.enum(['btn1', 'btn2', 'extra']),
      }))
      .mutation(async ({ input }) => {
        try {
          const mime = input.mimeType || 'image/jpeg';
          const ext = mime === 'image/png' ? 'png' : mime === 'image/webp' ? 'webp' : 'jpg';
          const fileKey = `home-buttons/${input.target}-${Date.now()}-${randomUUID()}.${ext}`;
          const { url } = await storagePut(fileKey, Buffer.from(input.imageBase64, 'base64'), mime);
          return { success: true, url };
        } catch (err) {
          console.error('[uploadHomeButtonLogo]', err);
          return { success: false, url: '' };
        }
      }),
    uploadBotAvatar: adminProcedure
      .input(z.object({ imageBase64: z.string().min(1), mimeType: z.string().optional() }))
      .mutation(async ({ input }) => {
        try {
          const mime = input.mimeType || 'image/jpeg';
          const ext = mime === 'image/png' ? 'png' : mime === 'image/webp' ? 'webp' : 'jpg';
          const suffix = Math.random().toString(36).substring(2, 10);
          const fileKey = `bot/bot-avatar-${suffix}.${ext}`;
          const { url } = await storagePut(fileKey, Buffer.from(input.imageBase64, 'base64'), mime);
          await upsertSettings({ bot_assistant_avatar: url });
          return { success: true, url };
        } catch (err) {
          console.error('[uploadBotAvatar]', err);
          return { success: false, url: '' };
        }
      }),
  }),

  // === CLIENTES (CADASTRO) ===
  registrationReview: router({
    mode: adminProcedure.query(() => getRegistrationReviewMode()),
    setMode: adminProcedure.input(z.object({ mode: z.enum(["automatico","manual"]) })).mutation(({ input }) => setRegistrationReviewMode(input.mode)),
    list: adminProcedure.query(() => listRegistrationReviews()),
    approve: adminProcedure.input(z.object({ customerId: z.number().int().positive() })).mutation(async ({ input }) => { await approveRegistration(input.customerId); return { success: true }; }),
  }),
  customers: router({
    routeReleaseModes: adminProcedure.query(async () => listRouteReleaseModes()),

    setRouteReleaseMode: adminProcedure
      .input(z.object({ route: z.enum(CUSTOMER_ROUTES), mode: z.enum(['automatico', 'manual']) }))
      .mutation(async ({ input, ctx }) => {
        const updatedBy = (ctx as any)?.user?.name || (ctx as any)?.user?.username || 'Administrador';
        const mode = await setRouteReleaseMode(input.route, input.mode, updatedBy);
        return { success: true, route: input.route, mode };
      }),

    getProfileUpdatePolicy: adminProcedure
      .input(z.object({ customerId: z.number().int().positive() }))
      .query(async ({ input }) => {
        const db = await (await import('./db')).getDb() as any;
        if (!db) throw new TRPCError({ code: 'INTERNAL_SERVER_ERROR', message: 'Banco indisponível' });
        const customerRows = await db.execute(sql`SELECT id, name, phone, email, cpf, cep, street, addressNumber, neighborhood, addressComplement, city, uf, profilePhotoUrl FROM customers WHERE id=${input.customerId} AND deletedAt IS NULL LIMIT 1`);
        const customer = (customerRows[0] as any[])?.[0];
        if (!customer) throw new TRPCError({ code: 'NOT_FOUND', message: 'Cliente não encontrado.' });
        return {
          policy: await getCustomerProfileUpdatePolicy(input.customerId),
          state: await getCustomerProfileUpdateState(customer),
        };
      }),

    setProfileUpdatePolicy: adminProcedure
      .input(z.object({
        customerId: z.number().int().positive(),
        enabled: z.boolean(),
        fields: z.array(z.string()),
      }))
      .mutation(async () => {
        throw new TRPCError({
          code: 'BAD_REQUEST',
          message: 'A atualização cadastral é automática e só ocorre quando faltam dados obrigatórios.',
        });
      }),

    // O H2 Score pertence ao customerId do cadastro principal. Nenhum cadastro paralelo é criado aqui.
    getH2ScoreDirectory: adminProcedure.query(async () => {
      const db = await (await import('./db')).getDb() as any;
      return await getH2ScoreCustomerDirectory(db);
    }),

    getCustomerH2Score: adminProcedure
      .input(z.object({ customerId: z.number().int().positive() }))
      .query(async ({ input }) => {
        const db = await (await import('./db')).getDb() as any;
        const directory = await getH2ScoreCustomerDirectory(db);
        const customer = directory.find((row: any) => Number(row.customerId) === input.customerId);
        if (!customer) throw new TRPCError({ code: 'NOT_FOUND', message: 'Cliente não encontrado.' });
        return await getCustomerH2ScoreSummary(db, input.customerId, customer.loanClientId ? Number(customer.loanClientId) : null);
      }),

    adjustCustomerH2Score: adminProcedure
      .input(z.object({
        customerId: z.number().int().positive(),
        operation: z.enum(['adicionar', 'remover']),
        quantity: z.number().int().min(1).max(100),
        reason: z.string().trim().min(5, 'Informe o motivo do ajuste.').max(1000),
        confirmed: z.literal(true),
      }))
      .mutation(async ({ input, ctx }) => {
        const db = await (await import('./db')).getDb() as any;
        const directory = await getH2ScoreCustomerDirectory(db);
        const customer = directory.find((row: any) => Number(row.customerId) === input.customerId);
        if (!customer) throw new TRPCError({ code: 'NOT_FOUND', message: 'Cliente não encontrado.' });
        const adminName = (ctx as any)?.user?.name || (ctx as any)?.user?.username || 'Administrador';
        return await adjustCustomerH2Score(db, {
          customerId: input.customerId,
          loanClientId: customer.loanClientId ? Number(customer.loanClientId) : null,
          operation: input.operation,
          quantity: input.quantity,
          reason: input.reason,
          adminName,
        });
      }),

    setCustomerCommercialMode: adminProcedure
      .input(z.object({
        customerId: z.number().int().positive(),
        isCustom: z.boolean(),
        profileSlug: z.string().trim().min(1).max(64).optional(),
        confirmed: z.literal(true),
      }))
      .mutation(async ({ input }) => {
        const db = await (await import('./db')).getDb() as any;
        const summary = await getCustomerH2ScoreSummary(db, input.customerId);
        const profileSlug = input.isCustom ? (input.profileSlug || 'personalizado') : summary.level.slug;
        await setCustomerCommercialProfileMode(db, input.customerId, profileSlug, input.isCustom);
        return await getCustomerH2ScoreSummary(db, input.customerId);
      }),

    checkByPhone: publicProcedure
      .input(z.object({ phone: z.string().min(1) }))
      .query(async ({ input, ctx }) => {
        const clientIp = (ctx.req.headers['x-forwarded-for'] as string || '').split(',')[0].trim() || ctx.req.socket?.remoteAddress || 'unknown';
        const blockResult = await checkPhoneBlockedAndBlockIp(input.phone, clientIp, 'verificar_cadastro');
        if (blockResult.blocked) return { exists: false, customer: null, blocked: true, customerBlocked: false };
        const customer = await getCustomerByPhone(input.phone);
        // Verificar bloqueio de cadastro
        if (customer && (customer as any).blocked === 1) {
          return { exists: true, customer: null, blocked: false, customerBlocked: true, blockReason: (customer as any).blockReason || 'Acesso bloqueado' };
        }
        let hasOrders = false;
        if (customer) {
          try {
            const db2 = await (await import('./db')).getDb();
            const rows = await (db2 as any).execute(`SELECT COUNT(*) as cnt FROM orderStatusHistory WHERE customerPhone = '${input.phone.replace(/'/g, '')}' LIMIT 1`);
            const cnt = Number(rows?.[0]?.cnt ?? rows?.rows?.[0]?.cnt ?? 0);
            hasOrders = cnt > 0;
          } catch { hasOrders = false; }
        }
        return { exists: !!customer, customer, hasOrders };
      }),

    // Verificar cadastro por telefone (mutation — aceita telefone canônico dinâmico)
    checkByPhoneMutation: publicProcedure
      .input(z.object({ phone: z.string().min(1) }))
      .mutation(async ({ input, ctx }) => {
        const clientIp = (ctx.req.headers['x-forwarded-for'] as string || '').split(',')[0].trim() || ctx.req.socket?.remoteAddress || 'unknown';
        const blockResult = await checkPhoneBlockedAndBlockIp(input.phone, clientIp, 'verificar_cadastro');
        if (blockResult.blocked) return { exists: false, customer: null, blocked: true, customerBlocked: false };
        const customer = await getCustomerByPhone(input.phone.replace(/\D/g, ''));
        // Verificar bloqueio de cadastro
        if (customer && (customer as any).blocked === 1) {
          return { exists: true, customer: null, blocked: false, customerBlocked: true, blockReason: (customer as any).blockReason || 'Acesso bloqueado' };
        }
        return { exists: !!customer, customer, customerBlocked: false };
      }),

    // Verificar se CPF já está cadastrado
    checkCpf: publicProcedure
      .input(z.object({ cpf: z.string().min(1) }))
      .query(async ({ input }) => {
        const cpf = normalizeCpf(input.cpf);
        if (!isValidCPF(cpf)) throw new TRPCError({ code: 'BAD_REQUEST', message: 'CPF inválido' });
        const customer = await getCustomerByCpf(cpf);
        // Verificar bloqueio de cadastro
        if (customer && (customer as any).blocked === 1) {
          return { exists: true, customerBlocked: true, blockReason: (customer as any).blockReason || 'Acesso bloqueado' };
        }
        return { exists: !!customer, customerBlocked: false };
      }),

    // Atualizar nome do cliente pelo telefone quando o cadastro foi recuperado.
    updateNameByPhone: publicProcedure
      .input(z.object({ phone: z.string().min(1), name: z.string().trim().min(2).max(128) }))
      .mutation(async ({ input, ctx }) => {
        const clientIp = (ctx.req.headers['x-forwarded-for'] as string || '').split(',')[0].trim() || ctx.req.socket?.remoteAddress || 'unknown';
        const blockResult = await checkPhoneBlockedAndBlockIp(input.phone, clientIp, 'atualizar_nome');
        if (blockResult.blocked) return { success: false, message: 'Acesso bloqueado' };
        const name = input.name.trim().replace(/\s+/g, ' ');
        if (name.length < 2 || isRecoveredCustomerName(name)) return { success: false, message: 'Informe seu nome completo, sem a indicação de cadastro recuperado.' };
        const customer = await getCustomerByPhone(input.phone.replace(/\D/g, ''));
        if (!customer) return { success: false, message: 'Cliente não encontrado' };
        if (!isRecoveredCustomerName(customer.name)) return { success: false, message: 'Este cadastro não possui nome provisório para atualização.' };
        await updateCustomer(customer.id, { name });
        return { success: true };
      }),

    // Atualizar email do cliente pelo telefone (chamado quando cliente preenche email no formulário)
    updateEmailByPhone: publicProcedure
      .input(z.object({ phone: z.string().min(1), email: z.string() }))
      .mutation(async () => ({ success: false, message: 'Cadastro incompleto. Use /atualizarcadastro para corrigir todos os dados obrigatórios juntos.' })),

    updateCpfByPhone: publicProcedure
      .input(z.object({ phone: z.string().min(1), cpf: z.string().min(1) }))
      .mutation(async () => ({ success: false, message: 'Cadastro incompleto. Use /atualizarcadastro para corrigir todos os dados obrigatórios juntos.' })),

    // Completar o perfil de um cliente existente. Nunca cria um segundo cadastro.
    completeProfile: publicProcedure
      .input(z.object({ lookupIdentifier: z.string().min(1) }).passthrough())
      .mutation(async () => ({ success: false, message: 'Cadastro incompleto. Use /atualizarcadastro para corrigir todos os dados obrigatórios juntos.' })),

    register: publicProcedure
      .input(z.object({
        name: z.string().min(1),
        phone: z.string().min(1),
        email: z.string().email("E-mail obrigatório e inválido").min(1, "E-mail obrigatório"),
        cpf: z.string().min(11, "CPF inválido").max(18),
        cep: z.string().trim().transform(value => value.replace(/\D/g, '')).refine(value => /^\d{8}$/.test(value), "CEP obrigatório e inválido"),
        street: z.string().trim().min(2, "Rua / Logradouro é obrigatório").max(255),
        addressNumber: z.string().trim().min(1, "Número é obrigatório").max(30),
        neighborhood: z.string().trim().min(2, "Bairro é obrigatório").max(150),
        addressComplement: z.string().trim().max(255).optional(),
        city: z.string().min(1, "Cidade é obrigatória"),
        uf: z.string().length(2, "UF deve ter 2 caracteres"),
        referredBy: z.string().optional(),
        referredByPhone: z.string().regex(/^\d{10,11}$/).optional(),
        bypassCode: z.string().optional(),
        profilePhotoUrl: z.string().min(1, "Foto de perfil é obrigatória"),
        sourceRoute: z.enum(['site', 'acompanhar', 'gastos', 'emprestimo']).optional(),
      }))
      .mutation(async ({ input, ctx }) => {
        // O banco principal é a fonte única de identidade para todas as rotas.
        await ensureCustomerIdentityInfrastructure();
        const normalizedInput = {
          ...input,
          phone: normalizeCustomerPhone(input.phone),
          cpf: normalizeCustomerCpf(input.cpf),
          email: normalizeCustomerEmail(input.email),
        };
        try {
          validateMainCustomerProfile(normalizedInput);
        } catch (error: any) {
          return { success: false, blocked: false, message: error?.message || 'Complete todos os dados obrigatórios.' };
        }
        // Capturar IP do cliente
        const clientIp = (ctx.req.headers['x-forwarded-for'] as string || '').split(',')[0].trim() || ctx.req.socket?.remoteAddress || 'unknown';
        // Verificar se IP está bloqueado
        if (clientIp && clientIp !== 'unknown') {
          const ipBlocked = await isIpBlocked(clientIp);
          if (ipBlocked) return { success: false, blocked: true, message: 'Acesso bloqueado. Entre em contato pelo WhatsApp.' };
        }
        // Logar acesso
        logIpAccess(clientIp, 'register', normalizedInput.phone, input.name).catch(() => {});
        // Verificar blocklist antes de qualquer coisa
        const blockCheck = await checkBlocklist(input.name, normalizedInput.phone);
        if (blockCheck.blocked) {
          return { success: false, blocked: true, message: blockCheck.reason || 'Cadastro não permitido. Entre em contato pelo WhatsApp.' };
        }
        // Pesquisa global antes do INSERT: telefone, CPF e e-mail identificam o mesmo cliente.
        const existing = await findMainCustomerByIdentity(normalizedInput);
        if (existing) {
          return {
            success: false,
            blocked: false,
            alreadyExists: true,
            existingCustomerNumber: existing.customerNumber || null,
            message: 'Você já possui cadastro no sistema. Entre na sua conta para continuar.',
          };
        }
        // SISTEMA RESTRITO: o primeiro cadastro só pode ser concluído com telefone
        // de indicador já cadastrado e ativo. Esta checagem é de servidor e não pode
        // ser ignorada por interface, link, navegador ou chamada direta à API.
        const cleanPhone = normalizedInput.phone;
        const referral = await resolveReferralDeclaration({
          customerPhone: cleanPhone,
          referrerName: input.referredBy,
          referrerPhone: input.referredByPhone,
        });
        const restrictedAccessError = restrictedReferralAccessError(referral);
        if (restrictedAccessError) {
          return { success: false, blocked: false, message: restrictedAccessError };
        }

        const safeInput = {
          ...normalizedInput,
          referredBy: referral.declaredName || undefined,
          referredByPhone: referral.declaredPhone || undefined,
        };
        const customer = await createCustomer(safeInput);
        const reviewStatus = await registerNewCustomerForReview(customer.id);
        const sourceRoute = input.sourceRoute || 'site';
        const releaseMode = await getRouteReleaseMode(sourceRoute);
        if (reviewStatus === 'approved' && releaseMode === 'automatico') {
          await setCustomerRoutePermissions(customer.id, [sourceRoute], 'Cadastro inicial automático');
        } else if (reviewStatus === 'approved') {
          await requestCustomerRouteAccess(customer.id, sourceRoute);
        }
        
        // Registrar indicação se houver indicador
        if (safeInput.referredByPhone && referral.linkedReferrer) {
          try {
            const { recordReferral } = await import('./db');
            await recordReferral({
              referrerPhone: referral.linkedReferrer.phone,
              referrerName: referral.linkedReferrer.name || safeInput.referredBy || 'Indicador',
              referredCustomerId: customer.id,
              referredPhone: cleanPhone,
              referredName: safeInput.name,
            });
          } catch (e) { console.error('Erro ao registrar indicação:', e); }

          // O cadastro somente registra a origem. O indicador é avisado quando a comissão
          // for qualificada no primeiro pedido elegível, nunca no simples cadastro.
        }
        
        // O modo manual possui aviso próprio persistido na fila de aprovação.
        // O e-mail de cadastro finalizado é mantido apenas para liberação automática.
        if (reviewStatus === "approved") void (async () => {
          try {
            const emailTo = await getSetting('contact_email') || 'h2@h2colombiano.com';
            const transporter = nodemailer.createTransport({
              host: 'smtp.zoho.com',
              port: 465,
              secure: true,
              auth: { user: 'h2@h2colombiano.com', pass: process.env.SMTP_PASS || process.env.ZOHO_EMAIL_PASSWORD || '' },
            });
            await sendMailDirect({
              from: '"H2 COLOMBIANO" <h2@h2colombiano.com>',
              to: emailTo,
              subject: `âÅ“"¦ Cadastro finalizado — ${safeInput.name} (${safeInput.phone})`,
              html: emailCadastroFinalizadoAdmin({
                ...(await getEmailBranding()),
                name: safeInput.name,
                phone: safeInput.phone,
                service: undefined,
                email: safeInput.email || undefined,
                cpf: safeInput.cpf || undefined,
              }),
            });
          } catch (e) { console.error('Email finalização cadastro:', e); }
        })();
        return { success: true, customer, alreadyExists: false, releaseMode, reviewStatus, accessGranted: reviewStatus === 'approved' && releaseMode === 'automatico' };
      }),

    list: adminProcedure.query(async () => {
      // Esta é uma consulta de leitura. Nunca deve sincronizar, mover ou ocultar cadastros
      // enquanto o ADM apenas carrega a lista principal.
      const db = await (await import('./db')).getDb();
      if (!db) throw new TRPCError({ code: 'INTERNAL_SERVER_ERROR', message: 'Banco indisponível ao carregar clientes. A lista existente foi preservada.' });
      let vipMembershipMap = new Map<number, any>();
      try {
        vipMembershipMap = await getVipMembershipSnapshotMap();
      } catch (error: any) {
        console.warn('[customers.list] VIP indisponível sem afetar lista principal:', error?.message);
      }
      // Buscar clientes com flag indicando se têm pedido finalizado
      const rows = await db.execute(`
        SELECT c.*,
          UNIX_TIMESTAMP(CONVERT_TZ(c.lastAccessAt, @@session.time_zone, '+00:00')) * 1000 AS lastAccessAtMs,
          UNIX_TIMESTAMP(CONVERT_TZ(c.createdAt, @@session.time_zone, '+00:00')) * 1000 AS createdAtMs,
          CASE WHEN EXISTS (
            SELECT 1 FROM accessCodePhones acp
            INNER JOIN orderStatusHistory osh ON osh.registrationId = acp.id
            WHERE REGEXP_REPLACE(acp.phone, '[^0-9]', '') = REGEXP_REPLACE(c.phone, '[^0-9]', '')
            LIMIT 1
          ) THEN 1 ELSE 0 END AS hasOrder,
          COALESCE(c.fixedPasswordActive, 0) AS fixedPwdActive,
          (
            SELECT referrer.name
            FROM customers referrer
            WHERE referrer.deletedAt IS NULL
              AND REGEXP_REPLACE(referrer.phone, '[^0-9]', '') = REGEXP_REPLACE(c.referredByPhone, '[^0-9]', '')
            ORDER BY referrer.createdAt ASC
            LIMIT 1
          ) AS resolvedReferrerName,
          (
            SELECT osh2.orderNumber FROM accessCodePhones acp2
            INNER JOIN orderStatusHistory osh2 ON osh2.registrationId = acp2.id
            WHERE REGEXP_REPLACE(acp2.phone, '[^0-9]', '') = REGEXP_REPLACE(c.phone, '[^0-9]', '')
            AND osh2.orderNumber IS NOT NULL
            ORDER BY osh2.createdAt ASC LIMIT 1
          ) AS orderNumber,
          (
            SELECT osh3.status FROM accessCodePhones acp3
            INNER JOIN orderStatusHistory osh3 ON osh3.registrationId = acp3.id
            WHERE REGEXP_REPLACE(acp3.phone, '[^0-9]', '') = REGEXP_REPLACE(c.phone, '[^0-9]', '')
            ORDER BY osh3.createdAt DESC LIMIT 1
          ) AS latestStatus,
          CASE WHEN EXISTS (
            SELECT 1 FROM blocklist bl
            WHERE (bl.type = 'phone' OR bl.type = 'both')
              AND REGEXP_REPLACE(bl.phone, '[^0-9]', '') = REGEXP_REPLACE(c.phone, '[^0-9]', '')
              AND bl.phone IS NOT NULL AND bl.phone != ''
          ) THEN 1 ELSE 0 END AS isBlocked
        FROM customers c
        WHERE c.deletedAt IS NULL
        ORDER BY c.createdAt DESC
      `);
      // Buscar pedidos em aberto por cliente (excluindo entregues e cancelados)
      const openOrdersRows = await db.execute(`
        SELECT
          REGEXP_REPLACE(acp.phone, '[^0-9]', '') AS cleanPhone,
          osh.orderNumber,
          osh.status AS latestStatus,
          acp.id AS registrationId
        FROM accessCodePhones acp
        INNER JOIN (
          SELECT registrationId, orderNumber,
            SUBSTRING_INDEX(GROUP_CONCAT(status ORDER BY createdAt DESC SEPARATOR ','), ',', 1) AS status
          FROM orderStatusHistory
          WHERE orderNumber IS NOT NULL
          GROUP BY registrationId, orderNumber
        ) osh ON osh.registrationId = acp.id
        WHERE osh.status NOT IN ('pedido_entregue', 'cancelado')
        ORDER BY acp.id ASC
      `);
      const openOrdersByPhone: Record<string, Array<{ orderNumber: number; latestStatus: string; registrationId: number }>> = {};
      for (const row of (openOrdersRows[0] as unknown as Array<Record<string, unknown>>)) {
        const phone = String(row.cleanPhone || '');
        if (!openOrdersByPhone[phone]) openOrdersByPhone[phone] = [];
        openOrdersByPhone[phone].push({
          orderNumber: Number(row.orderNumber),
          latestStatus: String(row.latestStatus || ''),
          registrationId: Number(row.registrationId),
        });
      }
      const customerRows = rows[0] as unknown as Array<Record<string, unknown>>;
      const profileStates = await getCustomerProfileUpdateStatesBatch(customerRows);
      return customerRows.map(r => {
        const cleanPhone = String(r.phone || '').replace(/[^0-9]/g, '');
        const openOrders = openOrdersByPhone[cleanPhone] || [];
        const vipMembership = vipMembershipMap.get(Number(r.id));
        const profileUpdatePolicy = profileStates.get(Number(r.id));
        return {
          ...r,
          hasOrder: Number(r.hasOrder) === 1,
          vipActive: Boolean(vipMembership?.active),
          vipStatus: vipMembership?.status || 'none',
          vipStartedAt: vipMembership?.startsAtMs || null,
          vipExpiresAt: vipMembership?.expiresAtMs || null,
          vipDaysLeft: vipMembership?.daysLeft || 0,
          vipUnlimited: Boolean(vipMembership?.unlimited),
          fixedPwdActive: Number(r.fixedPwdActive) === 1,
          isBlocked: Number(r.isBlocked) === 1,
          // Retornar timestamps como ms (absolutos, independente de fuso do servidor/TiDB)
          lastAccessAt: r.lastAccessAtMs ? Number(r.lastAccessAtMs) : null,
          createdAt: r.createdAtMs ? Number(r.createdAtMs) : (r.createdAt ? Number(new Date(r.createdAt as string)) : null),
          // Pedidos em aberto (excluindo entregues e cancelados)
          openOrders,
          profileUpdatePolicy,
        };
      });
    }),

    update: adminProcedure
      .input(z.object({
        id: z.number(),
        name: z.string().optional(),
        phone: z.string().optional(),
        email: z.string().optional(),
        cep: z.string().optional(),
        street: z.string().optional(),
        addressNumber: z.string().optional(),
        neighborhood: z.string().optional(),
        addressComplement: z.string().optional(),
        city: z.string().optional(),
        uf: z.string().optional(),
        referredBy: z.string().optional(),
        referredByPhone: z.string().optional(),
        profilePhotoUrl: z.string().optional(),
        customerNumber: z.number().int().positive().nullable().optional(),
        cpf: z.string().optional(),
      }))
      .mutation(async ({ input }) => {
        const { id, ...rawData } = input;
        const data = {
          ...rawData,
          phone: rawData.phone !== undefined ? normalizeCustomerPhone(rawData.phone) : undefined,
          cpf: rawData.cpf !== undefined ? rawData.cpf.replace(/\D/g, '') : undefined,
          referredByPhone: rawData.referredByPhone !== undefined ? rawData.referredByPhone.replace(/\D/g, '') : undefined,
        };
        if (rawData.phone !== undefined && !data.phone) {
          throw new TRPCError({ code: 'BAD_REQUEST', message: 'Telefone inválido. Informe DDD + número.' });
        }
        const db = await (await import('./db')).getDb() as any;
        if (!db) throw new TRPCError({ code: 'INTERNAL_SERVER_ERROR', message: 'Banco indisponível' });

        const custRows = await db.execute(sql`SELECT phone, cpf FROM customers WHERE id = ${id} LIMIT 1`);
        const current = (custRows[0] as unknown as Array<{ phone: string; cpf?: string | null }>)[0];
        if (!current) throw new TRPCError({ code: 'NOT_FOUND', message: 'Cliente não encontrado' });
        const oldPhone = normalizeCustomerPhone(current.phone);
        const newPhone = data.phone || oldPhone;
        const phoneChanged = Boolean(data.phone && newPhone && newPhone !== oldPhone);

        if (phoneChanged) {
          const duplicateRows = await db.execute(sql`
            SELECT id, name
            FROM customers
            WHERE id <> ${id}
              AND deletedAt IS NULL
              AND RIGHT(REGEXP_REPLACE(phone, '[^0-9]', ''), 11) = ${newPhone}
            LIMIT 1
          `);
          const duplicate = (duplicateRows[0] as unknown as Array<{ id: number; name?: string | null }>)[0];
          if (duplicate) {
            throw new TRPCError({
              code: 'CONFLICT',
              message: `Este telefone já está cadastrado para ${duplicate.name || 'outro cliente'}.`,
            });
          }
        }

        // Primeiro grava o cadastro principal.
        const updated = await updateCustomer(id, data);
        if (!updated) throw new TRPCError({ code: 'NOT_FOUND', message: 'Cliente não encontrado' });

        if (phoneChanged) {
          const registrationRows = await db.execute(sql`
            SELECT id FROM accessCodePhones
            WHERE REGEXP_REPLACE(phone, '[^0-9]', '') = ${oldPhone}
          `);
          const registrationIds = (registrationRows[0] as unknown as Array<{ id: number }>)
            .map(row => Number(row.id))
            .filter(registrationId => Number.isFinite(registrationId) && registrationId > 0);

          const propagationQueries = [
            sql`UPDATE customerPasswordSessions SET phone = ${newPhone} WHERE REGEXP_REPLACE(phone, '[^0-9]', '') = ${oldPhone}`,
            sql`UPDATE customerPasswords SET phone = ${newPhone} WHERE REGEXP_REPLACE(phone, '[^0-9]', '') = ${oldPhone}`,
            sql`UPDATE customerLoginHistory SET phone = ${newPhone} WHERE REGEXP_REPLACE(phone, '[^0-9]', '') = ${oldPhone}`,
            sql`UPDATE customerPins SET phone = ${newPhone} WHERE REGEXP_REPLACE(phone, '[^0-9]', '') = ${oldPhone}`,
            sql`UPDATE customerProductAccess SET phone = ${newPhone} WHERE REGEXP_REPLACE(phone, '[^0-9]', '') = ${oldPhone}`,
            sql`UPDATE accessCodes SET accessedByPhone = ${newPhone} WHERE REGEXP_REPLACE(accessedByPhone, '[^0-9]', '') = ${oldPhone}`,
            sql`UPDATE accessCodePhones SET phone = ${newPhone} WHERE REGEXP_REPLACE(phone, '[^0-9]', '') = ${oldPhone}`,
            sql`UPDATE spreadsheetClients SET phone = ${newPhone} WHERE REGEXP_REPLACE(phone, '[^0-9]', '') = ${oldPhone}`,
            sql`UPDATE loanClients SET phone = ${newPhone} WHERE REGEXP_REPLACE(phone, '[^0-9]', '') = ${oldPhone}`,
          ];
          for (const query of propagationQueries) {
            try {
              await db.execute(query);
            } catch (error: any) {
              console.warn('[customers.update] sincronização de telefone não aplicada:', error?.message);
            }
          }

          if (registrationIds.length > 0) {
            const registrationList = sql.join(registrationIds.map(registrationId => sql`${registrationId}`), sql`, `);
            const orderQueries = [
              sql`UPDATE orderStatusHistory SET customerPhone = ${newPhone} WHERE registrationId IN (${registrationList})`,
              sql`UPDATE orderFiles SET customerPhone = ${newPhone} WHERE registrationId IN (${registrationList})`,
              sql`UPDATE orderLoginData SET customerPhone = ${newPhone} WHERE registrationId IN (${registrationList})`,
              sql`UPDATE scheduleAppointments SET customerPhone = ${newPhone} WHERE registrationId IN (${registrationList})`,
              sql`UPDATE docRequests SET customerPhone = ${newPhone} WHERE registrationId IN (${registrationList})`,
              sql`UPDATE uploadSessions SET customerPhone = ${newPhone} WHERE CAST(registrationId AS UNSIGNED) IN (${registrationList})`,
              sql`UPDATE hiddenSubOrders SET customerPhone = ${newPhone} WHERE registrationId IN (${registrationList})`,
            ];
            for (const query of orderQueries) {
              try {
                await db.execute(query);
              } catch (error: any) {
                console.warn('[customers.update] sincronização do pedido não aplicada:', error?.message);
              }
            }
          }
        }

        // Reúne novamente gastos/empréstimos com a identidade antiga para preservar o mesmo cliente.
        try {
          await syncUnifiedCustomerRegistry([{ phone: oldPhone, cpf: String(current.cpf || '').replace(/\D/g, '') }]);
        } catch (error: any) {
          console.warn('[customers.update] sincronização unificada não aplicada:', error?.message);
        }
        return updated;
      }),

    clearNotes: adminProcedure
      .input(z.object({ id: z.number() }))
      .mutation(async ({ input }) => {
        await updateCustomer(input.id, { adminNotes: null });
        return { success: true };
      }),

          delete: adminProcedure
      .input(z.object({ id: z.number(), reason: z.string().optional() }))
      .mutation(async ({ input }) => {
        await deleteCustomer(input.id, input.reason);
        return { success: true };
      }),
    // Bloquear cliente
    block: adminProcedure
      .input(z.object({ id: z.number(), reason: z.string().min(1) }))
      .mutation(async ({ input }) => {
        const db = await (await import('./db')).getDb();
        if (!db) return { success: false };
        const { customers: customersTable } = await import('../drizzle/schema');
        const { eq } = await import('drizzle-orm');
        await db.update(customersTable).set({
          blocked: 1,
          blockReason: input.reason,
          blockedAt: new Date(),
        }).where(eq(customersTable.id, input.id));
        return { success: true };
      }),
    // Desbloquear cliente
    unblock: adminProcedure
      .input(z.object({ id: z.number() }))
      .mutation(async ({ input }) => {
        const db = await (await import('./db')).getDb();
        if (!db) return { success: false };
        const { customers: customersTable } = await import('../drizzle/schema');
        const { eq } = await import('drizzle-orm');
        await db.update(customersTable).set({
          blocked: 0,
          blockReason: null,
          blockedAt: null,
        }).where(eq(customersTable.id, input.id));
        return { success: true };
      }),
    // Excluir cliente junto com todos os pedidos vinculados (soft delete em cascata)
    deleteWithOrders: adminProcedure
      .input(z.object({ id: z.number(), reason: z.string().optional() }))
      .mutation(async ({ input }) => {
        const db = await (await import('./db')).getDb();
        if (!db) return { success: false };
        const { customers: customersTable } = await import('../drizzle/schema');
        const { eq, sql: drizzleSql } = await import('drizzle-orm');
        // Buscar o cliente
        const [customer] = await db.select().from(customersTable).where(eq(customersTable.id, input.id)).limit(1);
        if (!customer) return { success: false };
        const reason = input.reason || 'Excluído junto com o cliente';
        // Ocultar todos os pedidos ativos deste cliente (inserir na hiddenSubOrders)
        await db.execute(drizzleSql`
          INSERT IGNORE INTO hiddenSubOrders (registrationId, subOrderIndex, deletedReason, customerPhone)
          SELECT DISTINCT osh.registrationId, 0, ${reason}, osh.customerPhone
          FROM orderStatusHistory osh
          WHERE osh.customerPhone = ${customer.phone}
            AND NOT EXISTS (
              SELECT 1 FROM hiddenSubOrders h
              WHERE h.registrationId = osh.registrationId AND h.subOrderIndex = 0
            )
        `);
        // Agora excluir o cliente (soft delete)
        await db.update(customersTable).set({
          deletedAt: new Date(),
          deletedReason: input.reason || 'Excluído pelo administrador',
        }).where(eq(customersTable.id, input.id));
        return { success: true };
      }),

    // Lixeira: listar clientes excluídos
    listDeleted: adminProcedure
      .query(async () => {
        return await listDeletedCustomers();
      }),

    // Lixeira: restaurar cliente excluído
    restore: adminProcedure
      .input(z.object({ id: z.number() }))
      .mutation(async ({ input }) => {
        await restoreCustomer(input.id);
        return { success: true };
      }),

    // Lixeira: excluir permanentemente
    permanentlyDelete: adminProcedure
      .input(z.object({ id: z.number() }))
      .mutation(async ({ input }) => {
        await permanentlyDeleteCustomer(input.id);
        return { success: true };
      }),

    // Admin: configurar status de revendedor e desconto
    setReseller: adminProcedure
      .input(z.object({
        id: z.number(),
        isReseller: z.boolean(),
        resellerDiscountType: z.enum(['percent', 'fixed']).optional(),
        resellerDiscountValue: z.number().min(0).max(100).optional(),
      }))
      .mutation(async ({ input }) => {
        await updateCustomer(input.id, {
          isReseller: input.isReseller ? 1 : 0,
          resellerDiscountType: input.resellerDiscountType ?? 'percent',
          resellerDiscountValue: String(input.resellerDiscountValue ?? 0),
        } as Parameters<typeof updateCustomer>[1]);
        return { success: true };
      }),

    // Endpoint público: retorna desconto do revendedor para o cliente logado (por telefone)
    getResellerDiscount: publicProcedure
      .input(z.object({ phone: z.string() }))
      .query(async ({ input }) => {
        const customer = await getCustomerByPhone(input.phone);
        if (!customer || !(customer as unknown as { isReseller: number }).isReseller) {
          return { isReseller: false, discountType: 'percent' as const, discountValue: 0 };
        }
        const c = customer as unknown as { isReseller: number; resellerDiscountType: string; resellerDiscountValue: string };
        return {
          isReseller: true,
          discountType: (c.resellerDiscountType || 'percent') as 'percent' | 'fixed',
          discountValue: parseFloat(c.resellerDiscountValue || '0'),
        };
      }),

    // Recuperacao somente pelo ADM; listar nao altera dados e a escolha e explicita.
    getProfilePhotoRecoveryCandidates: adminProcedure
      .input(z.object({ customerId: z.number().int().positive() }))
      .query(async ({ input }) => {
        const { listRecoverableProfilePhotos } = await import('./customerProfilePhoto');
        return listRecoverableProfilePhotos(input.customerId);
      }),
    restoreProfilePhoto: adminProcedure
      .input(z.object({ customerId: z.number().int().positive(), key: z.string().min(1).max(512), expectedPhotoUrl: z.string().max(2048).nullable() }))
      .mutation(async ({ input }) => {
        const { restoreCustomerProfilePhoto } = await import('./customerProfilePhoto');
        return restoreCustomerProfilePhoto(input);
      }),

    uploadProfilePhoto: publicProcedure
      .input(z.object({
        imageBase64: z.string().min(100, 'Imagem muito pequena ou invalida'),
        phone: z.string(),
        requireExisting: z.boolean().optional(),
      }))
      .mutation(async ({ input }) => {
        if (!input.imageBase64 || input.imageBase64.length === 0) {
          throw new TRPCError({ code: 'BAD_REQUEST', message: 'Imagem vazia' });
        }
        // O Cadastro Guiado envia uma data URI completa; o storage precisa receber apenas o base64.
        const commaIndex = input.imageBase64.indexOf(',');
        const pureBase64 = (commaIndex >= 0 ? input.imageBase64.slice(commaIndex + 1) : input.imageBase64).trim();
        let buffer: Buffer;
        try {
          buffer = Buffer.from(pureBase64, 'base64');
        } catch {
          throw new TRPCError({ code: 'BAD_REQUEST', message: 'Erro ao processar imagem: formato base64 invalido' });
        }
        if (buffer.length === 0) {
          throw new TRPCError({ code: 'BAD_REQUEST', message: 'Imagem invalida ou corrompida' });
        }

        // Não confiar no prefixo declarado pela data URI: validar o arquivo real antes de persistir.
        const isJpeg = buffer.length >= 3 && buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff;
        const isPng = buffer.length >= 8 && buffer[0] === 0x89 && buffer[1] === 0x50 && buffer[2] === 0x4e && buffer[3] === 0x47;
        const isWebp = buffer.length >= 12 && buffer.subarray(0, 4).toString('ascii') === 'RIFF' && buffer.subarray(8, 12).toString('ascii') === 'WEBP';
        if (!isJpeg && !isPng && !isWebp) {
          throw new TRPCError({ code: 'BAD_REQUEST', message: 'Formato de imagem invalido' });
        }

        const mime = isJpeg ? 'image/jpeg' : isPng ? 'image/png' : 'image/webp';
        const ext = isJpeg ? 'jpg' : isPng ? 'png' : 'webp';
        const { resolveProfilePhotoCustomer, persistCustomerProfilePhoto } = await import('./customerProfilePhoto');
        const { phone: normalizedPhotoPhone, customer } = await resolveProfilePhotoCustomer(input.phone, input.requireExisting === true);
        const { randomUUID } = await import('node:crypto');
        const fileKey = `profile-photos/${normalizedPhotoPhone}-${Date.now()}-${randomUUID()}.${ext}`;
        const { url } = await storagePut(fileKey, buffer, mime);
        // Storage atual: confirmar a gravacao no cadastro ativo antes de informar sucesso.
        const photoPersistence = customer
          ? await persistCustomerProfilePhoto(customer, url)
          : { saved: false, customerId: null };
        if (customer) {
          const profileUpdateState = await getCustomerProfileUpdateState(customer);
          await markCustomerProfilePhotoSubmitted(Number(customer.id), profileUpdateState.revision);
        }
        // Notificação: início do cadastro (telefone + foto)
        // IMPORTANTE: enviar o e-mail em segundo plano (sem await) para NAO bloquear
        // nem falhar o upload da foto caso o Zoho esteja lento/indisponivel.
        void (async () => {
         try {
          const emailTo = await getSetting('contact_email') || 'h2@h2colombiano.com';
          const emailBranding = await getEmailBranding();
          const transporter = nodemailer.createTransport({
            host: 'smtp.zoho.com',
            port: 465,
            secure: true,
            auth: { user: 'h2@h2colombiano.com', pass: process.env.SMTP_PASS || process.env.ZOHO_EMAIL_PASSWORD || '' },
          });
          await sendMailDirect({
            from: '"H2 COLOMBIANO" <h2@h2colombiano.com>',
            to: emailTo,
            subject: `Í°Å¸"Â¸ Novo cliente iniciou cadastro — ${input.phone}`,
            html: emailInicioCadastroAdmin({
              ...emailBranding,
              phone: input.phone,
              service: undefined,
            }),
          });
         } catch (e) { 
          console.error('Email inicio cadastro:', e); 
         }
        })();
        return { success: true, url, ...photoPersistence };
      }),

    // Admin: definir/atualizar senha fixa de um cliente
    setFixedPassword: adminProcedure
      .input(z.object({
        phone: z.string().min(1),
        password: z.string().min(1).max(64),
        active: z.boolean(),
      }))
      .mutation(async ({ input }) => {
        const db = await (await import('./db')).getDb();
        if (!db) return { success: false };
        const phone = input.phone.replace(/\D/g, '');
        await db.execute(sql`UPDATE customers SET fixedPassword = ${input.password}, fixedPasswordActive = ${input.active ? 1 : 0} WHERE phone = ${phone}`);
        return { success: true };
      }),

    // Admin: obter senha fixa de um cliente
    getFixedPassword: adminProcedure
      .input(z.object({ phone: z.string().min(1) }))
      .query(async ({ input }) => {
        const db = await (await import('./db')).getDb();
        if (!db) return { password: null, active: false };
        const phone = input.phone.replace(/\D/g, '');
        const rows = await db.execute(sql`SELECT fixedPassword, fixedPasswordActive, UNIX_TIMESTAMP(CONVERT_TZ(lastAccessAt, @@session.time_zone, '+00:00')) * 1000 AS lastAccessAtMs FROM customers WHERE phone = ${phone} LIMIT 1`);
        const row = (rows[0] as unknown as Array<{ fixedPassword: string | null; fixedPasswordActive: number; lastAccessAtMs: number | null }>)[0];
        return { password: row?.fixedPassword ?? null, active: (row?.fixedPasswordActive ?? 0) === 1, lastAccessAt: row?.lastAccessAtMs ? Number(row.lastAccessAtMs) : null };
      }),

    // Admin: salvar lista de produtos permitidos para um cliente
    setProductAccess: adminProcedure
      .input(z.object({ phone: z.string().min(1), productIds: z.array(z.number()) }))
      .mutation(async ({ input }) => {
        const db = await (await import('./db')).getDb();
        if (!db) return { success: false };
        const phone = input.phone.replace(/\D/g, '');
        // Remover permissões antigas e inserir as novas
        await db.execute(sql`DELETE FROM customerProductAccess WHERE phone = ${phone}`);
        for (const productId of input.productIds) {
          await db.execute(sql`INSERT INTO customerProductAccess (phone, productId) VALUES (${phone}, ${productId})`);
        }
        return { success: true };
      }),

    // Admin: obter lista de produtos permitidos para um cliente
    getProductAccess: adminProcedure
      .input(z.object({ phone: z.string().min(1) }))
      .query(async ({ input }) => {
        const db = await (await import('./db')).getDb();
        if (!db) return { productIds: [] };
        const phone = input.phone.replace(/\D/g, '');
        const rows = await db.execute(sql`SELECT productId FROM customerProductAccess WHERE phone = ${phone}`);
        const ids = (rows[0] as unknown as Array<{ productId: number }>).map(r => r.productId);
        return { productIds: ids };
      }),

    // Público: cliente obtém quais produtos pode acessar ([] = sem restrição = vê tudo)
    getAllowedProducts: publicProcedure
      .input(z.object({ phone: z.string().min(1) }))
      .query(async ({ input }) => {
        const db = await (await import('./db')).getDb();
        if (!db) return { productIds: [], restricted: false };
        const phone = input.phone.replace(/\D/g, '');
        const rows = await db.execute(sql`SELECT productId FROM customerProductAccess WHERE phone = ${phone}`);
        const ids = (rows[0] as unknown as Array<{ productId: number }>).map(r => r.productId);
        return { productIds: ids, restricted: ids.length > 0 };
      }),

    // Público: cliente atualiza indicação após o cadastro (step separado)
    updateReferral: publicProcedure
      .input(z.object({
        phone: z.string().min(1),
        referredBy: z.string().optional(),
        referredByPhone: z.string().optional(),
      }))
      .mutation(async ({ input, ctx }) => {
        const clientIp = (ctx.req.headers['x-forwarded-for'] as string || '').split(',')[0].trim() || ctx.req.socket?.remoteAddress || 'unknown';
        const blockResult = await checkPhoneBlockedAndBlockIp(input.phone, clientIp, 'atualizar_indicacao');
        if (blockResult.blocked) return { success: false, message: 'Acesso bloqueado' };
        const customer = await getCustomerByPhone(input.phone.replace(/\D/g, ''));
        if (!customer) return { success: false, message: 'Cliente não encontrado' };
        // A origem inicial só pode ser registrada uma vez, antes do primeiro pedido.
        // Depois disso, uma comissão congelada nunca pode ser trocada ou apagada.
        if (customer.referredByPhone || customer.referredBy) {
          return { success: false, message: 'Esta indicação já foi registrada e não pode ser alterada.' };
        }
        const referralDb = await (await import('./db')).getDb();
        if (referralDb) {
          const orderRows = await referralDb.execute(sql`
            SELECT COUNT(*) AS total FROM orderStatusHistory
            WHERE REGEXP_REPLACE(customerPhone, '[^0-9]', '') = ${input.phone.replace(/\D/g, '')}
          `);
          const priorOrders = Number((orderRows[0] as unknown as Array<{ total?: number }>)[0]?.total || 0);
          if (priorOrders > 0) {
            return { success: false, message: 'A indicação só pode ser registrada antes do primeiro pedido.' };
          }
        }
        const referral = await resolveReferralDeclaration({
          customerPhone: input.phone,
          referrerName: input.referredBy,
          referrerPhone: input.referredByPhone,
        });
        if (!referral.declaredName && !referral.declaredPhone) {
          return { success: false, message: 'Informe o nome, o telefone ou os dois dados de quem indicou você.' };
        }
        const restrictedAccessError = restrictedReferralAccessError(referral);
        if (restrictedAccessError) return { success: false, message: restrictedAccessError };

        await updateCustomer(customer.id, {
          referredBy: referral.declaredName || undefined,
          referredByPhone: referral.declaredPhone || undefined,
        });
        if (referral.declaredPhone && referral.linkedReferrer) {
          try {
            const { recordReferral } = await import('./db');
            await recordReferral({
              referrerPhone: referral.linkedReferrer.phone,
              referrerName: referral.linkedReferrer.name || referral.declaredName || 'Indicador',
              referredCustomerId: customer.id,
              referredPhone: input.phone.replace(/\D/g, ''),
              referredName: customer.name,
            });
          } catch (error) { console.error('Erro ao registrar indicação inicial:', error); }
        }
        return { success: true, linked: Boolean(referral.linkedReferrer) };
      }),

    // Público: cliente visualiza seus próprios dados (somente leitura)
    getMyProfile: publicProcedure
      .input(z.object({ phone: z.string().min(1) }))
      .query(async ({ input, ctx }) => {
        const clientIp = (ctx.req.headers['x-forwarded-for'] as string || '').split(',')[0].trim() || ctx.req.socket?.remoteAddress || 'unknown';
        const blockResult = await checkPhoneBlockedAndBlockIp(input.phone, clientIp, 'ver_perfil');
        if (blockResult.blocked) return null;
        const phone = input.phone.replace(/\D/g, '');
        const customer = await getCustomerByPhone(phone);
        if (!customer) return null;
        return {
          name: customer.name,
          phone: customer.phone,
          email: customer.email,
          city: customer.city,
          uf: customer.uf,
          profilePhotoUrl: customer.profilePhotoUrl,
          createdAt: customer.createdAt,
        };
      }),

    // Registrar aviso de opção bloqueante selecionada pelo cliente
    addBlockingNote: publicProcedure
      .input(z.object({
        phone: z.string(),
        question: z.string(),
        answer: z.string(),
      }))
      .mutation(async ({ input }) => {
        const phone = input.phone.replace(/\D/g, '');
        const customer = await getCustomerByPhone(phone);
        if (!customer) return { success: false };
        const timestamp = new Date().toLocaleString('pt-BR', { timeZone: 'America/Sao_Paulo' });
        const newNote = `[${timestamp}] âÅ¡Â ïÂ¸Â Recusou: "${input.question}" â" ' selecionou "${input.answer}"\n`;
        const existingNotes = (customer as unknown as { adminNotes?: string | null }).adminNotes || '';
        await updateCustomer(customer.id, { adminNotes: existingNotes + newNote });
        return { success: true };
      }),

    // Admin: listar documentos de um cliente
    getDocuments: adminProcedure
      .input(z.object({ customerId: z.number() }))
      .query(async ({ input }) => {
        return await getCustomerDocuments(input.customerId);
      }),

    // Admin: upload de documento para um cliente
    uploadDocument: adminProcedure
      .input(z.object({
        customerId: z.number(),
        label: z.string().min(1),
        imageBase64: z.string(),
        mimeType: z.string().optional(),
        fileName: z.string().optional(),
      }))
      .mutation(async ({ input }) => {
        // Detectar extensão e MIME type do arquivo
        let mime = input.mimeType || 'application/octet-stream';
        let ext = 'bin';
        
        // Tentar extrair extensão do fileName
        if (input.fileName) {
          const parts = input.fileName.split('.');
          if (parts.length > 1) {
            ext = parts[parts.length - 1].toLowerCase();
          }
        }
        
        // Se não conseguiu extensão, tentar do MIME type
        if (ext === 'bin' && mime) {
          const mimeMap: Record<string, string> = {
            'image/jpeg': 'jpg',
            'image/png': 'png',
            'image/gif': 'gif',
            'image/webp': 'webp',
            'application/pdf': 'pdf',
            'application/msword': 'doc',
            'application/vnd.openxmlformats-officedocument.wordprocessingml.document': 'docx',
            'application/vnd.ms-excel': 'xls',
            'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet': 'xlsx',
            'application/zip': 'zip',
            'text/plain': 'txt',
            'text/csv': 'csv',
            'application/json': 'json',
          };
          ext = mimeMap[mime] || 'bin';
        }
        
        const fileKey = `customer-documents/${input.customerId}-${Date.now()}.${ext}`;
        const { url } = await storagePut(fileKey, Buffer.from(input.imageBase64, 'base64'), mime);
        const doc = await createCustomerDocument({
          customerId: input.customerId,
          label: input.label,
          fileUrl: url,
          fileKey,
          mimeType: mime,
          fileName: input.fileName,
        });
        return { success: true, document: doc };
      }),

    // Admin: deletar documento de um cliente
    deleteDocument: adminProcedure
      .input(z.object({ documentId: z.number() }))
      .mutation(async ({ input }) => {
        await deleteCustomerDocument(input.documentId);
        return { success: true };
      }),

    // Admin: criar cadastro manual de cliente
    adminCreate: adminProcedure
      .input(z.object({
        name: z.string().min(2, 'Nome obrigatório'),
        phone: z.string().regex(/^\d{10,11}$/, 'Telefone inválido (somente dígitos, 10 ou 11)'),
        email: z.string().email('E-mail obrigatório e inválido').min(1, 'E-mail obrigatório'),
        cpf: z.string().transform(value => value.replace(/\D/g, '')).refine(value => /^\d{11}$/.test(value), 'CPF obrigatório e inválido'),
        profilePhotoUrl: z.string().url('Foto de perfil obrigatória').min(1, 'Foto de perfil obrigatória'),
        referredBy: z.string().trim().min(1).optional(),
        referredByPhone: z.string().regex(/^\d{10,11}$/, 'Informe o telefone válido do indicador cadastrado'),
        cep: z.string().trim().min(8).max(9).optional(),
        street: z.string().trim().min(2).max(255).optional(),
        addressNumber: z.string().trim().min(1).max(30).optional(),
        neighborhood: z.string().trim().min(2).max(150).optional(),
        addressComplement: z.string().trim().max(255).optional(),
        city: z.string().optional(),
        uf: z.string().length(2).optional().or(z.literal('')),
      }))
      .mutation(async ({ input }) => {
        await ensureCustomerIdentityInfrastructure();
        const profile = {
          name: input.name,
          phone: normalizeCustomerPhone(input.phone),
          email: normalizeCustomerEmail(input.email),
          cpf: normalizeCustomerCpf(input.cpf),
          cep: input.cep ? input.cep.replace(/\D/g, "").replace(/^(\d{5})(\d{3})$/, "$1-$2") : undefined,
          street: input.street?.trim() || undefined,
          addressNumber: input.addressNumber?.trim() || undefined,
          neighborhood: input.neighborhood?.trim() || undefined,
          addressComplement: input.addressComplement?.trim() || undefined,
          profilePhotoUrl: input.profilePhotoUrl,
          city: input.city || undefined,
          uf: input.uf || undefined,
        };
        try {
          validateMainCustomerProfile(profile);
        } catch (error: any) {
          return { success: false, message: error?.message || 'Complete os dados obrigatórios.' };
        }
        const existing = await findMainCustomerByIdentity(profile);
        if (existing) return { success: false, message: 'Já existe um cadastro com estes dados. Use o cadastro principal original.' };

        // SISTEMA RESTRITO: o cadastro manual usa a mesma regra central do primeiro acesso.
        // Não basta preencher o campo no ADM: o servidor precisa localizar um indicador cadastrado.
        const referral = await resolveReferralDeclaration({
          customerPhone: profile.phone,
          referrerName: input.referredBy,
          referrerPhone: input.referredByPhone,
        });
        const restrictedAccessError = restrictedReferralAccessError(referral);
        if (restrictedAccessError) return { success: false, message: restrictedAccessError };

        const customer = await createCustomer({
          ...profile,
          referredBy: referral.declaredName || undefined,
          referredByPhone: referral.declaredPhone || undefined,
        });
        if (referral.declaredPhone && referral.linkedReferrer) {
          try {
            const { recordReferral } = await import('./db');
            await recordReferral({
              referrerPhone: referral.linkedReferrer.phone,
              referrerName: referral.linkedReferrer.name || referral.declaredName || 'Indicador',
              referredCustomerId: customer.id,
              referredPhone: profile.phone,
              referredName: profile.name,
            });
          } catch (error) {
            console.error('Erro ao registrar indicação do cadastro manual:', error);
          }
        }
        return { success: true, customer };
      }),
  }),
  // ===== SORTEIOS ======
  raffles: router({
    paymentReadiness: publicProcedure.query(async () => {
      const { getRaffleAutomaticPaymentReadiness } = await import("./rafflePayments");
      return getRaffleAutomaticPaymentReadiness();
    }),

    setAutomaticPaymentAuthorization: adminProcedure
      .input(z.object({ id: z.number(), authorized: z.boolean() }))
      .mutation(async ({ input }) => {
        const { setRaffleAutomaticPaymentAuthorization } = await import("./rafflePayments");
        await setRaffleAutomaticPaymentAuthorization(input.id, input.authorized);
        return { success: true };
      }),

    // Admin: change payment independently of draw scheduling.
    setPaymentMethod: adminProcedure
      .input(z.object({ id: z.number().int().positive(), paymentMethod: z.enum(["manual", "automatic"]) }))
      .mutation(async ({ input }) => {
        const { setRafflePaymentMethod } = await import("./rafflePayments");
        return setRafflePaymentMethod(input.id, input.paymentMethod);
      }),

    // Admin: listar todos os sorteios
    list: adminProcedure.query(async () => {
      const items = await getAllRaffles();
      return Promise.all(items.map(async item => {
        const raffle = await withResolvedRaffleWinnerPhoto(item);
        return { ...raffle, prizes: readPrizeDescriptions(raffle), prizeWinners: readPrizeWinners(raffle), prizesLocked: Number(raffle.prizeConfigLocked) === 1 };
      }));
    }),

    // Admin: obter sorteio por ID com entradas
    getById: adminProcedure
      .input(z.object({ id: z.number() }))
      .query(async ({ input }) => {
        const raffleRaw = await getRaffleById(input.id);
        if (!raffleRaw) return null;
        const raffle = await withResolvedRaffleWinnerPhoto(raffleRaw);
        const entries = await getRaffleEntries(input.id);
        const { listRaffleUnpaidChargeHistory, listManualRaffleProofReviews } = await import("./rafflePayments");
        const [unpaidChargeHistory, manualProofReviews] = await Promise.all([listRaffleUnpaidChargeHistory(input.id), listManualRaffleProofReviews(input.id)]);
        return { ...raffle, entries, unpaidChargeHistory, manualProofReviews, prizes: readPrizeDescriptions(raffle), prizeWinners: readPrizeWinners(raffle), prizesLocked: Number(raffle.prizeConfigLocked) === 1 || entries.length > 0 };
      }),

    // Admin: criar sorteio
    create: adminProcedure
      .input(z.object({
        title: z.string().min(1),
        description: z.string().optional(),
        maxNumbersPerPerson: z.number().min(1).max(10).optional(),
        pricePerNumberCents: z.number().int().min(1).max(2147483647),
        paymentMethod: z.enum(["manual", "automatic"]).default("manual"),
        automaticPaymentAuthorized: z.boolean().default(false),
        drawMode: z.enum(["manual", "automatic"]).default("manual"),
        scheduledDrawAt: z.coerce.date().nullable().optional(),
        drawEligibility: z.enum(["all", "paid"]).default("paid"),
        prizes: z.array(z.string().trim().min(1).max(MAX_PRIZE_DESCRIPTION_LENGTH)).min(1).max(MAX_RAFFLE_PRIZES).optional(),
      }))
      .mutation(async ({ input }) => {
        if (input.paymentMethod === "automatic") {
          if (!input.automaticPaymentAuthorized) {
            throw new TRPCError({ code: "BAD_REQUEST", message: "Confirme a autorização para cobranças PIX reais nesta rifa." });
          }
          if (input.pricePerNumberCents < 51) {
            throw new TRPCError({ code: "BAD_REQUEST", message: "O pagamento automático exige valor mínimo de R$ 0,51 por número." });
          }
          const { getRaffleAutomaticPaymentReadiness } = await import("./rafflePayments");
          const readiness = await getRaffleAutomaticPaymentReadiness();
          if (!readiness.ready) {
            throw new TRPCError({ code: "PRECONDITION_FAILED", message: "Pagamento automático ainda não está liberado e validado pela ValidraPay." });
          }
        } else if (input.automaticPaymentAuthorized) {
          throw new TRPCError({ code: "BAD_REQUEST", message: "A autorização de cobranças automáticas só se aplica ao PIX automático." });
        }
        const raffle = await createRaffle({
          title: input.title,
          description: input.description,
          maxNumbersPerPerson: input.maxNumbersPerPerson ?? 1,
          pricePerNumberCents: input.pricePerNumberCents,
          paymentMethod: input.paymentMethod,
          automaticPaymentAuthorized: input.automaticPaymentAuthorized,
          prizes: input.prizes,
        });
        if (!raffle) throw new TRPCError({ code: "INTERNAL_SERVER_ERROR", message: "Não foi possível criar o sorteio." });
        await configureRaffleAutomation(raffle.id, {
          drawMode: input.drawMode,
          scheduledDrawAt: input.scheduledDrawAt ?? null,
          drawEligibility: input.drawEligibility,
        });
        return await getRaffleById(raffle.id);
      }),

    // Admin: atualizar sorteio (título, descrição, status)
    update: adminProcedure
      .input(z.object({
        id: z.number(),
        title: z.string().optional(),
        description: z.string().optional(),
        status: z.enum(["open", "closed", "drawn"]).optional(),
        maxNumbersPerPerson: z.number().min(1).max(10).optional(),
        drawMode: z.enum(["manual", "automatic"]).optional(),
        scheduledDrawAt: z.coerce.date().nullable().optional(),
        drawEligibility: z.enum(["all", "paid"]).optional(),
        prizes: z.array(z.string().trim().min(1).max(MAX_PRIZE_DESCRIPTION_LENGTH)).min(1).max(MAX_RAFFLE_PRIZES).optional(),
      }))
      .mutation(async ({ input }) => {
        const { id, drawMode, scheduledDrawAt, drawEligibility, ...data } = input;
        await updateRaffle(id, data);
        if (drawMode !== undefined || scheduledDrawAt !== undefined || drawEligibility !== undefined) {
          await configureRaffleAutomation(id, { drawMode, scheduledDrawAt, drawEligibility });
        }
        return { success: true };
      }),

    // Admin: excluir sorteio
    delete: adminProcedure
      .input(z.object({ id: z.number() }))
      .mutation(async ({ input }) => {
        const result = await deleteRaffle(input.id);
        if (result === "not_found") throw new TRPCError({ code: "NOT_FOUND", message: "Sorteio não encontrado." });
        if (result === "payment_in_progress") {
          throw new TRPCError({ code: "CONFLICT", message: "Este sorteio possui cobranças ValidraPay iniciadas e não pode ser excluído." });
        }
        return { success: true };
      }),

    // Admin: atualizar status de pagamento de uma entrada
    updateEntryPayment: adminProcedure
      .input(z.object({ entryId: z.number(), paymentStatus: z.enum(['pending', 'paid']), manualGroupId: z.string().uuid().optional() }))
      .mutation(async ({ input }) => {
        const { updateManualRaffleEntryPayment } = await import("./rafflePayments");
        await updateManualRaffleEntryPayment(input.entryId, input.paymentStatus, input.manualGroupId);
        return { success: true };
      }),

    reviewManualProof: adminProcedure
      .input(z.object({
        raffleId: z.number().int().positive(), entryId: z.number().int().positive(),
        entryIds: z.array(z.number().int().positive()).min(1).max(10),
        manualGroupId: z.string().uuid().optional(),
        expectedProofUrl: z.string().min(1).max(4096),
        expectedProofMimeType: z.string().max(128).nullable().optional(),
        action: z.enum(["request_new", "release"]),
        reason: z.string().trim().min(1).max(500), bankChecked: z.literal(true),
      }))
      .mutation(async ({ input, ctx }) => {
        const token = parseCookieHeader(ctx.req.headers.cookie || "").admin_token;
        const secret = getAdminJwtSecret();
        if (!token || !secret) throw new TRPCError({ code: "FORBIDDEN" });
        let reviewedBy: string;
        try {
          const payload = jwt.verify(token, secret) as { sub?: string; role?: string };
          if (payload.role !== "admin" || typeof payload.sub !== "string" || !payload.sub) throw new Error("admin required");
          reviewedBy = payload.sub;
        } catch {
          throw new TRPCError({ code: "FORBIDDEN", message: "Sessão administrativa inválida." });
        }
        const { reviewManualRaffleProof } = await import("./rafflePayments");
        return reviewManualRaffleProof(input, reviewedBy);
      }),

    // Admin: liberar número não pago (remover entrada)
    removeEntry: adminProcedure
      .input(z.object({ entryId: z.number(), raffleId: z.number(), manualGroupId: z.string().uuid().optional() }))
      .mutation(async ({ input }) => {
        const { releaseRaffleEntrySafely } = await import("./rafflePayments");
        const result = await releaseRaffleEntrySafely(input.raffleId, input.entryId, input.manualGroupId);
        if (result.status === "raffle_not_found") throw new TRPCError({ code: "NOT_FOUND", message: "Sorteio não encontrado." });
        if (result.status === "raffle_not_open") {
          throw new TRPCError({ code: "BAD_REQUEST", message: "Só é possível liberar números enquanto o sorteio estiver aberto." });
        }
        if (result.status === "entry_not_found") {
          throw new TRPCError({ code: "NOT_FOUND", message: "Número não encontrado neste sorteio." });
        }
        if (result.status === "paid") {
          throw new TRPCError({ code: "BAD_REQUEST", message: "Número pago está protegido. Altere para Aguardando antes de liberar." });
        }
        if (result.status === "payment_in_progress") {
          throw new TRPCError({ code: "CONFLICT", message: "A cobrança ValidraPay já foi iniciada. Não libere este número enquanto o pagamento é conciliado." });
        }
        if (result.status === "payment_proof_pending") {
          throw new TRPCError({ code: "CONFLICT", message: "Comprovante enviado. Aguarde a conciliação do pagamento antes de liberar este número." });
        }
        if (result.status === "not_owned") {
          throw new TRPCError({ code: "FORBIDDEN", message: "Esta reserva pertence a outro cliente." });
        }
        if (result.status === "release_failed") {
          throw new TRPCError({ code: "CONFLICT", message: "A reserva mudou durante a liberação. Atualize os dados e tente novamente." });
        }
        return { success: true, number: result.number, numbers: result.numbers ?? [result.number] };
      }),

    // Admin: realizar sorteio (sortear um número entre os participantes)
    draw: adminProcedure
      .input(z.object({ id: z.number() }))
      .mutation(async ({ input }) => {
        return await performRaffleDraw(input.id, "manual");
      }),

    updatePrizeStatus: adminProcedure
      .input(z.object({
        id: z.number(),
        status: z.enum(["awaiting_contact", "pix_requested", "pix_received", "paid"]),
        rank: z.number().int().min(1).max(MAX_RAFFLE_PRIZES).default(1),
      }))
      .mutation(async ({ input }) => {
        await updateRafflePrizeStatus(input.id, input.status, input.rank);
        return { success: true };
      }),

    // Público: obter sorteio ativo (para cliente escolher número)
    active: publicProcedure.query(async () => {
      const raffle = await getActiveRaffle();
      if (!raffle) return null;
      const entries = await getRaffleEntries(raffle.id);
      const takenNumbers = entries.map(e => e.number);
      return {
        id: raffle.id,
        title: raffle.title,
        description: raffle.description,
        prizes: readPrizeDescriptions(raffle),
        takenNumbers,
        maxNumbersPerPerson: raffle.maxNumbersPerPerson ?? 1,
        pricePerNumberCents: raffle.pricePerNumberCents ?? null,
        paymentMethod: raffle.paymentMethod ?? "manual",
        automaticPaymentAuthorized: Number(raffle.automaticPaymentAuthorized) === 1,
        drawMode: (raffle as any).drawMode ?? "manual",
        scheduledDrawAt: (raffle as any).scheduledDrawAt ?? null,
        drawEligibility: (raffle as any).drawEligibility ?? "paid",
      };
    }),

    // Público: obter resultado do último sorteio realizado
    result: publicProcedure.query(async () => {
      const raffleRaw = await getLatestDrawnRaffle();
      if (!raffleRaw) return null;
      const raffle = await withResolvedRaffleWinnerPhoto(raffleRaw);
      return { id: raffle.id, title: raffle.title, winnerNumber: raffle.winnerNumber, winnerName: raffle.winnerName, winnerPhone: raffle.winnerPhone, winnerProfilePhotoUrl: raffle.winnerProfilePhotoUrl, drawnAt: raffle.drawnAt, winners: publicPrizeWinners(raffle) };
    }),

    // Público: galeria com todos os ganhadores já sorteados.
    // Não expõe telefone no histórico; mostra apenas os dados necessários para a vitrine.
    history: publicProcedure.query(async () => {
      const items = await getAllRaffles();
      const drawn = items.filter((item: any) =>
        item?.status === "drawn" &&
        item?.winnerNumber !== null &&
        item?.winnerNumber !== undefined &&
        String(item?.winnerName || "").trim()
      );
      const resolved = await Promise.all(drawn.map((item: any) => withResolvedRaffleWinnerPhoto(item)));
      return resolved
        .sort((a: any, b: any) => new Date(b.drawnAt || b.createdAt || 0).getTime() - new Date(a.drawnAt || a.createdAt || 0).getTime())
        .flatMap((raffle: any) => publicPrizeWinners(raffle).map(winner => ({
          id: raffle.id, title: raffle.title, drawnAt: raffle.drawnAt, ...winner,
        })));
    }),

    // Público: escolher um número no sorteio ativo
    chooseNumber: publicProcedure
      .input(z.object({
        raffleId: z.number(),
        number: z.number().int().min(1).max(100).optional(),
        numbers: z.array(z.number().int().min(1).max(100)).min(2).max(10).optional(),
        customerName: z.string().min(1),
        customerPhone: z.string().min(10),
        cpToken: z.string().min(32).max(256).optional(),
      }).refine(input => (input.number !== undefined) !== (input.numbers !== undefined), "Selecione um número ou um conjunto de números."))
      .mutation(async ({ input }) => {
        const raffle = await getRaffleById(input.raffleId);
        if (!raffle || raffle.status !== "open") return { success: false, error: "Sorteio não está aberto" };
        let customerPhone = input.customerPhone;
        if (raffle.pricePerNumberCents != null) {
          const { requireCustomerSession } = await import("./customerSession");
          const identity = await requireCustomerSession(input.cpToken);
          const normalizeRafflePhone = (value: unknown) => String(value || "").replace(/\D/g, "").slice(-11);
          if (normalizeRafflePhone(identity.phone) !== normalizeRafflePhone(input.customerPhone)) {
            throw new TRPCError({ code: "FORBIDDEN", message: "Entre na sua conta e use o telefone vinculado a ela para pagar esta rifa." });
          }
          customerPhone = identity.phone;
        }
        const { reserveRaffleEntry, reserveRaffleEntries } = await import("./db");
        const sharedReservation = { raffleId: input.raffleId, customerName: input.customerName, customerPhone };
        const reservation = input.numbers
          ? await reserveRaffleEntries({ ...sharedReservation, numbers: input.numbers })
          : await reserveRaffleEntry({ ...sharedReservation, number: input.number! });
        if (reservation.kind === "raffle_unavailable") return { success: false, error: "Sorteio não está aberto" };
        if (reservation.kind === "number_taken") return { success: false, error: "Número já escolhido por outro participante" };
        if (reservation.kind === "limit_reached") {
          const maxAllowed = Math.max(1, Number(raffle.maxNumbersPerPerson ?? 1));
          if (maxAllowed === 1) {
            return { success: false, error: "Você já escolheu o número " + reservation.existingNumbers[0] + ". Não é possível alterar." };
          }
          return { success: false, error: `Você já escolheu ${reservation.existingNumbers.length} número(s). Limite máximo: ${maxAllowed}.` };
        }
        const reservedEntries = "entries" in reservation ? reservation.entries : [reservation.entry];
        // Notificar admin por e-mail
        const phoneFormatted = customerPhone.replace(/(\d{2})(\d{5})(\d{4})/, '($1) $2-$3');
        const raffleNotifTitle = `Í°Å¸Å½« Novo participante no sorteio!`;
        try {
          const transporterRaffle = nodemailer.createTransport({
            host: 'smtp.zoho.com',
            port: 465,
            secure: true,
            auth: { user: 'h2@h2colombiano.com', pass: process.env.SMTP_PASS || process.env.ZOHO_EMAIL_PASSWORD || '' },
          });
          await transporterRaffle.sendMail({
            from: '"H2 COLOMBIANO" <h2@h2colombiano.com>',
            to: await getSetting('contact_email') || 'h2@h2colombiano.com',
            subject: raffleNotifTitle,
            html: `<h2>${raffleNotifTitle}</h2><p>Nome: <strong>${input.customerName}</strong></p><p>Números: <strong>${reservedEntries.map(entry => entry.number).join(", ")}</strong></p><p>Telefone: ${phoneFormatted}</p><p>Sorteio: ${raffle.title}</p>`,
          });
        } catch (e) { console.warn('[RaffleEmail] Erro ao enviar e-mail:', e); }
        return {
          success: true,
          entryId: Number(reservedEntries[0].id),
          entryIds: reservedEntries.map(entry => Number(entry.id)),
          paymentAmountCents: raffle.pricePerNumberCents == null ? null : reservedEntries.reduce((sum, entry) => sum + Number(entry.paymentAmountCents), 0),
          paymentMethod: raffle.pricePerNumberCents === null ? null : raffle.paymentMethod,
        };
      }),

    // Público: verificar se telefone já escolheu número
    myEntry: publicProcedure
      .input(z.object({ raffleId: z.number(), phone: z.string().min(10), cpToken: z.string().min(32).max(256).optional() }))
      .query(async ({ input }) => {
        const raffle = await getRaffleById(input.raffleId);
        if (!raffle) return { hasEntry: false, number: null, numbers: [] as number[], count: 0, paymentEntries: [] };
        let lookupPhone = input.phone;
        const hasPayment = raffle.pricePerNumberCents != null;
        if (hasPayment) {
          const { requireCustomerSession } = await import("./customerSession");
          const identity = await requireCustomerSession(input.cpToken);
          const normalizeRafflePhone = (value: unknown) => String(value || "").replace(/\D/g, "").slice(-11);
          if (normalizeRafflePhone(identity.phone) !== normalizeRafflePhone(input.phone)) {
            throw new TRPCError({ code: "FORBIDDEN", message: "A sessão não autoriza este cliente." });
          }
          lookupPhone = identity.phone;
        }
        const entries = await getRaffleEntries(input.raffleId);
        const normalizeRafflePhone = (value: unknown) => String(value || "").replace(/\D/g, "").slice(-11);
        const inputPhone = normalizeRafflePhone(lookupPhone);
        const myEntries = entries.filter((e: any) => normalizeRafflePhone(e.customerPhone) === inputPhone);
        const replacementIds = hasPayment && myEntries.length
          ? await (await import("./rafflePayments")).listRaffleProofReplacementIds(input.raffleId, myEntries.map((entry: any) => Number(entry.id))) : [];
        const paymentEntries = hasPayment ? myEntries.map((entry: any) => ({
          id: Number(entry.id),
          number: Number(entry.number),
          paymentStatus: entry.paymentStatus,
          paymentAmountCents: entry.paymentAmountCents,
          paymentStarted: Boolean(entry.paymentExternalId || entry.paymentChargeId),
          manualPaymentGroupId: entry.manualPaymentGroupId ?? null,
          paymentGroupId: typeof entry.paymentExternalId === "string" && entry.paymentExternalId.startsWith("raffle_batch_") ? entry.paymentExternalId : null,
          paymentProofUrl: entry.paymentProofUrl,
          paymentProofMimeType: entry.paymentProofMimeType,
          proofReplacementRequested: entry.paymentStatus === "pending" && !entry.paymentProofUrl && replacementIds.includes(Number(entry.id)),
        })) : [];
        if (myEntries.length === 0) return { hasEntry: false, number: null, numbers: [] as number[], count: 0, paymentEntries };
        return { hasEntry: true, number: myEntries[0].number, numbers: myEntries.map((e: any) => e.number), count: myEntries.length, paymentEntries };
      }),

    releaseMyEntry: publicProcedure
      .input(z.object({
        entryId: z.number().int().positive(),
        cpToken: z.string().min(32).max(256),
      }))
      .mutation(async ({ input }) => {
        const { releaseCustomerRaffleEntry } = await import("./rafflePayments");
        return releaseCustomerRaffleEntry(input);
      }),

    // Público: listar números já escolhidos (para exibir no grid)
    entries: publicProcedure
      .input(z.object({ raffleId: z.number() }))
      .query(async ({ input }) => {
        const entries = await getRaffleEntries(input.raffleId);
        return entries.map(({ id, raffleId, number, customerName, customerPhone, paymentStatus, createdAt, profilePhotoUrl }) => ({
          id, raffleId, number, customerName, customerPhone, paymentStatus, createdAt, profilePhotoUrl,
        }));
      }),

    startBatchPayment: publicProcedure
      .input(z.object({ entryIds: z.array(z.number().int().positive()).min(2).max(10), cpToken: z.string().min(32).max(256), phone: z.string().min(8).max(32) }))
      .mutation(async ({ input }) => {
        const { startRaffleBatchPayment } = await import("./rafflePayments");
        return startRaffleBatchPayment(input);
      }),
    confirmBatchPayment: publicProcedure
      .input(z.object({ entryId: z.number().int().positive(), cpToken: z.string().min(32).max(256), phone: z.string().min(8).max(32) }))
      .mutation(async ({ input }) => {
        const { confirmRaffleBatchPayment } = await import("./rafflePayments");
        return confirmRaffleBatchPayment(input);
      }),

    startAutomaticPayment: publicProcedure
      .input(z.object({ entryId: z.number().int().positive(), cpToken: z.string().min(32).max(256), phone: z.string().min(8).max(32) }))
      .mutation(async ({ input }) => {
        const { createRaffleAutomaticCharge } = await import("./rafflePayments");
        return createRaffleAutomaticCharge(input);
      }),

    confirmAutomaticPayment: publicProcedure
      .input(z.object({ entryId: z.number().int().positive(), cpToken: z.string().min(32).max(256), phone: z.string().min(8).max(32) }))
      .mutation(async ({ input }) => {
        const { confirmRaffleAutomaticPayment } = await import("./rafflePayments");
        return confirmRaffleAutomaticPayment(input);
      }),

    submitManualPaymentProof: publicProcedure
      .input(z.object({
        manualGroupId: z.string().uuid().optional(),
        entryId: z.number().int().positive(),
        cpToken: z.string().min(32).max(256),
        phone: z.string().min(8).max(32),
        fileKey: z.string().min(1).max(256),
        mimeType: z.enum(["application/pdf", "image/jpeg", "image/png", "image/webp"]),
      }))
      .mutation(async ({ input }) => {
        const { submitRafflePaymentProof } = await import("./rafflePayments");
        return submitRafflePaymentProof(input);
      }),
  }),

  // === AUTENTICACAO ADMIN INDEPENDENTE ===
  adminAuth: router({
    // Setup inicial: cria admin se não existir nenhum (apenas se tabela estiver vazia)
    setup: publicProcedure
      .input(z.object({ username: z.string().min(1), password: z.string().min(6), setupSecret: z.string().min(1) }))
      .mutation(async ({ input }) => {
        const { adminCredentials: adminCredsTable } = await import('../drizzle/schema');
        const db = await (await import('./db')).getDb();
        if (!db) return { success: false, error: 'DB indisponível' };
        const existingAdmins = await db.select({ username: adminCredsTable.username }).from(adminCredsTable).limit(1);
        if (existingAdmins.length > 0) return { success: false, error: 'A criação inicial de administrador já foi concluída.' };
        const configuredSetupSecret = process.env.ADMIN_SETUP_SECRET?.trim();
        if (!configuredSetupSecret || input.setupSecret !== configuredSetupSecret) {
          return { success: false, error: 'Criação inicial protegida. Configure e informe ADMIN_SETUP_SECRET.' };
        }
        const hash = await bcrypt.hash(input.password, 12);
        await db.insert(adminCredsTable).values({ username: input.username, passwordHash: hash });
        return { success: true };
      }),
    // Login: valida username+password e seta cookie de sessão admin
    login: publicProcedure
      .input(z.object({ username: z.string().min(1), password: z.string().min(1) }))
      .mutation(async ({ input, ctx }) => {
        // Obter IP real do cliente
        const ip = (ctx.req.headers['x-forwarded-for'] as string)?.split(',')[0]?.trim() || ctx.req.socket.remoteAddress || 'unknown';
        // Verificar se IP está bloqueado
        const blocked = await isAdminLoginBlocked(ip);
        if (blocked) {
          return { success: false, error: 'IP_BLOCKED', message: 'Acesso bloqueado após 3 tentativas. Use a contra-senha para desbloquear.' };
        }
        const cred = await getAdminCredential(input.username);
        const valid = cred ? await bcrypt.compare(input.password, cred.passwordHash) : false;
        if (!cred || !valid) {
          const result = await recordAdminLoginAttempt(ip);
          const remaining = Math.max(0, 3 - result.attempts);
          if (result.blocked) {
            return { success: false, error: 'IP_BLOCKED', message: 'Acesso bloqueado após 3 tentativas. Use a contra-senha para desbloquear.' };
          }
          return { success: false, error: 'INVALID_CREDENTIALS', message: `Usuário ou senha incorretos. ${remaining} tentativa(s) restante(s).` };
        }
        // Login bem-sucedido: zerar tentativas
        await resetAdminLoginAttempts(ip);
        // Criar token JWT simples com username e timestamp
        const secret = getAdminJwtSecret();
        if (!secret) return { success: false, error: 'CONFIGURATION', message: 'JWT_SECRET seguro não está configurado no servidor.' };
        const token = jwt.sign(
          { sub: cred.username, role: 'admin', iat: Math.floor(Date.now() / 1000) },
          secret,
          { expiresIn: '7d' }
        );
        const adminCookieOptions = getSessionCookieOptions(ctx.req);
        ctx.res.cookie('admin_token', token, {
          ...adminCookieOptions,
          maxAge: 7 * 24 * 60 * 60 * 1000, // 7 dias
        });
        return { success: true };
      }),

    // Desbloquear IP com contra-senha
    unlock: publicProcedure
      .input(z.object({ counterPassword: z.string().min(1) }))
      .mutation(async ({ input, ctx }) => {
        const ip = (ctx.req.headers['x-forwarded-for'] as string)?.split(',')[0]?.trim() || ctx.req.socket.remoteAddress || 'unknown';
        // Contra-senha armazenada como variável de ambiente ADMIN_COUNTER_PASSWORD
        const counterPwd = process.env.ADMIN_COUNTER_PASSWORD || '';
        if (!counterPwd) return { success: false, error: 'Contra-senha não configurada. Configure ADMIN_COUNTER_PASSWORD.' };
        if (input.counterPassword !== counterPwd) {
          return { success: false, error: 'Contra-senha incorreta.' };
        }
        await resetAdminLoginAttempts(ip);
        return { success: true };
      }),

    // Solicitar desbloqueio via Manus (envia notificação ao dono)
    requestUnlock: publicProcedure
      .input(z.object({ message: z.string().optional() }))
      .mutation(async ({ input, ctx }) => {
        const ip = (ctx.req.headers['x-forwarded-for'] as string)?.split(',')[0]?.trim() || ctx.req.socket.remoteAddress || 'unknown';
        const title = 'Í°Å¸"Â Solicitação de Desbloqueio Admin';
        const content = `IP ${ip} está bloqueado e solicita desbloqueio.\n\nMensagem: ${input.message || 'Sem mensagem'}\n\nPara desbloquear, acesse o painel e use a opção de desbloqueio.`;
        try {
          const transporter = nodemailer.createTransport({
            host: 'smtp.zoho.com',
            port: 465,
            secure: true,
            auth: { user: 'h2@h2colombiano.com', pass: process.env.SMTP_PASS || process.env.ZOHO_EMAIL_PASSWORD || '' },
          });
          await sendMailDirect({
            from: '"H2 COLOMBIANO" <h2@h2colombiano.com>',
            to: await getSetting('contact_email') || 'h2@h2colombiano.com',
            subject: title,
            html: `<h2>${title}</h2><pre style="font-family:monospace;white-space:pre-wrap">${content}</pre>`,
          });
        } catch (e) { console.warn('[UnlockEmail] Erro ao enviar e-mail:', e); }
        return { success: true };
      }),

    // Desbloquear IP específico (apenas admin autenticado)
    unblockIpAdmin: adminProcedure
      .input(z.object({ ip: z.string() }))
      .mutation(async ({ input }) => {
        await resetAdminLoginAttempts(input.ip);
        return { success: true };
      }),

    // Listar IPs bloqueados (apenas admin)
    listBlockedIps: adminProcedure
      .query(async () => {
        return await listBlockedAdminIps();
      }),

    // Logout: limpa cookie admin
    logout: publicProcedure
      .mutation(({ ctx }) => {
        ctx.res.clearCookie('admin_token', { ...getSessionCookieOptions(ctx.req), maxAge: -1 });
        return { success: true };
      }),

    // Check: verifica se cookie admin é válido
    check: publicProcedure
      .query(({ ctx }) => {
        const cookieHeader = ctx.req.headers.cookie || '';
        const cookies = parseCookieHeader(cookieHeader);
        const token = cookies.admin_token;
        if (!token) return { isAdmin: false };
        try {
          const secret = getAdminJwtSecret();
          if (!secret) return { isAdmin: false };
          const payload = jwt.verify(token, secret) as { sub: string; role: string };
          return { isAdmin: payload.role === 'admin', username: payload.sub };
        } catch {
          return { isAdmin: false };
        }
      }),

    // Alterar senha admin
    changePassword: publicProcedure
      .input(z.object({ currentPassword: z.string().min(1), newPassword: z.string().min(6) }))
      .mutation(async ({ input, ctx }) => {
        const cookieHeader = ctx.req.headers.cookie || '';
        const cookies = parseCookieHeader(cookieHeader);
        const token = cookies.admin_token;
        if (!token) return { success: false, error: 'Não autenticado' };
        try {
          const secret = getAdminJwtSecret();
          if (!secret) return { success: false, error: 'JWT_SECRET seguro não está configurado no servidor.' };
          const payload = jwt.verify(token, secret) as { sub: string; role: string };
          if (payload.role !== 'admin') return { success: false, error: 'Sem permissão' };
          const cred = await getAdminCredential(payload.sub);
          if (!cred) return { success: false, error: 'Usuário não encontrado' };
          const valid = await bcrypt.compare(input.currentPassword, cred.passwordHash);
          if (!valid) return { success: false, error: 'Senha atual incorreta' };
          const newHash = await bcrypt.hash(input.newPassword, 12);
          await updateAdminPassword(payload.sub, newHash);
          return { success: true };
        } catch {
          return { success: false, error: 'Token inválido' };
        }
      }),
  }),

  // ========== STATUS DO PEDIDO ==========
  adminAuthenticator: adminAuthenticatorRouter,
  h2bico: h2bicoRouter,
  h2bicoReview: h2bicoReviewRouter,
  h2bicoIntelligence: h2bicoIntelligenceRouter,
  backup: backupRouter,

  orderStatus: router({
    // Read-only receipt; POST avoids putting session credentials into the request URL.
    readReceipt: publicProcedure
      .input(z.object({ cpToken: z.string().min(32).max(256), orderNumber: z.number().int().min(1).max(2147483647) }))
      .mutation(async ({ input, ctx }) => {
        ctx.res.setHeader('Cache-Control', 'no-store');
        return readOrderStatusReceipt(input.cpToken, input.orderNumber);
      }),
    // Buscar nome do cliente pelo telefone (para exibir na página de acompanhamento)
    getClientName: publicProcedure
      .input(z.object({ phone: z.string() }))
      .query(async ({ input, ctx }) => {
        const clientIp = (ctx.req.headers['x-forwarded-for'] as string || '').split(',')[0].trim() || ctx.req.socket?.remoteAddress || 'unknown';
        const blockResult = await checkPhoneBlockedAndBlockIp(input.phone, clientIp, 'acompanhar_pedido');
        if (blockResult.blocked) return { name: null, blocked: true };
        const customer = await getCustomerByPhone(input.phone.replace(/\D/g, ''));
        return { name: customer?.name || null };
      }),
    // Admin: buscar nome do indicador pelo telefone (autocomplete no formulário)
    lookupReferrerByPhone: adminProcedure
      .input(z.object({ phone: z.string() }))
      .query(async ({ input }) => {
        const phone = input.phone.replace(/\D/g, '');
        if (phone.length < 10) return { name: null, found: false };
        const customer = await getCustomerByPhone(phone);
        if (!customer) return { name: null, found: false };
        return { name: customer.name || null, found: true };
      }),
    // Admin: marcador leve para sincronizar a lista somente quando houver mudança real.
    // Não retorna pedidos nem dados de cliente; apenas versões máximas de status e agenda.
    getUpdateMarker: adminProcedure.query(async () => {
      const db = await (await import('./db')).getDb();
      if (!db) return { marker: '0' };
      const result: any = await db.execute(sql.raw(`
        SELECT CONCAT(
          COALESCE((SELECT MAX(id) FROM orderStatusHistory), 0), ':',
          COALESCE((SELECT MAX(id) FROM scheduleAppointments), 0), ':',
          COALESCE((SELECT UNIX_TIMESTAMP(MAX(updatedAt)) * 1000 FROM scheduleAppointments), 0)
        ) AS marker
      `));
      const rows = Array.isArray(result) ? result[0] : [];
      return { marker: String(rows?.[0]?.marker ?? '0') };
    }),
    // Admin: listar todos os pedidos com status mais recente
    // Suporta múltiplos pedidos no mesmo registrationId (separados por cada 'recebido')
    listOrders: adminProcedure.query(async () => {
      const db = await (await import('./db')).getDb();
      if (!db) return [];

      // Buscar todos os registrationIds com histórico
      const acpResult = await db.execute(sql`
        SELECT 
          acp.id,
          acp.codeId,
          acp.phone,
          UNIX_TIMESTAMP(acp.accessedAt) * 1000 AS accessedAt,
          acp.consumed,
          acp.orderSource,
          acp.refCode,
          acp.refOwnerName,
          acp.cartGroupId,
          acp.cartTotal,
          acp.cartCouponCode,
          acp.cartCouponDiscount,
          acp.cartItemIndex,
          acp.thirdPartyName,
          acp.resellerDiscountApplied,
          ac.clientName as codeClientName,
          ac.type as codeType,
          c.id as customerId,
          c.email as customerEmail,
          c.name as customerName,
          c.cep as customerCep,
          c.street as customerStreet,
          c.addressNumber as customerAddressNumber,
          c.neighborhood as customerNeighborhood,
          c.addressComplement as customerAddressComplement,
          c.city as customerCity,
          c.uf as customerUf,
          c.referredBy as customerReferredBy,
          c.referredByPhone as customerReferredByPhone,
          c.profilePhotoUrl as customerProfilePhotoUrl,
          c.customerNumber as customerNumber,
          CASE WHEN EXISTS (
            SELECT 1 FROM blocklist bl
            WHERE (bl.type = 'phone' OR bl.type = 'both')
              AND REGEXP_REPLACE(bl.phone, '[^0-9]', '') = REGEXP_REPLACE(acp.phone, '[^0-9]', '')
              AND bl.phone IS NOT NULL AND bl.phone != ''
          ) THEN 1 ELSE 0 END AS isBlocked
        FROM accessCodePhones acp
        LEFT JOIN accessCodes ac ON ac.id = acp.codeId
        LEFT JOIN customers c ON RIGHT(REGEXP_REPLACE(c.phone, '[^0-9]', ''), 11) = RIGHT(REGEXP_REPLACE(acp.phone, '[^0-9]', ''), 11) AND c.deletedAt IS NULL
        WHERE acp.archived = 0
          AND acp.rgCnhApproved = 0
          AND (ac.type IS NULL OR ac.type != 'raffle')
          AND EXISTS (SELECT 1 FROM orderStatusHistory WHERE registrationId = acp.id)
        ORDER BY acp.accessedAt DESC
      `);
      const acpRows = (acpResult as any)[0] as any[];

      // ---- Pedidos Í"RFÍÆ’OS ----
      // Alguns pedidos têm histórico (orderStatusHistory) cujo registrationId NÍÆ’O existe em
      // accessCodePhones (dados importados/migrados de versões anteriores). Sem isto eles
      // ficam invisíveis no admin, apesar de o cliente enxergá-los em "Acompanhar Pedido"
      // (que busca por telefone). Aqui reconstruímos uma linha virtual de acp para cada
      // registrationId órfão, ligando ao cliente pelo telefone quando possível.
      const knownAcpIds = new Set<number>((acpRows || []).map((r: any) => Number(r.id)));
      let orphanRows: any[] = [];
      try {
        const orphanResult = await db.execute(sql`
          SELECT
            osh.registrationId AS id,
            NULL AS codeId,
            osh.customerPhone AS phone,
            UNIX_TIMESTAMP(MIN(osh.createdAt)) * 1000 AS accessedAt,
            0 AS consumed,
            'auto' AS orderSource,
            NULL AS refCode,
            NULL AS refOwnerName,
            NULL AS codeClientName,
            NULL AS codeType,
            c.id AS customerId,
            c.email AS customerEmail,
            c.name AS customerName,
            c.cep AS customerCep,
            c.street AS customerStreet,
            c.addressNumber AS customerAddressNumber,
            c.neighborhood AS customerNeighborhood,
            c.addressComplement AS customerAddressComplement,
            c.city AS customerCity,
            c.uf AS customerUf,
            c.referredBy AS customerReferredBy,
            c.referredByPhone AS customerReferredByPhone,
            c.profilePhotoUrl AS customerProfilePhotoUrl,
            c.customerNumber AS customerNumber,
            CASE WHEN EXISTS (
              SELECT 1 FROM blocklist bl
              WHERE (bl.type = 'phone' OR bl.type = 'both')
                AND REGEXP_REPLACE(bl.phone, '[^0-9]', '') = REGEXP_REPLACE(osh.customerPhone, '[^0-9]', '')
                AND bl.phone IS NOT NULL AND bl.phone != ''
            ) THEN 1 ELSE 0 END AS isBlocked
          FROM orderStatusHistory osh
          LEFT JOIN accessCodePhones acp ON acp.id = osh.registrationId
          LEFT JOIN customers c ON RIGHT(REGEXP_REPLACE(c.phone, '[^0-9]', ''), 11) = RIGHT(REGEXP_REPLACE(osh.customerPhone, '[^0-9]', ''), 11) AND c.deletedAt IS NULL
          WHERE acp.id IS NULL
            AND osh.approval = 'approved'
            AND NOT EXISTS (
              SELECT 1 FROM hiddenSubOrders h
              WHERE h.registrationId = osh.registrationId
            )
          GROUP BY osh.registrationId, osh.customerPhone, c.id, c.email, c.name, c.city, c.uf, c.referredBy, c.referredByPhone, c.profilePhotoUrl, c.customerNumber
        `);
        orphanRows = ((orphanResult as any)[0] as any[]) || [];
        // Segurança extra: nunca duplicar um id já presente em acpRows
        orphanRows = orphanRows.filter((r: any) => !knownAcpIds.has(Number(r.id)));
      } catch (e) { console.error('[listOrders] Erro ao buscar pedidos órfãos:', e); }

      const allAcpRows = [...(acpRows || []), ...orphanRows];
      if (!allAcpRows || allAcpRows.length === 0) return [];

      // Resolver os indicadores em lote. A foto pertence a quem indicou e
      // recebe a comissão, não ao cliente deste pedido.
      const referrerPhoneKey = (value: unknown) => String(value ?? '').replace(/\D/g, '').slice(-11);
      const referrerPhones = Array.from(new Set(
        allAcpRows.map((row: any) => referrerPhoneKey(row.customerReferredByPhone))
      )).filter(phone => phone.length >= 10);
      const referrersByPhone = new Map<string, { name: string | null; photoUrl: string | null }>();
      if (referrerPhones.length > 0) {
        try {
          const found = await db.execute(sql`
            SELECT RIGHT(REGEXP_REPLACE(phone, '[^0-9]', ''), 11) AS phoneKey,
                   name, profilePhotoUrl
            FROM customers
            WHERE deletedAt IS NULL
              AND RIGHT(REGEXP_REPLACE(phone, '[^0-9]', ''), 11) IN (
                ${sql.join(referrerPhones.map(phone => sql`${phone}`), sql`, `)}
              )
            ORDER BY id DESC
          `);
          const records = (found[0] as unknown as Array<{
            phoneKey: string; name: string | null; profilePhotoUrl: string | null;
          }>) || [];
          for (const record of records) {
            const key = referrerPhoneKey(record.phoneKey);
            if (!referrersByPhone.has(key)) {
              referrersByPhone.set(key, {
                name: record.name ?? null,
                photoUrl: record.profilePhotoUrl ?? null,
              });
            }
          }
        } catch (error) {
          // Foto opcional: falha nessa consulta nunca deve impedir o painel de pedidos.
          console.warn('[listOrders] Não foi possível buscar os indicadores:', error);
        }
      }

      // Para cada acp, buscar TODO o histórico de status para dividir sub-pedidos por 'recebido'
      const ids = allAcpRows.map((r: any) => r.id);
      const idsList = ids.join(',');

      // Buscar histórico completo de todos os registrationIds
      const histResult = await db.execute(
        sql.raw(`SELECT id, registrationId, status, serviceName, serviceOption, pricePaid, answers, orderNumber, deliveryEstimate, isUrgent, commissionPaid, UNIX_TIMESTAMP(createdAt) * 1000 AS createdAtMs, note, UNIX_TIMESTAMP(deliveredNotifiedAt) * 1000 AS deliveredNotifiedAtMs
          FROM orderStatusHistory
          WHERE registrationId IN (${idsList})
          ORDER BY registrationId ASC, createdAt ASC`)
      );
      const histRows = (histResult as any)[0] as any[];

      // Buscar sub-pedidos ocultos (soft delete)
      const hiddenResult = await db.execute(
        sql.raw(`SELECT registrationId, subOrderIndex FROM hiddenSubOrders WHERE registrationId IN (${idsList})`)
      );
      const hiddenRows = (hiddenResult as any)[0] as Array<{ registrationId: number; subOrderIndex: number }>;
      const hiddenSet = new Set(hiddenRows.map((h: any) => `${h.registrationId}_${h.subOrderIndex}`));

      // Agrupar histórico por registrationId
      const histByRegId = new Map<number, any[]>();
      for (const r of histRows) {
        const regId = Number(r.registrationId);
        if (!histByRegId.has(regId)) histByRegId.set(regId, []);
        histByRegId.get(regId)!.push(r);
      }

      // Buscar o status inicial dinâmico do banco (sortOrder mais baixo)
      let initialStatus = 'recebido';
      try {
        const statusTypesResult = await db.execute(sql`SELECT \`key\` FROM orderStatusTypes WHERE isActive = 1 AND isGlobal = 1 ORDER BY sortOrder ASC, id ASC LIMIT 1`);
        const statusTypesRows = (statusTypesResult as any)[0] as any[];
        if (statusTypesRows && statusTypesRows.length > 0 && statusTypesRows[0].key) {
          initialStatus = statusTypesRows[0].key;
        }
      } catch (e) { /* usa 'recebido' como fallback */ }

      // Para cada registrationId, dividir em sub-pedidos pelo marcador do status inicial
      // (mesma lógica do OrderTracking.tsx)
      function splitIntoSubOrders(history: any[]): any[][] {
        if (history.length === 0) return [];
        // history já está em ASC
        const result: any[][] = [];
        let current: any[] = [];
        for (const entry of history) {
          if ((entry.status === initialStatus || entry.status === 'recebido') && current.length > 0) {
            result.push(current);
            current = [entry];
          } else {
            current.push(entry);
          }
        }
        if (current.length > 0) result.push(current);
        // Reverter para que o sub-pedido mais recente seja o primeiro (índice 0)
        return result.reverse();
      }

      // Helper para normalizar valores "NULL" string do banco
      const normalizeNull = (v: any) => (v === null || v === undefined || v === 'NULL' || v === 'null' ? null : v);

      // Construir lista final de pedidos (1 entrada por sub-pedido)
      const finalOrders: any[] = [];
      for (const row of allAcpRows) {
        const referrer = referrersByPhone.get(referrerPhoneKey(row.customerReferredByPhone));
        const history = histByRegId.get(Number(row.id)) || [];
        const subOrders = splitIntoSubOrders(history);
        if (subOrders.length === 0) {
          // Sem histórico, criar entrada vazia
          finalOrders.push({
            id: row.id,
            codeId: row.codeId,
            phone: row.phone,
            accessedAt: row.accessedAt,
            consumed: row.consumed,
            orderSource: row.orderSource ?? 'auto',
            refCode: row.refCode ?? null,
            refOwnerName: row.refOwnerName ?? null,
            codeClientName: row.codeClientName,
            codeType: row.codeType,
            customerId: row.customerId,
            customerEmail: row.customerEmail,
            customerName: row.customerName,
            customerCep: row.customerCep,
            customerStreet: row.customerStreet,
            customerAddressNumber: row.customerAddressNumber,
            customerNeighborhood: row.customerNeighborhood,
            customerAddressComplement: row.customerAddressComplement,
            customerCity: row.customerCity,
            customerUf: row.customerUf,
            customerReferredBy: row.customerReferredBy,
            customerReferredByPhone: row.customerReferredByPhone,
            customerReferrerName: referrer?.name ?? null,
            customerReferrerPhotoUrl: referrer?.photoUrl ?? null,
            customerProfilePhotoUrl: row.customerProfilePhotoUrl,
            customerNumber: row.customerNumber,
            isBlocked: Number(row.isBlocked) === 1,
            latestStatus: null,
            latestStatusAt: null,
            serviceName: null,
            serviceOption: null,
            pricePaid: null,
            answers: null,
            submittedAt: null,
            isUrgent: 0,
            commissionPaid: 0,
            orderNumber: null,
            deliveryEstimate: null,
            subOrderIndex: 0,
            orderRootId: null,
            cpfVaultOrderNumber: null,
            cartGroupId: normalizeNull(row.cartGroupId) ?? null,
            cartTotal: normalizeNull(row.cartTotal) != null ? Number(row.cartTotal) : null,
            cartCouponCode: normalizeNull(row.cartCouponCode) ?? null,
            cartCouponDiscount: normalizeNull(row.cartCouponDiscount) != null ? Number(row.cartCouponDiscount) : null,
            cartItemIndex: row.cartItemIndex != null ? Number(row.cartItemIndex) : 0,
            thirdPartyName: normalizeNull(row.thirdPartyName) ?? null,
            resellerDiscountApplied: normalizeNull(row.resellerDiscountApplied) != null ? Number(row.resellerDiscountApplied) : null,
          });
          continue;
        }
        // Pré-calcular serviceName herdado: se um sub-pedido não tem serviceName,
        // herda do sub-pedido anterior do mesmo registrationId
        // subOrders está em ordem reversa (mais recente primeiro), então iterar de trás para frente
        const subOrdersAsc = [...subOrders].reverse(); // mais antigo primeiro
        let lastKnownServiceName: string | null = null;
        let lastKnownServiceOption: string | null = null;
        const resolvedServiceNames: Array<{ serviceName: string | null; serviceOption: string | null }> = [];
        for (const subHistory of subOrdersAsc) {
          // Procurar serviceName em qualquer entrada do sub-pedido (não só a primeira)
          const anyWithService = subHistory.find((h: any) => normalizeNull(h.serviceName) !== null);
          const sn: string | null = anyWithService ? normalizeNull(anyWithService.serviceName) : lastKnownServiceName;
          const so: string | null = anyWithService ? normalizeNull(anyWithService.serviceOption) : lastKnownServiceOption;
          resolvedServiceNames.push({ serviceName: sn, serviceOption: so });
          if (sn) { lastKnownServiceName = sn; lastKnownServiceOption = so; }
        }
        // Reverter para ordem DESC (mais recente primeiro = índice 0)
        resolvedServiceNames.reverse();

        subOrders.forEach((subHistory, subIdx) => {
          // Pular sub-pedidos ocultos (soft delete)
          if (hiddenSet.has(`${row.id}_${subIdx}`)) return;
          // subHistory está em ASC (mais antigo primeiro)
          const first = subHistory[0];
          const last = subHistory[subHistory.length - 1];
          const isUrgent = subHistory.some((h: any) => h.isUrgent) ? 1 : 0;
          const commissionPaid = subHistory.some((h: any) => h.commissionPaid) ? 1 : 0;
          // Pegar orderNumber do primeiro que tiver
          const anyWithOrder = subHistory.find((h: any) => normalizeNull(h.orderNumber) !== null);
          const rawOrderNumber = anyWithOrder ? normalizeNull(anyWithOrder.orderNumber) : null;
          const resolvedOrderNumber = rawOrderNumber != null ? Number(rawOrderNumber) : null;
          finalOrders.push({
            id: row.id,
            codeId: row.codeId,
            phone: row.phone,
            accessedAt: row.accessedAt,
            consumed: row.consumed,
            orderSource: row.orderSource ?? 'auto',
            refCode: row.refCode ?? null,
            refOwnerName: row.refOwnerName ?? null,
            codeClientName: row.codeClientName,
            codeType: row.codeType,
            customerId: row.customerId,
            customerEmail: row.customerEmail,
            customerName: row.customerName,
            customerCep: row.customerCep,
            customerStreet: row.customerStreet,
            customerAddressNumber: row.customerAddressNumber,
            customerNeighborhood: row.customerNeighborhood,
            customerAddressComplement: row.customerAddressComplement,
            customerCity: row.customerCity,
            customerUf: row.customerUf,
            customerReferredBy: row.customerReferredBy,
            customerReferredByPhone: row.customerReferredByPhone,
            customerReferrerName: referrer?.name ?? null,
            customerReferrerPhotoUrl: referrer?.photoUrl ?? null,
            customerProfilePhotoUrl: row.customerProfilePhotoUrl,
            customerNumber: row.customerNumber,
            isBlocked: Number(row.isBlocked) === 1,
            latestStatus: normalizeNull(last?.status) ?? null,
            latestStatusAt: last?.createdAtMs ? Number(last.createdAtMs) : null,
            deliveredNotifiedAt: last?.deliveredNotifiedAtMs ? Number(last.deliveredNotifiedAtMs) : null,
            serviceName: resolvedServiceNames[subIdx]?.serviceName ?? null,
            serviceOption: resolvedServiceNames[subIdx]?.serviceOption ?? null,
            pricePaid: normalizeNull(subHistory.find((h: any) => normalizeNull(h.pricePaid) !== null)?.pricePaid) ?? null,
            answers: normalizeNull(first?.answers) ?? null,
            submittedAt: first?.createdAtMs ? Number(first.createdAtMs) : null,
            isUrgent,
            commissionPaid,
            orderNumber: resolvedOrderNumber,
            deliveryEstimate: normalizeNull(first?.deliveryEstimate) != null ? Number(normalizeNull(first?.deliveryEstimate)) : null,
            subOrderIndex: subIdx,
            orderRootId: Number(first.id),
            cpfVaultOrderNumber: resolvedOrderNumber != null && resolvedOrderNumber > 0 ? resolvedOrderNumber : null,
            cartGroupId: normalizeNull(row.cartGroupId) ?? null,
            cartTotal: normalizeNull(row.cartTotal) != null ? Number(row.cartTotal) : null,
            cartCouponCode: normalizeNull(row.cartCouponCode) ?? null,
            cartCouponDiscount: normalizeNull(row.cartCouponDiscount) != null ? Number(row.cartCouponDiscount) : null,
            cartItemIndex: row.cartItemIndex != null ? Number(row.cartItemIndex) : 0,
            thirdPartyName: normalizeNull(row.thirdPartyName) ?? null,
            resellerDiscountApplied: normalizeNull(row.resellerDiscountApplied) != null ? Number(row.resellerDiscountApplied) : null,
          });
        });
      }

      // Buscar pasta personalizada de cada sub-pedido (registrationId + subOrderIndex)
      const folderByKey = new Map<string, { folderName: string; folderIcon: string | null }>();
      try {
        const folderResult = await db.execute(
          sql.raw(`SELECT cfo.registrationId, cfo.subOrderIndex, cf.name AS folderName, cf.icon AS folderIcon
            FROM customFolderOrders cfo
            JOIN customFolders cf ON cf.id = cfo.folderId
            WHERE cfo.registrationId IN (${idsList})`)
        );
        const folderRows = (folderResult as any)[0] as any[];
        for (const fr of (folderRows || [])) {
          folderByKey.set(`${fr.registrationId}_${fr.subOrderIndex}`, { folderName: fr.folderName, folderIcon: fr.folderIcon });
        }
      } catch (e) { /* ignora erro */ }

      // Buscar registrationIds com docRequests respondidos (status='answered')
      let answeredDocReqIds = new Set<number>();
      try {
        const drResult = await db.execute(
          sql.raw(`SELECT DISTINCT registrationId FROM docRequests WHERE status = 'answered'`)
        );
        const drRows = (drResult as any)[0] as any[];
        for (const r of drRows) answeredDocReqIds.add(Number(r.registrationId));
      } catch (e) { /* ignora erro */ }

      // Buscar registrationIds com respostas de perguntas de acompanhamento (assignments com answer preenchido)
      let answeredAssignmentIds = new Set<number>();
      try {
        const aqResult = await db.execute(
          sql.raw(`SELECT DISTINCT orderId FROM trackingQuestionAssignments WHERE answer IS NOT NULL AND answer != ''`)
        );
        const aqRows = (aqResult as any)[0] as any[];
        for (const r of aqRows) answeredAssignmentIds.add(Number(r.orderId));
      } catch (e) { /* ignora erro */ }

      // Buscar o último estado de agenda de cada pedido. É essencial escolher o
      // registro mais recente ANTES de decidir se ele é ativo: caso contrário,
      // uma confirmação antiga volta a aparecer depois de um cancelamento.
      const scheduleStatusMap = new Map<string, string>();
      const scheduleSlotMap = new Map<string, { slotDate: string | null; slotTime: string | null; confirmedAt: string | null }>();
      const resolvedScheduleKeys = new Set<string>();
      try {
        const schedResult = await db.execute(
          sql.raw(`SELECT registrationId, subOrderIndex, status, slotDate, slotTime, confirmedAt FROM scheduleAppointments WHERE registrationId IN (${idsList}) ORDER BY id DESC`)
        );
        const schedRows = (schedResult as any)[0] as any[];
        for (const sr of (schedRows || [])) {
          const key = `${sr.registrationId}_${sr.subOrderIndex}`;
          if (resolvedScheduleKeys.has(key)) continue;
          resolvedScheduleKeys.add(key);

          // Cancelado ou concluído é o último estado; não há agendamento ativo
          // e não pode haver fallback que recupere uma confirmação antiga.
          if (sr.status === 'cancelled' || sr.status === 'completed') continue;

          scheduleStatusMap.set(key, sr.status);
          const confirmedAtStr = sr.confirmedAt ? new Date(sr.confirmedAt).toISOString() : null;
          scheduleSlotMap.set(key, { slotDate: sr.slotDate ?? null, slotTime: sr.slotTime ?? null, confirmedAt: confirmedAtStr });
        }
      } catch (e) { /* ignora erro */ }

      // Fallback por telefone: agendamentos criados com registrationId diferente (re-cadastro).
      // Um reagendamento por telefone pertence SOMENTE ao pedido operacional mais recente
      // daquele cliente; nunca deve reaparecer em pedidos antigos ou já concluídos.
      try {
        const ordersWithoutSchedule = finalOrders.filter((o: any) => !resolvedScheduleKeys.has(`${o.id}_${o.subOrderIndex}`));
        if (ordersWithoutSchedule.length > 0) {
          const phones = [...new Set(ordersWithoutSchedule.map((o: any) => (o.customerPhone || '').replace(/\D/g, '')).filter((p: string) => p.length >= 8))];
          if (phones.length > 0) {
            const phonesStr = phones.map((p: string) => `'${p}'`).join(',');
            const fallbackResult = await db.execute(
              sql.raw(`SELECT customerPhone, status, slotDate, slotTime, confirmedAt FROM scheduleAppointments WHERE customerPhone IN (${phonesStr}) ORDER BY id DESC`)
            );
            const fallbackRows = (fallbackResult as any)[0] as any[];
            // Mapa de telefone -> último estado de agenda, inclusive cancelado.
            const phoneStatusMap = new Map<string, string>();
            const phoneSlotMap = new Map<string, { slotDate: string | null; slotTime: string | null; confirmedAt: string | null }>();
            for (const fr of (fallbackRows || [])) {
              const phone = (fr.customerPhone || '').replace(/\D/g, '');
              if (!phone || phoneStatusMap.has(phone)) continue;
              phoneStatusMap.set(phone, fr.status);
              const confirmedAtStr = fr.confirmedAt ? new Date(fr.confirmedAt).toISOString() : null;
              phoneSlotMap.set(phone, { slotDate: fr.slotDate ?? null, slotTime: fr.slotTime ?? null, confirmedAt: confirmedAtStr });
            }
            // Somente o pedido mais recente sem vínculo direto recebe o fallback por telefone.
            const latestFallbackKeyByPhone = new Map<string, string>();
            for (const o of [...ordersWithoutSchedule].sort((a: any, b: any) => Number(b.latestStatusAt || b.submittedAt || b.accessedAt || 0) - Number(a.latestStatusAt || a.submittedAt || a.accessedAt || 0))) {
              const phone = (o.customerPhone || '').replace(/\D/g, '');
              if (phone && !latestFallbackKeyByPhone.has(phone)) latestFallbackKeyByPhone.set(phone, `${o.id}_${o.subOrderIndex}`);
            }
            for (const o of ordersWithoutSchedule) {
              const phone = (o.customerPhone || '').replace(/\D/g, '');
              if (latestFallbackKeyByPhone.get(phone) !== `${o.id}_${o.subOrderIndex}`) continue;
              const fallbackStatus = phoneStatusMap.get(phone);
              if (fallbackStatus && fallbackStatus !== 'cancelled' && fallbackStatus !== 'completed') {
                scheduleStatusMap.set(`${o.id}_${o.subOrderIndex}`, fallbackStatus);
                const slotInfo = phoneSlotMap.get(phone);
                if (slotInfo) scheduleSlotMap.set(`${o.id}_${o.subOrderIndex}`, slotInfo);
              }
            }
          }
        }
      } catch (e) { /* ignora erro no fallback */ }

      // Resolver a garantia exibida no ADM sem depender apenas do texto salvo em serviceOption.
      // Compatibilidade: pedidos novos com tier explícito, pedidos antigos com warranty fixo
      // e pedidos legados onde o tier pode ser identificado de forma inequívoca pelo valor pago.
      const warrantyCatalog = new Map<string, any[]>();
      const warrantyOptionOnlyCatalog = new Map<string, any[]>();
      try {
        const warrantyRowsResult = await db.execute(sql.raw(`
          SELECT
            p.name AS serviceName,
            po.label AS optionLabel,
            po.warranty AS fixedWarranty,
            wt.id AS tierId,
            wt.warrantyType,
            wt.warrantyValue,
            wt.warrantyLabel,
            wt.price AS tierPrice
          FROM productOptions po
          INNER JOIN products p ON p.id = po.productId
          LEFT JOIN warrantyTiers wt ON wt.optionId = po.id AND wt.isActive = 1
          WHERE po.isActive = 1
        `));
        const warrantyRows = ((warrantyRowsResult as any)[0] as any[]) || [];
        const normalizeWarrantyKey = (value: unknown) => String(value ?? '').trim().toLocaleUpperCase('pt-BR').replace(/\s+/g, ' ');
        for (const row of warrantyRows) {
          const serviceKey = normalizeWarrantyKey(row.serviceName);
          const optionKey = normalizeWarrantyKey(row.optionLabel);
          const exactKey = `${serviceKey}::${optionKey}`;
          const exact = warrantyCatalog.get(exactKey) ?? [];
          exact.push(row);
          warrantyCatalog.set(exactKey, exact);
          const optionOnly = warrantyOptionOnlyCatalog.get(optionKey) ?? [];
          optionOnly.push(row);
          warrantyOptionOnlyCatalog.set(optionKey, optionOnly);
        }
      } catch (e) {
        console.error('[listOrders] Erro ao resolver catálogo de garantias:', e);
      }

      const moneyToCents = (value: unknown): number | null => {
        const raw = String(value ?? '').trim();
        if (!raw) return null;
        const digits = raw.replace(/[^0-9]/g, '');
        if (!digits) return null;
        return Number(digits);
      };
      const normalizeWarrantyKey = (value: unknown) => String(value ?? '').trim().toLocaleUpperCase('pt-BR').replace(/\s+/g, ' ');
      const formatWarrantyTier = (row: any): string | null => {
        const type = String(row?.warrantyType ?? '').trim();
        const label = String(row?.warrantyLabel ?? '').trim();
        const value = Number(row?.warrantyValue ?? 0);
        if (type === 'livre') return label ? `Garantia: ${label}` : null;
        if (!type || !Number.isFinite(value) || value <= 0) return label ? `Garantia: ${label}` : null;
        return `Garantia: ${value} ${type}${label ? ` ${label}` : ''}`;
      };
      const resolveOrderWarranty = (order: any): string | null => {
        const serviceOption = String(order?.serviceOption ?? '').trim();
        const explicit = serviceOption.match(/(?:^|[-—]\s*)Garantia:\s*(.+)$/i);
        if (explicit?.[1]) return `Garantia: ${explicit[1].trim()}`;

        const baseOption = serviceOption
          .split(/\s+-\s+Garantia:/i)[0]
          .split(/\s+—\s+Garantia:/i)[0]
          .trim();
        if (!baseOption) return null;

        const serviceKey = normalizeWarrantyKey(order?.serviceName);
        const optionKey = normalizeWarrantyKey(baseOption);
        let candidates = warrantyCatalog.get(`${serviceKey}::${optionKey}`) ?? [];
        if (candidates.length === 0) {
          const optionOnly = warrantyOptionOnlyCatalog.get(optionKey) ?? [];
          const distinctServices = new Set(optionOnly.map((row: any) => normalizeWarrantyKey(row.serviceName)));
          if (distinctServices.size === 1) candidates = optionOnly;
        }
        if (candidates.length === 0) return null;

        const fixedWarranty = candidates
          .map((row: any) => String(row?.fixedWarranty ?? '').trim())
          .find((value: string) => value.length > 0);
        if (fixedWarranty) return `Garantia: ${fixedWarranty}`;

        const paidCents = moneyToCents(order?.pricePaid);
        if (paidCents == null) return null;
        const matchedTiers = candidates.filter((row: any) => row?.tierId && moneyToCents(row?.tierPrice) === paidCents);
        const uniqueTierIds = [...new Set(matchedTiers.map((row: any) => Number(row.tierId)))];
        if (uniqueTierIds.length !== 1) return null;
        return formatWarrantyTier(matchedTiers[0]);
      };

      // Adicionar flag hasNewDocResponse, hasNewTrackingAnswer, pasta e garantia em cada pedido.
      // Se o agendamento está confirmado mas o histórico ainda não refletiu o status,
      // o backend projeta a chave REAL cadastrada para evitar "Sem status" no ADM.
      const finalOrdersWithFlag: any[] = [];
      for (const o of finalOrders) {
        const orderKey = `${o.id}_${o.subOrderIndex}`;
        const folderInfo = folderByKey.get(orderKey) ?? null;
        const scheduleStatus = scheduleStatusMap.get(orderKey) ?? null;
        let effectiveLatestStatus = o.latestStatus ?? null;

        if (scheduleStatus === 'confirmed' && !effectiveLatestStatus) {
          const confirmedKey = await resolveConfirmedScheduleOrderStatusKey(o.id, o.orderNumber ?? null);
          if (confirmedKey) effectiveLatestStatus = confirmedKey;
        }

        finalOrdersWithFlag.push({
          ...o,
          latestStatus: effectiveLatestStatus,
          hasNewDocResponse: answeredDocReqIds.has(Number(o.id)),
          hasNewTrackingAnswer: answeredAssignmentIds.has(Number(o.id)),
          folderName: folderInfo?.folderName ?? null,
          folderIcon: folderInfo?.folderIcon ?? null,
          scheduleStatus,
          scheduleSlotDate: scheduleSlotMap.get(orderKey)?.slotDate ?? null,
          scheduleSlotTime: scheduleSlotMap.get(orderKey)?.slotTime ?? null,
          scheduleConfirmedAt: scheduleSlotMap.get(orderKey)?.confirmedAt ?? null,
          warrantyDisplay: resolveOrderWarranty(o),
        });
      }

      return finalOrdersWithFlag.sort((a: any, b: any) => {
        const dateA = new Date(a.latestStatusAt || a.accessedAt).getTime();
        const dateB = new Date(b.latestStatusAt || b.accessedAt).getTime();
        return dateB - dateA;
      });
    }),

    // Admin: listar arquivos de um pedido
    getFiles: adminProcedure
      .input(z.object({ registrationId: z.number() }))
      .query(async ({ input }) => {
        return await getOrderFiles(input.registrationId);
      }),

    // Admin: listar todos os arquivos de um cliente pelo telefone
    getFilesByPhone: adminProcedure
      .input(z.object({ phone: z.string() }))
      .query(async ({ input }) => {
        return await getOrderFilesByPhone(input.phone);
      }),

    // Admin: listar arquivos agrupados por pedido
    getFilesByPhoneGrouped: adminProcedure
      .input(z.object({ phone: z.string() }))
      .query(async ({ input }) => {
        return await getOrderFilesByPhoneGrouped(input.phone);
      }),

    // Admin: enviar novo documento em um pedido
    uploadFile: adminProcedure
      .input(z.object({
        registrationId: z.number(),
        customerPhone: z.string(),
        label: z.string().min(1),
        fileBase64: z.string(),
        mimeType: z.string(),
        fromAdmin: z.number().optional(),
      }))
      .mutation(async ({ input }) => {
        const r = resolveFileExt(input.mimeType);
        const safeLabel = input.label.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/\s+/g, '-').replace(/[^a-z0-9-]/gi, '');
        const randomSuffix = Math.random().toString(36).substring(2, 10);
        const prefix = input.fromAdmin ? 'admin-docs' : 'order-docs';
        const fileKey = `${prefix}/${input.customerPhone}-${safeLabel}-${randomSuffix}.${r.ext}`;
        const { url } = await storagePut(fileKey, Buffer.from(input.fileBase64, 'base64'), r.contentType);
        await addOrderFile({
          registrationId: input.registrationId,
          customerPhone: input.customerPhone,
          label: input.label,
          fileUrl: url,
          fileKey,
          mimeType: r.contentType,
          fromAdmin: input.fromAdmin ?? 0,
        });
        return { success: true, fileUrl: url };
      }),

    // Público: buscar arquivos enviados pelo CLIENTE (não-admin) para pré-preencher ao retomar cadastro
    getClientFiles: publicProcedure
      .input(z.object({ phone: z.string() }))
      .query(async ({ input }) => {
        if (!input.phone || input.phone.replace(/\D/g, '').length < 8) return [];
        const files = await getOrderFilesByPhone(input.phone);
        // Retornar apenas arquivos enviados pelo cliente (fromAdmin = 0)
        return files
          .filter(f => Number(f.fromAdmin) === 0)
          .map(f => ({
            id: f.id,
            label: f.label,
            fileUrl: f.fileUrl,
            mimeType: f.mimeType,
            registrationId: f.registrationId,
            createdAt: f.createdAt,
          }));
      }),

    // Público: buscar documentos enviados pelo admin para o cliente
    getAdminFilesForClient: publicProcedure
      .input(z.object({ phone: z.string(), registrationId: z.number().int().optional() }))
      .query(async ({ input }) => {
        const db = await (await import('./db')).getDb();
        if (!db) return [];
        const files = await getOrderFilesByPhone(input.phone);
        const adminFiles = files.filter(f => Number(f.fromAdmin) === 1);
        // Se registrationId fornecido, filtrar apenas arquivos deste pedido específico
        if (input.registrationId && input.registrationId > 0) {
          return adminFiles.filter(f => f.registrationId === input.registrationId);
        }
        return adminFiles;
      }),

    // Público autenticado pela tela /acompanhar: vídeos globais ativos para todos os pedidos
    getGlobalOrderVideos: publicProcedure
      .input(z.object({ status: z.string().trim().optional() }).optional())
      .query(async ({ input }) => {
        const currentStatus = String(input?.status || '').trim();
        const videos = await readGlobalOrderVideos();
        return videos.filter(video => video.active && (video.statusScopes.length === 0 || video.statusScopes.includes(currentStatus)));
      }),

    // Admin: lista completa, inclusive vídeos desativados
    getGlobalOrderVideosAdmin: adminProcedure.query(async () => {
      return await readGlobalOrderVideos();
    }),

    // Admin: cria ou edita um vídeo global sem tocar nos arquivos individuais dos pedidos
    saveGlobalOrderVideo: adminProcedure
      .input(z.object({
        id: z.string().min(1).optional(),
        title: z.string().trim().min(1).max(160),
        description: z.string().trim().max(1200).default(''),
        url: z.string().url().max(2000),
        active: z.boolean().default(true),
        statusScopes: z.array(z.string().trim().min(1).max(120)).max(50).optional(),
      }))
      .mutation(async ({ input }) => {
        const videos = await readGlobalOrderVideos();
        const now = new Date().toISOString();
        const existingIndex = input.id ? videos.findIndex(video => video.id === input.id) : -1;
        if (input.id && existingIndex < 0) {
          throw new TRPCError({ code: 'NOT_FOUND', message: 'Vídeo global não encontrado.' });
        }

        if (existingIndex >= 0) {
          const current = videos[existingIndex];
          videos[existingIndex] = {
            ...current,
            title: input.title,
            description: input.description,
            url: input.url,
            active: input.active,
            statusScopes: Array.from(new Set(input.statusScopes || [])),
            updatedAt: now,
          };
        } else {
          videos.push({
            id: randomUUID(),
            title: input.title,
            description: input.description,
            url: input.url,
            active: input.active,
            statusScopes: Array.from(new Set(input.statusScopes || [])),
            sortOrder: videos.length,
            createdAt: now,
            updatedAt: now,
          });
        }

        await writeGlobalOrderVideos(videos);
        return await readGlobalOrderVideos();
      }),

    toggleGlobalOrderVideo: adminProcedure
      .input(z.object({ id: z.string().min(1), active: z.boolean() }))
      .mutation(async ({ input }) => {
        const videos = await readGlobalOrderVideos();
        const video = videos.find(item => item.id === input.id);
        if (!video) throw new TRPCError({ code: 'NOT_FOUND', message: 'Vídeo global não encontrado.' });
        video.active = input.active;
        video.updatedAt = new Date().toISOString();
        await writeGlobalOrderVideos(videos);
        return { success: true };
      }),

    deleteGlobalOrderVideo: adminProcedure
      .input(z.object({ id: z.string().min(1) }))
      .mutation(async ({ input }) => {
        const videos = await readGlobalOrderVideos();
        const next = videos.filter(video => video.id !== input.id);
        if (next.length === videos.length) {
          throw new TRPCError({ code: 'NOT_FOUND', message: 'Vídeo global não encontrado.' });
        }
        await writeGlobalOrderVideos(next);
        return { success: true };
      }),

    moveGlobalOrderVideo: adminProcedure
      .input(z.object({ id: z.string().min(1), direction: z.enum(['up', 'down']) }))
      .mutation(async ({ input }) => {
        const videos = await readGlobalOrderVideos();
        const index = videos.findIndex(video => video.id === input.id);
        if (index < 0) throw new TRPCError({ code: 'NOT_FOUND', message: 'Vídeo global não encontrado.' });
        const target = input.direction === 'up' ? index - 1 : index + 1;
        if (target < 0 || target >= videos.length) return { success: true };
        [videos[index], videos[target]] = [videos[target], videos[index]];
        await writeGlobalOrderVideos(videos);
        return { success: true };
      }),

    // Admin: excluir documento de um pedido
    deleteFile: adminProcedure
      .input(z.object({ fileId: z.number() }))
      .mutation(async ({ input }) => {
        await deleteOrderFile(input.fileId);
        return { success: true };
      }),

    // Admin: reutilizar documento existente em outro pedido (sem re-upload)
    reuseFile: adminProcedure
      .input(z.object({
        sourceFileId: z.number(),
        targetRegistrationId: z.number(),
        targetCustomerPhone: z.string(),
        label: z.string().min(1),
        fromAdmin: z.number().optional(),
      }))
      .mutation(async ({ input }) => {
        const db = await (await import('./db')).getDb();
        if (!db) throw new Error('DB not available');
        const { orderFiles: orderFilesTable } = await import('../drizzle/schema');
        const { eq } = await import('drizzle-orm');
        const [source] = await db.select().from(orderFilesTable).where(eq(orderFilesTable.id, input.sourceFileId)).limit(1);
        if (!source) throw new Error('Arquivo de origem não encontrado');
        await addOrderFile({
          registrationId: input.targetRegistrationId,
          customerPhone: input.targetCustomerPhone,
          label: input.label,
          fileUrl: source.fileUrl,
          fileKey: source.fileKey ?? `reused/${Date.now()}-${Math.random().toString(36).substring(2, 8)}`,
          mimeType: source.mimeType ?? 'application/octet-stream',
          fromAdmin: input.fromAdmin ?? 0,
        });
        return { success: true };
      }),

    // Admin: salvar URL de vídeo externo (YouTube, Google Drive, Vimeo, etc.) sem upload
    addVideoUrl: adminProcedure
      .input(z.object({
        registrationId: z.number(),
        customerPhone: z.string(),
        label: z.string().min(1),
        videoUrl: z.string().url(),
      }))
      .mutation(async ({ input }) => {
        await addOrderFile({
          registrationId: input.registrationId,
          customerPhone: input.customerPhone,
          label: input.label,
          fileUrl: input.videoUrl,
          fileKey: `video-url/${Date.now()}-${Math.random().toString(36).substring(2, 8)}`,
          mimeType: 'video/external',
          fromAdmin: 1,
        });
        return { success: true };
      }),

    // Admin: atualizar status e enviar email ao cliente
    update: adminProcedure
      .input(z.object({
        registrationId: z.number(),
        customerPhone: z.string(),
        customerEmail: z.string().email().optional(),
        customerName: z.string().optional(),
        status: z.string(),
        note: z.string().optional(),
      }))
      .mutation(async ({ input }) => {
        // NUNCA inserir 'recebido' via update do admin — esse status é exclusivo do sistema
        // (inserir 'recebido' cria um novo sub-pedido duplicado)
        if (input.status === 'recebido') {
          return { success: false, error: 'Status recebido não pode ser definido manualmente' };
        }
        // Salvar no histórico
        await addOrderStatus({
          registrationId: input.registrationId,
          customerPhone: input.customerPhone,
          status: input.status,
          note: input.note,
        });

        const statusInfo = await getStatusInfoFromDb(input.status);
        const statusLabel = statusInfo.label;

        // Enviar email ao admin quando status muda
        const emailTo = await getNotificationEmailTo();
        if (emailTo && emailTo.trim() !== '') {
          try {
            if (!hasMailChannel()) {
              console.warn('[Email] Sem canal de envio configurado (RESEND_API_KEY/SMTP_PASS/ZOHO_EMAIL_PASSWORD).');
              throw new Error('Mail channel not configured');
            }
            const emailBranding = await getEmailBranding();
            const adminEmailContent = emailStatusAdmin({
              ...emailBranding,
              statusLabel,
              customerName: input.customerName || undefined,
              customerPhone: input.customerPhone || undefined,
              service: undefined,
              option: undefined,
              note: input.note || undefined,
            });
            await sendMailDirect({
              from: '"H2 COLOMBIANO" <h2@h2colombiano.com>',
              to: emailTo,
              subject: `[ADMIN] Status Atualizado - ${statusLabel}`,
              html: adminEmailContent,
            });
            console.log('[Email] Notificação de status enviada ao admin:', emailTo);
          } catch (adminEmailError) {
            console.error('[Email] Erro ao enviar notificação ao admin:', adminEmailError);
          }
        }

        // Enviar email ao cliente se tiver email e não estiver bloqueado
        const customerForBlock = await getCustomerByPhone(input.customerPhone);
        const isCustomerBlocked = customerForBlock && (customerForBlock as any).blocked === 1;
        if (input.customerEmail && !isCustomerBlocked) {
          try {
            if (!hasMailChannel()) {
              console.warn('[Email] Sem canal de envio configurado (RESEND_API_KEY/SMTP_PASS/ZOHO_EMAIL_PASSWORD).');
              throw new Error('Mail channel not configured');
            }
            const emailBranding = await getEmailBranding();
            const noteHtml = input.note ? `<div style="background:#0d2b1a;border:1px solid #22c55e40;border-radius:8px;padding:16px;margin-bottom:20px;"><p style="color:#22c55e;font-size:12px;font-weight:bold;margin:0 0 8px;">📋 Observação:</p><p style="color:#ccc;font-size:14px;margin:0;white-space:pre-line;">${input.note}</p></div>` : '';
            const descriptionHtml = statusInfo.description ? `<div style="background:#1a1a2e;border:1px solid #a855f720;border-radius:8px;padding:16px;margin-bottom:20px;"><p style="color:#ccc;font-size:14px;margin:0;white-space:pre-line;line-height:1.7;">${statusInfo.description}</p></div>` : '';
            await sendMailDirect({
              from: '"H2 COLOMBIANO" <h2@h2colombiano.com>',
              to: input.customerEmail,
              subject: `${statusLabel} — ${emailBranding.siteTitle}`,
              html: emailStatusCliente({
                ...emailBranding,
                deliveryNotification: ['entregue', 'pedido_entregue'].includes(input.status),
                customerName: input.customerName || undefined,
                statusLabel,
                orderNumber: undefined,
                service: undefined,
                description: statusInfo?.description || undefined,
                note: input.note || undefined,
              }),
            });
          } catch (err) {
            console.error('Erro ao enviar email de status:', err);
          }
        }

          return { success: true };
      }),

    // Admin: atualizar a observação (note) do status mais recente
    updateNote: adminProcedure
      .input(z.object({
        registrationId: z.number(),
        status: z.string(),
        note: z.string(),
      }))
      .mutation(async ({ input }) => {
        const db = await (await import('./db')).getDb();
        if (!db) return { success: false };
        await db.execute(sql`
          UPDATE orderStatusHistory
          SET note = ${input.note}
          WHERE registrationId = ${input.registrationId}
            AND status = ${input.status}
          ORDER BY createdAt DESC
          LIMIT 1
        `);
        return { success: true };
      }),

    // Admin: SUBSTITUIR o último status de um sub-pedido (sem criar novo registro)
    updateStatus: adminProcedure
      .input(z.object({
        registrationId: z.number(),
        subOrderIndex: z.number(),
        customerPhone: z.string(),
        customerEmail: z.string().email().optional(),
        customerName: z.string().optional(),
        status: z.string(),
        note: z.string().optional(),
        serviceName: z.string().optional(),
        serviceOption: z.string().optional(),
        customerNumber: z.number().optional(),
        orderNumber: z.number().optional(),
        customerCity: z.string().optional(),
        customerUf: z.string().optional(),
        deliveryEstimate: z.number().optional(),
        skipEmail: z.boolean().optional().default(false),
        releasedLoginKeys: z.array(z.string().regex(/^(primary|[1-9][0-9]*)$/)).optional(),
      }))
      .mutation(async ({ input }) => {
        const mailEnabled = hasMailChannel();
        let adminEmailSent = false;
        let customerEmailSent = false;
        let adminEmailError: string | null = null;
        let customerEmailError: string | null = null;
        if (input.status === 'recebido') {
          return { success: false, error: 'Status recebido não pode ser definido manualmente' };
        }

        try {
          const { getOrderStatusFlowForOrder } = await import('./db');
          const flow = await getOrderStatusFlowForOrder(input.registrationId, input.orderNumber ?? null);
          if (flow && input.status !== 'cancelado' && (!flow.statusKeys.includes(input.status) || flow.unavailableKeys.includes(input.status))) {
            return { success: false, error: 'Este status não pertence à sequência configurada para este pedido.' };
          }
        } catch (flowError) {
          console.error('[StatusFlow] falha ao validar sequência:', flowError);
          return { success: false, error: 'Nao foi possivel validar a sequencia. Atualize e tente novamente; o status nao foi alterado.' };
        }

        // Never deliver multiple populated logins without an explicit release selection.
        // Do not change the status until this check has passed.
        const delivering = input.status === 'entregue' || input.status === 'pedido_entregue';
        let releaseKeys: string[] | null = null;
        if (delivering) {
          const { getDb } = await import('./db');
          const { orderLoginData, orderAdditionalLogins } = await import('../drizzle/schema');
          const { eq } = await import('drizzle-orm');
          const db = await getDb();
          if (!db) throw new TRPCError({ code: 'INTERNAL_SERVER_ERROR', message: 'Banco indisponível.' });
          const [primary, additional] = await Promise.all([
            db.select({ loginPhone: orderLoginData.loginPhone, loginEmail: orderLoginData.loginEmail, loginPassword: orderLoginData.loginPassword })
              .from(orderLoginData).where(eq(orderLoginData.registrationId, input.registrationId)).limit(1),
            db.select({ id: orderAdditionalLogins.id, loginPhone: orderAdditionalLogins.loginPhone,
              loginEmail: orderAdditionalLogins.loginEmail, loginPassword: orderAdditionalLogins.loginPassword })
              .from(orderAdditionalLogins).where(sql`${orderAdditionalLogins.registrationId}=${input.registrationId} AND ${orderAdditionalLogins.reserveState} IS NULL`),
          ]);
          const filled = (item: { loginPhone?: string | null; loginEmail?: string | null; loginPassword?: string | null }) =>
            Boolean(item.loginPhone?.trim() || item.loginEmail?.trim() || item.loginPassword?.trim());
          const available = [
            ...(primary[0] && filled(primary[0]) ? ['primary'] : []),
            ...additional.filter(filled).map(item => String(item.id)),
          ];
          if (available.length > 1 && input.releasedLoginKeys === undefined)
            throw new TRPCError({ code: 'BAD_REQUEST', message: 'Selecione os logins que serão liberados antes de marcar Entregue.' });
          const selected = input.releasedLoginKeys ?? available;
          if (selected.length === 0 && available.length > 0)
            throw new TRPCError({ code: 'BAD_REQUEST', message: 'Selecione pelo menos um login para liberar.' });
          if (new Set(selected).size !== selected.length || selected.some(key => !available.includes(key)))
            throw new TRPCError({ code: 'BAD_REQUEST', message: 'Seleção de logins inválida para este pedido.' });
          releaseKeys = selected;
        }

        // Save the release selection BEFORE marking the order delivered. Customer
        // reads also require a delivered status, so this ordering prevents a
        // delivered order from exposing a stale/previous login selection.
        // If the status update fails, restore the previous release state.
        let rollbackRelease: (() => Promise<void>) | null = null;
        if (releaseKeys !== null) {
          const { getDb } = await import('./db');
          const { orderAdditionalLogins, orderLoginReleaseSettings } = await import('../drizzle/schema');
          const { eq, sql: drizzleSql } = await import('drizzle-orm');
          const db = await getDb();
          if (!db) throw new TRPCError({ code: 'INTERNAL_SERVER_ERROR', message: 'Banco indisponível antes da entrega.' });

          const [previousSettings, previousAdditional] = await Promise.all([
            db.select({
              primaryLoginReleased: orderLoginReleaseSettings.primaryLoginReleased,
              selectionConfirmedAt: orderLoginReleaseSettings.selectionConfirmedAt,
            }).from(orderLoginReleaseSettings)
              .where(eq(orderLoginReleaseSettings.registrationId, input.registrationId)).limit(1),
            db.select({ id: orderAdditionalLogins.id, releasedToClient: orderAdditionalLogins.releasedToClient })
              .from(orderAdditionalLogins).where(sql`${orderAdditionalLogins.registrationId}=${input.registrationId} AND ${orderAdditionalLogins.reserveState} IS NULL`),
          ]);
          const previousKeys = previousAdditional.filter(item => item.releasedToClient === 1).map(item => String(item.id));
          const oldSetting = previousSettings[0] ?? null;
          if (oldSetting?.primaryLoginReleased === 1) previousKeys.push('primary');

          const writeRelease = async (
            keys: string[],
            setting: { primaryLoginReleased: number; selectionConfirmedAt: Date | null } | null,
          ) => db.transaction(async tx => {
            await tx.update(orderAdditionalLogins).set({ releasedToClient: 0 })
              .where(drizzleSql`${orderAdditionalLogins.registrationId}=${input.registrationId} AND ${orderAdditionalLogins.reserveState} IS NULL`);
            for (const key of keys) {
              if (key !== 'primary') {
                const result=await tx.update(orderAdditionalLogins)
                  .set({ releasedToClient: 1 })
                  .where(drizzleSql`${orderAdditionalLogins.registrationId} = ${input.registrationId} AND ${orderAdditionalLogins.id} = ${Number(key)} AND ${orderAdditionalLogins.reserveState} IS NULL`);
                if(result[0].affectedRows!==1)throw new TRPCError({code:"CONFLICT",message:"A seleção de logins mudou. Confira a entrega novamente."});
              }
            }
            if (setting === null) {
              await tx.delete(orderLoginReleaseSettings)
                .where(eq(orderLoginReleaseSettings.registrationId, input.registrationId));
            } else {
              await tx.insert(orderLoginReleaseSettings).values({
                registrationId: input.registrationId,
                primaryLoginReleased: setting.primaryLoginReleased,
                selectionConfirmedAt: setting.selectionConfirmedAt,
              }).onDuplicateKeyUpdate({ set: {
                primaryLoginReleased: setting.primaryLoginReleased,
                selectionConfirmedAt: setting.selectionConfirmedAt,
              } });
            }
          });

          await writeRelease(releaseKeys, {
            primaryLoginReleased: releaseKeys.includes('primary') ? 1 : 0,
            selectionConfirmedAt: new Date(),
          });
          rollbackRelease = async () => { await writeRelease(previousKeys, oldSetting); };
        }

        let result: Awaited<ReturnType<typeof updateLastOrderStatus>>;
        try {
          result = await updateLastOrderStatus({
            registrationId: input.registrationId,
            subOrderIndex: input.subOrderIndex,
            status: input.status,
            note: input.note ?? null,
          });
        } catch (error) {
          if (rollbackRelease) {
            try { await rollbackRelease(); }
            catch (restoreError) { console.error('[MultiLogin] Falha ao restaurar seleção após erro de status:', restoreError); }
          }
          throw error;
        }
        if (!result.success) {
          if (rollbackRelease) {
            try { await rollbackRelease(); }
            catch (restoreError) {
              console.error('[MultiLogin] Falha ao restaurar seleção após status rejeitado:', restoreError);
              throw new TRPCError({ code: 'INTERNAL_SERVER_ERROR', message: 'Falha ao restaurar seleção de logins. Não repita a entrega antes de conferir o pedido.' });
            }
          }
          return result;
        }

        // Ao marcar como entregue, remover urgência obrigatoriamente
        const FINAL_STATUSES = ['entregue', 'pedido_entregue', 'cancelado'];
        if (FINAL_STATUSES.includes(input.status)) {
          try {
            const db2 = await (await import('./db')).getDb();
            if (db2) {
              await db2.execute(sql.raw(
                `UPDATE orderStatusHistory SET isUrgent = 0 WHERE registrationId = ${input.registrationId}`
              ));
            }
          } catch (_) {}
        }

        const statusInfo = await getStatusInfoFromDb(input.status);
        const statusLabel = statusInfo.label;

        // Enviar email ao admin quando status muda
        const emailTo = await getNotificationEmailTo();
        if (emailTo && emailTo.trim() !== '') {
          try {
            if (!mailEnabled) {
              console.warn('[Email] Sem canal de envio configurado (RESEND_API_KEY/SMTP_PASS/ZOHO_EMAIL_PASSWORD).');
              throw new Error('Mail channel not configured');
            }
            const emailBranding = await getEmailBranding();
            const adminEmailContent = emailStatusAdmin({
              ...emailBranding,
              statusLabel,
              customerName: input.customerName || undefined,
              customerPhone: input.customerPhone || undefined,
              service: undefined,
              option: undefined,
              note: input.note || undefined,
            });
            await sendMailDirect({
              from: '"H2 COLOMBIANO" <h2@h2colombiano.com>',
              to: emailTo,
              subject: `[ADMIN] Status Atualizado - ${statusLabel} - ${input.customerName || 'Pedido #' + input.orderNumber}`,
              html: adminEmailContent,
            });
            adminEmailSent = true;
            console.log('[Email] Notificação de status enviada ao admin:', emailTo);
          } catch (adminErr) {
            console.error('[Email] Erro ao enviar notificação ao admin:', adminErr);
            adminEmailError = adminErr instanceof Error ? adminErr.message : String(adminErr);
          }
        } else if (!mailEnabled) {
          console.warn('[Email] SMTP_PASS/ZOHO_EMAIL_PASSWORD ausente: notificação por e-mail ignorada em updateStatus.');
          adminEmailError = 'Canal de envio não configurado';
        }

        // Enviar email ao cliente se tiver email, não for silencioso e não estiver bloqueado
        const customerForBlock2 = await getCustomerByPhone(input.customerPhone);
        const isCustomerBlocked2 = customerForBlock2 && (customerForBlock2 as any).blocked === 1;
        if (input.customerEmail && !input.skipEmail && !isCustomerBlocked2) {
          try {
            if (!mailEnabled) {
              console.warn('[Email] Sem canal de envio configurado (RESEND_API_KEY/SMTP_PASS/ZOHO_EMAIL_PASSWORD).');
              throw new Error('Mail channel not configured');
            }
            const emailBranding = await getEmailBranding();
            const noteHtml = input.note ? `<div style="background:#0d2b1a;border:1px solid #22c55e40;border-radius:8px;padding:16px;margin-bottom:20px;"><p style="color:#22c55e;font-size:12px;font-weight:bold;margin:0 0 8px;">📋 Observação:</p><p style="color:#ccc;font-size:14px;margin:0;white-space:pre-line;">${input.note}</p></div>` : '';
            const descriptionHtml = statusInfo.description ? `<div style="background:#1a1a2e;border:1px solid #a855f720;border-radius:8px;padding:16px;margin-bottom:20px;"><p style="color:#ccc;font-size:14px;margin:0;white-space:pre-line;line-height:1.7;">${statusInfo.description}</p></div>` : '';
            // Gerar tracking ID para rastreamento de abertura
            const crypto = await import('crypto');
            const trackingId = crypto.randomBytes(24).toString('hex');
            const trackingPixelUrl = `${emailBranding.siteBaseUrl}/api/email-open/${trackingId}`;
            // Salvar tracking no banco
            try {
              const dbT = await (await import('./db')).getDb();
              if (dbT) {
                const nowT = Date.now();
                await dbT.execute(sql.raw(`INSERT INTO emailTracking (trackingId, registrationId, subOrderIndex, sentAt, emailType, createdAt) VALUES ('${trackingId}', ${input.registrationId}, ${input.subOrderIndex}, ${nowT}, 'status', ${nowT})`));
              }
            } catch (_) {}
            // Bloco de dados do pedido
            const pedidoRows: string[] = [];
            if (input.customerNumber) pedidoRows.push(`<tr><td style="color:#888;font-size:12px;padding:4px 8px 4px 0;">Cadastro</td><td style="color:#fff;font-size:13px;font-weight:bold;padding:4px 0;">*${input.customerNumber}</td></tr>`);
            if (input.orderNumber) pedidoRows.push(`<tr><td style="color:#888;font-size:12px;padding:4px 8px 4px 0;">NÍ‚º Pedido</td><td style="color:#fff;font-size:13px;font-weight:bold;padding:4px 0;">#${input.orderNumber}</td></tr>`);
            const svcLabelU = [input.serviceName, input.serviceOption].filter(Boolean).join(' — ');
            if (svcLabelU) pedidoRows.push(`<tr><td style="color:#888;font-size:12px;padding:4px 8px 4px 0;">Serviço</td><td style="color:#fff;font-size:13px;padding:4px 0;">${svcLabelU}</td></tr>`);
            const localidadeU = [input.customerCity, input.customerUf].filter(Boolean).join(' — ');
            if (localidadeU) pedidoRows.push(`<tr><td style="color:#888;font-size:12px;padding:4px 8px 4px 0;">Cidade</td><td style="color:#fff;font-size:13px;padding:4px 0;">${localidadeU}</td></tr>`);
            if (input.deliveryEstimate) {
              const previsaoU = new Date(input.deliveryEstimate).toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit', year: 'numeric' });
              pedidoRows.push(`<tr><td style="color:#888;font-size:12px;padding:4px 8px 4px 0;">Previsão</td><td style="color:#22c55e;font-size:13px;font-weight:bold;padding:4px 0;">Í°Å¸""¦ ${previsaoU}</td></tr>`);
            }
            const pedidoHtmlU = pedidoRows.length > 0 ? `<div style="background:#111827;border:1px solid #374151;border-radius:8px;padding:14px 16px;margin-bottom:20px;"><p style="color:#a855f7;font-size:11px;font-weight:bold;margin:0 0 10px;text-transform:uppercase;letter-spacing:1px;">Dados do Pedido</p><table style="width:100%;border-collapse:collapse;">${pedidoRows.join('')}</table></div>` : '';

            // E-mails de entrega não devem consultar nem incluir credenciais.
            const FINAL_STATUSES_EMAIL = ['entregue', 'pedido_entregue'];
            await sendMailDirect({
              from: '"H2 COLOMBIANO" <h2@h2colombiano.com>',
              to: input.customerEmail,
              subject: `${statusLabel} — ${emailBranding.siteTitle}`,
              html: emailStatusCliente({
                ...emailBranding,
                deliveryNotification: ['entregue', 'pedido_entregue'].includes(input.status),
                customerName: input.customerName || undefined,
                statusLabel,
                orderNumber: input.orderNumber || undefined,
                service: input.serviceName || undefined,
                description: statusInfo?.description || undefined,
                note: input.note || undefined,
                pedidoHtml: pedidoHtmlU || undefined,
              }),
            });
            customerEmailSent = true;
            // Se status é de entrega, registrar data/hora da notificação
            if (FINAL_STATUSES_EMAIL.includes(input.status)) {
              try {
                const dbN = await (await import('./db')).getDb();
                if (dbN) {
                  await dbN.execute(sql`
                    UPDATE orderStatusHistory
                    SET deliveredNotifiedAt = NOW()
                    WHERE registrationId = ${input.registrationId}
                    ORDER BY createdAt DESC
                    LIMIT 1
                  `);
                }
              } catch (_) {}
            }
          } catch (err) {
            console.error('Erro ao enviar email de status:', err);
            customerEmailError = err instanceof Error ? err.message : String(err);
          }
        }
        if (!input.customerEmail && !input.skipEmail) {
          customerEmailError = customerEmailError || 'Cliente sem e-mail cadastrado';
        } else if (input.skipEmail) {
          customerEmailError = customerEmailError || 'Envio ao cliente desativado (skipEmail=true)';
        } else if (isCustomerBlocked2) {
          customerEmailError = customerEmailError || 'Cliente bloqueado';
        } else if (!mailEnabled) {
          customerEmailError = customerEmailError || 'Canal de envio não configurado';
        }

        return {
          success: true,
          notifications: {
            adminEmailSent,
            customerEmailSent,
            adminEmailError,
            customerEmailError,
          },
        };
      }),
    // Admin: atualizar orderSource (auto/manual) de um pedido
    updateOrderSource: adminProcedure
      .input(z.object({
        registrationId: z.number(),
        orderSource: z.enum(['auto', 'manual']),
      }))
      .mutation(async ({ input }) => {
        const db = await (await import('./db')).getDb();
        if (!db) return { success: false };
        await db.execute(
          sql.raw(`UPDATE accessCodePhones SET orderSource = '${input.orderSource}' WHERE id = ${input.registrationId}`)
        );
        return { success: true };
      }),

    // Admin: atualizar número do pedido manualmente
    updateOrderNumber: adminProcedure
      .input(z.object({
        registrationId: z.number(),
        subOrderIndex: z.number().default(0),
        orderNumber: z.number().nullable(),
      }))
      .mutation(async ({ input }) => {
        const db = await (await import('./db')).getDb();
        if (!db) return { success: false };
        // Buscar histórico completo em ordem ASC
        const stRows = await db.execute(sql.raw(
          `SELECT id, status FROM orderStatusHistory WHERE registrationId = ${input.registrationId} ORDER BY createdAt ASC, id ASC`
        ));
        const rows = (stRows[0] as unknown as Array<{ id: number; status: string }>);
        if (!rows || rows.length === 0) return { success: false, error: 'Nenhum histórico encontrado' };
        // Buscar status inicial dinâmico
        const stTypeRows = await db.execute(sql.raw(
          `SELECT \`key\` FROM orderStatusTypes WHERE isActive = 1 AND isGlobal = 1 ORDER BY sortOrder ASC, id ASC LIMIT 1`
        ));
        const stTypeArr = (stTypeRows[0] as unknown as Array<{ key: string }>);
        const initialStatus = stTypeArr?.[0]?.key || 'recebido';
        // Dividir em sub-pedidos (mesma lógica do listOrders)
        const subGroups: Array<{ startId: number; endId: number | null }> = [];
        let currentStart: number | null = null;
        for (let i = 0; i < rows.length; i++) {
          const r = rows[i];
          if (i === 0) {
            currentStart = r.id;
          } else if (r.status === initialStatus || r.status === 'recebido') {
            // Novo sub-pedido começa aqui
            subGroups.push({ startId: currentStart!, endId: r.id });
            currentStart = r.id;
          }
        }
        if (currentStart !== null) subGroups.push({ startId: currentStart, endId: null });
        // subGroups está em ordem ASC (mais antigo primeiro)
        // O frontend usa ordem reversa (mais recente = índice 0), então inverter
        subGroups.reverse();
        const targetGroup = subGroups[input.subOrderIndex];
        if (!targetGroup) return { success: false, error: 'Sub-pedido não encontrado' };
        // Atualizar todos os registros do sub-pedido com o novo orderNumber
        const whereClause = targetGroup.endId
          ? `registrationId = ${input.registrationId} AND id >= ${targetGroup.startId} AND id < ${targetGroup.endId}`
          : `registrationId = ${input.registrationId} AND id >= ${targetGroup.startId}`;
        await db.execute(sql.raw(
          `UPDATE orderStatusHistory SET orderNumber = ${input.orderNumber ?? 'NULL'} WHERE ${whereClause}`
        ));
        return { success: true };
      }),

    // Admin: listar histórico de um pedido
    getHistory: adminProcedure
      .input(z.object({ registrationId: z.number() }))
      .query(async ({ input }) => {
        return await getOrderStatusHistory(input.registrationId);
      }),

    // Cliente: ver histórico do próprio pedido pelo telefone
    getMyStatus: publicProcedure
      .input(z.object({ phone: z.string() }))
      .query(async ({ input, ctx }) => {
        const clientIp = (ctx.req.headers['x-forwarded-for'] as string || '').split(',')[0].trim() || ctx.req.socket?.remoteAddress || 'unknown';
        const blockResult = await checkPhoneBlockedAndBlockIp(input.phone, clientIp, 'ver_status_pedido');
        if (blockResult.blocked) return [];
        const db = await (await import('./db')).getDb();
        if (!db) return [];

        // Buscar todo o histórico do cliente
        const allHistory = await getOrderStatusHistoryByPhone(input.phone);
        if (allHistory.length === 0) return [];

        // Buscar todos os registrationIds do cliente
        const regIdsSet = new Set(allHistory.map(h => h.registrationId));
        const regIds = Array.from(regIdsSet);
        const idsList = regIds.join(',');

        // Buscar sub-pedidos ocultos para esse cliente
        const hiddenResult = await db.execute(
          sql.raw(`SELECT registrationId, subOrderIndex FROM hiddenSubOrders WHERE registrationId IN (${idsList})`)
        );
        const hiddenRows = (hiddenResult as any)[0] as Array<{ registrationId: number; subOrderIndex: number }>;
        if (!hiddenRows || hiddenRows.length === 0) return allHistory;

        // Construir set de sub-pedidos ocultos
        const hiddenSet = new Set(hiddenRows.map((h: any) => `${h.registrationId}_${h.subOrderIndex}`));

        // Buscar status inicial dinâmico (mesma lógica do admin)
        let initialStatusForHidden = 'recebido';
        try {
          const stResult = await db.execute(sql`SELECT \`key\` FROM orderStatusTypes WHERE isActive = 1 AND isGlobal = 1 ORDER BY sortOrder ASC, id ASC LIMIT 1`);
          const stRows = (stResult as any)[0] as any[];
          if (stRows && stRows.length > 0 && stRows[0].key) initialStatusForHidden = stRows[0].key;
        } catch (e) { /* fallback */ }

        // Função de divisão em sub-pedidos — IDÍÅ NTICA Â  do admin (history em ASC)
        function splitIntoSubOrdersForHidden(historyAsc: typeof allHistory): typeof allHistory[] {
          if (historyAsc.length === 0) return [];
          const result: typeof allHistory[] = [];
          let current: typeof allHistory = [];
          for (const entry of historyAsc) {
            if ((entry.status === initialStatusForHidden || entry.status === 'recebido') && current.length > 0) {
              result.push(current);
              current = [entry];
            } else {
              current.push(entry);
            }
          }
          if (current.length > 0) result.push(current);
          // Reverter para que índice 0 = mais recente (igual ao admin)
          return result.reverse();
        }

        // Agrupar por registrationId em ordem ASC (mais antigo primeiro — igual ao admin)
        const byRegId = new Map<number, typeof allHistory>();
        for (const entry of [...allHistory].reverse()) { // allHistory é DESC, reverter para ASC
          const regId = entry.registrationId;
          if (!byRegId.has(regId)) byRegId.set(regId, []);
          byRegId.get(regId)!.push(entry);
        }

        // Para cada registrationId, dividir em sub-pedidos e marcar IDs ocultos
        const hiddenHistoryIds = new Set<number>();
        for (const [regId, historyAsc] of Array.from(byRegId.entries())) {
          const subOrders = splitIntoSubOrdersForHidden(historyAsc);
          // Marcar IDs dos sub-pedidos ocultos (índice igual ao do admin)
          subOrders.forEach((subHistory, subIdx) => {
            if (hiddenSet.has(`${regId}_${subIdx}`)) {
              for (const entry of subHistory) hiddenHistoryIds.add(entry.id);
            }
          });
        }

        // Identificar registrationIds completamente ocultos (todos os sub-pedidos ocultos)
        const fullyHiddenRegIds = new Set<number>();
        for (const [regId, historyAsc] of Array.from(byRegId.entries())) {
          const subOrders = splitIntoSubOrdersForHidden(historyAsc);
          if (subOrders.length === 0) continue;
          const allSubsHidden = subOrders.every((_, subIdx) => hiddenSet.has(`${regId}_${subIdx}`));
          if (allSubsHidden) fullyHiddenRegIds.add(regId);
        }

        // Retornar apenas entradas que não pertencem a sub-pedidos ocultos nem a registrationIds completamente ocultos
        return allHistory.filter(h => !hiddenHistoryIds.has(h.id) && !fullyHiddenRegIds.has(h.registrationId));
      }),

    // Admin: pegar status mais recente de um pedido
    getLatest: adminProcedure
      .input(z.object({ registrationId: z.number() }))
      .query(async ({ input }) => {
        return await getLatestOrderStatus(input.registrationId);
      }),

    // Admin: reenviar email do status atual ao cliente
    resendEmail: adminProcedure
      .input(z.object({
        customerEmail: z.string().email(),
        customerName: z.string().optional(),
        customerPhone: z.string().optional(),
        status: z.string(),
        note: z.string().optional(),
        serviceName: z.string().optional(),
        serviceOption: z.string().optional(),
        customerNumber: z.number().optional(),
        orderNumber: z.number().optional(),
        customerCity: z.string().optional(),
        customerUf: z.string().optional(),
        deliveryEstimate: z.number().optional(),
      }))
      .mutation(async ({ input }) => {
        try {
          if (!hasMailChannel()) {
            return { success: false, message: 'Configuração de e-mail indisponível (SMTP_PASS/ZOHO_EMAIL_PASSWORD ausente).' };
          }
          // Verificar se cliente está bloqueado
          if (input.customerPhone) {
            const customerForBlockR = await getCustomerByPhone(input.customerPhone);
            if (customerForBlockR && (customerForBlockR as any).blocked === 1) {
              return { success: false, message: 'Cliente bloqueado. E-mail não enviado.' };
            }
          }
          const statusInfo2 = await getStatusInfoFromDb(input.status);
          const statusLabel = statusInfo2.label;
          const emailBranding = await getEmailBranding();
          const noteHtml = input.note ? `<div style="background:#0d2b1a;border:1px solid #22c55e40;border-radius:8px;padding:16px;margin-bottom:20px;"><p style="color:#22c55e;font-size:12px;font-weight:bold;margin:0 0 8px;">📋 Observação:</p><p style="color:#ccc;font-size:14px;margin:0;white-space:pre-line;">${input.note}</p></div>` : '';
          const descriptionHtml2 = statusInfo2.description ? `<div style="background:#1a1a2e;border:1px solid #a855f720;border-radius:8px;padding:16px;margin-bottom:20px;"><p style="color:#ccc;font-size:14px;margin:0;white-space:pre-line;line-height:1.7;">${statusInfo2.description}</p></div>` : '';
          // Bloco de dados do pedido
          const reRows: string[] = [];
          if (input.customerNumber) reRows.push(`<tr><td style="color:#888;font-size:12px;padding:4px 8px 4px 0;">Cadastro</td><td style="color:#fff;font-size:13px;font-weight:bold;padding:4px 0;">*${input.customerNumber}</td></tr>`);
          if (input.orderNumber) reRows.push(`<tr><td style="color:#888;font-size:12px;padding:4px 8px 4px 0;">NÍ‚º Pedido</td><td style="color:#fff;font-size:13px;font-weight:bold;padding:4px 0;">#${input.orderNumber}</td></tr>`);
          const svcLabelR = [input.serviceName, input.serviceOption].filter(Boolean).join(' — ');
          if (svcLabelR) reRows.push(`<tr><td style="color:#888;font-size:12px;padding:4px 8px 4px 0;">Serviço</td><td style="color:#fff;font-size:13px;padding:4px 0;">${svcLabelR}</td></tr>`);
          const localidadeR = [input.customerCity, input.customerUf].filter(Boolean).join(' — ');
          if (localidadeR) reRows.push(`<tr><td style="color:#888;font-size:12px;padding:4px 8px 4px 0;">Cidade</td><td style="color:#fff;font-size:13px;padding:4px 0;">${localidadeR}</td></tr>`);
          if (input.deliveryEstimate) {
            const previsaoR = new Date(input.deliveryEstimate).toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit', year: 'numeric' });
            reRows.push(`<tr><td style="color:#888;font-size:12px;padding:4px 8px 4px 0;">Previsão</td><td style="color:#22c55e;font-size:13px;font-weight:bold;padding:4px 0;">Í°Å¸""¦ ${previsaoR}</td></tr>`);
          }
          const pedidoHtmlR = reRows.length > 0 ? `<div style="background:#111827;border:1px solid #374151;border-radius:8px;padding:14px 16px;margin-bottom:20px;"><p style="color:#a855f7;font-size:11px;font-weight:bold;margin:0 0 10px;text-transform:uppercase;letter-spacing:1px;">Dados do Pedido</p><table style="width:100%;border-collapse:collapse;">${reRows.join('')}</table></div>` : '';
          const pinHtml = ''; // Senha de acompanhamento removida
          // Tracking pixel para reenvio
          const cryptoR = await import('crypto');
          const trackingIdR = cryptoR.randomBytes(24).toString('hex');
          const trackingPixelUrlR = `${emailBranding.siteBaseUrl}/api/email-open/${trackingIdR}`;
          await sendMailDirect({
            from: '"H2 COLOMBIANO" <h2@h2colombiano.com>',
            to: input.customerEmail,
            subject: `[Reenvio] ${statusLabel} — ${emailBranding.siteTitle}`,
              html: emailStatusCliente({
                ...emailBranding,
                deliveryNotification: ['entregue', 'pedido_entregue'].includes(input.status),
                customerName: input.customerName || undefined,
                statusLabel,
                orderNumber: input.orderNumber || undefined,
                service: input.serviceName || undefined,
                description: statusInfo2?.description || undefined,
                note: input.note || undefined,
                trackingPixelUrl: trackingPixelUrlR || undefined,
                pedidoHtml: pedidoHtmlR || undefined,
              }),
          });
          return { success: true };
        } catch (err) {
          console.error('Erro ao reenviar email de status:', err);
          return { success: false, error: String(err) };
        }
      }),

    // Admin: consultar status de leitura de e-mails por pedido
    getEmailTracking: adminProcedure
      .input(z.object({ registrationId: z.number(), subOrderIndex: z.number().optional() }))
      .query(async ({ input }) => {
        const db = await (await import('./db')).getDb();
        if (!db) return { opened: false, openedAt: null, openCount: 0, sentAt: null };
        const idx = input.subOrderIndex ?? 0;
        const rows = await db.execute(sql.raw(`SELECT openedAt, openCount, sentAt FROM emailTracking WHERE registrationId = ${input.registrationId} AND subOrderIndex = ${idx} ORDER BY createdAt DESC LIMIT 1`));
        const row = (rows as any).rows?.[0] || (Array.isArray(rows) ? rows[0] : null);
        if (!row) return { opened: false, openedAt: null, openCount: 0, sentAt: null };
        return {
          opened: !!row.openedAt,
          openedAt: row.openedAt ? Number(row.openedAt) : null,
          openCount: Number(row.openCount) || 0,
          sentAt: row.sentAt ? Number(row.sentAt) : null,
        };
      }),

    // Admin: deletar pedido completamente
    deleteOrder: adminProcedure
      .input(z.object({ registrationId: z.number(), customerPhone: z.string(), subOrderIndex: z.number().optional(), reason: z.string().optional(), customerName: z.string().optional(), serviceName: z.string().optional() }))
      .mutation(async ({ input }) => {
        const db = await (await import('./db')).getDb();
        if (!db) return { success: false };
        const targetIdx = input.subOrderIndex ?? 0;
        const reason = input.reason || 'Excluído pelo administrador';
        // Soft delete: inserir na tabela hiddenSubOrders para ocultar o card sem apagar dados
        // Verificar se já existe para evitar duplicata
        await db.execute(sql`
          INSERT INTO hiddenSubOrders (registrationId, subOrderIndex, deletedReason, customerPhone, customerName, serviceName)
          SELECT ${input.registrationId}, ${targetIdx}, ${reason}, ${input.customerPhone}, ${input.customerName || null}, ${input.serviceName || null}
          WHERE NOT EXISTS (
            SELECT 1 FROM hiddenSubOrders
            WHERE registrationId = ${input.registrationId} AND subOrderIndex = ${targetIdx}
          )
        `);
        return { success: true };
      }),

    // Lixeira: listar pedidos excluídos (hiddenSubOrders)
    listDeletedOrders: adminProcedure
      .query(async () => {
        const db = await (await import('./db')).getDb();
        if (!db) return [];
        const rows = await db.execute(sql`
          SELECT h.id, h.registrationId, h.subOrderIndex, h.hiddenAt, h.deletedReason,
                 h.customerPhone, COALESCE(NULLIF(h.customerName,''), NULLIF(c.name,''), h.customerPhone) as customerName, h.serviceName
          FROM hiddenSubOrders h
          LEFT JOIN customers c ON c.phone = h.customerPhone
          ORDER BY h.hiddenAt DESC
          LIMIT 200
        `);
        return (rows[0] as unknown as Array<{ id: number; registrationId: number; subOrderIndex: number; hiddenAt: string; deletedReason: string | null; customerPhone: string | null; customerName: string | null; serviceName: string | null }>);
      }),

    // Lixeira: restaurar pedido excluído
    restoreDeletedOrder: adminProcedure
      .input(z.object({ id: z.number() }))
      .mutation(async ({ input }) => {
        const db = await (await import('./db')).getDb();
        if (!db) return { success: false };
        await db.execute(sql`DELETE FROM hiddenSubOrders WHERE id = ${input.id}`);
        return { success: true };
      }),

    // Lixeira: excluir pedido permanentemente
    permanentlyDeleteOrder: adminProcedure
      .input(z.object({ id: z.number(), registrationId: z.number() }))
      .mutation(async ({ input }) => {
        const db = await (await import('./db')).getDb();
        if (!db) return { success: false };

        // Buscar subOrderIndex antes de apagar da lixeira
        const hiddenRows = await db.execute(sql`SELECT subOrderIndex, customerPhone FROM hiddenSubOrders WHERE id = ${input.id} LIMIT 1`);
        const hiddenRow = ((hiddenRows as any)[0] as any[])?.[0];
        const subOrderIndex: number = hiddenRow?.subOrderIndex ?? 0;
        const customerPhone: string | null = hiddenRow?.customerPhone ?? null;

        // Buscar status inicial para dividir sub-pedidos corretamente
        let initialStatus = 'recebido';
        try {
          const stResult = await db.execute(sql`SELECT \`key\` FROM orderStatusTypes WHERE isActive = 1 AND isGlobal = 1 ORDER BY sortOrder ASC, id ASC LIMIT 1`);
          const stRows = (stResult as any)[0] as any[];
          if (stRows?.[0]?.key) initialStatus = stRows[0].key;
        } catch (e) { /* fallback */ }

        // Buscar histórico do registrationId em ASC para dividir em sub-pedidos
        const histResult = await db.execute(sql`SELECT id, status FROM orderStatusHistory WHERE registrationId = ${input.registrationId} ORDER BY createdAt ASC, id ASC`);
        const histRows = ((histResult as any)[0] as any[]) || [];

        // Dividir em sub-pedidos (mesma lógica do admin)
        const subOrders: number[][] = [];
        let current: number[] = [];
        for (const entry of histRows) {
          if ((entry.status === initialStatus || entry.status === 'recebido') && current.length > 0) {
            subOrders.push(current);
            current = [entry.id];
          } else {
            current.push(entry.id);
          }
        }
        if (current.length > 0) subOrders.push(current);
        // Reverter para que índice 0 = mais recente
        subOrders.reverse();

        // Apagar entradas do orderStatusHistory do sub-pedido específico
        const idsToDelete = subOrders[subOrderIndex] || [];
        if (idsToDelete.length > 0) {
          const idsList = idsToDelete.join(',');
          await db.execute(sql.raw(`DELETE FROM orderStatusHistory WHERE id IN (${idsList})`) );
        }

        // Se não há mais sub-pedidos, apagar o accessCodePhones também
        const remainingSubOrders = subOrders.filter((_, idx) => idx !== subOrderIndex);
        if (remainingSubOrders.length === 0) {
          await db.execute(sql`DELETE FROM accessCodePhones WHERE id = ${input.registrationId}`);
        }

        // Remove da lixeira
        await db.execute(sql`DELETE FROM hiddenSubOrders WHERE id = ${input.id}`);
        return { success: true };
      }),

    // Admin: arquivar pedido (tira dos cards ativos, fica só para consulta)
    archiveOrder: adminProcedure
      .input(z.object({ registrationId: z.number() }))
      .mutation(async ({ input }) => {
        const db = await (await import('./db')).getDb();
        if (!db) return { success: false };
        await db.execute(sql`
          UPDATE accessCodePhones SET archived = 1 WHERE id = ${input.registrationId}
        `);
        return { success: true };
      }),

    // Admin: restaurar pedido arquivado de volta para os cards ativos
    unarchiveOrder: adminProcedure
      .input(z.object({ registrationId: z.number() }))
      .mutation(async ({ input }) => {
        const db = await (await import('./db')).getDb();
        if (!db) return { success: false };
        await db.execute(sql`
          UPDATE accessCodePhones SET archived = 0 WHERE id = ${input.registrationId}
        `);
        return { success: true };
      }),

    // Admin: listar pedidos arquivados
    listArchivedOrders: adminProcedure.query(async () => {
      const db = await (await import('./db')).getDb();
      if (!db) return [];
      const rows = await db.execute(sql`
        SELECT
          acp.id as registrationId,
          acp.phone as customerPhone,
          UNIX_TIMESTAMP(acp.accessedAt) * 1000 AS accessedAt,
          COALESCE(NULLIF(osh_last.serviceName,'NULL'), NULLIF(osh_first.serviceName,'NULL')) as serviceName,
          COALESCE(NULLIF(osh_last.serviceOption,'NULL'), NULLIF(osh_first.serviceOption,'NULL')) as serviceOption,
          COALESCE(NULLIF(osh_last.orderNumber,0), osh_first.orderNumber) as orderNumber,
          COALESCE(NULLIF(osh_last.answers,'NULL'), osh_first.answers) as answers,
          osh_last.status as latestStatus,
          UNIX_TIMESTAMP(osh_last.createdAt) * 1000 AS latestStatusAt,
          osh_last.note,
          COALESCE(NULLIF(c.name,''), acp.phone) as customerName,
          c.customerNumber,
          c.city,
          c.uf,
          c.email,
          c.referredBy,
          c.referredByPhone,
          c.profilePhotoUrl
        FROM accessCodePhones acp
        LEFT JOIN (
          SELECT registrationId, MAX(id) as maxId
          FROM orderStatusHistory
          GROUP BY registrationId
        ) latest ON latest.registrationId = acp.id
        LEFT JOIN orderStatusHistory osh_last ON osh_last.id = latest.maxId
        LEFT JOIN (
          SELECT registrationId, MIN(id) as minId
          FROM orderStatusHistory
          GROUP BY registrationId
        ) first_rec ON first_rec.registrationId = acp.id
        LEFT JOIN orderStatusHistory osh_first ON osh_first.id = first_rec.minId
        LEFT JOIN customers c ON c.phone = acp.phone
        WHERE acp.archived = 1
        ORDER BY acp.accessedAt DESC
      `);
      const rowList = ((rows as any)[0] || rows) as any[];
      const cpfMetadata = await getCpfVaultOrderMetadata(db, rowList.map((r: any) => ({ registrationId: Number(r.registrationId), subOrderIndex: 0 })));
      return rowList.map((r: any) => ({
        id: Number(r.registrationId),
        registrationId: Number(r.registrationId),
        orderRootId: cpfMetadata.get(`${Number(r.registrationId)}_0`)?.orderRootId ?? null,
        cpfVaultOrderNumber: cpfMetadata.get(`${Number(r.registrationId)}_0`)?.cpfVaultOrderNumber ?? null,
        customerPhone: String(r.customerPhone || ''),
        customerName: String(r.customerName || r.customerPhone || ''),
        customerNumber: r.customerNumber != null ? Number(r.customerNumber) : null,
        city: r.city && r.city !== 'NULL' ? String(r.city) : null,
        uf: r.uf && r.uf !== 'NULL' ? String(r.uf) : null,
        email: r.email && r.email !== 'NULL' ? String(r.email) : null,
        referredBy: r.referredBy && r.referredBy !== 'NULL' ? String(r.referredBy) : null,
        referredByPhone: r.referredByPhone && r.referredByPhone !== 'NULL' ? String(r.referredByPhone) : null,
        profilePhotoUrl: r.profilePhotoUrl && r.profilePhotoUrl !== 'NULL' ? String(r.profilePhotoUrl) : null,
        serviceName: r.serviceName && r.serviceName !== 'NULL' ? String(r.serviceName) : null,
        serviceOption: r.serviceOption && r.serviceOption !== 'NULL' ? String(r.serviceOption) : null,
        orderNumber: r.orderNumber != null ? Number(r.orderNumber) : null,
        answers: r.answers && r.answers !== 'NULL' ? String(r.answers) : null,
        latestStatus: r.latestStatus && r.latestStatus !== 'NULL' ? String(r.latestStatus) : null,
        latestStatusAt: r.latestStatusAt ? Number(r.latestStatusAt) : null,
        note: r.note && r.note !== 'NULL' ? String(r.note) : null,
        accessedAt: r.accessedAt ? Number(r.accessedAt) : null,
      }));
    }),

    // Admin: mover pedido para pasta RG/CNH Aprovado
    moveToRgCnhApproved: adminProcedure
      .input(z.object({ registrationId: z.number() }))
      .mutation(async ({ input }) => {
        const db = await (await import('./db')).getDb();
        if (!db) return { success: false };
        await db.execute(sql`
          UPDATE accessCodePhones SET rgCnhApproved = 1 WHERE id = ${input.registrationId}
        `);
        return { success: true };
      }),

    // Admin: remover pedido da pasta RG/CNH Aprovado
    removeFromRgCnhApproved: adminProcedure
      .input(z.object({ registrationId: z.number() }))
      .mutation(async ({ input }) => {
        const db = await (await import('./db')).getDb();
        if (!db) return { success: false };
        await db.execute(sql`
          UPDATE accessCodePhones SET rgCnhApproved = 0 WHERE id = ${input.registrationId}
        `);
        return { success: true };
      }),

    // Admin: listar pedidos na pasta RG/CNH Aprovado
    listRgCnhApprovedOrders: adminProcedure.query(async () => {
      const db = await (await import('./db')).getDb();
      if (!db) return [];
      const rows = await db.execute(sql`
        SELECT
          acp.id as registrationId,
          acp.phone as customerPhone,
          UNIX_TIMESTAMP(acp.accessedAt) * 1000 AS accessedAt,
          COALESCE(NULLIF(osh_last.serviceName,'NULL'), NULLIF(osh_first.serviceName,'NULL')) as serviceName,
          COALESCE(NULLIF(osh_last.serviceOption,'NULL'), NULLIF(osh_first.serviceOption,'NULL')) as serviceOption,
          COALESCE(NULLIF(osh_last.orderNumber,0), osh_first.orderNumber) as orderNumber,
          COALESCE(NULLIF(osh_last.answers,'NULL'), osh_first.answers) as answers,
          osh_last.status as latestStatus,
          UNIX_TIMESTAMP(osh_last.createdAt) * 1000 AS latestStatusAt,
          osh_last.note,
          c.name as customerName,
          c.customerNumber,
          c.city,
          c.uf,
          c.email,
          c.referredBy,
          c.referredByPhone,
          c.profilePhotoUrl
        FROM accessCodePhones acp
        LEFT JOIN (
          SELECT registrationId, MAX(id) as maxId
          FROM orderStatusHistory
          GROUP BY registrationId
        ) latest ON latest.registrationId = acp.id
        LEFT JOIN orderStatusHistory osh_last ON osh_last.id = latest.maxId
        LEFT JOIN (
          SELECT registrationId, MIN(id) as minId
          FROM orderStatusHistory
          GROUP BY registrationId
        ) first_rec ON first_rec.registrationId = acp.id
        LEFT JOIN orderStatusHistory osh_first ON osh_first.id = first_rec.minId
        LEFT JOIN customers c ON c.phone = acp.phone
        WHERE acp.rgCnhApproved = 1
        ORDER BY acp.accessedAt DESC
      `);
      const rowList = ((rows as any)[0] || rows) as any[];
      const cpfMetadata = await getCpfVaultOrderMetadata(db, rowList.map((r: any) => ({ registrationId: Number(r.registrationId), subOrderIndex: 0 })));
      return rowList.map((r: any) => ({
        id: Number(r.registrationId),
        registrationId: Number(r.registrationId),
        orderRootId: cpfMetadata.get(`${Number(r.registrationId)}_0`)?.orderRootId ?? null,
        cpfVaultOrderNumber: cpfMetadata.get(`${Number(r.registrationId)}_0`)?.cpfVaultOrderNumber ?? null,
        customerPhone: String(r.customerPhone || ''),
        customerName: String(r.customerName || r.customerPhone || ''),
        customerNumber: r.customerNumber != null ? Number(r.customerNumber) : null,
        city: r.city && r.city !== 'NULL' ? String(r.city) : null,
        uf: r.uf && r.uf !== 'NULL' ? String(r.uf) : null,
        email: r.email && r.email !== 'NULL' ? String(r.email) : null,
        referredBy: r.referredBy && r.referredBy !== 'NULL' ? String(r.referredBy) : null,
        referredByPhone: r.referredByPhone && r.referredByPhone !== 'NULL' ? String(r.referredByPhone) : null,
        profilePhotoUrl: r.profilePhotoUrl && r.profilePhotoUrl !== 'NULL' ? String(r.profilePhotoUrl) : null,
        serviceName: r.serviceName && r.serviceName !== 'NULL' ? String(r.serviceName) : null,
        serviceOption: r.serviceOption && r.serviceOption !== 'NULL' ? String(r.serviceOption) : null,
        orderNumber: r.orderNumber != null ? Number(r.orderNumber) : null,
        answers: r.answers && r.answers !== 'NULL' ? String(r.answers) : null,
        latestStatus: r.latestStatus && r.latestStatus !== 'NULL' ? String(r.latestStatus) : null,
        latestStatusAt: r.latestStatusAt ? Number(r.latestStatusAt) : null,
        note: r.note && r.note !== 'NULL' ? String(r.note) : null,
        accessedAt: r.accessedAt ? Number(r.accessedAt) : null,
      }));
    }),

    // Admin: atualizar dados do pedido (serviço, opção, respostas)
    updateOrderData: adminProcedure
      .input(z.object({
        registrationId: z.number(),
        subOrderIndex: z.number().int().min(0).default(0),
        customerPhone: z.string().optional(),
        customerName: z.string().optional(),
        customerEmail: z.string().email().optional(),
        serviceName: z.string().optional(),
        serviceOption: z.string().optional(),
        answers: z.string().optional(),
        pricePaid: z.string().optional(),
      }))
      .mutation(async ({ input }) => {
        const db = await (await import('./db')).getDb() as any;
        if (!db) return { success: false };

        const historyRows = await db.execute(sql`
          SELECT id, customerPhone, status, serviceName, serviceOption, answers, pricePaid, createdAt
          FROM orderStatusHistory
          WHERE registrationId = ${input.registrationId}
          ORDER BY createdAt ASC, id ASC
        `);
        const history = (historyRows[0] || []) as any[];
        if (history.length === 0) return { success: false, error: 'Histórico não encontrado' };

        let initialStatus = 'recebido';
        try {
          const stResult = await db.execute(sql`SELECT \`key\` FROM orderStatusTypes WHERE isActive = 1 AND isGlobal = 1 ORDER BY sortOrder ASC, id ASC LIMIT 1`);
          const stRows = (stResult[0] || []) as any[];
          if (stRows[0]?.key) initialStatus = String(stRows[0].key);
        } catch {}

        const subOrders: any[][] = [];
        let current: any[] = [];
        for (const entry of history) {
          if ((entry.status === initialStatus || entry.status === 'recebido') && current.length > 0) {
            subOrders.push(current);
            current = [entry];
          } else {
            current.push(entry);
          }
        }
        if (current.length > 0) subOrders.push(current);
        subOrders.reverse();

        const subHistory = subOrders[input.subOrderIndex];
        if (!subHistory || subHistory.length === 0) {
          return { success: false, error: 'Sub-pedido não encontrado' };
        }

        const first = subHistory[0];
        const currentServiceEntry = subHistory.find((entry: any) => entry.serviceName || entry.serviceOption) || first;
        const oldServiceName = String(currentServiceEntry.serviceName || '');
        const oldServiceOption = String(currentServiceEntry.serviceOption || '');
        const nextServiceName = input.serviceName !== undefined ? input.serviceName : oldServiceName;
        const nextServiceOption = input.serviceOption !== undefined ? input.serviceOption : oldServiceOption;
        const productChanged = nextServiceName !== oldServiceName || nextServiceOption !== oldServiceOption;

        // Perguntas/respostas do pedido são históricas. Trocar produto/opção não pode
        // apagá-las nem substituí-las pelas perguntas do produto novo.
        const answersToPersist = input.answers !== undefined && !productChanged ? input.answers : first.answers;

        if (productChanged) {
          // O status futuro herda serviço/opção do histórico mais recente. Por isso,
          // sincronizamos somente as linhas que pertencem a ESTE subpedido para o
          // produto antigo não reaparecer numa próxima transição de status.
          for (const entry of subHistory) {
            await db.execute(sql`
              UPDATE orderStatusHistory
              SET serviceName = ${nextServiceName || null},
                  serviceOption = ${nextServiceOption || null}
              WHERE id = ${entry.id}
              LIMIT 1
            `);
          }
        }

        // Respostas continuam presas ao registro-base do subpedido e nunca são
        // substituídas automaticamente ao trocar produto/opção.
        await db.execute(sql`
          UPDATE orderStatusHistory
          SET
            answers = ${answersToPersist ?? null},
            pricePaid = CASE WHEN ${input.pricePaid !== undefined ? 1 : 0} = 1 THEN ${input.pricePaid ?? null} ELSE pricePaid END
          WHERE id = ${first.id}
          LIMIT 1
        `);

        let scheduleCreated = false;
        let scheduleUrl: string | null = null;
        if (productChanged && input.customerPhone) {
          try {
            // A edição de dados não pode cancelar uma reserva CONFIRMADA.
            // Reagendar exige a ação explícita de agenda, nunca salvar o pedido.
            const { getAppointmentByOrder } = await import('./db');
            const currentSchedule = await getAppointmentByOrder(input.registrationId, input.subOrderIndex);
            if (currentSchedule?.status === 'confirmed') {
              console.info('[AutoSchedule][order-edit] Agendamento confirmado preservado:', {
                registrationId: input.registrationId,
                subOrderIndex: input.subOrderIndex,
                appointmentId: currentSchedule.id,
              });
              return { success: true, productChanged, scheduleCreated: false, scheduleUrl: null, schedulePreserved: true };
            }
            const schedule = await regenerateAutomaticScheduleForOrder({
              registrationId: input.registrationId,
              subOrderIndex: input.subOrderIndex,
              customerPhone: input.customerPhone,
              customerName: input.customerName || null,
              customerEmail: input.customerEmail || null,
              serviceName: nextServiceName || null,
              serviceOption: nextServiceOption || null,
            });
            scheduleCreated = schedule.created;
            scheduleUrl = schedule.url || null;
          } catch (error) {
            console.error('[AutoSchedule] Falha ao regenerar agenda após troca de produto:', error);
          }
        }

        return { success: true, productChanged, scheduleCreated, scheduleUrl };
      }),

    // Admin: corrigir o titular de um pedido específico sem excluir histórico,
    // status, respostas, arquivos ou informações financeiras.
    reassignCustomer: adminProcedure
      .input(z.object({ registrationId: z.number().int().positive(), targetCustomerId: z.number().int().positive() }))
      .mutation(async ({ input }) => {
        const db = await (await import('./db')).getDb() as any;
        if (!db) throw new TRPCError({ code: 'INTERNAL_SERVER_ERROR', message: 'Banco indisponível' });

        const targetRows = await db.execute(sql`
          SELECT id, name, phone, customerNumber
          FROM customers
          WHERE id = ${input.targetCustomerId} AND deletedAt IS NULL
          LIMIT 1
        `);
        const target = (targetRows[0] as unknown as Array<{ id: number; name: string; phone: string; customerNumber: number | null }>)[0];
        if (!target?.phone) throw new TRPCError({ code: 'NOT_FOUND', message: 'Cliente de destino não encontrado' });

        const orderRows = await db.execute(sql`
          SELECT COUNT(*) AS total
          FROM orderStatusHistory
          WHERE registrationId = ${input.registrationId}
        `);
        const total = Number((orderRows[0] as unknown as Array<{ total: number }>)[0]?.total || 0);
        if (!total) throw new TRPCError({ code: 'NOT_FOUND', message: 'Pedido não encontrado' });

        const sourcePhoneRows = await db.execute(sql`SELECT phone FROM accessCodePhones WHERE id = ${input.registrationId} LIMIT 1`);
        const sourcePhone = String((sourcePhoneRows[0] as unknown as Array<{ phone?: string }>)[0]?.phone || '').replace(/\D/g, '');
        const targetPhone = String(target.phone).replace(/\D/g, '');
        await db.execute(sql`UPDATE accessCodePhones SET phone = ${targetPhone} WHERE id = ${input.registrationId}`);
        // Todas estas tabelas compartilham o registrationId do pedido. A troca corrige
        // somente o telefone de exibição/acesso, mantendo status, arquivos e histórico.
        const orderPhoneQueries = [
          sql`UPDATE orderStatusHistory SET customerPhone = ${targetPhone} WHERE registrationId = ${input.registrationId}`,
          sql`UPDATE orderLoginData SET customerPhone = ${targetPhone} WHERE registrationId = ${input.registrationId}`,
          sql`UPDATE orderFiles SET customerPhone = ${targetPhone} WHERE registrationId = ${input.registrationId}`,
          sql`UPDATE scheduleAppointments SET customerPhone = ${targetPhone} WHERE registrationId = ${input.registrationId}`,
          sql`UPDATE docRequests SET customerPhone = ${targetPhone} WHERE registrationId = ${input.registrationId}`,
          sql`UPDATE uploadSessions SET customerPhone = ${targetPhone} WHERE registrationId = ${input.registrationId}`,
          sql`UPDATE hiddenSubOrders SET customerPhone = ${targetPhone} WHERE registrationId = ${input.registrationId}`,
          ...(sourcePhone ? [sql`UPDATE customerPins SET phone = ${targetPhone} WHERE REGEXP_REPLACE(phone, '[^0-9]', '') = ${sourcePhone}`] : []),
        ];
        for (const query of orderPhoneQueries) {
          try {
            await db.execute(query);
          } catch (error: any) {
            console.warn('[orderStatus.reassignCustomer] sincronização auxiliar não aplicada:', error?.message);
          }
        }

        return {
          success: true,
          registrationId: input.registrationId,
          customer: { id: target.id, name: target.name, customerNumber: target.customerNumber, phone: targetPhone },
        };
      }),

    // Admin: marcar/desmarcar pedido como urgente
    toggleUrgent: adminProcedure
      .input(z.object({ registrationId: z.number(), urgent: z.boolean() }))
      .mutation(async ({ input }) => {
        const db = await (await import('./db')).getDb();
        if (!db) return { success: false };
        await db.execute(sql`
          UPDATE orderStatusHistory
          SET isUrgent = ${input.urgent ? 1 : 0}
          WHERE registrationId = ${input.registrationId}
        `);
        return { success: true };
      }),

    // Admin: marcar automaticamente como urgente pedidos com +48h sem atualização
    autoMarkUrgent: adminProcedure.mutation(async () => {
      const db = await (await import('./db')).getDb();
      if (!db) return { updated: 0 };
      // Busca registrationIds de pedidos com latestStatusAt > 48h e status não finalizado
      const result = await db.execute(`
        UPDATE orderStatusHistory osh
        INNER JOIN (
          SELECT registrationId
          FROM orderStatusHistory
          GROUP BY registrationId
          HAVING
            MAX(CASE WHEN status NOT IN ('entregue', 'pedido_entregue', 'login_liberado', 'cancelado') THEN 1 ELSE 0 END) = 1
            AND MAX(createdAt) < DATE_SUB(NOW(), INTERVAL 48 HOUR)
        ) sub ON osh.registrationId = sub.registrationId
        SET osh.isUrgent = 1
        WHERE osh.isUrgent = 0
      `);
      const affected = (result[0] as unknown as { affectedRows: number })?.affectedRows ?? 0;
      return { updated: affected };
    }),

    // Admin: marcar/desmarcar comissao como paga
    toggleCommissionPaid: adminProcedure
      .input(z.object({
        registrationId: z.number(),
        paid: z.boolean(),
        manualCommissionValue: z.number().int().positive().max(100_000_000).optional(),
      }))
      .mutation(async ({ input }) => {
        const db = await (await import('./db')).getDb();
        if (!db) throw new TRPCError({ code: 'INTERNAL_SERVER_ERROR', message: 'Banco indisponível ao atualizar a comissão.' });
        return withCommissionWriteLock(db, async () => {
          try {
            await assertCommissionNotInBatch(db, input.registrationId);
          } catch (error) {
            throw new TRPCError({ code: "CONFLICT", message: "Indicação vinculada a lote ou bloqueio indisponível. Utilize o registro consolidado." });
          }
        await ensureCommissionReferralStatusColumns(db);
        const { getReferralCommissionAttributionByRegistration, updateReferralCommissionAttributionStatus } = await import('./db');
        let frozenAttribution = await getReferralCommissionAttributionByRegistration(input.registrationId);
        // Camada adicional: nem mesmo uma liberacao manual pode pagar indicacao
        // de pedido que utilizou cupom, incluindo historicos anteriores.
        if (input.paid) {
          const couponOrderRows = await db.execute(sql`
            SELECT cartCouponCode FROM accessCodePhones WHERE id = ${input.registrationId} LIMIT 1
          `);
          const paidOrderCoupon = (couponOrderRows[0] as unknown as Array<{ cartCouponCode?: string | null }>)?.[0]?.cartCouponCode;
          if (String(paidOrderCoupon || "").trim()) {
            throw new TRPCError({
              code: "BAD_REQUEST",
              message: "Pedido com cupom de desconto não gera comissão de indicação.",
            });
          }
        }
        const { getCommissionManualOverrides } = await import("./referralCommissionManual");
        const manualPaymentOverride = (await getCommissionManualOverrides(db,[input.registrationId])).get(input.registrationId);
        if (input.paid) {
          const appointmentRows = await db.execute(sql`
            SELECT status, confirmedAt FROM scheduleAppointments
            WHERE registrationId=${input.registrationId} AND subOrderIndex=0
            ORDER BY id DESC LIMIT 1
          `);
          const appt = (appointmentRows[0] as unknown as any[])?.[0];
          const latestRows = await db.execute(sql`
            SELECT h.status, st.label AS statusLabel FROM orderStatusHistory h
            LEFT JOIN orderStatusTypes st ON st.${sql.identifier("key")}=h.status
            WHERE h.registrationId=${input.registrationId}
            ORDER BY h.createdAt DESC,h.id DESC LIMIT 1
          `);
          const latest = (latestRows[0] as unknown as any[])?.[0];
          const state = resolveReferralCommissionState({
            frozenStatus: frozenAttribution?.status,
            appointmentStatus: appt?.status,
            appointmentConfirmedAt: appt?.confirmedAt,
            latestOrderStatus: latest?.status,
            latestOrderStatusLabel: latest?.statusLabel,
          });
          if (!state.paymentReady && manualPaymentOverride?.releaseStatus !== "liberado") {
            throw new TRPCError({ code: "BAD_REQUEST",
              message: state.state === "nao_elegivel" ? "Indicação não válida." :
                "Pagamento bloqueado: o pedido precisa ter agendamento confirmado." });
          }
          if (frozenAttribution?.status === "em_analise" &&
              (state.paymentReady || manualPaymentOverride?.releaseStatus === "liberado")) {
            await updateReferralCommissionAttributionStatus({
              registrationId: input.registrationId, status: "elegivel"
            });
            frozenAttribution = await getReferralCommissionAttributionByRegistration(input.registrationId);
          }
        }
        if (input.paid && frozenAttribution && frozenAttribution.status !== 'elegivel') {
          throw new TRPCError({ code: 'BAD_REQUEST', message: 'A comissão precisa ser aprovada antes do pagamento.' });
        }

        const stateRows = await db.execute(sql`
          SELECT
            COALESCE(MAX(referralInvalid), 0) AS referralInvalid,
            (SELECT serviceName FROM orderStatusHistory WHERE registrationId = ${input.registrationId} AND serviceName IS NOT NULL AND serviceName != '' ORDER BY createdAt ASC LIMIT 1) AS serviceName,
            (SELECT serviceOption FROM orderStatusHistory WHERE registrationId = ${input.registrationId} AND serviceOption IS NOT NULL AND serviceOption != '' ORDER BY createdAt ASC LIMIT 1) AS serviceOption
          FROM orderStatusHistory WHERE registrationId = ${input.registrationId}
        `);
        const orderState = (stateRows[0] as unknown as Array<{ referralInvalid?: number; serviceName?: string | null; serviceOption?: string | null }>)[0];
        const referralInvalid = Number(orderState?.referralInvalid || 0) === 1;
        if (input.paid && referralInvalid) {
          throw new TRPCError({ code: 'BAD_REQUEST', message: 'Esta indicação está marcada como não válida. Revalide-a antes de marcar como paga.' });
        }

        let resolvedCommissionValue = Number(manualPaymentOverride?.commissionValue ?? frozenAttribution?.commissionValue ?? 0);
        if (input.paid && frozenAttribution && manualPaymentOverride) {
          // Persist the manually approved value on the frozen attribution before payment.
          await db.execute(sql`UPDATE referralCommissionAttributions
            SET commissionValue=${resolvedCommissionValue},commissionRule='manual_admin',updatedAt=NOW()
            WHERE registrationId=${input.registrationId}`);
        }
        if (!frozenAttribution && !manualPaymentOverride) {
          const candidates = await loadCommissionCandidates(db);
          resolvedCommissionValue = resolveLegacyCommissionValue({
            serviceName: orderState?.serviceName,
            serviceOption: orderState?.serviceOption,
            candidates,
          }).value;
        }

        // Quando a regra antiga/produto não possui valor, o ADM pode informar
        // o valor deste pagamento manualmente. O valor é salvo somente nesta
        // comissão; não altera o produto nem outras indicações.
        const manualCommissionValue = Number(input.manualCommissionValue || 0);
        if (input.paid && resolvedCommissionValue <= 0) {
          if (!Number.isInteger(manualCommissionValue) || manualCommissionValue <= 0) {
            throw new TRPCError({
              code: 'BAD_REQUEST',
              message: 'Informe o valor manual da comissão antes de autorizar o pagamento.',
            });
          }
          resolvedCommissionValue = manualCommissionValue;

          if (frozenAttribution) {
            await db.execute(sql`
              UPDATE referralCommissionAttributions
              SET commissionValue = ${resolvedCommissionValue},
                  commissionRule = 'manual_admin',
                  updatedAt = NOW()
              WHERE registrationId = ${input.registrationId}
            `);
            frozenAttribution = await getReferralCommissionAttributionByRegistration(input.registrationId);
          } else {
            // Compatibilidade com pedidos antigos: buscar cada parte separadamente.
            // Evita a subconsulta correlacionada que falhava em alguns registros legados.
            const customerRows = await db.execute(sql`
              SELECT
                c.id AS referredCustomerId,
                c.name AS referredName,
                c.phone AS referredPhone,
                c.referredBy AS referrerName,
                c.referredByPhone AS referrerPhone
              FROM accessCodePhones acp
              INNER JOIN customers c
                ON RIGHT(REGEXP_REPLACE(c.phone, '[^0-9]', ''), 11)
                 = RIGHT(REGEXP_REPLACE(acp.phone, '[^0-9]', ''), 11)
              WHERE acp.id = ${input.registrationId}
              LIMIT 1
            `);
            const customerIdentity = (customerRows[0] as unknown as any[])?.[0];

            const firstStatusRows = await db.execute(sql`
              SELECT id AS orderStatusId, orderNumber
              FROM orderStatusHistory
              WHERE registrationId = ${input.registrationId}
              ORDER BY createdAt ASC, id ASC
              LIMIT 1
            `);
            const firstStatusIdentity = (firstStatusRows[0] as unknown as any[])?.[0];

            let referrerIdentity: any = null;
            const referrerPhone = String(customerIdentity?.referrerPhone || '').replace(/\D/g, '');
            if (referrerPhone) {
              const referrerRows = await db.execute(sql`
                SELECT id AS referrerCustomerId, name AS resolvedReferrerName
                FROM customers
                WHERE RIGHT(REGEXP_REPLACE(phone, '[^0-9]', ''), 11) = RIGHT(${referrerPhone}, 11)
                LIMIT 1
              `);
              referrerIdentity = (referrerRows[0] as unknown as any[])?.[0] || null;
            }

            const identity = {
              ...customerIdentity,
              ...firstStatusIdentity,
              ...referrerIdentity,
            };

            if (!identity?.referredCustomerId || !identity?.orderStatusId || !identity?.referrerPhone) {
              throw new TRPCError({
                code: 'BAD_REQUEST',
                message: 'Não foi possível vincular o valor manual à indicação. Confira o indicador deste cadastro.',
              });
            }
            await db.execute(sql`
              INSERT INTO referralCommissionAttributions (
                referrerCustomerId, referrerPhone, referrerName,
                referredCustomerId, referredPhone, referredName,
                source, sourceReference, registrationId, orderStatusId, orderNumber,
                serviceName, serviceOption, commissionRule, commissionValue,
                status, eligibleAt, createdAt, updatedAt
              ) VALUES (
                ${identity.referrerCustomerId || null},
                ${String(identity.referrerPhone || '').replace(/\D/g, '')},
                ${identity.resolvedReferrerName || identity.referrerName || null},
                ${Number(identity.referredCustomerId)},
                ${String(identity.referredPhone || '').replace(/\D/g, '')},
                ${identity.referredName || null},
                'cadastro',
                'admin_manual',
                ${input.registrationId},
                ${Number(identity.orderStatusId)},
                ${identity.orderNumber ? Number(identity.orderNumber) : null},
                ${orderState?.serviceName || null},
                ${orderState?.serviceOption || null},
                'manual_admin',
                ${resolvedCommissionValue},
                'elegivel',
                NOW(),
                NOW(),
                NOW()
              )
            `);
            frozenAttribution = await getReferralCommissionAttributionByRegistration(input.registrationId);
          }
        }

        const update = await db.execute(sql`
          UPDATE orderStatusHistory
          SET commissionPaid = ${input.paid ? 1 : 0}
          WHERE registrationId = ${input.registrationId}
        `);
        const affected = Number((update[0] as unknown as { affectedRows?: number })?.affectedRows || 0);
        if (!affected) throw new TRPCError({ code: 'NOT_FOUND', message: 'Indicação não encontrada.' });
        if (frozenAttribution) {
          await updateReferralCommissionAttributionStatus({
            registrationId: input.registrationId,
            status: input.paid ? 'paga' : 'elegivel',
            paidBy: input.paid ? 'admin' : null,
          });
        }

        if (input.paid) {
          try {
            const rows = await db.execute(sql`
              SELECT
                c.name as customerName,
                c.referredBy as referrerName,
                c.referredByPhone as referrerPhone,
                acp.phone
              FROM accessCodePhones acp
              LEFT JOIN customers c ON RIGHT(REGEXP_REPLACE(c.phone, '[^0-9]', ''), 11) = RIGHT(REGEXP_REPLACE(acp.phone, '[^0-9]', ''), 11)
              WHERE acp.id = ${input.registrationId}
              LIMIT 1
            `);
            const row = (rows[0] as unknown as any[])?.[0] || null;
            if (row?.referrerPhone) {
              const { getCustomerByPhone } = await import('./db');
              const referrerClean = String(row.referrerPhone).replace(/\D/g, '');
              const referrer = await getCustomerByPhone(referrerClean);
              const commVal = resolvedCommissionValue;
              const commText = commVal > 0 ? ` de R$ ${(commVal / 100).toFixed(2).replace('.', ',')}` : '';
              if (referrer?.email) {
                const siteTitle = await getSetting('site_title') || 'H2 COLOMBIANO';
                await sendMailDirect({
                  from: `"${siteTitle}" <h2@h2colombiano.com>`,
                  to: referrer.email,
                  subject: `✅ Sua comissão${commText} foi paga! - ${siteTitle}`,
                  html: `
                    <div style="font-family:Arial,sans-serif;max-width:480px;margin:0 auto;background:#0f172a;color:#e2e8f0;border-radius:12px;overflow:hidden">
                      <div style="background:linear-gradient(135deg,#7c3aed,#4f46e5);padding:28px 24px;text-align:center">
                        <h1 style="margin:0;font-size:22px;color:#fff">✅ Comissão Paga!</h1>
                        <p style="margin:8px 0 0;color:#c4b5fd;font-size:14px">${siteTitle}</p>
                      </div>
                      <div style="padding:24px">
                        <p style="font-size:15px;margin:0 0 16px">Olá <strong>${row.referrerName || referrer.name || 'indicador'}</strong>! 🎉</p>
                        <p style="font-size:14px;color:#94a3b8;margin:0 0 16px">Sua comissão pela indicação de <strong style="color:#e2e8f0">${row.customerName || row.phone}</strong> foi <strong style="color:#4ade80">paga com sucesso</strong>!</p>
                        <div style="background:#1e293b;border-radius:8px;padding:16px;text-align:center;margin:16px 0"><span style="font-size:24px;font-weight:bold;color:#4ade80">R$ ${(commVal / 100).toFixed(2).replace('.', ',')}</span><br><span style="font-size:12px;color:#64748b">Valor da comissão</span></div>
                        <p style="font-size:13px;color:#64748b;margin:16px 0 0">Obrigado por indicar! Continue indicando e ganhe mais. 🎉</p>
                      </div>
                    </div>
                  `,
                }).catch((e: any) => console.error('Erro e-mail comissão paga:', e));
              }
              return {
                success: true,
                commissionValue: resolvedCommissionValue,
                whatsapp: {
                  phone: referrerClean,
                  name: row.referrerName || referrer?.name || '',
                  customerName: row.customerName || row.phone || '',
                  commissionValue: commVal,
                },
              };
            }
          } catch (e) {
            console.error('Erro ao notificar comissão paga:', e);
          }
        }

        return { success: true, commissionValue: resolvedCommissionValue };
        });
      }),
    // Admin: definir previsão de entrega do pedido
    updateDeliveryEstimate: adminProcedure
      .input(z.object({ registrationId: z.number(), deliveryEstimate: z.number().nullable() }))
      .mutation(async ({ input }) => {
        const db = await (await import('./db')).getDb();
        if (!db) return { success: false };
        // Salvar em TODOS os registros do pedido para garantir que o cliente veja
        await db.execute(sql`
          UPDATE orderStatusHistory
          SET deliveryEstimate = ${input.deliveryEstimate}
          WHERE registrationId = ${input.registrationId}
        `);
        return { success: true };
      }),

    // Admin: buscar configuração de progresso por pedido
    getProgressConfig: adminProcedure
      .input(z.object({ registrationId: z.number(), subOrderIndex: z.number().default(0) }))
      .query(async ({ input }) => {
        const rows = await getOrderProgressConfig(input.registrationId, input.subOrderIndex);
        return rows.map((r: { statusKey: string }) => r.statusKey);
      }),

    // Admin: salvar configuração de progresso por pedido
    setProgressConfig: adminProcedure
      .input(z.object({
        registrationId: z.number(),
        subOrderIndex: z.number().default(0),
        statusKeys: z.array(z.string()),
      }))
      .mutation(async ({ input }) => {
        await setOrderProgressConfig(input.registrationId, input.subOrderIndex, input.statusKeys);
        return { success: true };
      }),

    // Public: buscar configuração de progresso por pedido (para a tela do cliente)
    getProgressConfigPublic: publicProcedure
      .input(z.object({ registrationId: z.number(), subOrderIndex: z.number().default(0) }))
      .query(async ({ input }) => {
        const rows = await getOrderProgressConfig(input.registrationId, input.subOrderIndex);
        return rows.map((r: { statusKey: string }) => r.statusKey);
      }),

    // ADM: valor e liberacao manual de uma indicacao (nao registra pagamento).
    setCommissionManual: adminProcedure
      .input(z.object({
        registrationId: z.number().int().positive(),
        commissionValue: z.number().int().positive().max(100_000_000),
        releaseStatus: z.enum(["a_liberar","liberado"]),
      }))
      .mutation(async ({ input, ctx }) => {
        const db = await (await import("./db")).getDb();
        if (!db) throw new TRPCError({ code: "INTERNAL_SERVER_ERROR", message: "Banco indisponivel." });
        return withCommissionWriteLock(db, async () => {
          try {
            await assertCommissionNotInBatch(db, input.registrationId);
          } catch (error) {
            throw new TRPCError({ code: "CONFLICT", message: "Indicação vinculada a lote ou bloqueio indisponível. Utilize o registro consolidado." });
          }
        const { setCommissionManualOverride } = await import("./referralCommissionManual");
        try {
          return await setCommissionManualOverride(db, input, String((ctx as any).user?.name || (ctx as any).user?.email || "admin"));
        } catch (err) {
          throw new TRPCError({ code: "BAD_REQUEST", message: err instanceof Error ? err.message : "Falha ao salvar a comissao." });
        }
        });
      }),

    // Admin: relatorio de comissoes (pedidos com indicador)
    listCommissions: adminProcedure.query(async () => {
      const db = await (await import('./db')).getDb();
      if (!db) throw new TRPCError({code:"INTERNAL_SERVER_ERROR",message:"Banco indisponível. Os registros não puderam ser consultados."});
      try { await ensureCommissionExceptionSchema(db); }
      catch(error) { logCommissionReadFailure("exception-schema",error); }
      try { return await listAdminReferralCommissions(db); }
      catch(error) {
        logCommissionReadFailure("list-commissions",error);
        throw new TRPCError({code:"INTERNAL_SERVER_ERROR",message:"Não foi possível carregar as comissões. Tente novamente."});
      }
    }),
    releaseCommissionBatch: adminProcedure
      .input(z.object({
        referrerPhone: z.string().min(10).max(32),
        registrationIds: z.array(z.number().int().positive()).min(1).max(500),
        total: z.number().int().positive().max(50_000_000_000),
      }))
      .mutation(async ({ input, ctx }) => {
        const db = await (await import('./db')).getDb();
        if (!db) throw new TRPCError({ code: "INTERNAL_SERVER_ERROR", message: "Banco indisponível." });
        await ensureCommissionReferralStatusColumns(db);
        try {
          return await releaseCommissionBatch(db, listAdminReferralCommissions, input,
            String((ctx as any).user?.name || (ctx as any).user?.email || "admin"));
        } catch (error) {
          console.error("[commission-batch] release rejected:", error instanceof Error ? error.message : "unknown");
          throw new TRPCError({ code: "CONFLICT", message: "Não foi possível liberar o lote. Atualize a lista e confira os valores e a elegibilidade." });
        }
      }),
    confirmCommissionBatchPayment: adminProcedure
      .input(z.object({ batchId: z.number().int().positive(), paymentReference: z.string().trim().min(8).max(128), confirmed: z.literal(true) }))
      .mutation(async ({ input, ctx }) => {
        const db = await (await import('./db')).getDb();
        if (!db) throw new TRPCError({ code: "INTERNAL_SERVER_ERROR", message: "Banco indisponível." });
        await ensureCommissionReferralStatusColumns(db);
        try {
          return await confirmCommissionBatchPayment(db, listAdminReferralCommissions, input,
            String((ctx as any).user?.name || (ctx as any).user?.email || "admin"));
        } catch (error) {
          console.error("[commission-batch] confirmation rejected:", error instanceof Error ? error.message : "unknown");
          throw new TRPCError({ code: "CONFLICT", message: "Não foi possível confirmar o lote. Confira a composição, o comprovante e se já foi confirmado." });
        }
      }),
    markCommissionPixRequested: adminProcedure
      .input(z.object({
        requestKey:z.string().regex(/^[0-9a-f]{64}$/),
        registrationIds:z.array(z.number().int().positive()).min(1).max(500),
        confirmedSent:z.literal(true),
      }))
      .mutation(async ({input,ctx})=>{
        const db=await (await import("./db")).getDb();
        if(!db)throw new TRPCError({code:"INTERNAL_SERVER_ERROR",message:"Banco indisponível."});
        await ensureCommissionReferralStatusColumns(db);
        try {
          return await markCommissionPixRequested(db,listAdminReferralCommissions,input,
            String((ctx as any).user?.name || (ctx as any).user?.email || "admin"));
        } catch(error) {
          console.error("[commission-batch] Pix request mark rejected:",error instanceof Error?error.message:"unknown");
          throw new TRPCError({code:"CONFLICT",message:"Não foi possível registrar o envio. Atualize a lista e confira se a liberação continua ativa."});
        }
      }),
    authorizeCommissionException: adminProcedure
      .input(z.object({
        registrationId:z.number().int().positive(),
        referrerPhone:z.string().min(10).max(32),
        commissionValue:z.number().int().positive().max(100_000_000),
        releaseStatus:z.enum(["a_liberar","liberado"]),
        reason:z.string().trim().min(5).max(512),
        confirmed:z.literal(true),
      }))
      .mutation(async ({input,ctx})=>{
        // Use the verified ADM identity, not an arbitrary name supplied by the client.
        const token=parseCookieHeader(ctx.req.headers.cookie||"").admin_token;
        const secret=getAdminJwtSecret();
        if(!token||!secret)throw new TRPCError({code:"FORBIDDEN"});
        let actor:string;
        try {
          const payload=jwt.verify(token,secret) as {sub?:string;role?:string};
          if(payload.role!=="admin" || typeof payload.sub!=="string" || !payload.sub.trim())throw new Error("admin required");
          actor=payload.sub;
        } catch {
          throw new TRPCError({code:"FORBIDDEN",message:"Sessão administrativa inválida."});
        }
        const db=await (await import("./db")).getDb();
        if(!db)throw new TRPCError({code:"INTERNAL_SERVER_ERROR",message:"Banco indisponível."});
        await ensureCommissionReferralStatusColumns(db);
        try {
          return await authorizeCommissionException(db,listAdminReferralCommissions,input,actor);
        } catch(error) {
          console.error("[commission-batch] exception rejected:",error instanceof Error?error.message:"unknown");
          throw new TRPCError({code:"CONFLICT",message:"Não foi possível ativar esta comissão. Confira se o pedido é superior a R$ 450,00, se continua não válido e se não há bloqueio de cupom, pagamento ou cancelamento."});
        }
      }),
    undoCommissionBatchRelease: adminProcedure
      .input(z.object({ batchId:z.number().int().positive(), total:z.number().int().positive().max(50_000_000_000), count:z.number().int().min(1).max(500), confirmedUnpaid:z.literal(true) }))
      .mutation(async ({input,ctx}) => {
        const db = await (await import('./db')).getDb();
        if (!db) throw new TRPCError({code:"INTERNAL_SERVER_ERROR",message:"Banco indisponível."});
        await ensureCommissionReferralStatusColumns(db);
        try {
          return await undoCommissionBatchRelease(db,listAdminReferralCommissions,input,
            String((ctx as any).user?.name || (ctx as any).user?.email || "admin"));
        } catch (error) {
          console.error("[commission-batch] undo rejected:",error instanceof Error ? error.message : "unknown");
          throw new TRPCError({code:"CONFLICT",message:"Não foi possível desfazer a liberação. Confira se o lote está íntegro e ainda não foi pago."});
        }
      }),
    confirmLegacyCommissionPayment: adminProcedure
      .input(z.object({
        referrerPhone: z.string().min(10).max(32),
        registrationIds: z.array(z.number().int().positive()).min(1).max(500),
        total: z.number().int().positive().max(50_000_000_000),
        paymentReference:z.string().trim().min(8).max(128), confirmed:z.literal(true),
      }))
      .mutation(async ({input,ctx}) => {
        const db = await (await import('./db')).getDb();
        if (!db) throw new TRPCError({code:"INTERNAL_SERVER_ERROR",message:"Banco indisponível."});
        await ensureCommissionReferralStatusColumns(db);
        try {
          return await confirmLegacyCommissionPayment(db,listAdminReferralCommissions,input,
            String((ctx as any).user?.name || (ctx as any).user?.email || "admin"));
        } catch (error) {
          console.error("[commission-batch] legacy confirmation rejected:",error instanceof Error ? error.message : "unknown");
          throw new TRPCError({code:"CONFLICT",message:"Não foi possível registrar o pagamento. Confira as indicações e a referência do comprovante."});
        }
      }),
    undoLegacyCommissionRelease: adminProcedure
      .input(z.object({
        referrerPhone: z.string().min(10).max(32),
        registrationIds: z.array(z.number().int().positive()).min(1).max(500),
        total: z.number().int().positive().max(50_000_000_000),
        confirmedUnpaid:z.literal(true),
      }))
      .mutation(async ({input,ctx}) => {
        const db = await (await import('./db')).getDb();
        if (!db) throw new TRPCError({code:"INTERNAL_SERVER_ERROR",message:"Banco indisponível."});
        await ensureCommissionReferralStatusColumns(db);
        try {
          return await undoLegacyCommissionRelease(db,listAdminReferralCommissions,input,
            String((ctx as any).user?.name || (ctx as any).user?.email || "admin"));
        } catch (error) {
          console.error("[commission-batch] legacy undo rejected:",error instanceof Error ? error.message : "unknown");
          throw new TRPCError({code:"CONFLICT",message:"Não foi possível desfazer a liberação. Confira se as indicações continuam liberadas e não pagas."});
        }
      }),
    // Admin: invalidar ou revalidar indicação sem apagar o pedido, cliente ou histórico
    setCommissionReferralValidity: adminProcedure
      .input(z.object({
        registrationId: z.number(),
        invalid: z.boolean(),
        reason: z.string().trim().max(512).optional(),
      }))
      .mutation(async ({ input }) => {
        const db = await (await import('./db')).getDb();
        if (!db) throw new TRPCError({ code: 'INTERNAL_SERVER_ERROR', message: 'Banco indisponível ao atualizar a indicação.' });
        return withCommissionWriteLock(db, async () => {
          try {
            await assertCommissionNotInBatch(db, input.registrationId);
          } catch (error) {
            throw new TRPCError({ code: "CONFLICT", message: "Indicação vinculada a lote ou bloqueio indisponível. Utilize o registro consolidado." });
          }
        await ensureCommissionReferralStatusColumns(db);
        if (input.invalid && !input.reason) {
          throw new TRPCError({ code: 'BAD_REQUEST', message: 'Informe o motivo da indicação não válida.' });
        }
        if (!input.invalid) {
          // Old revalidation API must not bypass the audited exception and
          // minimum purchase price. Ordinary approvals remain unchanged.
          const { classifyAdminCommission } = await import("../shared/adminCommissionFilters");
          const matches=(await listAdminReferralCommissions(db)).filter(row=>row.registrationId===input.registrationId);
          if(matches.length!==1 || classifyAdminCommission(matches[0])==="invalid")
            throw new TRPCError({code:"CONFLICT",message:"Para uma indicação não válida, utilize Ativar comissão (pedido acima de R$ 450,00) com justificativa."});
        }
        const { getReferralCommissionAttributionByRegistration: getFrozenAttribution, updateReferralCommissionAttributionStatus: updateFrozenAttribution } = await import('./db');
        const frozenAttribution = await getFrozenAttribution(input.registrationId);
        if (frozenAttribution) {
          await updateFrozenAttribution({
            registrationId: input.registrationId,
            status: input.invalid ? 'nao_elegivel' : 'elegivel',
            reason: input.invalid ? input.reason!.trim() : null,
          });
        }
        const result = input.invalid
          ? await db.execute(sql`
              UPDATE orderStatusHistory
              SET referralInvalid = 1,
                  referralInvalidReason = ${input.reason!.trim()},
                  referralInvalidAt = NOW(),
                  commissionPaid = 0
              WHERE registrationId = ${input.registrationId}
            `)
          : await db.execute(sql`
              UPDATE orderStatusHistory
              SET referralInvalid = 0,
                  referralInvalidReason = NULL,
                  referralInvalidAt = NULL
              WHERE registrationId = ${input.registrationId}
            `);
        const affected = Number((result[0] as unknown as { affectedRows?: number })?.affectedRows || 0);
        if (!affected) throw new TRPCError({ code: 'NOT_FOUND', message: 'Indicação não encontrada.' });
        return { success: true, invalid: input.invalid };
        });
      }),

    // Admin: deletar indicação (remove referredBy do cliente e o histórico de pedido)
    deleteCommission: adminProcedure
      .input(z.object({ registrationId: z.number() }))
      .mutation(async ({ input }) => {
        const db = await (await import('./db')).getDb();
        if (!db) return { success: false };
        return withCommissionWriteLock(db, async () => {
          try {
            await assertCommissionNotInBatch(db, input.registrationId);
          } catch (error) {
            throw new TRPCError({ code: "CONFLICT", message: "Indicação vinculada a lote ou bloqueio indisponível. Utilize o registro consolidado." });
          }
        const { getReferralCommissionAttributionByRegistration, updateReferralCommissionAttributionStatus } = await import('./db');
        const frozenAttribution = await getReferralCommissionAttributionByRegistration(input.registrationId);
        if (frozenAttribution) {
          await updateReferralCommissionAttributionStatus({
            registrationId: input.registrationId,
            status: 'cancelada',
            reason: 'Cancelada pelo administrador',
          });
          // A origem do cadastro é histórica e não pode ser apagada por uma ação de comissão.
          return { success: true, cancelled: true };
        }
        // Compatibilidade: registros anteriores ao congelamento mantêm a remoção legada.
        const legacyRows = await db.execute(sql`SELECT phone FROM accessCodePhones WHERE id = ${input.registrationId} LIMIT 1`);
        const legacyRecord = (legacyRows[0] as unknown as Array<{ phone?: string }>)[0];
        if (legacyRecord?.phone) {
          await db.execute(sql`
            UPDATE customers SET referredBy = NULL, referredByPhone = NULL
            WHERE REGEXP_REPLACE(phone, '[^0-9]', '') = ${String(legacyRecord.phone).replace(/\D/g, '')}
          `);
        }
        return { success: true, legacy: true };
        });
      }),

    resendReferralEmail: adminProcedure
      .input(z.object({
        referrerPhone: z.string(),
        referredName: z.string(),
        referredPhone: z.string(),
        commissionValue: z.number().optional(),
      }))
      .mutation(async ({ input }) => {
        try {
          const { getCustomerByPhone } = await import('./db');
          const referrerCleanPhone = input.referrerPhone.replace(/\D/g, '');
          const referrer = await getCustomerByPhone(referrerCleanPhone);
          if (!referrer?.email) return { success: false, reason: 'no_email' };
          const emailBranding = await getEmailBranding();
          const transporter = nodemailer.createTransport({
            host: 'smtp.zoho.com',
            port: 465,
            secure: true,
            auth: { user: 'h2@h2colombiano.com', pass: process.env.SMTP_PASS || process.env.ZOHO_EMAIL_PASSWORD || '' },
          });
          const waLink = `https://wa.me/55${referrerCleanPhone}`;
          const commissionHtml = input.commissionValue && input.commissionValue > 0
            ? `<p style="margin:12px 0 8px;font-size:13px;color:#fcd34d;font-weight:bold;">\uD83D\uDCB0 Comissão: R$ ${(input.commissionValue / 100).toFixed(2).replace('.', ',')}</p>`
            : '';
          await sendMailDirect({
            from: '"H2 COLOMBIANO" <h2@h2colombiano.com>',
            to: referrer.email,
            subject: `[Reenvio] \uD83C\uDF89 Sua indicação deu certo! ${input.referredName} fez um pedido`,
            html: emailIndicacaoSucesso({
              ...emailBranding,
              referrerName: referrer.name || undefined,
              referredName: input.referredName,
              service: undefined,
            }),
          });
          return { success: true };
        } catch (e) {
          console.error('Erro ao reenviar e-mail ao indicador:', e);
          return { success: false, reason: 'send_error' };
        }
      }),

    // Admin: criar pedido manual com cliente e status inicial
    createManualOrder: adminProcedure
      .input(z.object({
        name: z.string().min(2),
        phone: z.string().min(10),
        email: z.string().email('Email inválido').min(1, 'Email obrigatório'),
        city: z.string().optional(),
        uf: z.string().length(2).optional(),
        referredBy: z.string().optional(),
        referredByPhone: z.string().optional(),
        status: z.string(),
        note: z.string().optional(),
        serviceName: z.string().optional(),
        serviceOption: z.string().optional(),
        answers: z.string().optional(),
      }))
      .mutation(async ({ input }) => {
        const db = await (await import('./db')).getDb();
        if (!db) throw new Error('Database not available');

        // 1. Criar ou atualizar cliente
        let customer = await getCustomerByPhone(input.phone);
        if (!customer) {
          throw new TRPCError({ code: 'BAD_REQUEST', message: 'Cadastre primeiro o perfil completo do cliente em Clientes: foto, e-mail, CPF e telefone são obrigatórios.' });
        } else {
          // Atualizar dados existentes — NÍÆ’O sobrescrever referredBy se cliente já existe
          // Indicação só conta para clientes novos (primeiro cadastro)
          await updateCustomer(customer.id, {
            name: input.name,
            email: input.email,
            city: input.city,
            uf: input.uf,
            // Só salva referredBy se o cliente ainda não tem um (cliente novo)
            ...(customer.referredBy ? {} : {
              referredBy: input.referredBy,
              referredByPhone: input.referredByPhone,
            }),
          });
        }
        // 2. Criar código de acesso manual (tipo 'vip', já consumido)
        const manualCode = `MANUAL-${input.phone.replace(/\D/g, '')}-${Date.now()}`;
        await db.execute(sql`
          INSERT INTO accessCodes (code, type, status, clientName, maxUses, currentUses, createdAt)
          VALUES (${manualCode}, 'vip', 'used', ${input.name}, 1, 1, NOW())
        `);
        const codeRows = await db.execute(sql`SELECT id FROM accessCodes WHERE code = ${manualCode} LIMIT 1`);
        const codeId = (codeRows[0] as unknown as Array<{ id: number }>)[0]?.id;
        if (!codeId) throw new Error('Erro ao criar código de acesso');

        // 3. Registrar telefone como consumed=1
        await db.execute(sql`
          INSERT INTO accessCodePhones (codeId, phone, consumed, accessedAt)
          VALUES (${codeId}, ${input.phone}, 1, NOW())
        `);
        const phoneRows = await db.execute(sql`SELECT id FROM accessCodePhones WHERE codeId = ${codeId} AND phone = ${input.phone} LIMIT 1`);
        const registrationId = (phoneRows[0] as unknown as Array<{ id: number }>)[0]?.id;
        if (!registrationId) throw new Error('Erro ao registrar telefone');

        // 4. Salvar status inicial com número de pedido único
        let adminOrderNum: number | undefined;
        try { adminOrderNum = await generateOrderNumber(); } catch (e) { console.error('[OrderNumber] Erro:', e); }
        await addOrderStatus({
          registrationId,
          orderNumber: adminOrderNum,
          customerPhone: input.phone,
          status: input.status,
          note: input.note,
          serviceName: input.serviceName,
          serviceOption: input.serviceOption,
          answers: input.answers,
        });

        // 5. Enviar email de notificação se tiver email e não estiver bloqueado
        const customerForBlock4 = input.phone ? await getCustomerByPhone(input.phone) : null;
        const isCustomerBlocked4 = customerForBlock4 && (customerForBlock4 as any).blocked === 1;
        if (input.email && !isCustomerBlocked4) {
          const statusInfo3 = await getStatusInfoFromDb(input.status);
          const statusLabel = statusInfo3.label;
          try {
            if (!hasMailChannel()) throw new Error('Mail channel not configured');
            const emailBranding = await getEmailBranding();
            const noteHtml = input.note ? `<div style="background:#0d2b1a;border:1px solid #22c55e40;border-radius:8px;padding:16px;margin-bottom:20px;"><p style="color:#22c55e;font-size:12px;font-weight:bold;margin:0 0 8px;">📋 Observação:</p><p style="color:#ccc;font-size:14px;margin:0;white-space:pre-line;">${input.note}</p></div>` : '';
            const descriptionHtml3 = statusInfo3.description ? `<div style="background:#1a1a2e;border:1px solid #a855f720;border-radius:8px;padding:16px;margin-bottom:20px;"><p style="color:#ccc;font-size:14px;margin:0;white-space:pre-line;line-height:1.7;">${statusInfo3.description}</p></div>` : '';
            const pinHtml3 = ''; // Senha de acompanhamento removida
            await sendMailDirect({
              from: '"H2 COLOMBIANO" <h2@h2colombiano.com>',
              to: input.email,
              subject: `${statusLabel} — ${emailBranding.siteTitle}`,
              html: emailStatusCliente({
                ...emailBranding,
                deliveryNotification: ['entregue', 'pedido_entregue'].includes(input.status),
                customerName: input.name || undefined,
                statusLabel,
                orderNumber: ['entregue', 'pedido_entregue'].includes(input.status) ? adminOrderNum : undefined,
                service: undefined,
                description: descriptionHtml3 ? descriptionHtml3.replace(/<[^>]+>/g, '').trim() : undefined,
                note: input.note || undefined,
              }),
            });
          } catch (err) {
            console.error('Erro ao enviar email de status:', err);
          }
        }

        return {
          success: true,
          registrationId,
          orderNumber: adminOrderNum,
          serviceName: input.serviceName,
          serviceOption: input.serviceOption,
        };
      }),

    // Admin: criar pedido manual com múltiplos produtos
    createManualOrderMultiple: adminProcedure
      .input(z.object({
        name: z.string().min(2),
        phone: z.string().min(10),
        email: z.string().email('Email inválido').min(1, 'Email obrigatório'),
        city: z.string().optional(),
        uf: z.string().length(2).optional(),
        referredBy: z.string().optional(),
        referredByPhone: z.string().optional(),
        status: z.string(),
        note: z.string().optional(),
        items: z.array(z.object({
          serviceName: z.string(),
          serviceOption: z.string().optional(),
          answers: z.string().optional(),
        })).min(1),
      }))
      .mutation(async ({ input }) => {
        const db = await (await import('./db')).getDb();
        if (!db) throw new Error('Database not available');

        // 1. Criar ou atualizar cliente
        let customer = await getCustomerByPhone(input.phone);
        if (!customer) {
          throw new TRPCError({ code: 'BAD_REQUEST', message: 'Cadastre primeiro o perfil completo do cliente em Clientes: foto, e-mail, CPF e telefone são obrigatórios.' });
        } else {
          // NÍÆ’O sobrescrever referredBy se cliente já existe
          // Indicação só conta para clientes novos (primeiro cadastro)
          await updateCustomer(customer.id, {
            name: input.name,
            email: input.email,
            city: input.city,
            uf: input.uf,
            ...(customer.referredBy ? {} : {
              referredBy: input.referredBy,
              referredByPhone: input.referredByPhone,
            }),
          });
        }
        // 2. Criar código de acesso manual compartilhado
        const manualCode = `MANUAL-${input.phone.replace(/\D/g, '')}-${Date.now()}`;
        await db.execute(sql`
          INSERT INTO accessCodes (code, type, status, clientName, maxUses, currentUses, createdAt)
          VALUES (${manualCode}, 'vip', 'used', ${input.name}, 1, 1, NOW())
        `);
        const codeRows = await db.execute(sql`SELECT id FROM accessCodes WHERE code = ${manualCode} LIMIT 1`);
        const codeId = (codeRows[0] as unknown as Array<{ id: number }>)[0]?.id;
        if (!codeId) throw new Error('Erro ao criar código de acesso');

        // 3. Registrar telefone como consumed=1
        await db.execute(sql`
          INSERT INTO accessCodePhones (codeId, phone, consumed, accessedAt)
          VALUES (${codeId}, ${input.phone}, 1, NOW())
        `);
        const phoneRows = await db.execute(sql`SELECT id FROM accessCodePhones WHERE codeId = ${codeId} AND phone = ${input.phone} LIMIT 1`);
        const registrationId = (phoneRows[0] as unknown as Array<{ id: number }>)[0]?.id;
        if (!registrationId) throw new Error('Erro ao registrar telefone');

        // 4. Criar UMA ÍÅ¡NICA entrada no histórico com todos os produtos concatenados e 1 número de pedido
        let orderNum: number | undefined;
        try { orderNum = await generateOrderNumber(); } catch (e) { console.error('[OrderNumber] Erro:', e); }

        // Concatenar todos os produtos: "UBER CARRO (NOME/ALEATORIO) + 99 MOTO (NOME/ALEATORIO)"
        const combinedServiceName = input.items
          .map(item => item.serviceOption ? `${item.serviceName} (${item.serviceOption})` : item.serviceName)
          .join(' + ');
        const combinedServiceOption = input.items.length > 1
          ? `${input.items.length} produtos`
          : (input.items[0]?.serviceOption || undefined);
        const combinedAnswers = input.items
          .map(item => item.answers)
          .filter(Boolean)
          .join(' | ') || undefined;

        await addOrderStatus({
          registrationId,
          orderNumber: orderNum,
          customerPhone: input.phone,
          status: input.status,
          note: input.note,
          serviceName: combinedServiceName,
          serviceOption: combinedServiceOption,
          answers: combinedAnswers,
        });

        const createdOrders = input.items.map(item => ({
          serviceName: item.serviceName,
          serviceOption: item.serviceOption,
          orderNumber: orderNum,
        }));

        // 5. Enviar email de notificação (exceto clientes bloqueados)
        const customerForBlock5 = input.phone ? await getCustomerByPhone(input.phone) : null;
        const isCustomerBlocked5 = customerForBlock5 && (customerForBlock5 as any).blocked === 1;
        if (input.email && !isCustomerBlocked5) {
          const statusInfo = await getStatusInfoFromDb(input.status);
          const statusLabel = statusInfo.label;
          try {
            if (!hasMailChannel()) throw new Error('Mail channel not configured');
            const emailBranding = await getEmailBranding();
            const itemsHtml = input.items.map((item, i) =>
              `<tr><td style="padding:6px 8px;color:#ccc;font-size:13px;border-bottom:1px solid #ffffff10;">${i + 1}. ${item.serviceName}${item.serviceOption ? ` — ${item.serviceOption}` : ''}</td></tr>`
            ).join('');
            const noteHtml = input.note ? `<div style="background:#0d2b1a;border:1px solid #22c55e40;border-radius:8px;padding:16px;margin-bottom:20px;"><p style="color:#22c55e;font-size:12px;font-weight:bold;margin:0 0 8px;">📋 Observação:</p><p style="color:#ccc;font-size:14px;margin:0;white-space:pre-line;">${input.note}</p></div>` : '';
            const pinHtmlM = ''; // Senha de acompanhamento removida
            await sendMailDirect({
              from: '"H2 COLOMBIANO" <h2@h2colombiano.com>',
              to: input.email,
              subject: `${statusLabel} — ${emailBranding.siteTitle}`,
              html: emailStatusCliente({
                ...emailBranding,
                deliveryNotification: ['entregue', 'pedido_entregue'].includes(input.status),
                customerName: input.name || undefined,
                statusLabel,
                orderNumber: ['entregue', 'pedido_entregue'].includes(input.status) ? orderNum : undefined,
                service: undefined,
                description: undefined,
                note: input.note || undefined,
              }),
            });
          } catch (err) {
            console.error('Erro ao enviar email de observação:', err);
          }
        }
        return { success: true };
      }),

    // Admin: remover múltiplos pedidos em massa (soft delete)
    deleteOrdersBulk: adminProcedure
      .input(z.object({
        orders: z.array(z.object({ registrationId: z.number(), customerPhone: z.string(), subOrderIndex: z.number().optional() }))
      }))
      .mutation(async ({ input }) => {
        const db = await (await import('./db')).getDb();
        if (!db) return { success: false, deleted: 0 };
        let deleted = 0;
        for (const order of input.orders) {
          const targetIdx = order.subOrderIndex ?? 0;
          // Soft delete: inserir na tabela hiddenSubOrders
          await db.execute(sql`
            INSERT INTO hiddenSubOrders (registrationId, subOrderIndex)
            SELECT ${order.registrationId}, ${targetIdx}
            WHERE NOT EXISTS (
              SELECT 1 FROM hiddenSubOrders
              WHERE registrationId = ${order.registrationId} AND subOrderIndex = ${targetIdx}
            )
          `);
          deleted++;
        }
        return { success: true, deleted };
      }),

    // PIN legado desativado. Endpoints mantidos apenas para compatibilidade
    // com clientes antigos, sem ler ou alterar o histórico de pinBlocks.
    checkPinAttempt: publicProcedure
      .input(z.object({ phone: z.string(), correct: z.boolean() }))
      .mutation(async () => ({ blocked: false, attempts: 0, legacyDisabled: true })),

    unlockPin: adminProcedure
      .input(z.object({ phone: z.string() }))
      .mutation(async () => ({ success: false, legacyDisabled: true })),

    getPinBlockStatus: adminProcedure
      .input(z.object({ phone: z.string() }))
      .query(async () => ({ blocked: false, attempts: 0, legacyDisabled: true })),

    // Admin: busca de emergência — busca em TODAS as pastas (ativas, arquivo, rgcnh, pastas personalizadas)
    emergencySearch: adminProcedure
      .input(z.object({ term: z.string().min(1) }))
      .query(async ({ input }) => {
        const db = await (await import('./db')).getDb();
        if (!db) return [];
        const term = input.term.trim();
        // Normaliza o termo: remove tudo que não é dígito para busca por telefone
        const termDigits = term.replace(/\D/g, '');
        // Escapa aspas simples para SQL seguro
        const esc = (s: string) => s.replace(/'/g, "''");
        // Para busca por nome: usa o termo original com LIKE
        const likeTermSql = `'%${esc(term)}%'`;
        // Para busca por dígitos: usa apenas os dígitos (aceita qualquer formato de telefone)
        const likeDigitsSql = termDigits.length >= 4 ? `'%${esc(termDigits)}%'` : null;
        // Sufixo de 8 dígitos (sem DDD) para busca parcial
        const suffix8Sql = termDigits.length >= 8 ? `'%${esc(termDigits.slice(-8))}%'` : null;
        // Termo limpo para comparação de número de pedido/cadastro
        const termCleanSql = `'%${esc(termDigits || term)}%'`;

        // Buscar em TODOS os pedidos (archived=0 e archived=1, rgCnhApproved=0 e =1)
        // Inclui pedidos em pastas personalizadas (folderName), pastas fixas (arquivo, rgcnh) e ativos
        const wherePhoneClauses = [
          `acp.phone LIKE ${likeTermSql}`,
          ...(likeDigitsSql ? [`REGEXP_REPLACE(acp.phone, '[^0-9]', '') LIKE ${likeDigitsSql}`] : []),
          ...(suffix8Sql ? [`RIGHT(REGEXP_REPLACE(acp.phone, '[^0-9]', ''), 8) LIKE ${suffix8Sql}`] : []),
        ];
        const whereNameClauses = [
          `c.name LIKE ${likeTermSql}`,
        ];
        const whereOrderClauses = [
          `CAST(c.customerNumber AS CHAR) LIKE ${termCleanSql}`,
          `CAST(osh_last.orderNumber AS CHAR) LIKE ${termCleanSql}`,
          `CAST(osh_first.orderNumber AS CHAR) LIKE ${termCleanSql}`,
        ];
        const allWhereClauses = [...wherePhoneClauses, ...whereNameClauses, ...whereOrderClauses].join(' OR ');

        const querySql = `
          SELECT
            acp.id AS registrationId,
            acp.phone AS customerPhone,
            acp.archived,
            acp.rgCnhApproved,
            UNIX_TIMESTAMP(acp.accessedAt) * 1000 AS accessedAt,
            COALESCE(NULLIF(osh_last.serviceName,'NULL'), NULLIF(osh_first.serviceName,'NULL')) AS serviceName,
            COALESCE(NULLIF(osh_last.serviceOption,'NULL'), NULLIF(osh_first.serviceOption,'NULL')) AS serviceOption,
            COALESCE(NULLIF(osh_last.orderNumber,0), osh_first.orderNumber) AS orderNumber,
            osh_last.status AS latestStatus,
            UNIX_TIMESTAMP(osh_last.createdAt) * 1000 AS latestStatusAt,
            COALESCE(NULLIF(c.name,''), acp.phone) AS customerName,
            c.customerNumber,
            c.city,
            c.uf,
            c.email,
            c.profilePhotoUrl,
            cf.id AS folderId,
            cf.name AS folderName,
            cf.icon AS folderIcon,
            cfo.subOrderIndex AS folderSubOrderIndex
          FROM accessCodePhones acp
          LEFT JOIN accessCodes ac ON ac.id = acp.codeId
          LEFT JOIN (
            SELECT registrationId, MAX(id) AS maxId FROM orderStatusHistory GROUP BY registrationId
          ) latest ON latest.registrationId = acp.id
          LEFT JOIN orderStatusHistory osh_last ON osh_last.id = latest.maxId
          LEFT JOIN (
            SELECT registrationId, MIN(id) AS minId FROM orderStatusHistory GROUP BY registrationId
          ) first_rec ON first_rec.registrationId = acp.id
          LEFT JOIN orderStatusHistory osh_first ON osh_first.id = first_rec.minId
          LEFT JOIN customers c ON REGEXP_REPLACE(c.phone, '[^0-9]', '') = REGEXP_REPLACE(acp.phone, '[^0-9]', '')
          LEFT JOIN customFolderOrders cfo ON cfo.registrationId = acp.id
          LEFT JOIN customFolders cf ON cf.id = cfo.folderId
          WHERE (ac.type IS NULL OR ac.type != 'raffle')
            AND (${allWhereClauses})
            -- Ocultar cadastros vazios (sem status e sem pasta) quando o mesmo telefone
            -- já possui outro cadastro com dados/histórico. Evita cards duplicados "Sem status".
            AND NOT (
              latest.maxId IS NULL
              AND cfo.id IS NULL
              AND EXISTS (
                SELECT 1 FROM accessCodePhones acp_d
                WHERE acp_d.id <> acp.id
                  AND REGEXP_REPLACE(acp_d.phone, '[^0-9]', '') = REGEXP_REPLACE(acp.phone, '[^0-9]', '')
                  AND (
                    EXISTS (SELECT 1 FROM orderStatusHistory osh_d WHERE osh_d.registrationId = acp_d.id)
                    OR EXISTS (SELECT 1 FROM customFolderOrders cfo_d WHERE cfo_d.registrationId = acp_d.id)
                  )
              )
            )
          ORDER BY acp.accessedAt DESC
          LIMIT 100
        `;
        const result = await db.execute(sql.raw(querySql));
        const rows = ((result as any)[0] || []) as any[];

        return rows.map((r: any) => {
          // Determinar pasta
          let folderLabel: string;
          let folderType: 'active' | 'archived' | 'rgcnh' | 'custom';
          if (r.folderName) {
            folderLabel = r.folderIcon ? `${r.folderIcon} ${r.folderName}` : r.folderName;
            folderType = 'custom';
          } else if (Number(r.archived) === 1) {
            folderLabel = 'Í°Å¸"Â Arquivo';
            folderType = 'archived';
          } else if (Number(r.rgCnhApproved) === 1) {
            folderLabel = 'Í°Å¸ª· RG/CNH Aprovado';
            folderType = 'rgcnh';
          } else {
            folderLabel = '📋 Pedidos Ativos';
            folderType = 'active';
          }
          return {
            registrationId: Number(r.registrationId),
            customerPhone: String(r.customerPhone || ''),
            customerName: String(r.customerName || r.customerPhone || ''),
            customerNumber: r.customerNumber != null ? Number(r.customerNumber) : null,
            city: r.city && r.city !== 'NULL' ? String(r.city) : null,
            uf: r.uf && r.uf !== 'NULL' ? String(r.uf) : null,
            email: r.email && r.email !== 'NULL' ? String(r.email) : null,
            profilePhotoUrl: r.profilePhotoUrl && r.profilePhotoUrl !== 'NULL' ? String(r.profilePhotoUrl) : null,
            serviceName: r.serviceName && r.serviceName !== 'NULL' ? String(r.serviceName) : null,
            serviceOption: r.serviceOption && r.serviceOption !== 'NULL' ? String(r.serviceOption) : null,
            orderNumber: r.orderNumber != null ? Number(r.orderNumber) : null,
            latestStatus: r.latestStatus && r.latestStatus !== 'NULL' ? String(r.latestStatus) : null,
            latestStatusAt: r.latestStatusAt ? Number(r.latestStatusAt) : null,
            accessedAt: r.accessedAt ? Number(r.accessedAt) : null,
            folderLabel,
            folderType,
            folderId: r.folderId != null ? Number(r.folderId) : null,
            subOrderIndex: r.folderSubOrderIndex != null ? Number(r.folderSubOrderIndex) : 0,
            archived: Number(r.archived) === 1,
            rgCnhApproved: Number(r.rgCnhApproved) === 1,
          };
        });
      }),
  }),

  // Configurações globais do app
  appSettings: router({
    // Público: ler modo de captura de foto
    getPhotoMode: publicProcedure.query(async () => {
      const db = await (await import('./db')).getDb();
      if (!db) return { mode: 'both' as const };
      const rows = await db.execute(sql`SELECT value FROM appSettings WHERE \`key\` = 'photoMode' LIMIT 1`);
      const row = (rows[0] as unknown as Array<{ value: string }>)[0];
      const mode = row?.value ?? 'both';
      return { mode: mode as 'camera' | 'gallery' | 'both' | 'disabled' };
    }),

    // Público: verificar se o modo manual de senha está ativo
    getManualMode: publicProcedure.query(async () => {
      const db = await (await import('./db')).getDb();
      if (!db) return { isManual: true }; // default seguro: modo manual
      const rows = await db.execute(sql`SELECT value FROM appSettings WHERE \`key\` = 'senha_cadastro_ativa' LIMIT 1`);
      const row = (rows[0] as unknown as Array<{ value: string }>)[0];
      const val = row?.value ?? 'true';
      return { isManual: val === 'true' };
    }),

    // Admin: salvar modo de captura de foto
    setPhotoMode: adminProcedure
      .input(z.object({ mode: z.enum(['camera', 'gallery', 'both', 'disabled']) }))
      .mutation(async ({ input }) => {
        const db = await (await import('./db')).getDb();
        if (!db) return { success: false };
        await db.execute(sql`
          INSERT INTO appSettings (\`key\`, value) VALUES ('photoMode', ${input.mode})
          ON DUPLICATE KEY UPDATE value = ${input.mode}
        `);
        return { success: true };
      }),
  }),
  statusVisibility: router({
    list: adminProcedure.input(z.object({flowId:z.number().int().positive()})).query(({input})=>listStatusVisibilityRules(input.flowId)),
    save: adminProcedure.input(z.object({
      flowId:z.number().int().positive(),currentStatusKey:z.string().min(1).max(64),
      mode:z.enum(["normal","hide_selected","current_only"]),hiddenStatusKeys:z.array(z.string().min(1).max(64)).max(64),
      showNextStep:z.boolean(),showProgress:z.boolean(),
    })).mutation(({input})=>saveStatusVisibilityRule(input)),
    forOrder: publicProcedure.input(z.object({
      registrationId:z.number().int().positive(),orderNumber:z.number().int().positive().nullable(),
      currentStatusKey:z.string().min(1).max(64),
    })).query(({input})=>getOrderStatusVisibilityForClient(input.registrationId,input.orderNumber,input.currentStatusKey)),
  }),
  // Status de pedido editáveis pelo admin
  statusTypes: router({
    // Público: listar todos os status (ativos e inativos para o admin)
    list: publicProcedure.query(async () => {
      const { listOrderStatusTypes } = await import('./db');
      return await listOrderStatusTypes();
    }),

    // Sequência global exibida em /acompanhar. Enquanto não for ativada,
    // pedidos antigos continuam usando a configuração individual legada.
    getProgressSequence: publicProcedure.query(async () => {
      const statuses = await listOrderStatusTypes();
      const enabled = (await getSetting("order_progress_global_enabled")) === "1";
      const keys = enabled ? getConfiguredGlobalProgressKeys(statuses) : [];
      const alternativeRules = enabled ? await getGlobalOrderProgressAlternativeRules() : [];
      return { enabled, keys, alternativeRules };
    }),

    // Salva a sequência inteira como uma única operação. Não altera sortOrder,
    // latestStatus, scheduleStatus, Arquivo, RG/CNH, grupos ou filtros operacionais.
    setProgressSequence: adminProcedure
      .input(z.object({
        statusKeys: z.array(z.string().min(1).max(64)).min(1).max(64),
        alternativeRules: z.array(z.object({
          primaryKey: z.string().min(1).max(64),
          alternativeKey: z.string().min(1).max(64),
        })).max(64).optional(),
      }))
      .mutation(async ({ input }) => {
        const statuses = await listOrderStatusTypes();
        const statusKeys = sanitizeGlobalProgressKeys(statuses, input.statusKeys);
        if (statusKeys.length === 0) {
          throw new TRPCError({ code: "BAD_REQUEST", message: "Selecione pelo menos um status ativo para o progresso do cliente." });
        }
        await setGlobalOrderProgressSequence(statusKeys);
        await setGlobalOrderProgressAlternativeRules(statusKeys, input.alternativeRules ?? []);
        await upsertSetting("order_progress_global_enabled", "1");
        return { success: true, keys: statusKeys, alternativeRules: input.alternativeRules ?? [] };
      }),
    scopeReport: adminProcedure.query(async () => {
      const { getDb, ensureOrderStatusFlowTables } = await import('./db');
      const { readStatusScopeReport } = await import('./orderStatusScope');
      await ensureOrderStatusFlowTables();
      const db = await getDb();
      if (!db) throw new TRPCError({ code: 'INTERNAL_SERVER_ERROR', message: 'Banco indisponivel.' });
      return readStatusScopeReport(db);
    }),
    // Admin: criar novo status
    create: adminProcedure
      .input(z.object({
        key: z.string().min(1).max(64).regex(/^[a-z0-9_]+$/, "Apenas letras minúsculas, números e _"),
        label: z.string().min(1).max(128),
        color: z.string().default("text-gray-400"),
        bgColor: z.string().default("bg-gray-500/20 border-gray-500/40"),
        icon: z.string().default("Clock"),
        description: z.string().optional(),
        sortOrder: z.number().int().default(0),
        isActive: z.number().int().min(0).max(1).default(1),
        isGlobal: z.number().int().min(0).max(1).default(1),
        flowId: z.number().int().positive().optional(),
        pulseColor: z.string().max(32).optional(),
      }))
      .mutation(async ({ input }) => {
        const { createOrderStatusType } = await import('./db');
        return await createOrderStatusType(input);
      }),
    // Admin: atualizar status existente
    update: adminProcedure
      .input(z.object({
        id: z.number().int(),
        label: z.string().min(1).max(128).optional(),
        color: z.string().optional(),
        bgColor: z.string().optional(),
        icon: z.string().optional(),
        imageUrl: z.string().url().nullable().optional(),
        description: z.string().nullable().optional(),
        sortOrder: z.number().int().optional(),
        isActive: z.number().int().min(0).max(1).optional(),
        isGlobal: z.number().int().min(0).max(1).optional(),
        pulseColor: z.string().max(32).nullable().optional(),
        showInProgress: z.number().int().min(0).max(1).optional(),
        progressOrder: z.number().int().optional(),
      }))
      .mutation(async ({ input }) => {
        const { updateOrderStatusType } = await import('./db');
        const { id, ...data } = input;
        await updateOrderStatusType(id, data);
        return { success: true };
      }),

    // Admin: imagem personalizada do status. Se removida, o icone Lucide atual continua como fallback.
    uploadImage: adminProcedure
      .input(z.object({
        id: z.number().int().positive(),
        imageBase64: z.string().min(1),
        mimeType: z.enum(['image/jpeg', 'image/png', 'image/webp']),
      }))
      .mutation(async ({ input }) => {
        const buffer = Buffer.from(input.imageBase64, 'base64');
        if (!buffer.length || buffer.length > 5 * 1024 * 1024) {
          throw new TRPCError({ code: 'BAD_REQUEST', message: 'Imagem vazia ou acima de 5 MB.' });
        }
        const ext = input.mimeType === 'image/jpeg' ? 'jpg' : input.mimeType === 'image/webp' ? 'webp' : 'png';
        const fileKey = `status-images/status-${input.id}-${Date.now()}-${Math.random().toString(36).slice(2, 9)}.${ext}`;
        const { url } = await storagePut(fileKey, buffer, input.mimeType);
        // Apenas envia ao R2. O vínculo com o status só é salvo quando o ADM clicar em Salvar.
        return { success: true, url };
      }),

    // Admin: excluir status (apenas não-sistema)
    delete: adminProcedure
      .input(z.object({ id: z.number().int() }))
      .mutation(async ({ input }) => {
        const { deleteOrderStatusType } = await import('./db');
        await deleteOrderStatusType(input.id);
        return { success: true };
      }),
  }),

  // Sequências de status por produto
  statusFlows: router({
    list: adminProcedure.query(async () => {
      const { listOrderStatusFlowsDetailed } = await import('./db');
      return await listOrderStatusFlowsDetailed();
    }),
    create: adminProcedure
      .input(z.object({
        name: z.string().min(1).max(128),
        description: z.string().nullable().optional(),
        statusKeys: z.array(z.string().min(1).max(64)).max(64),
        productIds: z.array(z.number().int().positive()).max(300),
        alternativeRules: z.array(z.object({
          primaryKey: z.string().min(1).max(64),
          alternativeKey: z.string().min(1).max(64),
        })).max(64).optional(),
      }))
      .mutation(async ({ input }) => {
        const { createOrderStatusFlowConfig } = await import('./db');
        return await createOrderStatusFlowConfig(input);
      }),
    update: adminProcedure
      .input(z.object({
        id: z.number().int().positive(),
        name: z.string().min(1).max(128).optional(),
        description: z.string().nullable().optional(),
        statusKeys: z.array(z.string().min(1).max(64)).max(64).optional(),
        productIds: z.array(z.number().int().positive()).max(300).optional(),
        alternativeRules: z.array(z.object({
          primaryKey: z.string().min(1).max(64),
          alternativeKey: z.string().min(1).max(64),
        })).max(64).optional(),
        isActive: z.number().int().min(0).max(1).optional(),
      }))
      .mutation(async ({ input }) => {
        const { updateOrderStatusFlowConfig } = await import('./db');
        await updateOrderStatusFlowConfig(input);
        return { success: true };
      }),
    orderMap: adminProcedure.query(async () => {
      const { getOrderStatusFlowMap } = await import('./db');
      return await getOrderStatusFlowMap();
    }),
    forOrder: publicProcedure
      .input(z.object({
        registrationId: z.number().int().positive(),
        orderNumber: z.number().int().positive().optional(),
      }))
      .query(async ({ input }) => {
        const { getOrderStatusFlowForOrder } = await import('./db');
        return await getOrderStatusFlowForOrder(input.registrationId, input.orderNumber ?? null);
      }),
  }),

  // === BANNERS INFORMATIVOS ===
  banners: router({
    listActive: publicProcedure
      .input(z.object({ page: z.string().optional() }))
      .query(async ({ input }) => {
        const { listInfoBanners } = await import('./db');
        const all = await listInfoBanners(true);
        if (!input.page) return all;
        return all.filter(b => {
          const pages = b.targetPages ? b.targetPages.split(',').map(p => p.trim()) : ['gastos'];
          return pages.includes(input.page!) || pages.includes('todas');
        });
      }),
    list: adminProcedure.query(async () => {
      const { listInfoBanners } = await import('./db');
      return await listInfoBanners(false);
    }),
    create: adminProcedure
      .input(z.object({
        title: z.string().min(1).max(256),
        content: z.string().min(1),
        bgColor: z.string().default('#1e3a5f'),
        textColor: z.string().default('#ffffff'),
        sortOrder: z.number().int().default(0),
        isActive: z.number().int().min(0).max(1).default(1),
        targetPages: z.string().default('gastos'),
      }))
      .mutation(async ({ input }) => {
        const { createInfoBanner } = await import('./db');
        return await createInfoBanner(input);
      }),
    update: adminProcedure
      .input(z.object({
        id: z.number().int(),
        title: z.string().min(1).max(256).optional(),
        content: z.string().optional(),
        bgColor: z.string().optional(),
        textColor: z.string().optional(),
        sortOrder: z.number().int().optional(),
        isActive: z.number().int().min(0).max(1).optional(),
        targetPages: z.string().optional(),
      }))
      .mutation(async ({ input }) => {
        const { updateInfoBanner } = await import('./db');
        const { id, ...data } = input;
        await updateInfoBanner(id, data);
        return { success: true };
      }),
    delete: adminProcedure
      .input(z.object({ id: z.number().int() }))
      .mutation(async ({ input }) => {
        const { deleteInfoBanner } = await import('./db');
        await deleteInfoBanner(input.id);
        return { success: true };
      }),
  }),

  // â"â‚¬â"â‚¬ Anotações Internas do Admin por Pedido â"â‚¬â"â‚¬â"â‚¬â"â‚¬â"â‚¬â"â‚¬â"â‚¬â"â‚¬â"â‚¬â"â‚¬â"â‚¬â"â‚¬â"â‚¬â"â‚¬â"â‚¬â"â‚¬â"â‚¬â"â‚¬â"â‚¬â"â‚¬â"â‚¬â"â‚¬â"â‚¬â"â‚¬â"â‚¬â"â‚¬â"â‚¬â"â‚¬â"â‚¬â"â‚¬â"â‚¬â"â‚¬â"â‚¬
  orderNotes: router({
    // Buscar anotação do pedido (legado — retorna primeiro bloco)
    get: adminProcedure
      .input(z.object({ registrationId: z.number().int() }))
      .query(async ({ input }) => {
        const { getOrderNotes } = await import('./db');
        const notes = await getOrderNotes(input.registrationId);
        return notes[0] ?? null;
      }),

    // Buscar TODOS os blocos de anotação do pedido
    getAll: adminProcedure
      .input(z.object({ registrationId: z.number().int() }))
      .query(async ({ input }) => {
        const { getOrderNotes } = await import('./db');
        return await getOrderNotes(input.registrationId);
      }),

    // Criar novo bloco de anotação
    createBlock: adminProcedure
      .input(z.object({
        registrationId: z.number().int(),
        blockName: z.string().min(1).max(100),
        content: z.string().optional().default(''),
      }))
      .mutation(async ({ input }) => {
        const { createOrderNoteBlock } = await import('./db');
        return await createOrderNoteBlock(input.registrationId, input.blockName, input.content);
      }),

    // Salvar conteúdo de um bloco específico
    saveBlock: adminProcedure
      .input(z.object({ id: z.number().int(), content: z.string() }))
      .mutation(async ({ input }) => {
        const { saveOrderNoteBlock } = await import('./db');
        await saveOrderNoteBlock(input.id, input.content);
        return { success: true };
      }),

    // Renomear bloco
    renameBlock: adminProcedure
      .input(z.object({ id: z.number().int(), blockName: z.string().min(1).max(100) }))
      .mutation(async ({ input }) => {
        const { renameOrderNoteBlock } = await import('./db');
        await renameOrderNoteBlock(input.id, input.blockName);
        return { success: true };
      }),

    // Deletar bloco específico
    deleteBlock: adminProcedure
      .input(z.object({ id: z.number().int() }))
      .mutation(async ({ input }) => {
        const { deleteOrderNoteBlock } = await import('./db');
        await deleteOrderNoteBlock(input.id);
        return { success: true };
      }),

    // Salvar (criar ou atualizar) anotação do pedido (legado)
    save: adminProcedure
      .input(z.object({ registrationId: z.number().int(), content: z.string() }))
      .mutation(async ({ input }) => {
        const { saveOrderNote } = await import('./db');
        return await saveOrderNote(input.registrationId, input.content);
      }),

    // Excluir anotação do pedido (legado)
    delete: adminProcedure
      .input(z.object({ registrationId: z.number().int() }))
      .mutation(async ({ input }) => {
        const { deleteOrderNote } = await import('./db');
        await deleteOrderNote(input.registrationId);
        return { success: true };
      }),
  }),

  // â"â‚¬â"â‚¬ Dados de Login Liberado por Pedido â"â‚¬â"â‚¬â"â‚¬â"â‚¬â"â‚¬â"â‚¬â"â‚¬â"â‚¬â"â‚¬â"â‚¬â"â‚¬â"â‚¬â"â‚¬â"â‚¬â"â‚¬â"â‚¬â"â‚¬â"â‚¬â"â‚¬â"â‚¬â"â‚¬â"â‚¬â"â‚¬â"â‚¬â"â‚¬â"â‚¬â"â‚¬â"â‚¬â"â‚¬â"â‚¬â"â‚¬â"â‚¬â"â‚¬â"â‚¬â"â‚¬â"â‚¬â"â‚¬
  loginData: router({
    reserveList: adminProcedure.input(z.object({
      state:z.enum([...reserveStates,"all","candidates"]).default("available"),
      search:z.string().max(120).default(""),beforeId:z.number().int().positive().optional(),
    })).query(async({input})=>{
      const db=await (await import("./db")).getDb();
      if(!db)throw new TRPCError({code:"INTERNAL_SERVER_ERROR",message:"Banco indisponível."});
      return listOrderReserves(db,input);
    }),
    reserveChange: adminProcedure.input(reserveChangeSchema).mutation(async({ctx,input})=>{
      const db=await (await import("./db")).getDb();
      if(!db)throw new TRPCError({code:"INTERNAL_SERVER_ERROR",message:"Banco indisponível."});
      const token=parseCookieHeader(ctx.req.headers.cookie||"").admin_token,secret=getAdminJwtSecret();
      if(!token||!secret)throw new TRPCError({code:"FORBIDDEN"});
      const actor=jwt.verify(token,secret) as {sub?:string;role?:string};
      if(actor.role!=="admin")throw new TRPCError({code:"FORBIDDEN"});
      return changeOrderReserve(db,input,String(actor.sub||"admin"));
    }),
    reserveHistory: adminProcedure.input(z.object({registrationId:z.number().int().positive(),id:z.number().int().positive()})).query(async({input})=>{
      const db=await (await import("./db")).getDb();
      if(!db)throw new TRPCError({code:"INTERNAL_SERVER_ERROR",message:"Banco indisponível."});
      return readOrderReserveHistory(db,input.registrationId,input.id);
    }),
    reserveNotice: adminProcedure.input(z.object({registrationId:z.number().int().positive(),id:z.number().int().positive(),expectedRevision:z.number().int().positive()})).query(async({input})=>{
      const db=await (await import("./db")).getDb();
      if(!db)throw new TRPCError({code:"INTERNAL_SERVER_ERROR",message:"Banco indisponível."});
      return getOrderReserveNotice(db,input);
    }),
    reserveSummary: publicProcedure.input(z.object({registrationId:z.number().int().positive(),orderNumber:z.number().int().positive(),customerPhone:z.string().max(32),cpToken:z.string().min(20).max(255)})).query(async({input})=>{
      const db=await (await import("./db")).getDb();
      if(!db)throw new TRPCError({code:"INTERNAL_SERVER_ERROR",message:"Banco indisponível."});
      return customerReserveSummary(db,input);
    }),
    // Preview selection before delivery. Only populated credentials count.
    getDeliverySelection: adminProcedure
      .input(z.object({ registrationId: z.number().int().positive() }))
      .query(async ({ input }) => {
        const { getDb } = await import('./db');
        const { orderLoginData, orderAdditionalLogins, orderLoginReleaseSettings } = await import('../drizzle/schema');
        const { eq, asc } = await import('drizzle-orm');
        const db = await getDb();
        if (!db) throw new TRPCError({ code: 'INTERNAL_SERVER_ERROR', message: 'Banco indisponível.' });
        const [primary, additional, settings] = await Promise.all([
          db.select({ loginPhone: orderLoginData.loginPhone, loginEmail: orderLoginData.loginEmail, loginPassword: orderLoginData.loginPassword })
            .from(orderLoginData).where(eq(orderLoginData.registrationId, input.registrationId)).limit(1),
          db.select({ id: orderAdditionalLogins.id, displayOrder: orderAdditionalLogins.displayOrder, label: orderAdditionalLogins.label,
            loginPhone: orderAdditionalLogins.loginPhone, loginEmail: orderAdditionalLogins.loginEmail,
            loginPassword: orderAdditionalLogins.loginPassword, releasedToClient: orderAdditionalLogins.releasedToClient })
            .from(orderAdditionalLogins).where(sql`${orderAdditionalLogins.registrationId}=${input.registrationId} AND ${orderAdditionalLogins.reserveState} IS NULL`)
            .orderBy(asc(orderAdditionalLogins.displayOrder)),
          db.select().from(orderLoginReleaseSettings).where(eq(orderLoginReleaseSettings.registrationId, input.registrationId)).limit(1),
        ]);
        const populated = (row: { loginPhone?: string | null; loginEmail?: string | null; loginPassword?: string | null }) =>
          Boolean(row.loginPhone?.trim() || row.loginEmail?.trim() || row.loginPassword?.trim());
        const items = [
          ...(primary[0] && populated(primary[0]) ? [{ key: 'primary', label: 'Login 1', selected: settings[0] ? settings[0].primaryLoginReleased === 1 : true }] : []),
          ...additional.filter(populated).map(item => ({
            key: String(item.id), label: item.label || `Login ${item.displayOrder}`, selected: item.releasedToClient === 1,
          })),
        ];
        return { items, requiresSelection: items.length > 1, confirmed: Boolean(settings[0]?.selectionConfirmedAt) };
      }),
    // Additional independent logins; the legacy Login 1 is never rewritten.
    listAdditional: adminProcedure
      .input(z.object({ registrationId: z.number().int().positive() }))
      .query(async ({ input }) => {
        const { getDb } = await import('./db');
        const { orderAdditionalLogins } = await import('../drizzle/schema');
        const { eq, asc } = await import('drizzle-orm');
        const db = await getDb();
        if (!db) throw new TRPCError({ code: 'INTERNAL_SERVER_ERROR', message: 'Banco indisponível.' });
        const rows = await db.select().from(orderAdditionalLogins)
          .where(eq(orderAdditionalLogins.registrationId, input.registrationId))
          .orderBy(asc(orderAdditionalLogins.displayOrder), asc(orderAdditionalLogins.id));
        return rows.map(({ authenticatorQrStorageKey, authenticatorQrMimeType, ...row }) => ({
          ...row, hasAuthenticatorQr: Boolean(authenticatorQrStorageKey),
        }));
      }),
    createAdditional: adminProcedure
      .input(z.object({ registrationId: z.number().int().positive() }))
      .mutation(async ({ input }) => {
        const { getDb } = await import('./db');
        const { orderAdditionalLogins, orderStatusHistory } = await import('../drizzle/schema');
        const { eq, desc } = await import('drizzle-orm');
        const db = await getDb();
        if (!db) throw new TRPCError({ code: 'INTERNAL_SERVER_ERROR', message: 'Banco indisponível.' });
        const history = await db.select({ customerPhone: orderStatusHistory.customerPhone })
          .from(orderStatusHistory).where(eq(orderStatusHistory.registrationId, input.registrationId))
          .orderBy(desc(orderStatusHistory.createdAt)).limit(1);
        if (!history[0]?.customerPhone) throw new TRPCError({ code: 'NOT_FOUND', message: 'Pedido não encontrado.' });
        const existing = await db.select({ id: orderAdditionalLogins.id, displayOrder: orderAdditionalLogins.displayOrder })
          .from(orderAdditionalLogins).where(eq(orderAdditionalLogins.registrationId, input.registrationId));
        const nextOrder = Math.max(1, ...existing.map(item => item.displayOrder)) + 1;
        await db.insert(orderAdditionalLogins).values({
          registrationId: input.registrationId, customerPhone: history[0].customerPhone,
          displayOrder: nextOrder, label: `Login ${nextOrder}`,
        });
        return { success: true };
      }),
    saveAdditional: adminProcedure
      .input(z.object({
        registrationId: z.number().int().positive(), id: z.number().int().positive(),
        label: z.string().max(80).optional(),
        loginPhone: z.string().max(64).optional(), loginEmail: z.string().max(320).optional(),
        loginPassword: z.string().max(256).optional(), authCode: z.string().max(512).optional(),
        emailLink: z.string().max(512).optional(), cnhCode: cnhCodeSchema.optional(),
        loginNotes: z.string().max(10000).optional(), loginGroupLink: z.string().max(1024).optional(),
        authenticatorQrData: z.string().max(4_250_000).optional(),
        authenticatorQrAction: z.enum(['keep', 'replace', 'delete']).default('keep'),
      }))
      .mutation(async ({ input }) => {
        const { getDb } = await import('./db');
        const { orderAdditionalLogins } = await import('../drizzle/schema');
        const { and, eq } = await import('drizzle-orm');
        const db = await getDb();
        if (!db) throw new TRPCError({ code: 'INTERNAL_SERVER_ERROR', message: 'Banco indisponível.' });
        const where = and(eq(orderAdditionalLogins.id, input.id), eq(orderAdditionalLogins.registrationId, input.registrationId));
        const existing = await db.select().from(orderAdditionalLogins).where(where).limit(1);
        if (!existing[0]) throw new TRPCError({ code: 'NOT_FOUND', message: 'Login não encontrado neste pedido.' });
        const action = input.authenticatorQrData ? 'replace' : input.authenticatorQrAction;
        if (action === 'replace' && !input.authenticatorQrData)
          throw new TRPCError({ code: 'BAD_REQUEST', message: 'Selecione um QR válido.' });
        let replacement: { storageKey: string; mimeType: string } | null = null;
        if (action === 'replace' && input.authenticatorQrData) {
          const { parseAuthenticatorQrBase64, storeAuthenticatorQr } = await import('./authenticatorQr');
          replacement = await storeAuthenticatorQr(parseAuthenticatorQrBase64(input.authenticatorQrData));
        }
        try {
          await db.update(orderAdditionalLogins).set({
            ...(input.label !== undefined ? { label: input.label } : {}),
            ...(input.loginPhone !== undefined ? { loginPhone: input.loginPhone } : {}),
            ...(input.loginEmail !== undefined ? { loginEmail: input.loginEmail } : {}),
            ...(input.loginPassword !== undefined ? { loginPassword: input.loginPassword } : {}),
            ...(input.authCode !== undefined ? { authCode: input.authCode.replace(/[\\s-]/g, '') } : {}),
            ...(input.emailLink !== undefined ? { emailLink: input.emailLink } : {}),
            ...(input.cnhCode !== undefined ? { cnhCode: input.cnhCode } : {}),
            ...(input.loginNotes !== undefined ? { loginNotes: input.loginNotes } : {}),
            ...(input.loginGroupLink !== undefined ? { loginGroupLink: input.loginGroupLink } : {}),
            ...(action === 'replace' ? {
              authenticatorQrStorageKey: replacement!.storageKey,
              authenticatorQrMimeType: replacement!.mimeType,
              authenticatorQrUpdatedAt: new Date(),
            } : action === 'delete' ? {
              authenticatorQrStorageKey: null, authenticatorQrMimeType: null, authenticatorQrUpdatedAt: null,
            } : {}),
          }).where(where);
        } catch (error) {
          if (replacement) {
            const { deleteAuthenticatorQr } = await import('./authenticatorQr');
            await deleteAuthenticatorQr(replacement.storageKey).catch(() => {});
          }
          throw error;
        }
        if ((action === 'replace' || action === 'delete') && existing[0].authenticatorQrStorageKey) {
          const { deleteAuthenticatorQr } = await import('./authenticatorQr');
          await deleteAuthenticatorQr(existing[0].authenticatorQrStorageKey).catch(() => {});
        }
        return { success: true };
      }),
    deleteAdditional: adminProcedure
      .input(z.object({ registrationId: z.number().int().positive(), id: z.number().int().positive() }))
      .mutation(async ({ input }) => {
        const { getDb } = await import('./db');
        const { orderAdditionalLogins } = await import('../drizzle/schema');
        const { and, eq } = await import('drizzle-orm');
        const db = await getDb();
        if (!db) throw new TRPCError({ code: 'INTERNAL_SERVER_ERROR', message: 'Banco indisponível.' });
        const where = and(eq(orderAdditionalLogins.registrationId, input.registrationId), eq(orderAdditionalLogins.id, input.id));
        const rows = await db.select({ storageKey: orderAdditionalLogins.authenticatorQrStorageKey })
          .from(orderAdditionalLogins).where(where).limit(1);
        if (!rows[0]) throw new TRPCError({ code: 'NOT_FOUND', message: 'Login adicional não encontrado.' });
        const result=await db.delete(orderAdditionalLogins).where(and(where,sql`${orderAdditionalLogins.reserveState} IS NULL`));
        if(result[0].affectedRows!==1)throw new TRPCError({code:"CONFLICT",message:"Reserva classificada: arquive na Central de Garantias para preservar o histórico."});
        if (rows[0].storageKey) {
          const { deleteAuthenticatorQr } = await import('./authenticatorQr');
          await deleteAuthenticatorQr(rows[0].storageKey).catch(() => {});
        }
        return { success: true };
      }),
    getAdditionalAuthenticatorCodeForAdmin: adminProcedure
      .input(z.object({ registrationId: z.number().int().positive(), id: z.number().int().positive() }))
      .query(async ({ input }) => {
        const { getDb } = await import('./db');
        const { orderAdditionalLogins } = await import('../drizzle/schema');
        const { and, eq } = await import('drizzle-orm');
        const db = await getDb();
        if (!db) throw new TRPCError({ code: 'INTERNAL_SERVER_ERROR', message: 'Banco indisponível.' });
        const rows = await db.select({ secret: orderAdditionalLogins.authCode })
          .from(orderAdditionalLogins).where(and(
            eq(orderAdditionalLogins.registrationId, input.registrationId), eq(orderAdditionalLogins.id, input.id),
          )).limit(1);
        if (!rows[0]?.secret) return null;
        const { generateTotp } = await import('./adminAuthenticatorVault');
        try { return generateTotp(rows[0].secret); } catch { return null; }
      }),
    getAdditionalQrForAdmin: adminProcedure
      .input(z.object({ registrationId: z.number().int().positive(), id: z.number().int().positive() }))
      .query(async ({ input }) => {
        const { getDb } = await import('./db');
        const { orderAdditionalLogins } = await import('../drizzle/schema');
        const { and, eq } = await import('drizzle-orm');
        const db = await getDb();
        if (!db) throw new TRPCError({ code: 'INTERNAL_SERVER_ERROR', message: 'Banco indisponível.' });
        const rows = await db.select({
          storageKey: orderAdditionalLogins.authenticatorQrStorageKey,
          mimeType: orderAdditionalLogins.authenticatorQrMimeType,
        }).from(orderAdditionalLogins).where(and(
          eq(orderAdditionalLogins.registrationId, input.registrationId), eq(orderAdditionalLogins.id, input.id),
        )).limit(1);
        if (!rows[0]?.storageKey || !rows[0]?.mimeType) return null;
        const { readAuthenticatorQr } = await import('./authenticatorQr');
        const image = await readAuthenticatorQr(rows[0].storageKey, rows[0].mimeType);
        return { mimeType: image.mimeType, data: image.buffer.toString('base64') };
      }),

    getGlobalGroup: adminProcedure.query(async () => {
      const db = await (await import('./db')).getDb();
      if (!db) throw new TRPCError({ code: 'INTERNAL_SERVER_ERROR', message: 'Banco indisponível.' });
      const defaults = await readOrderLoginDefaults(db);
      return { configured: defaults !== null, groupLink: defaults?.groupLink ?? null, revision: defaults?.revision ?? 0 };
    }),
    resolveOrderCustomerNumber: adminProcedure
      .input(z.object({ registrationId: z.number().int().positive() }))
      .query(async ({ input }) => {
        const { resolveOrderMainCustomerIdentity } = await import('./h2OrderEmailGenerator');
        const identity = await resolveOrderMainCustomerIdentity(input.registrationId);
        return {
          customerNumber: identity.customerNumber,
          customerName: identity.customerName,
          orderNumber: identity.orderNumber,
        };
      }),

    generateOrderH2Email: adminProcedure
      .input(z.object({ registrationId: z.number().int().positive() }))
      .mutation(async ({ input }) => {
        const { generateOrderH2Email } = await import('./h2OrderEmailGenerator');
        return await generateOrderH2Email(input.registrationId);
      }),

    setGlobalGroup: adminProcedure.input(globalOrderGroupSchema).mutation(async ({ input }) => {
      const db = await (await import('./db')).getDb();
      if (!db) throw new TRPCError({ code: 'INTERNAL_SERVER_ERROR', message: 'Banco indisponível.' });
      return saveOrderGroupDefault(db, input);
    }),
    // Admin busca dados de login de um pedido
    get: adminProcedure
      .input(z.object({ registrationId: z.number().int() }))
      .query(async ({ input }) => {
        const { getDb } = await import('./db');
        const { orderLoginData } = await import('../drizzle/schema');
        const { eq } = await import('drizzle-orm');
        const db = await getDb();
        if (!db) return null;
        const rows = await db.select().from(orderLoginData).where(eq(orderLoginData.registrationId, input.registrationId)).limit(1);
        const row = rows[0];
        if (!row) return null;
        const { authenticatorQrStorageKey, authenticatorQrMimeType, authenticatorQrUpdatedAt, ...safeRow } = row;
        return { ...safeRow, hasAuthenticatorQr: Boolean(authenticatorQrStorageKey), authenticatorQrUpdatedAt: authenticatorQrUpdatedAt ?? null };
      }),
    // Safe partial update: never erase authenticator, QR, CNH, notes or global group.
    saveCredentials: adminProcedure
      .input(z.object({
        registrationId: z.number().int().positive(),
        loginPhone: z.string().max(64).optional(),
        loginEmail: z.string().max(320).optional(),
        loginPassword: z.string().max(256).optional(),
      }).refine(value => value.loginPhone !== undefined || value.loginEmail !== undefined || value.loginPassword !== undefined))
      .mutation(async ({ input }) => {
        const { getDb } = await import('./db');
        const { orderLoginData, orderStatusHistory } = await import('../drizzle/schema');
        const { eq, desc } = await import('drizzle-orm');
        const db = await getDb();
        if (!db) throw new TRPCError({ code: 'INTERNAL_SERVER_ERROR', message: 'Banco indisponível.' });
        const history = await db.select({customerPhone:orderStatusHistory.customerPhone})
          .from(orderStatusHistory).where(eq(orderStatusHistory.registrationId,input.registrationId))
          .orderBy(desc(orderStatusHistory.createdAt)).limit(1);
        const customerPhone=history[0]?.customerPhone;
        if (!customerPhone) throw new TRPCError({code:'NOT_FOUND',message:'Pedido não encontrado.'});
        const updates={
          ...(input.loginPhone !== undefined ? {loginPhone:input.loginPhone} : {}),
          ...(input.loginEmail !== undefined ? {loginEmail:input.loginEmail} : {}),
          ...(input.loginPassword !== undefined ? {loginPassword:input.loginPassword} : {}),
        };
        const existing=await db.select({id:orderLoginData.id}).from(orderLoginData)
          .where(eq(orderLoginData.registrationId,input.registrationId)).limit(1);
        if(existing.length){
          await db.update(orderLoginData).set(updates).where(eq(orderLoginData.registrationId,input.registrationId));
        }else{
          await db.insert(orderLoginData).values({registrationId:input.registrationId,customerPhone,...updates});
        }
        return {success:true};
      }),
    // Admin lê a imagem cifrada apenas para prévia, ampliação e edição.
    getAuthenticatorQrForAdmin: adminProcedure
      .input(z.object({ registrationId: z.number().int().positive() }))
      .query(async ({ input }) => {
        const { getDb } = await import('./db');
        const { orderLoginData } = await import('../drizzle/schema');
        const { eq } = await import('drizzle-orm');
        const db = await getDb();
        if (!db) throw new TRPCError({ code: 'INTERNAL_SERVER_ERROR', message: 'Banco indisponível.' });
        const rows = await db.select({ storageKey: orderLoginData.authenticatorQrStorageKey, mimeType: orderLoginData.authenticatorQrMimeType })
          .from(orderLoginData).where(eq(orderLoginData.registrationId, input.registrationId)).limit(1);
        const row = rows[0];
        if (!row?.storageKey || !row.mimeType) return null;
        const { readAuthenticatorQr } = await import('./authenticatorQr');
        try {
          const image = await readAuthenticatorQr(row.storageKey, row.mimeType);
          return { mimeType: image.mimeType, data: image.buffer.toString('base64') };
        } catch {
          throw new TRPCError({ code: 'INTERNAL_SERVER_ERROR', message: 'Não foi possível ler o QR protegido.' });
        }
      }),
    // Admin salva/atualiza dados de login e, opcionalmente, o QR privado do autenticador.
    save: adminProcedure
      .input(z.object({
        registrationId: z.number().int(),
        customerPhone: z.string(),
        loginPhone: z.string().optional(),
        loginEmail: z.string().optional(),
        loginPassword: z.string().optional(),
        authCode: z.string().optional(),
        emailLink: z.string().optional(),
        cnhCode: cnhCodeSchema.optional(),
        loginNotes: z.string().optional(),
        loginGroupLink: z.string().optional(),
        authenticatorQrData: z.string().max(4_250_000).optional(),
        authenticatorQrAction: z.enum(['keep', 'replace', 'delete']).optional(),
      }))
      .mutation(async ({ input }) => {
        const { getDb } = await import('./db');
        const { orderLoginData, orderStatusHistory } = await import('../drizzle/schema');
        const { eq } = await import('drizzle-orm');
        const db = await getDb();
        if (!db) throw new Error('Database unavailable');
        const cleanAuthCode = input.authCode ? input.authCode.replace(/[-\s]/g, '') : null;
        const historyRow = await db.select({ customerPhone: orderStatusHistory.customerPhone })
          .from(orderStatusHistory)
          .where(eq(orderStatusHistory.registrationId, input.registrationId))
          .limit(1);
        const canonicalPhone = historyRow.length > 0 ? historyRow[0].customerPhone : input.customerPhone;
        const existingRows = await db.select({ id: orderLoginData.id, authenticatorQrStorageKey: orderLoginData.authenticatorQrStorageKey })
          .from(orderLoginData)
          .where(eq(orderLoginData.registrationId, input.registrationId))
          .limit(1);
        const existing = existingRows[0];
        const action = input.authenticatorQrData ? 'replace' : (input.authenticatorQrAction ?? 'keep');
        if (action === 'replace' && !input.authenticatorQrData) {
          throw new TRPCError({ code: 'BAD_REQUEST', message: 'Selecione uma imagem válida para o QR do autenticador.' });
        }

        let replacement: { storageKey: string; mimeType: string } | null = null;
        if (action === 'replace' && input.authenticatorQrData) {
          const { parseAuthenticatorQrBase64, storeAuthenticatorQr } = await import('./authenticatorQr');
          try {
            replacement = await storeAuthenticatorQr(parseAuthenticatorQrBase64(input.authenticatorQrData));
          } catch (error) {
            throw new TRPCError({ code: 'BAD_REQUEST', message: error instanceof Error ? error.message : 'Não foi possível validar o QR do autenticador.' });
          }
        }

        const qrFields = action === 'replace'
          ? { authenticatorQrStorageKey: replacement!.storageKey, authenticatorQrMimeType: replacement!.mimeType, authenticatorQrUpdatedAt: new Date() }
          : action === 'delete'
            ? { authenticatorQrStorageKey: null, authenticatorQrMimeType: null, authenticatorQrUpdatedAt: null }
            : {};
        try {
          const values = {
            customerPhone: canonicalPhone,
            loginPhone: input.loginPhone ?? null,
            loginEmail: input.loginEmail ?? null,
            loginPassword: input.loginPassword ?? null,
            authCode: cleanAuthCode,
            ...loginOptionalFields(input),
            loginNotes: input.loginNotes ?? null,
            // The global group is saved by its own admin mutation, never here.
            ...qrFields,
          };
          if (existing) {
            await db.update(orderLoginData).set(values).where(eq(orderLoginData.registrationId, input.registrationId));
          } else {
            await db.insert(orderLoginData).values({ registrationId: input.registrationId, ...values });
          }
        } catch (error) {
          if (replacement) {
            const { deleteAuthenticatorQr } = await import('./authenticatorQr');
            await deleteAuthenticatorQr(replacement.storageKey).catch(() => {});
          }
          throw error;
        }
        if ((action === 'replace' || action === 'delete') && existing?.authenticatorQrStorageKey) {
          const { deleteAuthenticatorQr } = await import('./authenticatorQr');
          await deleteAuthenticatorQr(existing.authenticatorQrStorageKey).catch(() => {});
        }
        return { success: true, hasAuthenticatorQr: action === 'replace' || (action === 'keep' && Boolean(existing?.authenticatorQrStorageKey)) };
      }),

    // Cliente: toda leitura de credenciais exige sessão OTP válida, titularidade e status Entregue.
    // A ausência de uma configuração de liberação mantém o comportamento dos pedidos históricos.
    getForClient: publicProcedure
      .input(z.object({ registrationId: z.number().int(), customerPhone: z.string(), cpToken: z.string().max(512).optional() }))
      .query(async ({ input }) => {
        const { getDb } = await import('./db');
        const { orderLoginData, orderLoginReleaseSettings } = await import('../drizzle/schema');
        const { eq } = await import('drizzle-orm');
        const db = await getDb();
        if (!db || !input.cpToken || !(await canReadOrderLoginExtras(db, input))) return null;
        if (!(await canReleaseOrderLoginAfterGuide(input.registrationId, input.customerPhone, input.cpToken))) return null;
        const [rows, releases] = await Promise.all([
          db.select().from(orderLoginData).where(eq(orderLoginData.registrationId, input.registrationId)).limit(1),
          db.select({ released: orderLoginReleaseSettings.primaryLoginReleased })
            .from(orderLoginReleaseSettings).where(eq(orderLoginReleaseSettings.registrationId, input.registrationId)).limit(1),
        ]);
        if (releases[0] && releases[0].released !== 1) return null;
        const row = rows[0];
        if (!row) return null;
        const defaults = await readOrderLoginDefaults(db);
        return {
          id: row.id, registrationId: input.registrationId, customerPhone: row.customerPhone,
          createdAt: row.createdAt, updatedAt: row.updatedAt,
          loginPhone: cleanLoginText(row.loginPhone),
          loginEmail: cleanLoginText(row.loginEmail),
          loginPassword: cleanLoginText(row.loginPassword),
          authCode: cleanLoginText(row.authCode),
          emailLink: cleanLoginText(row.emailLink),
          loginNotes: cleanLoginText(row.loginNotes),
          cnhCode: clientCnhCode(row.cnhCode),
          loginGroupLink: resolveOrderGroupLink(defaults, row.loginGroupLink),
        };
      }),
    // Os logins adicionais nunca entram no retorno legado; somente os liberados.
    listReleasedForClient: publicProcedure
      .input(z.object({
        registrationId: z.number().int().positive(),
        customerPhone: z.string(),
        cpToken: z.string().min(20).max(512),
      }))
      .query(async ({ input }) => {
        const { getDb } = await import('./db');
        const { orderAdditionalLogins } = await import('../drizzle/schema');
        const { eq, and, asc } = await import('drizzle-orm');
        const { generateTotp } = await import('./adminAuthenticatorVault');
        const db = await getDb();
        if (!db || !(await canReadOrderLoginExtras(db, input))) return [];
        const rows = await db.select().from(orderAdditionalLogins)
          .where(and(eq(orderAdditionalLogins.registrationId, input.registrationId), eq(orderAdditionalLogins.releasedToClient, 1),sql`${orderAdditionalLogins.reserveState} IS NULL`))
          .orderBy(asc(orderAdditionalLogins.displayOrder), asc(orderAdditionalLogins.id));
        const defaults = await readOrderLoginDefaults(db);
        return rows.map(row => {
          let currentCode: { code: string; expiresAt: number } | null = null;
          if (row.authCode) {
            try { currentCode = generateTotp(row.authCode); } catch { /* Chave não Base32: exibir apenas o valor salvo. */ }
          }
          return {
            id: row.id, label: row.label || 'Login ' + row.displayOrder, displayOrder: row.displayOrder,
            loginPhone: cleanLoginText(row.loginPhone),
            loginEmail: cleanLoginText(row.loginEmail),
            loginPassword: cleanLoginText(row.loginPassword),
            authCode: cleanLoginText(row.authCode),
            emailLink: cleanLoginText(row.emailLink),
            cnhCode: clientCnhCode(row.cnhCode),
            loginNotes: cleanLoginText(row.loginNotes),
            loginGroupLink: resolveOrderGroupLink(defaults, row.loginGroupLink),
            hasAuthenticatorQr: Boolean(row.authenticatorQrStorageKey),
            authenticatorCode: currentCode?.code ?? null,
            authenticatorExpiresAt: currentCode?.expiresAt ?? null,
          };
        });
      }),
    getAdditionalQrForClient: publicProcedure
      .input(z.object({
        registrationId: z.number().int().positive(), id: z.number().int().positive(),
        customerPhone: z.string(), cpToken: z.string().min(20).max(512),
      }))
      .query(async ({ input }) => {
        const { getDb } = await import('./db');
        const { orderAdditionalLogins } = await import('../drizzle/schema');
        const { eq, and } = await import('drizzle-orm');
        const db = await getDb();
        if (!db || !(await canReadOrderLoginExtras(db, input))) return null;
        const rows = await db.select({
          storageKey: orderAdditionalLogins.authenticatorQrStorageKey,
          mimeType: orderAdditionalLogins.authenticatorQrMimeType,
        }).from(orderAdditionalLogins).where(and(
          eq(orderAdditionalLogins.registrationId, input.registrationId),
          eq(orderAdditionalLogins.id, input.id),
          eq(orderAdditionalLogins.releasedToClient, 1),
          sql`${orderAdditionalLogins.reserveState} IS NULL`,
        )).limit(1);
        const row = rows[0];
        if (!row?.storageKey || !row.mimeType) return null;
        const { readAuthenticatorQr } = await import('./authenticatorQr');
        const image = await readAuthenticatorQr(row.storageKey, row.mimeType);
        return { mimeType: image.mimeType, data: image.buffer.toString('base64') };
      }),
    // Cliente autenticado recebe somente o código TOTP atual do autenticador vinculado ao próprio pedido.
    getAuthenticatorCodeForClient: publicProcedure
      .input(z.object({ registrationId: z.number().int().positive(), cpToken: z.string().min(20).max(512) }))
      .query(async ({ input }) => {
        const { getDb } = await import('./db');
        const { customerPasswordSessions, orderStatusHistory, adminAuthenticatorOrderLinks, adminAuthenticatorEntries } = await import('../drizzle/schema');
        const { eq, desc } = await import('drizzle-orm');
        const { decryptTotpSecret, generateTotp } = await import('./adminAuthenticatorVault');
        const db = await getDb();
        if (!db) throw new TRPCError({ code: 'INTERNAL_SERVER_ERROR', message: 'Banco indisponível.' });

        const sessions = await db.select().from(customerPasswordSessions)
          .where(eq(customerPasswordSessions.token, input.cpToken))
          .limit(1);
        const session = sessions[0];
        if (!session || new Date(session.expiresAt) < new Date()) {
          throw new TRPCError({ code: 'UNAUTHORIZED', message: 'Sessão expirada. Entre novamente para acessar o autenticador.' });
        }

        const sessionPhone = String(session.phone || '').replace(/\D/g, '');
        const ownerRows = await db.select({ customerPhone: orderStatusHistory.customerPhone })
          .from(orderStatusHistory)
          .where(eq(orderStatusHistory.registrationId, input.registrationId))
          .limit(1);
        const ownerPhone = String(ownerRows[0]?.customerPhone || '').replace(/\D/g, '');
        if (!ownerPhone || ownerPhone !== sessionPhone) {
          throw new TRPCError({ code: 'FORBIDDEN', message: 'Este pedido não pertence à sessão atual.' });
        }
        if (!(await canReadOrderLoginExtras(db, {
          registrationId: input.registrationId, customerPhone: session.phone, cpToken: input.cpToken,
        }))) return null;
        if (!(await canReleaseOrderLoginAfterGuide(input.registrationId, session.phone, input.cpToken))) return null;
        const { orderLoginReleaseSettings } = await import('../drizzle/schema');
        const primaryRelease = await db.select({ released: orderLoginReleaseSettings.primaryLoginReleased })
          .from(orderLoginReleaseSettings).where(eq(orderLoginReleaseSettings.registrationId, input.registrationId)).limit(1);
        if (primaryRelease[0] && primaryRelease[0].released !== 1) return null;

        const linked = await db.select({
          ciphertext: adminAuthenticatorEntries.secretCiphertext,
          iv: adminAuthenticatorEntries.secretIv,
          tag: adminAuthenticatorEntries.secretTag,
        })
          .from(adminAuthenticatorOrderLinks)
          .innerJoin(adminAuthenticatorEntries, eq(adminAuthenticatorOrderLinks.authenticatorEntryId, adminAuthenticatorEntries.id))
          .where(eq(adminAuthenticatorOrderLinks.registrationId, input.registrationId))
          .orderBy(desc(adminAuthenticatorOrderLinks.updatedAt))
          .limit(1);

        if (!linked[0]) return null;
        try {
          const secret = decryptTotpSecret({
            ciphertext: linked[0].ciphertext,
            iv: linked[0].iv,
            tag: linked[0].tag,
          });
          return generateTotp(secret);
        } catch {
          return null;
        }
      }),

    // Cliente só recebe QR após validar a sessão do acompanhamento e a titularidade do pedido.
    getAuthenticatorQrForClient: publicProcedure
      .input(z.object({ registrationId: z.number().int().positive(), cpToken: z.string().min(20).max(512) }))
      .query(async ({ input }) => {
        const { getDb } = await import('./db');
        const { orderLoginData, customerPasswordSessions } = await import('../drizzle/schema');
        const { eq, and } = await import('drizzle-orm');
        const db = await getDb();
        if (!db) throw new TRPCError({ code: 'INTERNAL_SERVER_ERROR', message: 'Banco indisponível.' });
        const sessions = await db.select().from(customerPasswordSessions).where(eq(customerPasswordSessions.token, input.cpToken)).limit(1);
        const session = sessions[0];
        if (!session || new Date(session.expiresAt) < new Date()) {
          throw new TRPCError({ code: 'UNAUTHORIZED', message: 'Sessão expirada. Entre novamente para acessar o QR.' });
        }
        const customerPhone = String(session.phone || '').replace(/\D/g, '');
        if (!(await canReadOrderLoginExtras(db, {
          registrationId: input.registrationId, customerPhone: session.phone, cpToken: input.cpToken,
        }))) return null;
        if (!(await canReleaseOrderLoginAfterGuide(input.registrationId, session.phone, input.cpToken))) return null;
        const { orderLoginReleaseSettings } = await import('../drizzle/schema');
        const primaryRelease = await db.select({ released: orderLoginReleaseSettings.primaryLoginReleased })
          .from(orderLoginReleaseSettings).where(eq(orderLoginReleaseSettings.registrationId, input.registrationId)).limit(1);
        if (primaryRelease[0] && primaryRelease[0].released !== 1) return null;
        const rows = await db.select({ storageKey: orderLoginData.authenticatorQrStorageKey, mimeType: orderLoginData.authenticatorQrMimeType })
          .from(orderLoginData)
          .where(and(eq(orderLoginData.registrationId, input.registrationId), eq(orderLoginData.customerPhone, customerPhone)))
          .limit(1);
        const row = rows[0];
        if (!row?.storageKey || !row.mimeType) return null;
        const { readAuthenticatorQr } = await import('./authenticatorQr');
        try {
          const image = await readAuthenticatorQr(row.storageKey, row.mimeType);
          return { mimeType: image.mimeType, data: image.buffer.toString('base64') };
        } catch {
          throw new TRPCError({ code: 'INTERNAL_SERVER_ERROR', message: 'Não foi possível ler o QR protegido.' });
        }
      }),
  }),

  // === PIN LEGADO DO CLIENTE (somente compatibilidade histórica) ===
  // A autenticação vigente é exclusivamente customerPassword. Estes endpoints
  // permanecem apenas para compatibilidade de tipos; não validam nem alteram PINs.
  customerPin: router({
    check: publicProcedure
      .input(z.object({ phone: z.string(), pin: z.string().length(4) }))
      .mutation(async () => ({ success: false, blocked: false, firstAccess: false, error: 'legacy_disabled' as const })),
    setPin: publicProcedure
      .input(z.object({ phone: z.string(), newPin: z.string().length(4) }))
      .mutation(async () => ({ success: false, error: 'legacy_disabled' as const })),
    adminGet: adminProcedure
      .input(z.object({ phone: z.string() }))
      .query(async ({ input }) => {
        const { getDb } = await import('./db');
        const { customerPins } = await import('../drizzle/schema');
        const { eq } = await import('drizzle-orm');
        const db = await getDb();
        if (!db) return null;
        const phone = input.phone.replace(/\D/g, '');
        const rows = await db.select().from(customerPins).where(eq(customerPins.phone, phone)).limit(1);
        if (!rows[0]) return null;
        return { pin: rows[0].pin, firstAccess: rows[0].firstAccess, legacyOnly: true };
      }),
    adminReset: adminProcedure
      .input(z.object({ phone: z.string() }))
      .mutation(async () => ({ success: false, error: 'legacy_disabled' as const })),
    adminSet: adminProcedure
      .input(z.object({ phone: z.string(), pin: z.string().length(4) }))
      .mutation(async () => ({ success: false, error: 'legacy_disabled' as const })),
  }),

  // === SOLICITAÍ"¡Í"¢ES DE DOCUMENTOS PENDENTES ===
  docRequests: router({
    // Admin: listar solicitações de um pedido
    listByRegistration: adminProcedure
      .input(z.object({ registrationId: z.number() }))
      .query(async ({ input }) => {
        return await getDocRequestsByRegistration(input.registrationId);
      }),

    // Admin: criar solicitação de documento
    create: adminProcedure
      .input(z.object({
        registrationId: z.number(),
        customerPhone: z.string(),
        message: z.string().min(1),
        docLabel: z.string().optional(),
      }))
      .mutation(async ({ input }) => {
        const req = await createDocRequest({
          registrationId: input.registrationId,
          customerPhone: input.customerPhone,
          docLabel: input.docLabel || null,
          message: input.message,
          status: 'pending',
        });
        return { success: true, docRequest: req };
      }),

    // Admin: fechar/cancelar solicitação
    close: adminProcedure
      .input(z.object({ id: z.number() }))
      .mutation(async ({ input }) => {
        await updateDocRequestStatus(input.id, 'closed');
        return { success: true };
      }),

    // Admin: excluir solicitação
    delete: adminProcedure
      .input(z.object({ id: z.number() }))
      .mutation(async ({ input }) => {
        await deleteDocRequest(input.id);
        return { success: true };
      }),

    // Público: cliente busca solicitações pendentes pelo telefone
    getPendingForClient: publicProcedure
      .input(z.object({ phone: z.string() }))
      .query(async ({ input }) => {
        const all = await getDocRequestsByPhone(input.phone);
        return all.filter(r => r.status === 'pending');
      }),

    // Público: cliente responde solicitação enviando arquivo (base64)
    answer: publicProcedure
      .input(z.object({
        docRequestId: z.number(),
        registrationId: z.number(),
        customerPhone: z.string(),
        label: z.string(),
        fileBase64: z.string(),
        mimeType: z.string(),
      }))
      .mutation(async ({ input }) => {
        const r = resolveFileExt(input.mimeType);
        const safeLabel = input.label.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/\s+/g, '-').replace(/[^a-z0-9-]/gi, '');
        const randomSuffix = Math.random().toString(36).substring(2, 10);
        const fileKey = `doc-responses/${input.customerPhone}-${safeLabel}-${randomSuffix}.${r.ext}`;
        const { url } = await storagePut(fileKey, Buffer.from(input.fileBase64, 'base64'), r.contentType);
        await addOrderFile({
          registrationId: input.registrationId,
          customerPhone: input.customerPhone,
          label: `[Resposta] ${input.label}`,
          fileUrl: url,
          fileKey,
          mimeType: r.contentType,
          fromAdmin: 0,
        });
        // Marcar solicitação como respondida
        await updateDocRequestStatus(input.docRequestId, 'answered', undefined);
        // Notificar admin por e-mail
        const docNotifTitle = 'Í°Å¸""ž Documento respondido pelo cliente';
        try {
          const transporterDoc = nodemailer.createTransport({
            host: 'smtp.zoho.com',
            port: 465,
            secure: true,
            auth: { user: 'h2@h2colombiano.com', pass: process.env.SMTP_PASS || process.env.ZOHO_EMAIL_PASSWORD || '' },
          });
          await transporterDoc.sendMail({
            from: '"H2 COLOMBIANO" <h2@h2colombiano.com>',
            to: await getSetting('contact_email') || 'h2@h2colombiano.com',
            subject: docNotifTitle,
            html: `<h2>${docNotifTitle}</h2><p>Cliente: <strong>${input.customerPhone}</strong></p><p>Documento: <strong>${input.label}</strong></p><p><a href="${url}">Ver arquivo enviado</a></p>`,
          });
        } catch (e) { console.warn('[DocEmail] Erro ao enviar e-mail:', e); }
        return { success: true, fileUrl: url };
      }),
  }),

  config: router({
    get: publicProcedure.query(async () => {
      return await getAllSystemConfigs();
    }),
    set: adminProcedure
      .input(z.object({ key: z.string(), value: z.string() }))
      .mutation(async ({ input }) => {
        if (input.key === "checkout_payment_provider_v1") throw new TRPCError({ code: "FORBIDDEN", message: "Use o seletor de pagamento protegido por senha." });
        await setSystemConfig(input.key, input.value);
        return { ok: true };
      }),
  }),

  blocklist: router({
    list: adminProcedure
      .query(async () => {
        return getBlocklist();
      }),

    add: adminProcedure
      .input(z.object({
        type: z.enum(['name', 'phone', 'both']),
        name: z.string().optional(),
        phone: z.string().optional(),
        reason: z.string().optional(),
      }))
      .mutation(async ({ input }) => {
        if (input.type === 'name' && !input.name) throw new Error('Nome obrigatório');
        if (input.type === 'phone' && !input.phone) throw new Error('Telefone obrigatório');
        if (input.type === 'both' && (!input.name || !input.phone)) throw new Error('Nome e telefone obrigatórios');
        return addToBlocklist({
          type: input.type,
          name: input.name || null,
          phone: input.phone ? input.phone.replace(/\D/g, '') : null,
          reason: input.reason || null,
        });
      }),

    remove: adminProcedure
      .input(z.object({ id: z.number() }))
      .mutation(async ({ input }) => {
        await removeFromBlocklist(input.id);
        return { success: true };
      }),

    check: publicProcedure
      .input(z.object({ name: z.string(), phone: z.string() }))
      .query(async ({ input }) => {
        return checkBlocklist(input.name, input.phone);
      }),
  }),

  // === IDENTIDADE DO NAVEGADOR E PWA DO H2 COLOMBIANO ===
  browserIdentity: router({
    get: publicProcedure.query(() => getH2BrowserIdentity()),
    upload: adminProcedure.input(z.object({
      kind: z.enum(H2_BROWSER_ICON_KINDS),
      imageBase64: z.string().min(1).max(Math.ceil(5*1024*1024/3)*4),
    })).mutation(({input})=>publishH2BrowserIcon(input.kind,input.imageBase64)),
    restore: adminProcedure.input(z.object({kind:z.enum(H2_BROWSER_ICON_KINDS)}))
      .mutation(({input})=>restoreH2BrowserIcon(input.kind)),
  }),

  // === MINIATURAS DE COMPARTILHAMENTO POR TIPO DE LINK ===
  videoSharePreview: videoSharePreviewRouter,
  sharePreview: router({
    list: publicProcedure.query(async () => {
      return await getSharePreviewProfiles();
    }),
    get: publicProcedure
      .input(z.object({ profileId: z.enum(SHARE_PREVIEW_PROFILE_IDS) }))
      .query(async ({ input }) => {
        return await getSharePreviewProfile(input.profileId);
      }),
    update: adminProcedure
      .input(z.object({
        profileId: z.enum(SHARE_PREVIEW_PROFILE_IDS),
        title: z.string().trim().min(1).max(200),
        summary: z.string().trim().max(500),
        imageUrl: z.string().trim().max(2000).optional(),
      }))
      .mutation(async ({ input }) => {
        let imageUrl = input.imageUrl;
        if (imageUrl && imageUrl !== SHARE_PREVIEW_H2_SHIELD) {
          try {
            const parsed = new URL(imageUrl);
            if (parsed.protocol !== "https:") {
              throw new TRPCError({ code: "BAD_REQUEST", message: "A URL da miniatura deve usar HTTPS." });
            }
          } catch (error) {
            if (error instanceof TRPCError) throw error;
            throw new TRPCError({ code: "BAD_REQUEST", message: "URL da miniatura inválida." });
          }
        }
        const [titleKey, summaryKey, imageKey, typeKey, versionKey] = getSharePreviewProfileSettingKeys(input.profileId);
        const current = await getSharePreviewProfile(input.profileId);
        const nextImage = imageUrl === undefined ? current.imageUrl : (imageUrl || "");
        const imageChanged = nextImage !== current.imageUrl;
        await upsertSettings({
          [titleKey]: input.title,
          [summaryKey]: input.summary,
          ...(imageUrl === undefined ? {} : {
            [imageKey]: imageUrl || "",
            [typeKey]: imageUrl ? inferImageType(imageUrl) : "",
          }),
          ...(imageChanged ? { [versionKey]: String(Date.now()) } : {}),
        });
        return await getSharePreviewProfile(input.profileId);
      }),
    useH2Shield: adminProcedure
      .input(z.object({ profileId: z.enum(SHARE_PREVIEW_PROFILE_IDS) }))
      .mutation(async ({ input }) => {
        const [, , imageKey, typeKey, versionKey] = getSharePreviewProfileSettingKeys(input.profileId);
        await upsertSettings({
          [imageKey]: SHARE_PREVIEW_H2_SHIELD,
          [typeKey]: "image/png",
          [versionKey]: String(Date.now()),
        });
        return await getSharePreviewProfile(input.profileId);
      }),
    removeImage: adminProcedure
      .input(z.object({ profileId: z.enum(SHARE_PREVIEW_PROFILE_IDS) }))
      .mutation(async ({ input }) => {
        const [, , imageKey, typeKey, versionKey] = getSharePreviewProfileSettingKeys(input.profileId);
        await upsertSettings({
          [imageKey]: "",
          [typeKey]: "",
          [versionKey]: String(Date.now()),
        });
        return await getSharePreviewProfile(input.profileId);
      }),
    uploadImage: adminProcedure
      .input(z.object({
        profileId: z.enum(SHARE_PREVIEW_PROFILE_IDS),
        imageBase64: z.string().min(1).max(Math.ceil(5 * 1024 * 1024 / 3) * 4),
        mimeType: z.enum(["image/jpeg", "image/png", "image/webp"]),
      }))
      .mutation(async ({ input }) => {
        const {buffer,width,height} = await validateShareImageUpload(input.imageBase64,input.mimeType);
        const ext = input.mimeType === "image/png" ? "png" : input.mimeType === "image/webp" ? "webp" : "jpg";
        const version = randomUUID().replace(/-/g,"");
        const fileName = `share-preview/${input.profileId}-${version}.${ext}`;
        const { url } = await storagePut(fileName, buffer, input.mimeType);
        const [, , imageKey, typeKey, versionKey, dimensionsKey] = getSharePreviewProfileSettingKeys(input.profileId);
        await upsertSettings({
          [imageKey]: url,
          [typeKey]: input.mimeType,
          [dimensionsKey]: JSON.stringify({url,version,width,height}),
          [versionKey]: version,
        });
        return await getSharePreviewProfile(input.profileId);
      }),
  }),

  // === OG SETTINGS (miniatura global legada; mantida para compatibilidade) ===
  ogSettings: router({
    get: publicProcedure.query(async () => {
      const settings = await getSettings(['og_title', 'og_description', 'og_image_url']);
      return {
        title: settings['og_title'] ?? 'H2 COLOMBIANO',
        description: settings['og_description'] ?? 'Atendimento r\u00e1pido para motoristas de app - Uber, 99 e InDrive',
        imageUrl: settings['og_image_url'] ?? null,
      };
    }),
    update: adminProcedure
      .input(z.object({
        title: z.string().min(1).max(200),
        description: z.string().max(500),
        imageUrl: z.string().optional(),
      }))
      .mutation(async ({ input }) => {
        const data: Record<string, string> = {
          og_title: input.title,
          og_description: input.description,
        };
        if (input.imageUrl !== undefined) {
          data.og_image_url = input.imageUrl;
        }
        await upsertSettings(data);
        return { success: true };
      }),
    uploadImage: adminProcedure
      .input(z.object({ imageBase64: z.string(), mimeType: z.string() }))
      .mutation(async ({ input }) => {
        const mime = input.mimeType || 'image/png';
        const ext = (mime.split('/')[1] || 'png').split('+')[0];
        const fileName = `og-image/og-image-${Date.now()}.${ext}`;
        const buffer = Buffer.from(input.imageBase64, 'base64');
        const { url } = await storagePut(fileName, buffer, mime);
        // Save storage URL — the /og-image proxy route serves it without redirect for WhatsApp
        // Also save a version timestamp to bust WhatsApp's og:image cache
        const imageVersion = String(Date.now());
        await upsertSettings({ og_image_url: url, og_image_version: imageVersion });
        // Bust the in-memory image cache so the new image is served immediately
        const { bustOgImageCache } = await import('./_core/vite');
        bustOgImageCache();
        return { success: true, url, imageVersion };
      }),
  }),

  // === IP BLOCKLIST ===
  ipBlocklist: router({
    list: adminProcedure.query(async () => {
      return await getIpBlocklist();
    }),
    logs: adminProcedure
      .input(z.object({ ip: z.string().optional(), limit: z.number().optional() }))
      .query(async ({ input }) => {
        if (input.ip) return await getIpAccessLogsByIp(input.ip);
        return await getIpAccessLogs(input.limit || 200);
      }),
    block: adminProcedure
      .input(z.object({ ip: z.string().min(1), reason: z.string().optional() }))
      .mutation(async ({ input }) => {
        await blockIp(input.ip, input.reason);
        return { success: true };
      }),
    unblock: adminProcedure
      .input(z.object({ id: z.number() }))
      .mutation(async ({ input }) => {
        await unblockIp(input.id);
        return { success: true };
      }),
    check: adminProcedure
      .input(z.object({ ip: z.string() }))
      .query(async ({ input }) => {
        const blocked = await isIpBlocked(input.ip);
        return { blocked };
      }),
  }),

  // === TENTATIVAS DE ACESSO BLOQUEADO ===
  blockedAttempts: router({
    list: adminProcedure
      .input(z.object({ limit: z.number().optional() }))
      .query(async ({ input }) => {
        return await getBlockedAttempts(input.limit || 200);
      }),
    clear: adminProcedure
      .mutation(async () => {
        await clearBlockedAttempts();
        return { success: true };
      }),
  }),

  // === VPN / PROXY DETECTION ===
  vpn: router({
    // Admin: listar tentativas de acesso com VPN
    attempts: adminProcedure
      .input(z.object({ limit: z.number().optional() }))
      .query(async ({ input }) => {
        return await getVpnAttempts(input.limit || 200);
      }),
    // Público: verificar se o IP atual é VPN e registrar tentativa
    check: publicProcedure
      .input(z.object({
        ip: z.string().optional(),
        customerPhone: z.string().optional(),
        customerName: z.string().optional(),
      }))
      .mutation(async ({ input, ctx }) => {
        const ip = input.ip || (ctx.req.headers['x-forwarded-for'] as string || '').split(',')[0].trim() || ctx.req.socket?.remoteAddress || 'unknown';
        if (!ip || ip === 'unknown') return { isVpn: false };
        const result = await checkVpnIp(ip);
        if (result.isVpn) {
          const ua = ctx.req.headers['user-agent'] || undefined;
          logVpnAttempt({
            ip,
            isp: result.isp,
            org: result.org,
            country: result.country,
            detectionType: result.detectionType || 'vpn',
            customerPhone: input.customerPhone,
            customerName: input.customerName,
            userAgent: ua,
          }).catch(() => {});
        }
        return { isVpn: result.isVpn, detectionType: result.detectionType };
      }),
  }),
  // === SORTEIO - SENHA EXCLUSIVA ===
  raffleAccess: router({
    // Público: verificar senha de acesso ao sorteio
    verify: publicProcedure
      .input(z.object({ password: z.string() }))
      .mutation(async ({ input }) => {
        const enabled = await getSetting('raffle_password_enabled');
        if (!enabled || enabled === '0') {
          return { success: true }; // Sem senha, acesso livre
        }
        const rafflePassword = await getSetting('raffle_password');
        if (!rafflePassword || rafflePassword.trim() === '') {
          return { success: true }; // Senha não configurada, acesso livre
        }
        if (input.password === rafflePassword.trim()) {
          return { success: true };
        }
        return { success: false, error: 'Senha incorreta' };
      }),
    // Público: verificar se sorteio tem senha ativa (para mostrar tela de senha)
    config: publicProcedure.query(async () => {
      const enabled = await getSetting('raffle_password_enabled');
      const title = await getSetting('raffle_page_title') || 'SORTEIO';
      const subtitle = await getSetting('raffle_page_subtitle') || 'Participe do nosso sorteio exclusivo!';
      return { passwordRequired: enabled === '1', title, subtitle };
    }),
    // Admin: obter configurações do sorteio
    getConfig: adminProcedure.query(async () => {
      const password = await getSetting('raffle_password') || '';
      const enabled = await getSetting('raffle_password_enabled') || '0';
      const title = await getSetting('raffle_page_title') || 'SORTEIO';
      const subtitle = await getSetting('raffle_page_subtitle') || 'Participe do nosso sorteio exclusivo!';
      return { password, enabled, title, subtitle };
    }),
    // Admin: salvar configurações do sorteio
    saveConfig: adminProcedure
      .input(z.object({
        password: z.string(),
        enabled: z.string(),
        title: z.string().optional(),
        subtitle: z.string().optional(),
      }))
      .mutation(async ({ input }) => {
        await upsertSettings({
          raffle_password: input.password,
          raffle_password_enabled: input.enabled,
          ...(input.title !== undefined ? { raffle_page_title: input.title } : {}),
          ...(input.subtitle !== undefined ? { raffle_page_subtitle: input.subtitle } : {}),
        });
        return { success: true };
      }),
  }),
  // === BROADCASTS ===
  broadcasts: router({
    list: adminProcedure.query(async () => await listBroadcasts()),

    create: adminProcedure
      .input(z.object({
        title: z.string().min(1),
        messageType: z.enum(['text', 'link', 'banner', 'group_invite', 'promo']),
        message: z.string().min(1),
        linkUrl: z.string().optional(),
        linkLabel: z.string().optional(),
        imageUrl: z.string().optional(),
        emailImageUrl: z.string().optional(),  // imagem para o e-mail (URL ou storage)
        emailImageName: z.string().optional(), // nome do arquivo para anexo
        targetType: z.enum(['all', 'selected']),
        targetPhones: z.array(z.string()).optional(),
      }))
      .mutation(async ({ input }) => {
        const broadcast = await createBroadcast({
          title: input.title,
          messageType: input.messageType,
          message: input.message,
          linkUrl: input.linkUrl || null,
          linkLabel: input.linkLabel || null,
          imageUrl: input.emailImageUrl || input.imageUrl || null, // salvar URL da imagem do e-mail
          targetType: input.targetType,
          targetPhones: input.targetPhones ? JSON.stringify(input.targetPhones) : null,
          status: 'draft',
        });
        return { success: true, broadcast };
      }),

    // Upload de imagem para usar no e-mail em massa
    uploadEmailImage: adminProcedure
      .input(z.object({ imageBase64: z.string(), mimeType: z.string(), fileName: z.string().optional() }))
      .mutation(async ({ input }) => {
        const mime = input.mimeType || 'image/jpeg';
        const ext = (mime.split('/')[1] || 'jpg').split('+')[0];
        const safeName = (input.fileName || `email-img-${Date.now()}`).replace(/[^a-zA-Z0-9_.-]/g, '_');
        const storageKey = `broadcasts/email-images/${safeName}.${ext}`;
        const buffer = Buffer.from(input.imageBase64, 'base64');
        const { url } = await storagePut(storageKey, buffer, mime);
        return { success: true, url, fileName: `${safeName}.${ext}` };
      }),

    send: adminProcedure
      .input(z.object({ id: z.number(), intervalSeconds: z.number().min(0).default(0), requireCpf: z.boolean().default(true) }))
      .mutation(async ({ input, ctx }) => {
        const allCustomers = await listCustomers();
        const broadcasts_list = await listBroadcasts();
        const broadcast = broadcasts_list.find(b => b.id === input.id);
        if (!broadcast) return { success: false, message: 'Broadcast não encontrado' };

                let recipients = allCustomers;
        if (broadcast.targetType === 'selected' && broadcast.targetPhones) {
          const phones: string[] = JSON.parse(broadcast.targetPhones);
          recipients = allCustomers.filter(c => phones.includes(c.phone));
        }
        // Filtrar clientes bloqueados — não recebem nenhuma comunicação
        recipients = recipients.filter(c => !(c as any).blocked || (c as any).blocked === 0);
        // Aplicar o filtro na fonte, antes tanto do envio direto como da fila agendada.
        if (input.requireCpf) {
          recipients = recipients.filter(c => hasRegisteredCpf(c.cpf));
        }
        // Filtrar apenas clientes com e-mail
        const emailRecipients = recipients.filter(c => c.email && c.email.trim() !== '');
        const intervalSeconds = input.intervalSeconds ?? broadcast.sendIntervalSeconds ?? 0;

        // === MODO COM INTERVALO: usar fila + Heartbeat ===
        if (intervalSeconds > 0 && emailRecipients.length > 0) {
          // Salvar intervalo no broadcast
          const dbConn = await (await import('./db')).getDb();
          if (dbConn) {
            const { eq: eqOp } = await import('drizzle-orm');
            const { broadcasts: bTable } = await import('../drizzle/schema');
            await dbConn.update(bTable).set({ sendIntervalSeconds: intervalSeconds }).where(eqOp(bTable.id, input.id));
          }
          // Criar fila de envio
          await createBroadcastQueue(input.id, emailRecipients.map(c => ({ email: c.email!, phone: c.phone })));
          await markBroadcastSending(input.id, emailRecipients.length);
          // Criar Heartbeat com o intervalo definido
          const { createHeartbeatJob } = await import('./_core/heartbeat');
          const { parse: parseCk } = await import('cookie');
          const { COOKIE_NAME: CNAME } = await import('@shared/const');
          const sessionToken = parseCk(ctx.req.headers.cookie ?? '')[CNAME] ?? '';
          // Converter segundos para expressão cron (mínimo 60s = 1 minuto)
          const safeInterval = Math.max(60, intervalSeconds);
          const minutes = Math.ceil(safeInterval / 60);
          const cronExpr = `0 */${minutes} * * * *`;
          const job = await createHeartbeatJob({
            name: `broadcast-email-${input.id}-${Date.now()}`,
            cron: cronExpr,
            path: '/api/scheduled/broadcastEmail',
            payload: { broadcastId: input.id },
            description: `Envio em massa broadcast #${input.id} - intervalo ${intervalSeconds}s`,
          }, sessionToken);
          await updateBroadcastCronTaskUid(input.id, job.taskUid);
          return { success: true, mode: 'queued' as const, totalRecipients: recipients.length, emailRecipients: emailRecipients.length, intervalSeconds, taskUid: job.taskUid };
        }

        // === MODO IMEDIATO (intervalo = 0): envio direto ===
        let emailsSent = 0;
        let emailsFailed = 0;

                if (emailRecipients.length > 0) {
          const transporter = nodemailer.createTransport({
            host: 'smtp.gmail.com',
            port: 465,
            secure: true,
            connectionTimeout: 15000,
            greetingTimeout: 15000,
            socketTimeout: 20000,
            auth: { user: 'h2@h2colombiano.com', pass: process.env.GMAIL_APP_PASSWORD || '' },
          });
          const typeLabel: Record<string, string> = {
            text: 'Mensagem', promo: '\uD83C\uDF89 Promoção', link: '\uD83D\uDD17 Link', banner: '\uD83D\uDDBC\uFE0F Banner', group_invite: '\uD83D\uDC65 Convite para Grupo'
          };
          const label = typeLabel[broadcast.messageType] || 'Mensagem';
          let extra = '';
          if (broadcast.linkUrl) {
            extra = `<div style="margin-top:16px;text-align:center">
              <a href="${broadcast.linkUrl}" style="background:#f59e0b;color:#000;padding:12px 24px;border-radius:8px;text-decoration:none;font-weight:bold;font-size:15px">
                ${broadcast.linkLabel || 'Acessar agora'}
              </a></div>`;
          }

          // Imagem no e-mail: mostrar inline no corpo HTML
          let imageHtml = '';
          if (broadcast.imageUrl) {
            // Verificar se é URL do storage interno (/manus-storage/) ou URL externa
            const imgSrc = broadcast.imageUrl.startsWith('/manus-storage/')
              ? `https://h2colombiano.com${broadcast.imageUrl}`
              : broadcast.imageUrl;
            imageHtml = `<div style="margin-top:20px;text-align:center"><img src="${imgSrc}" alt="Imagem" style="max-width:100%;border-radius:10px;border:1px solid #333" /></div>`;
          }

          const html = `
            <div style="font-family:Arial,sans-serif;max-width:600px;margin:0 auto;background:#0a0a1a;color:#fff;border-radius:12px;overflow:hidden">
              <div style="background:#1a1a2e;padding:24px;text-align:center">
                <h2 style="color:#f59e0b;margin:0;font-size:22px">${label}</h2>
              </div>
              <div style="padding:24px">
                <p style="font-size:16px;line-height:1.6;white-space:pre-wrap;color:#e5e7eb">${broadcast.message}</p>
                ${extra}
                ${imageHtml}
              </div>
              <div style="background:#1a1a2e;padding:16px;text-align:center">
                <p style="color:#6b7280;font-size:12px;margin:0">H2 COLOMBIANO — h2colombiano.com</p>
              </div>
            </div>`;

          const subject = broadcast.title || 'Mensagem da H2 COLOMBIANO';

          // Preparar anexo se imagem for do storage interno (pode ser baixada pelo servidor)
          // Para URLs externas, a imagem já está inline no HTML
          const attachments: Array<{ filename: string; content: Buffer | string; contentType?: string }> = [];
          if (broadcast.imageUrl) {
            const imgUrl = broadcast.imageUrl.startsWith('/manus-storage/')
              ? `https://h2colombiano.com${broadcast.imageUrl}`
              : broadcast.imageUrl;
            // Tentar baixar a imagem para anexar como arquivo
            try {
              const imgResp = await fetch(imgUrl);
              if (imgResp.ok) {
                const imgBuffer = Buffer.from(await imgResp.arrayBuffer());
                const contentType = imgResp.headers.get('content-type') || 'image/jpeg';
                const ext2 = contentType.includes('png') ? 'png' : contentType.includes('gif') ? 'gif' : contentType.includes('webp') ? 'webp' : 'jpg';
                attachments.push({
                  filename: `imagem.${ext2}`,
                  content: imgBuffer,
                  contentType,
                });
              }
            } catch { /* Se não conseguir baixar, a imagem ainda aparece inline no HTML */ }
          }

          // Enviar em lotes de 10
          const BATCH_SIZE = 10;
          for (let i = 0; i < emailRecipients.length; i += BATCH_SIZE) {
            const batch = emailRecipients.slice(i, i + BATCH_SIZE);
            await Promise.allSettled(
              batch.map(async (c) => {
                try {
                  await sendMailDirect({
                    from: '"H2 COLOMBIANO" <h2@h2colombiano.com>',
                    to: c.email!,
                    subject,
                    html,
                    ...(attachments.length > 0 ? { attachments } : {}),
                  });
                  emailsSent++;
                } catch {
                  emailsFailed++;
                }
              })
            );
            if (i + BATCH_SIZE < emailRecipients.length) {
              await new Promise(r => setTimeout(r, 500));
            }
          }
        }

        await markBroadcastSent(input.id, recipients.length);
        return { success: true, totalRecipients: recipients.length, emailsSent, emailsFailed, emailsSkipped: recipients.length - emailRecipients.length };
      }),

    delete: adminProcedure
      .input(z.object({ id: z.number() }))
      .mutation(async ({ input }) => {
        await deleteBroadcast(input.id);
        return { success: true };
      }),

    // Listar clientes para seleção (excluir bloqueados)
    getCustomers: adminProcedure.query(async () => {
      const { getDb: getDbConn } = await import('./db');
      const dbConn = await getDbConn();
      const allCustomers = await listCustomers();
      const filtered = allCustomers.filter(c => !(c as any).blocked || (c as any).blocked === 0);
      const vipMembershipMap = await getVipMembershipSnapshotMap();
      // Buscar quais telefones têm pedido e qual é o último status
      const phonesWithOrders = new Set<string>();
      const phoneLastStatus = new Map<string, string>(); // phone digits -> last status key
      if (dbConn) {
        try {
          const { accessCodePhones: acp, orderStatusHistory: osh } = await import('../drizzle/schema');
          // 1. Via accessCodePhones consumed=1
          const rows1 = await dbConn.selectDistinct({ phone: acp.phone }).from(acp)
            .where(sql`${acp.consumed} = 1 AND ${acp.deletedAt} IS NULL`);
          rows1.forEach((r: { phone: string }) => phonesWithOrders.add(r.phone.replace(/\D/g, '')));
          // 2. Via orderStatusHistory (cobre pedidos manuais e outros fluxos) + último status
          const rows2 = await dbConn.select({ phone: osh.customerPhone, status: osh.status })
            .from(osh)
            .where(sql`${osh.customerPhone} IS NOT NULL AND ${osh.customerPhone} != ''`)
            .orderBy(sql`${osh.createdAt} DESC`);
          rows2.forEach((r: { phone: string; status: string }) => {
            const digits = r.phone.replace(/\D/g, '');
            phonesWithOrders.add(digits);
            // Guarda o status mais recente (primeiro encontrado por ser DESC)
            if (!phoneLastStatus.has(digits)) phoneLastStatus.set(digits, r.status);
          });
        } catch {}
      }
      return filtered.map(c => {
        const digits = c.phone.replace(/\D/g, '');
        return {
          id: c.id,
          name: c.name,
          phone: c.phone,
          email: c.email || null,
          // Expor apenas a presenca do CPF, nunca o documento ao navegador.
          hasCpf: hasRegisteredCpf(c.cpf),
          isVip: Boolean(vipMembershipMap.get(Number(c.id))?.active),
          hasOrder: phonesWithOrders.has(digits),
          lastOrderStatus: phoneLastStatus.get(digits) || null,
        };
      });
    }),
    // Listar tipos de status de pedido para filtros
    getOrderStatusTypes: adminProcedure.query(async () => {
      const { listOrderStatusTypes } = await import('./db');
      const types = await listOrderStatusTypes();
      return types.map(t => ({ key: t.key, label: t.label }));
    }),
  }),

  // Segurança: reportar tentativa de print/screenshot
  security: router({
    reportPrintAttempt: publicProcedure
      .input(z.object({
        phone: z.string().optional(),
        attempts: z.number(),
      }))
      .mutation(async ({ input, ctx }) => {
        const clientIp = (ctx.req.headers['x-forwarded-for'] as string || '').split(',')[0].trim() || ctx.req.socket?.remoteAddress || 'unknown';
        const phone = input.phone?.replace(/\D/g, '') || '';
        const attempts = input.attempts;
        // Registrar no log de tentativas bloqueadas
        if (phone) {
          await logBlockedAttempt(phone, `Tentativa de print/screenshot (#${attempts})`, clientIp, 'Captura de tela detectada').catch(() => {});
        }
        // Na 3Í‚ª tentativa: bloquear IP e número
        if (attempts >= 3) {
          if (clientIp && clientIp !== 'unknown') {
            await blockIp(clientIp, `Bloqueio automático: ${attempts} tentativas de print/screenshot`).catch(() => {});
          }
          if (phone) {
            await addToBlocklist({ type: 'phone', phone, reason: `Bloqueio automático: ${attempts} tentativas de print/screenshot` }).catch(() => {});
          }
          return { blocked: true };
        }
        return { blocked: false, attempts };
      }),

    // Registrar tentativa de inspeção (DevTools) detectada no frontend.
    // Não bloqueia IP/telefone (pode ser falso-positivo), apenas registra para auditoria.
    reportDevtools: publicProcedure
      .input(z.object({
        method: z.string().optional(),
        phone: z.string().optional(),
        userAgent: z.string().optional(),
      }))
      .mutation(async ({ input, ctx }) => {
        const clientIp = (ctx.req.headers['x-forwarded-for'] as string || '').split(',')[0].trim() || ctx.req.socket?.remoteAddress || 'unknown';
        const phone = input.phone?.replace(/\D/g, '') || '';
        const method = (input.method || 'desconhecido').slice(0, 60);
        await logBlockedAttempt(
          phone || 'sem-telefone',
          `Tentativa de inspeção (DevTools: ${method})`,
          clientIp,
          'Ferramentas de desenvolvedor detectadas'
        ).catch(() => {});
        return { logged: true };
      }),
  }),

  // === CONTAS PIX ===
  pix: router({
    checkoutProvider: publicProcedure.query(async () => {
      const { VALIDRA_CART_READY, canActivateValidraExclusive } = await import("./checkoutPaymentProvider");
      const { getDb } = await import("./db");
      if (!await getDb()) throw new TRPCError({ code: "SERVICE_UNAVAILABLE" });
      const commercial=await import("./validraCommercial");
      const mode=await commercial.commercialCheckoutMode();
      return { mode, provider: mode==="manual" ? "manual" as const : "validrapay" as const, manualEnabled: mode!=="validrapay_only", validraReady: commercial.VALIDRA_COMMERCIAL_READY, cartReady: VALIDRA_CART_READY, exclusiveReady: canActivateValidraExclusive(), pilotEnabled: (await import("./validraPilot")).validraPilotEnabled() };
    }),
    // All cart endpoints are staged behind the cart gate. The ordinary pilot
    // remains separate. The server never trusts the submitted phone or price.
    validraCartPrepare: publicProcedure.input(validraCartPrepareInput).mutation(async({input,ctx})=>{
      const access=await authorizeValidraCartRequest(input,"start",ctx.req);
      const {resolveValidraCartQuote}=await import("./validraCartQuote");
      const {loadValidraItemRequirements}=await import("./validraCartForms");
      const quote=await resolveValidraCartQuote({...input,phone:access.phone});
      const requirements=await loadValidraItemRequirements(quote.items);
      return {amountCents:quote.amountCents,subtotalCents:quote.subtotalCents,couponCents:quote.couponCents,
        resellerCents:quote.resellerCents,items:quote.items.map(item=>({service:item.serviceName,option:item.serviceOption,
          amountCents:item.amountCents})),requirements};
    }),
    validraCartSubmit: publicProcedure.input(validraCartSubmitInput).mutation(async({input,ctx})=>{
      const access=await authorizeValidraCartRequest(input,input.action,ctx.req);
      const {checkoutPublicValidraCart}=await import("./validraCartPublic");
      const identity={externalId:input.externalId,cpToken:input.cpToken,phone:access.phone};
      if(input.action==="resume")return checkoutPublicValidraCart(identity,access.allowNew);
      return checkoutPublicValidraCart({...identity,items:input.items,forms:input.forms,
        couponCode:input.couponCode,expectedAmountCents:input.expectedAmountCents},access.allowNew);
    }),
    validraCartUploadDocument: publicProcedure.input(validraCartDocumentInput).mutation(async({input,ctx})=>{
      const access=await authorizeValidraCartRequest(input,"start",ctx.req);
      const [spec]=await (await import("./validraCartForms")).loadValidraItemRequirements([input.item]);
      const document=spec?.documents.find(doc=>doc.fieldId===input.fieldId);
      if(!document)throw new TRPCError({code:"BAD_REQUEST",message:"Documento não solicitado para esta opção."});
      const {createValidraDocumentUpload}=await import("./validraDocumentStorage");
      const {validraCartDocumentScopeLabel}=await import("../shared/validraCartCheckoutFlow");
      const label=validraCartDocumentScopeLabel({externalId:input.externalId,itemIndex:input.itemIndex,
        productId:input.item.productId,optionId:input.item.optionId,fieldId:document.fieldId});
      const uploaded=await createValidraDocumentUpload(access.phone,label,input.data);
      return {fileKey:uploaded.fileKey,mimeType:uploaded.mimeType};
    }),
    validraCartUploadAudio: publicProcedure.input(validraCartAudioInput).mutation(async({input,ctx})=>{
      const access=await authorizeValidraCartRequest(input,"start",ctx.req);
      const [spec]=await (await import("./validraCartForms")).loadValidraItemRequirements([input.item]);
      const question=spec?.questions.find(q=>q.id===input.questionId&&q.fieldType==="audio");
      if(!question?.audio)throw new TRPCError({code:"BAD_REQUEST",message:"Áudio não solicitado para esta opção."});
      return (await import("./validraDocumentStorage")).createValidraAudioUpload(access.phone,{
        flowId:input.flowId,itemIndex:input.itemIndex,productId:input.item.productId,optionId:input.item.optionId,
        questionId:input.questionId,
      },input.source,input.data,question.audio);
    }),
    reviewPrivateGiftAttempt: publicProcedure.input(z.object({
      cpToken:z.string().min(32).max(256),phone:z.string().min(8).max(32),attemptId:z.string().min(1).max(64)
    })).mutation(async({input})=>await (await import("./validraCommercial")).reviewPrivateGiftAttempt(input)),
    validraCheckoutSelection: publicProcedure.input(z.object({
      cpToken:z.string().min(32).max(256),phone:z.string().min(8).max(32),
      productId:z.number().int().positive(),optionId:z.number().int().positive(),
      priceModelId:z.number().int().positive().optional(),warrantyTierId:z.number().int().positive().optional(),couponCode:z.string().trim().min(1).max(64).optional(),
      expectedAmountCents:z.number().int().min(51).max(2147483647).optional()
    })).mutation(async({input})=>await (await import("./validraCommercial")).selectValidraCheckout(input)),
    validraPilotEligibility: publicProcedure.input(z.object({
      cpToken:z.string().min(32).max(256),phone:z.string().min(8).max(32),
      productId:z.number().int().positive(),optionId:z.number().int().positive(),
      priceModelId:z.number().int().positive().optional(),warrantyTierId:z.number().int().positive().optional()
    })).mutation(async({input})=>{const grantId=await (await import("./validraPilot")).validraPilotEligible(input);return {eligible:Boolean(grantId),grantId};}),
    validraPilotStatus: adminProcedure.query(async()=>{
      const pilot=await import("./validraPilot");
      return {enabled:pilot.validraPilotEnabled(),grant:await pilot.getValidraPilotStatus(),products:await pilot.listValidraPilotProducts()};
    }),
    armValidraPilot: adminProcedure.input(z.object({
      phone:z.string().min(8).max(32),productId:z.number().int().positive(),
      maxCents:z.number().int().positive().max(2147483647),editPassword:z.string().min(1)
    })).mutation(async({input})=>{
      if(!isLoanEditPasswordValid(input.editPassword))throw new TRPCError({code:"FORBIDDEN",message:"Senha interna inválida ou não configurada."});
      try{return await (await import("./validraPilot")).armValidraPilot(input);}
      catch{throw new TRPCError({code:"PRECONDITION_FAILED",message:"Não foi possível liberar: confira a conexão, cliente, produto, limite e autorização anterior."});}
    }),
    revokeValidraPilot: adminProcedure.input(z.object({id:z.string().uuid(),editPassword:z.string().min(1)})).mutation(async({input})=>{
      if(!isLoanEditPasswordValid(input.editPassword))throw new TRPCError({code:"FORBIDDEN",message:"Senha interna inválida ou não configurada."});
      return (await import("./validraPilot")).revokeValidraPilot(input.id);
    }),
    validraReadiness: adminProcedure.query(async()=>{
      const {ValidraPayClient,validraApiConfigured}=await import("./validraPay");
      if(!validraApiConfigured())return {ready:false,configured:false,chargesEnabled:false,webhookConfigured:false,validScopes:false};
      try{return {configured:true,...await new ValidraPayClient().checkReadiness()};}
      catch{return {ready:false,configured:true,chargesEnabled:false,webhookConfigured:false,validScopes:false};}
    }),
    setCheckoutProvider: adminProcedure
      .input(z.object({ provider: z.enum(["manual", "validrapay", "validrapay_only"]), editPassword: z.string().min(1) }))
      .mutation(async ({ input }) => {
        if (!isLoanEditPasswordValid(input.editPassword)) throw new TRPCError({ code: "FORBIDDEN", message: "Senha interna inválida ou não configurada." });
        const { COMMERCIAL_PROVIDER_KEY, VALIDRA_COMMERCIAL_READY } = await import("./validraCommercial");
        const { canActivateValidraExclusive } = await import("./checkoutPaymentProvider");
        if(input.provider==="validrapay_only"&&!canActivateValidraExclusive())throw new TRPCError({code:"PRECONDITION_FAILED",message:"Modo exclusivamente automático ainda não liberado."});
        if (input.provider !== "manual" && !VALIDRA_COMMERCIAL_READY) throw new TRPCError({ code: "PRECONDITION_FAILED", message: "ValidraPay ainda não liberada para checkout." });
        if(input.provider!=="manual"){
          try{
            const {ValidraPayClient}=await import("./validraPay");
            if(!(await new ValidraPayClient().checkReadiness()).ready)throw new Error("not_ready");
          }catch{throw new TRPCError({code:"PRECONDITION_FAILED",message:"Credenciais ou webhook da ValidraPay não validados."});}
        }
        const { getDb } = await import("./db");
        if (!await getDb()) throw new TRPCError({ code: "SERVICE_UNAVAILABLE" });
        if(input.provider==="validrapay_only"){
          try{
            await (await import("./validraCartPersistence")).ensureValidraCartStorage();
            await (await import("./validraPrivateStorage")).ensureValidraPrivateStorageReady();
          }catch{throw new TRPCError({code:"PRECONDITION_FAILED",message:"Armazenamento privado do checkout indisponível. Nenhuma configuração foi alterada."});}
        }
        await setSystemConfig(COMMERCIAL_PROVIDER_KEY, input.provider);
        if (await getSystemConfig(COMMERCIAL_PROVIDER_KEY) !== input.provider) throw new TRPCError({ code: "CONFLICT", message: "Não foi possível confirmar a alteração." });
        return { provider: input.provider };
      }),

    authorize: adminProcedure
      .input(z.object({ password: z.string().min(1) }))
      .mutation(({ input }) => {
        if (!isLoanEditPasswordValid(input.password)) {
          throw new TRPCError({ code: "FORBIDDEN", message: "Senha interna inválida ou não configurada." });
        }
        return { ok: true };
      }),

    list: adminProcedure.query(async () => await listPixAccounts()),

    getActive: publicProcedure.query(async () => (await (await import("./validraCommercial")).manualCheckoutAllowed()) ? await getActivePixAccount() : null),

    create: adminProcedure
      .input(z.object({
        editPassword: z.string().min(1),
        label: z.string().min(1),
        pixKey: z.string().min(1),
        pixType: z.string().min(1),
        pixName: z.string().min(1),
        pixBank: z.string().default(''),
      }))
      .mutation(async ({ input }) => {
        if (!isLoanEditPasswordValid(input.editPassword)) {
          throw new TRPCError({ code: "FORBIDDEN", message: "Senha interna inválida ou não configurada." });
        }
        const { editPassword: _editPassword, ...data } = input;
        const account = await createPixAccount(data);
        return { success: true, account };
      }),

    update: adminProcedure
      .input(z.object({
        id: z.number(),
        editPassword: z.string().min(1),
        label: z.string().optional(),
        pixKey: z.string().optional(),
        pixType: z.string().optional(),
        pixName: z.string().optional(),
        pixBank: z.string().optional(),
      }))
      .mutation(async ({ input }) => {
        if (!isLoanEditPasswordValid(input.editPassword)) {
          throw new TRPCError({ code: "FORBIDDEN", message: "Senha interna inválida ou não configurada." });
        }
        const { id, editPassword: _editPassword, ...data } = input;
        await updatePixAccount(id, data);
        return { success: true };
      }),

    setActive: adminProcedure
      .input(z.object({ id: z.number(), editPassword: z.string().min(1) }))
      .mutation(async ({ input }) => {
        if (!isLoanEditPasswordValid(input.editPassword)) {
          throw new TRPCError({ code: "FORBIDDEN", message: "Senha interna inválida ou não configurada." });
        }
        if(!(await (await import("./validraCommercial")).manualCheckoutAllowed())) throw new TRPCError({code:"PRECONDITION_FAILED",message:"Reative o PIX manual antes de selecionar uma conta."});
        await setActivePixAccount(input.id);
        return { success: true };
      }),

    delete: adminProcedure
      .input(z.object({ id: z.number(), editPassword: z.string().min(1) }))
      .mutation(async ({ input }) => {
        if (!isLoanEditPasswordValid(input.editPassword)) {
          throw new TRPCError({ code: "FORBIDDEN", message: "Senha interna inválida ou não configurada." });
        }
        await deletePixAccount(input.id);
        return { success: true };
      }),

    generateQRCodeImage: publicProcedure
      .input(z.object({
        pixKey: z.string().min(1),
        pixName: z.string().min(1),
        amount: z.string().optional(),
      }))
      .mutation(async ({ input }) => {
        try {
          const QRCode = require('qrcode');
          const { storagePut } = await import('./storage');

          // Gerar payload PIX
          const sanitize = (str: string, maxLen: number) => str
            .normalize('NFD').replace(/[\u0300-\u036f]/g, '')
            .replace(/[^a-zA-Z0-9 ]/g, '').substring(0, maxLen).trim();
          const emvField = (id: string, value: string) => { const len = String(value.length).padStart(2, '0'); return `${id}${len}${value}`; };

          let formattedKey = input.pixKey.trim();
          const isPhone = /(^|\+?55)?(\d{10,11})$/.test(formattedKey.replace(/[\s\-\(\)]/g, ''));
          const isCpf = /^\d{3}\.?\d{3}\.?\d{3}-?\d{2}$/.test(formattedKey);
          const isCnpj = /^\d{2}\.?\d{3}\.?\d{3}\/?\d{4}-?\d{2}$/.test(formattedKey);

          if (isPhone) {
            const digits = formattedKey.replace(/\D/g, '');
            formattedKey = digits.startsWith('55') && digits.length >= 12 ? '+' + digits : '+55' + digits;
          } else if (isCpf || isCnpj) {
            formattedKey = formattedKey.replace(/\D/g, '');
          }

          const pixKeyField = emvField('01', formattedKey);
          const gui = emvField('00', 'BR.GOV.BCB.PIX');
          const merchantAccountInfo = emvField('26', gui + pixKeyField);
          const merchantName = sanitize(input.pixName, 25);
          const merchantCity = sanitize('SAO PAULO', 15);

          let payload = '000201' + merchantAccountInfo + '52040000' + '5303986';
          if (input.amount) {
            const numericAmount = parseFloat(input.amount.replace(/[^0-9,]/g, '').replace(',', '.'));
            if (!Number.isNaN(numericAmount) && numericAmount > 0) {
              payload += emvField('54', numericAmount.toFixed(2));
            }
          }
          payload += '5802BR' + emvField('59', merchantName) + emvField('60', merchantCity) + emvField('62', emvField('05', '***'));
          payload += '6304';

          let crc = 0xFFFF;
          for (let i = 0; i < payload.length; i++) {
            crc ^= payload.charCodeAt(i) << 8;
            for (let j = 0; j < 8; j++) { crc = (crc & 0x8000) ? (crc << 1) ^ 0x1021 : crc << 1; }
            crc &= 0xFFFF;
          }
          const pixPayload = payload + crc.toString(16).toUpperCase().padStart(4, '0');

          // Gerar QR Code como PNG
          const qrBuffer = await QRCode.toBuffer(pixPayload, {
            errorCorrectionLevel: 'M',
            type: 'image/png',
            width: 300,
            margin: 1,
            color: { dark: '#1e1b4b', light: '#ffffff' },
          });

          // Salvar em S3
          const timestamp = Date.now();
          const fileKey = `pix-qrcodes/${timestamp}-qrcode.png`;
          const { url } = await storagePut(fileKey, qrBuffer, 'image/png');

          return { success: true, url, fileKey };
        } catch (err: any) {
          console.error('[PIX QR Code Generation Error]:', err);
          throw new TRPCError({ code: 'INTERNAL_SERVER_ERROR', message: 'Falha ao gerar QR Code' });
        }
      }),
  }),

  // â"â‚¬â"â‚¬â"â‚¬ Controle Financeiro â"â‚¬â"â‚¬â"â‚¬â"â‚¬â"â‚¬â"â‚¬â"â‚¬â"â‚¬â"â‚¬â"â‚¬â"â‚¬â"â‚¬â"â‚¬â"â‚¬â"â‚¬â"â‚¬â"â‚¬â"â‚¬â"â‚¬â"â‚¬â"â‚¬â"â‚¬â"â‚¬â"â‚¬â"â‚¬â"â‚¬â"â‚¬â"â‚¬â"â‚¬â"â‚¬â"â‚¬â"â‚¬â"â‚¬â"â‚¬â"â‚¬â"â‚¬â"â‚¬â"â‚¬â"â‚¬â"â‚¬â"â‚¬â"â‚¬â"â‚¬â"â‚¬â"â‚¬â"â‚¬â"â‚¬â"â‚¬â"â‚¬â"â‚¬â"â‚¬â"â‚¬
  financial: router({
    // Resumo financeiro (métricas)
    summary: adminProcedure
      .input(z.object({ startDate: z.number().optional(), endDate: z.number().optional() }))
      .query(async ({ input }) => {
        return await getFinancialSummary(input.startDate, input.endDate);
      }),

    // Listar vendas com filtros
    list: adminProcedure
      .input(z.object({
        status: z.string().optional(),
        startDate: z.number().optional(),
        endDate: z.number().optional(),
        search: z.string().optional(),
        limit: z.number().optional().default(100),
        offset: z.number().optional().default(0),
      }))
      .query(async ({ input }) => {
        return await listFinancialSales(input);
      }),

    // Fluxo de caixa agrupado
    cashFlow: adminProcedure
      .input(z.object({
        groupBy: z.enum(['day', 'week', 'month', 'year']).default('month'),
        startDate: z.number().optional(),
        endDate: z.number().optional(),
      }))
      .query(async ({ input }) => {
        return await getCashFlow(input.groupBy, input.startDate, input.endDate);
      }),

    // Criar venda manual
    create: adminProcedure
      .input(z.object({
        customerName: z.string(),
        customerPhone: z.string().optional().default(''),
        productName: z.string(),
        productOption: z.string().optional().default(''),
        saleValue: z.number(), // centavos
        costValue: z.number().optional().default(0),
        paymentMethod: z.string().optional().default('pix'),
        status: z.enum(['pendente', 'pago', 'cancelado']).optional().default('pendente'),
        saleDate: z.number().optional(),
        receivedDate: z.number().nullable().optional(),
        notes: z.string().nullable().optional(),
      }))
      .mutation(async ({ input }) => {
        const sale = await createFinancialSale({
          ...input,
          registrationId: null,
          saleDate: input.saleDate ?? Date.now(),
          receivedDate: input.receivedDate ?? null,
          notes: input.notes ?? null,
        });
        return { success: true, sale };
      }),

    // Atualizar venda
    update: adminProcedure
      .input(z.object({
        id: z.number(),
        customerName: z.string().optional(),
        customerPhone: z.string().optional(),
        productName: z.string().optional(),
        productOption: z.string().optional(),
        saleValue: z.number().optional(),
        costValue: z.number().optional(),
        paymentMethod: z.string().optional(),
        status: z.enum(['pendente', 'pago', 'cancelado']).optional(),
        saleDate: z.number().optional(),
        receivedDate: z.number().nullable().optional(),
        notes: z.string().nullable().optional(),
      }))
      .mutation(async ({ input }) => {
        const { id, ...data } = input;
        // Se marcando como pago e não tem receivedDate, definir agora
        if (data.status === 'pago' && !data.receivedDate) {
          data.receivedDate = Date.now();
        }
        if (data.status === 'cancelado') {
          data.receivedDate = null;
        }
        await updateFinancialSale(id, data);
        return { success: true };
      }),

    // Deletar venda
    delete: adminProcedure
      .input(z.object({ id: z.number() }))
      .mutation(async ({ input }) => {
        await deleteFinancialSale(input.id);
        return { success: true };
      }),

    reset: adminProcedure
      .mutation(async () => {
        await resetFinancialData();
        return { success: true };
      }),
  }),

  // â"â‚¬â"â‚¬â"â‚¬ Links de Indicação por Cliente â"â‚¬â"â‚¬â"â‚¬â"â‚¬â"â‚¬â"â‚¬â"â‚¬â"â‚¬â"â‚¬â"â‚¬â"â‚¬â"â‚¬â"â‚¬â"â‚¬â"â‚¬â"â‚¬â"â‚¬â"â‚¬â"â‚¬â"â‚¬â"â‚¬â"â‚¬â"â‚¬â"â‚¬â"â‚¬â"â‚¬â"â‚¬â"â‚¬â"â‚¬â"â‚¬â"â‚¬â"â‚¬â"â‚¬â"â‚¬â"â‚¬â"â‚¬â"â‚¬â"â‚¬â"â‚¬â"â‚¬
  referral: router({
    // Gerar novo link de indicação para um cliente (admin)
    generateLink: adminProcedure
      .input(z.object({
        customerId: z.number(),
        customerName: z.string(),
        commissionValue: z.number().min(0),
        commissionType: z.enum(['fixed', 'percent']),
        productId: z.number().nullable().optional(),
        productName: z.string().nullable().optional(),
      }))
      .mutation(async ({ input }) => {
        const link = await createReferralLink(input);
        return { success: true, link };
      }),

    // Listar links de um cliente (admin)
    listByCustomer: adminProcedure
      .input(z.object({ customerId: z.number() }))
      .query(async ({ input }) => {
        const links = await listReferralLinksByCustomer(input.customerId);
        const result = await Promise.all(links.map(async (link) => {
          const usages = await listReferralUsagesByLink(link.id);
          return { ...link, usages };
        }));
        return result;
      }),

    // Listar todos os links (admin)
    listAll: adminProcedure
      .query(async () => {
        const links = await listAllReferralLinks();
        const result = await Promise.all(links.map(async (link) => {
          const usages = await listReferralUsagesByLink(link.id);
          return { ...link, usages };
        }));
        return result;
      }),

    // Deletar link (admin)
    deleteLink: adminProcedure
      .input(z.object({ id: z.number() }))
      .mutation(async ({ input }) => {
        await deleteReferralLink(input.id);
        return { success: true };
      }),

    // Ativar/desativar link (admin)
    toggleLink: adminProcedure
      .input(z.object({ id: z.number(), active: z.boolean() }))
      .mutation(async ({ input }) => {
        await toggleReferralLink(input.id, input.active);
        return { success: true };
      }),

    // Marcar comissão como paga (admin)
    markCommissionPaid: adminProcedure
      .input(z.object({ usageId: z.number() }))
      .mutation(async ({ input }) => {
        await markReferralCommissionPaid(input.usageId);
        return { success: true };
      }),

    // Registrar uso de link de indicação (público) — chamado após cadastro bem-sucedido
    recordUsage: publicProcedure
      .input(z.object({
        code: z.string(),
        clientName: z.string(),
        clientPhone: z.string(),
        registrationId: z.number().optional(),
      }))
      .mutation(async ({ input }) => {
        const link = await getReferralLinkByCode(input.code);
        if (!link || !link.active) return { success: false, reason: 'Código inválido ou inativo' };
        // Verificar se o telefone é novo (não pode ser cliente já cadastrado)
        const isNew = await isPhoneNewCustomer(input.clientPhone);
        // Permitir mesmo que não seja novo (pode ter acabado de se cadastrar)
        await recordReferralUsage({
          referralLinkId: link.id,
          registrationId: input.registrationId,
          clientName: input.clientName,
          clientPhone: input.clientPhone,
        });
        return { success: true, isNew };
      }),

    // Iniciar sessão de acesso por link de indicação (público)
    // Cria um registro em accessCodePhones com refCode e refExpiresAt = agora + 30min
    // Retorna um token de sessão para o frontend usar como "senha temporária"
    startRefSession: publicProcedure
      .input(z.object({
        code: z.string(),
        phone: z.string(),
      }))
      .mutation(async ({ input }) => {
        const db = await (await import('./db')).getDb();
        if (!db) return { success: false, reason: 'DB indisponível' };
        const link = await getReferralLinkByCode(input.code);
        if (!link || !link.active) return { success: false, reason: 'Código inválido ou inativo' };
        const phone = input.phone.replace(/\D/g, '');
        const now = Date.now();
        const expiresAt = now + 30 * 60 * 1000; // 30 minutos
        // Verificar se já existe uma sessão ativa para esse telefone com esse link
        const existing = await db.execute(
          sql.raw(`SELECT id, refExpiresAt FROM accessCodePhones WHERE REGEXP_REPLACE(phone,'[^0-9]','') = '${phone}' AND refCode = '${link.code}' ORDER BY accessedAt DESC LIMIT 1`)
        );
        const existingRows = (existing as any)[0] as any[];
        if (existingRows && existingRows.length > 0) {
          const row = existingRows[0];
          const exp = Number(row.refExpiresAt);
          if (exp > now) {
            // Sessão ainda válida
            return { success: true, expiresAt: exp, ownerName: link.customerName, sessionId: row.id };
          }
          // Sessão expirada — não criar nova, exigir senha
          return { success: false, reason: 'Sessão expirada', expired: true };
        }
                  // Criar nova entrada em accessCodePhones usando um código interno VIP.
          // O enum de accessCodes aceita somente general|vip; o código fixo separa
          // a sessão de indicação sem inventar um terceiro tipo no schema.
          let refCodeId = 0;
          try {
            const referralAccessCode = '__referral_link__';
            const gcResult = await db.execute(sql.raw(`SELECT id FROM accessCodes WHERE code = '${referralAccessCode}' LIMIT 1`));
            const gcRows = (gcResult as any)[0] as any[];
            if (gcRows && gcRows.length > 0) {
              refCodeId = Number(gcRows[0].id);
            } else {
              await db.execute(sql.raw(`INSERT INTO accessCodes (code, clientName, type, status, maxUses, currentUses, timeOnly, createdAt) VALUES ('${referralAccessCode}', 'Link de Indicação', 'vip', 'active', 9999, 0, 1, NOW())`));
              const newGc = await db.execute(sql.raw(`SELECT id FROM accessCodes WHERE code = '${referralAccessCode}' LIMIT 1`));
              refCodeId = Number(((newGc as any)[0] as any[])[0]?.id || 0);
            }
          } catch (e) { /* usa 0 */ }

        await db.execute(sql.raw(
          `INSERT INTO accessCodePhones (codeId, phone, consumed, archived, orderSource, accessedAt, refCode, refExpiresAt, refOwnerName)
           VALUES (${refCodeId}, '${phone}', 0, 0, 'auto', NOW(), '${link.code}', ${expiresAt}, '${link.customerName.replace(/'/g, "''")}')`
        ));
        const newRow = await db.execute(sql.raw(`SELECT id FROM accessCodePhones WHERE REGEXP_REPLACE(phone,'[^0-9]','') = '${phone}' AND refCode = '${link.code}' ORDER BY accessedAt DESC LIMIT 1`));
        const sessionId = Number(((newRow as any)[0] as any[])[0]?.id || 0);
        return { success: true, expiresAt, ownerName: link.customerName, sessionId };
      }),

    // Verificar se sessão de link ainda é válida (público)
    checkRefSession: publicProcedure
      .input(z.object({ phone: z.string(), code: z.string() }))
      .query(async ({ input }) => {
        const db = await (await import('./db')).getDb();
        if (!db) return { valid: false };
        const phone = input.phone.replace(/\D/g, '');
        const now = Date.now();
        const result = await db.execute(
          sql.raw(`SELECT id, refExpiresAt, refOwnerName FROM accessCodePhones WHERE REGEXP_REPLACE(phone,'[^0-9]','') = '${phone}' AND refCode = '${input.code}' ORDER BY accessedAt DESC LIMIT 1`)
        );
        const rows = (result as any)[0] as any[];
        if (!rows || rows.length === 0) return { valid: false };
        const exp = Number(rows[0].refExpiresAt);
        if (exp > now) return { valid: true, expiresAt: exp, ownerName: rows[0].refOwnerName, sessionId: rows[0].id };
        return { valid: false, expired: true };
      }),

    // Validar código de indicação (público) — verifica se código existe e se telefone é novo
    validateCode: publicProcedure
      .input(z.object({ code: z.string(), phone: z.string().optional() }))
      .query(async ({ input }) => {
        const link = await getReferralLinkByCode(input.code);
        if (!link || !link.active) return { valid: false, reason: 'Código inválido ou inativo' };
        if (input.phone) {
          const isNew = await isPhoneNewCustomer(input.phone);
          if (!isNew) return { valid: false, reason: 'Este número já possui cadastro' };
        }
        return {
          valid: true,
          link: {
            id: link.id,
            code: link.code,
            customerName: link.customerName,
            commissionValue: link.commissionValue,
            commissionType: link.commissionType,
          },
        };
      }),
    // Adicionar indicação manual a um link (admin)
    addManualUsage: adminProcedure
      .input(z.object({
        linkId: z.number(),
        clientName: z.string().min(1),
        clientPhone: z.string().min(1),
      }))
      .mutation(async ({ input }) => {
        const cleanPhone = input.clientPhone.trim().replace(/\D/g, '');
        await recordReferralUsage({
          referralLinkId: input.linkId,
          registrationId: undefined,
          clientName: input.clientName.trim(),
          clientPhone: cleanPhone,
        });
        // Buscar o dono do link para pegar nome e telefone do indicador
        const db2 = await import('./db');
        const allLinks = await db2.listAllReferralLinks();
        const link = allLinks.find(l => l.id === input.linkId);
        if (link) {
          const allCustomers = await db2.listCustomers();
          const owner = allCustomers.find(c => c.id === link.customerId);
          if (owner) {
            // Atualizar o cadastro do cliente indicado com os dados do indicador
            const indicado = await db2.getCustomerByPhone(cleanPhone);
            if (indicado && !indicado.referredBy) {
              await db2.updateCustomer(indicado.id, {
                referredBy: owner.name,
                referredByPhone: owner.phone,
              });
            }
          }
        }
        return { success: true };
      }),
  }),

  // === FORMULÂRIO DINÂMICO - TELA DE ACOMPANHAMENTO ===
  trackingQuestions: router({
    // Admin: listar todas as perguntas
    list: adminProcedure.query(async () => {
      return await listTrackingQuestions();
    }),

    // Público: listar perguntas ativas (para o cliente responder)
    listActive: publicProcedure.query(async () => {
      return await listActiveTrackingQuestions();
    }),

    // Admin: criar nova pergunta
    create: adminProcedure
      .input(z.object({
        text: z.string().min(1).max(512),
        options: z.array(z.object({
          label: z.string().min(1),
          color: z.string().optional(),
          blocking: z.boolean().optional(),
        })).min(1),
        showOnce: z.boolean().optional(),
        sortOrder: z.number().optional(),
      }))
      .mutation(async ({ input }) => {
        const q = await createTrackingQuestion({
          text: input.text,
          options: JSON.stringify(input.options),
          showOnce: input.showOnce ? 1 : 0,
          sortOrder: input.sortOrder ?? 0,
        });
        return { success: true, question: q };
      }),

    // Admin: editar pergunta
    update: adminProcedure
      .input(z.object({
        id: z.number(),
        text: z.string().min(1).max(512).optional(),
        options: z.array(z.object({
          label: z.string().min(1),
          color: z.string().optional(),
          blocking: z.boolean().optional(),
        })).optional(),
        showOnce: z.boolean().optional(),
        sortOrder: z.number().optional(),
      }))
      .mutation(async ({ input }) => {
        const data: Record<string, unknown> = {};
        if (input.text !== undefined) data.text = input.text;
        if (input.options !== undefined) data.options = JSON.stringify(input.options);
        if (input.showOnce !== undefined) data.showOnce = input.showOnce ? 1 : 0;
        if (input.sortOrder !== undefined) data.sortOrder = input.sortOrder;
        await updateTrackingQuestion(input.id, data as Parameters<typeof updateTrackingQuestion>[1]);
        return { success: true };
      }),

    // Admin: excluir pergunta
    delete: adminProcedure
      .input(z.object({ id: z.number() }))
      .mutation(async ({ input }) => {
        await deleteTrackingQuestion(input.id);
        return { success: true };
      }),

    // Admin: ativar/desativar pergunta
    toggle: adminProcedure
      .input(z.object({ id: z.number(), isActive: z.boolean() }))
      .mutation(async ({ input }) => {
        await toggleTrackingQuestion(input.id, input.isActive ? 1 : 0);
        return { success: true };
      }),

    // Público: salvar resposta do cliente
    saveAnswer: publicProcedure
      .input(z.object({
        orderId: z.number(),
        customerId: z.number().optional(),
        questionId: z.number(),
        questionText: z.string(),
        answer: z.string().min(1),
      }))
      .mutation(async ({ input }) => {
        await saveTrackingAnswer(input);
        return { success: true };
      }),

    // Público/Admin: buscar respostas de um pedido
    getAnswersByOrder: publicProcedure
      .input(z.object({ orderId: z.number() }))
      .query(async ({ input }) => {
        return await getTrackingAnswersByOrder(input.orderId);
      }),

    // Admin: enviar pergunta para um pedido específico
    assignToOrder: adminProcedure
      .input(z.object({
        orderId: z.number(),
        questionId: z.number(),
        questionText: z.string().min(1).max(512),
        questionOptions: z.string(),
      }))
      .mutation(async ({ input }) => {
        const assignment = await assignTrackingQuestion({
          orderId: input.orderId,
          questionId: input.questionId,
          questionText: input.questionText,
          questionOptions: input.questionOptions,
        });
        return { success: true, assignment };
      }),

    // Público/Admin: buscar perguntas enviadas para um pedido
    getAssignments: publicProcedure
      .input(z.object({ orderId: z.number() }))
      .query(async ({ input }) => {
        return await getAssignmentsByOrder(input.orderId);
      }),

    // Público: salvar resposta de uma pergunta enviada individualmente
    saveAssignmentAnswer: publicProcedure
      .input(z.object({
        orderId: z.number(),
        questionId: z.number(),
        answer: z.string().min(1),
      }))
      .mutation(async ({ input }) => {
        await saveAssignmentAnswer(input.orderId, input.questionId, input.answer);
        return { success: true };
      }),

    // Admin: remover pergunta enviada para um pedido
    deleteAssignment: adminProcedure
      .input(z.object({ id: z.number() }))
      .mutation(async ({ input }) => {
        await deleteAssignment(input.id);
        return { success: true };
      }),
  }),

  // === FOTO PROTEGIDA ===
  protectedPhotos: router({
    // Público: buscar todas as fotos ativas (em ordem)
    getActive: publicProcedure.query(async () => {
      const all = await listProtectedPhotos();
      return all.filter(p => p.isActive === 1);
    }),

    // Público: verificar se telefone tem acesso (número cadastrado) e registrar o acesso
    checkAccess: publicProcedure
      .input(z.object({ phone: z.string().min(1), photoId: z.number().optional() }))
      .query(async ({ input, ctx }) => {
        const hasAccess = await isPhoneRegistered(input.phone);
        if (hasAccess && input.photoId) {
          const ip = ctx.req.headers['x-forwarded-for']?.toString().split(',')[0] || ctx.req.socket?.remoteAddress || undefined;
          logPhotoAccess(input.phone, input.photoId, ip).catch(() => {});
        }
        return { hasAccess };
      }),

    // Público: registrar acesso (chamado após autenticação bem-sucedida)
    logAccess: publicProcedure
      .input(z.object({ phone: z.string().min(1), photoId: z.number() }))
      .mutation(async ({ input, ctx }) => {
        const ip = ctx.req.headers['x-forwarded-for']?.toString().split(',')[0] || ctx.req.socket?.remoteAddress || undefined;
        await logPhotoAccess(input.phone.replace(/\D/g, ''), input.photoId, ip).catch(() => {});
        return { success: true };
      }),

    // Admin: listar logs de acesso
    listAccessLogs: adminProcedure
      .input(z.object({ photoId: z.number().optional() }))
      .query(async ({ input }) => {
        return await listPhotoAccessLogs(input.photoId);
      }),

    // Admin: limpar logs de acesso
    clearAccessLogs: adminProcedure
      .input(z.object({ photoId: z.number() }))
      .mutation(async ({ input }) => {
        await clearPhotoAccessLogs(input.photoId);
        return { success: true };
      }),

    // Admin: listar todas as fotos
    list: adminProcedure.query(async () => {
      return await listProtectedPhotos();
    }),

    // Admin: fazer upload de foto protegida
    upload: adminProcedure
      .input(z.object({
        title: z.string().min(1).max(256),
        message: z.string().min(1),
        imageData: z.string().min(1), // base64
        mimeType: z.string().default('image/jpeg'),
      }))
      .mutation(async ({ input }) => {
        const buffer = Buffer.from(input.imageData, 'base64');
        const ext = input.mimeType.split('/')[1] || 'jpg';
        const key = `protected-photos/${Date.now()}.${ext}`;
        const { url } = await storagePut(key, buffer, input.mimeType);
        const photo = await createProtectedPhoto({
          title: input.title,
          message: input.message,
          imageUrl: url,
          imageKey: key,
        });
        return { success: true, photo };
      }),

    // Admin: ativar/desativar foto
    toggle: adminProcedure
      .input(z.object({ id: z.number(), isActive: z.boolean() }))
      .mutation(async ({ input }) => {
        await toggleProtectedPhoto(input.id, input.isActive ? 1 : 0);
        return { success: true };
      }),

    // Admin: deletar foto
    delete: adminProcedure
      .input(z.object({ id: z.number() }))
      .mutation(async ({ input }) => {
        await deleteProtectedPhoto(input.id);
        return { success: true };
      }),

    // Admin: reordenar fotos
    reorder: adminProcedure
      .input(z.object({ id: z.number(), direction: z.enum(['up', 'down']) }))
      .mutation(async ({ input }) => {
        await reorderProtectedPhoto(input.id, input.direction);
        return { success: true };
      }),

    // Admin: atualizar título e mensagem
    update: adminProcedure
      .input(z.object({
        id: z.number(),
        title: z.string().min(1).max(256).optional(),
        message: z.string().min(1).optional(),
      }))
      .mutation(async ({ input }) => {
        const db = (await import('./db')).getDb;
        // Update inline
        const { eq: eqOp } = await import('drizzle-orm');
        const { protectedPhotos: tbl } = await import('../drizzle/schema');
        const dbConn = await db();
        if (dbConn && (input.title || input.message)) {
          const upd: Record<string, string> = {};
          if (input.title) upd.title = input.title;
          if (input.message) upd.message = input.message;
          await dbConn.update(tbl).set(upd).where(eqOp(tbl.id, input.id));
        }
        return { success: true };
      }),
  }),

  // === FAQ / CAIXA DE AJUDA ===
  faq: router({
    // Público: obter configuração e perguntas ativas
    getPublic: publicProcedure.query(async () => {
      const config = await getFaqConfig();
      const items = await listFaqItems();
      return {
        config: config ?? {
          id: 0, title: 'Tire suas dúvidas antes de finalizar seu pedido',
          subtitle: null, buttonLabel: 'Tire suas dúvidas',
          buttonColor: '#8b5cf6', buttonTextColor: '#ffffff',
          headerColor: '#1e1b4b', headerTextColor: '#ffffff',
          accentColor: '#8b5cf6', enabled: 1, updatedAt: new Date(),
        },
        items: items.filter(i => i.enabled === 1),
      };
    }),

    // Admin: obter tudo (incluindo desativados)
    getAdmin: adminProcedure.query(async () => {
      const config = await getFaqConfig();
      const items = await listFaqItems();
      return { config, items };
    }),

    // Admin: atualizar configuração
    updateConfig: adminProcedure
      .input(z.object({
        title: z.string().min(1).max(256).optional(),
        subtitle: z.string().max(512).nullable().optional(),
        buttonLabel: z.string().min(1).max(128).optional(),
        buttonColor: z.string().max(32).optional(),
        buttonTextColor: z.string().max(32).optional(),
        headerColor: z.string().max(32).optional(),
        headerTextColor: z.string().max(32).optional(),
        accentColor: z.string().max(32).optional(),
        enabled: z.number().optional(),
      }))
      .mutation(async ({ input }) => {
        await updateFaqConfig(input);
        return { success: true };
      }),

    // Admin: criar pergunta
    createItem: adminProcedure
      .input(z.object({
        question: z.string().min(1),
        answer: z.string().min(1),
        order: z.number().optional(),
      }))
      .mutation(async ({ input }) => {
        const item = await createFaqItem(input.question, input.answer, input.order);
        return { success: true, item };
      }),

    // Admin: atualizar pergunta
    updateItem: adminProcedure
      .input(z.object({
        id: z.number(),
        question: z.string().min(1).optional(),
        answer: z.string().min(1).optional(),
        order: z.number().optional(),
        enabled: z.number().optional(),
      }))
      .mutation(async ({ input }) => {
        const { id, ...data } = input;
        await updateFaqItem(id, data);
        return { success: true };
      }),

    // Admin: excluir pergunta
    deleteItem: adminProcedure
      .input(z.object({ id: z.number() }))
      .mutation(async ({ input }) => {
        await deleteFaqItem(input.id);
        return { success: true };
      }),

    // Admin: reordenar perguntas
    reorder: adminProcedure
      .input(z.object({ items: z.array(z.object({ id: z.number(), order: z.number() })) }))
      .mutation(async ({ input }) => {
        await reorderFaqItems(input.items);
        return { success: true };
      }),
  }),

  // ===================== PASTAS PERSONALIZADAS =====================
  folders: router({
    // Listar todas as pastas personalizadas (com contagem de pedidos)
    list: adminProcedure.query(async () => {
      const { getDb } = await import('./db');
      const { sql } = await import('drizzle-orm');
      const dbInst = await getDb();
      if (!dbInst) return [];
      const result = await dbInst.execute(sql`
        SELECT cf.id, cf.name, cf.icon, cf.color, cf.sortOrder, cf.hidden, cf.createdAt,
               COUNT(cfo.id) AS orderCount
        FROM customFolders cf
        LEFT JOIN customFolderOrders cfo ON cfo.folderId = cf.id
        GROUP BY cf.id, cf.name, cf.icon, cf.color, cf.sortOrder, cf.hidden, cf.createdAt
        ORDER BY cf.sortOrder ASC, cf.createdAt ASC
      `);
      const rows = (result as any)[0] as any[];
      return (rows || []).map((r: any) => ({ ...r, orderCount: Number(r.orderCount ?? 0) }));
    }),

    // Criar nova pasta
    create: adminProcedure
      .input(z.object({ name: z.string().min(1).max(128), icon: z.string().optional(), color: z.string().optional() }))
      .mutation(async ({ input }) => {
        const { getDb } = await import('./db');
        const { customFolders: customFoldersTable } = await import('../drizzle/schema');
        const dbInst = await getDb();
        if (!dbInst) throw new Error('DB not available');
        const [result] = await dbInst.insert(customFoldersTable).values({
          name: input.name,
          icon: input.icon ?? 'Í°Å¸"Â',
          color: input.color ?? '#8b5cf6',
          sortOrder: 0,
        });
        return { id: (result as any).insertId, name: input.name, icon: input.icon ?? 'Í°Å¸"Â', color: input.color ?? '#8b5cf6' };
      }),

    // Renomear/editar pasta
    update: adminProcedure
      .input(z.object({ id: z.number(), name: z.string().min(1).max(128).optional(), icon: z.string().optional(), color: z.string().optional() }))
      .mutation(async ({ input }) => {
        const { getDb } = await import('./db');
        const { customFolders: customFoldersTable } = await import('../drizzle/schema');
        const { eq } = await import('drizzle-orm');
        const dbInst = await getDb();
        if (!dbInst) throw new Error('DB not available');
        const { id, ...data } = input;
        await dbInst.update(customFoldersTable).set(data).where(eq(customFoldersTable.id, id));
        return { success: true };
      }),

    // Deletar pasta
    delete: adminProcedure
      .input(z.object({ id: z.number() }))
      .mutation(async ({ input }) => {
        const { getDb } = await import('./db');
        const { customFolders: customFoldersTable, customFolderOrders: customFolderOrdersTable } = await import('../drizzle/schema');
        const { eq } = await import('drizzle-orm');
        const dbInst = await getDb();
        if (!dbInst) throw new Error('DB not available');
        await dbInst.delete(customFolderOrdersTable).where(eq(customFolderOrdersTable.folderId, input.id));
        await dbInst.delete(customFoldersTable).where(eq(customFoldersTable.id, input.id));
        return { success: true };
      }),

    // Mover pedido para pasta
    moveOrder: adminProcedure
      .input(z.object({ folderId: z.number(), registrationId: z.number(), subOrderIndex: z.number().default(0) }))
      .mutation(async ({ input }) => {
        const { getDb } = await import('./db');
        const { customFolderOrders: customFolderOrdersTable } = await import('../drizzle/schema');
        const { eq, and } = await import('drizzle-orm');
        const dbInst = await getDb();
        if (!dbInst) throw new Error('DB not available');
        // Remove de qualquer outra pasta primeiro
        await dbInst.delete(customFolderOrdersTable).where(
          and(
            eq(customFolderOrdersTable.registrationId, input.registrationId),
            eq(customFolderOrdersTable.subOrderIndex, input.subOrderIndex)
          )
        );
        await dbInst.insert(customFolderOrdersTable).values({
          folderId: input.folderId,
          registrationId: input.registrationId,
          subOrderIndex: input.subOrderIndex,
        });
        return { success: true };
      }),

    // Remover pedido da pasta (volta para ativos)
    removeOrder: adminProcedure
      .input(z.object({ registrationId: z.number(), subOrderIndex: z.number().default(0) }))
      .mutation(async ({ input }) => {
        const { getDb } = await import('./db');
        const { customFolderOrders: customFolderOrdersTable } = await import('../drizzle/schema');
        const { eq, and } = await import('drizzle-orm');
        const dbInst = await getDb();
        if (!dbInst) throw new Error('DB not available');
        await dbInst.delete(customFolderOrdersTable).where(
          and(
            eq(customFolderOrdersTable.registrationId, input.registrationId),
            eq(customFolderOrdersTable.subOrderIndex, input.subOrderIndex)
          )
        );
        return { success: true };
      }),

    // Listar pedidos de uma pasta
    listOrders: adminProcedure
      .input(z.object({ folderId: z.number() }))
      .query(async ({ input }) => {
        const { getDb } = await import('./db');
        const { sql } = await import('drizzle-orm');
        const dbInst = await getDb();
        if (!dbInst) return [];

        // Buscar os registrationIds desta pasta
        const folderOrdersResult = await dbInst.execute(
          sql.raw(`SELECT registrationId, subOrderIndex FROM customFolderOrders WHERE folderId = ${input.folderId}`)
        );
        const folderOrders = (folderOrdersResult as any)[0] as Array<{ registrationId: number; subOrderIndex: number }>;
        if (!folderOrders || folderOrders.length === 0) return [];

        const idsList = folderOrders.map((fo: any) => fo.registrationId).join(',');
        const subOrderMap = new Map(folderOrders.map((fo: any) => [fo.registrationId, fo.subOrderIndex]));

        // Buscar dados completos do cliente (mesma lógica do listOrders principal)
        const acpResult = await dbInst.execute(sql.raw(`
          SELECT
            acp.id,
            acp.codeId,
            acp.phone,
            UNIX_TIMESTAMP(acp.accessedAt) * 1000 AS accessedAt,
            acp.consumed,
            acp.orderSource,
            c.id as customerId,
            c.email as customerEmail,
            c.name as customerName,
            c.city as customerCity,
            c.uf as customerUf,
            c.profilePhotoUrl as profilePhotoUrl,
            c.customerNumber as customerNumber
          FROM accessCodePhones acp
          LEFT JOIN customers c ON REGEXP_REPLACE(c.phone, '[^0-9]', '') = REGEXP_REPLACE(acp.phone, '[^0-9]', '')
          WHERE acp.id IN (${idsList})
        `));
        const acpRows = (acpResult as any)[0] as any[];
        if (!acpRows || acpRows.length === 0) return [];

        // Buscar último status e dados do serviço para cada registrationId
        const histResult = await dbInst.execute(sql.raw(`
          SELECT h.registrationId, h.status, h.serviceName, h.serviceOption, h.orderNumber, h.answers,
                 UNIX_TIMESTAMP(h.createdAt) * 1000 AS latestStatusAt
          FROM orderStatusHistory h
          INNER JOIN (
            SELECT registrationId, MAX(createdAt) AS maxCreatedAt
            FROM orderStatusHistory
            WHERE registrationId IN (${idsList})
            GROUP BY registrationId
          ) latest ON h.registrationId = latest.registrationId AND h.createdAt = latest.maxCreatedAt
        `));
        const histRows = (histResult as any)[0] as any[];
        const histMap = new Map(histRows.map((h: any) => [Number(h.registrationId), h]));

        const cpfMetadata = await getCpfVaultOrderMetadata(dbInst, acpRows.map((acp: any) => ({
          registrationId: Number(acp.id), subOrderIndex: Number(subOrderMap.get(Number(acp.id)) ?? 0),
        })));
        const results = acpRows.map((acp: any) => {
          const hist = histMap.get(Number(acp.id)) || {};
          const subOrderIndex = subOrderMap.get(Number(acp.id)) ?? 0;
          return {
            id: acp.id,
            registrationId: acp.id,
            orderRootId: cpfMetadata.get(`${Number(acp.id)}_${subOrderIndex}`)?.orderRootId ?? null,
            cpfVaultOrderNumber: cpfMetadata.get(`${Number(acp.id)}_${subOrderIndex}`)?.cpfVaultOrderNumber ?? null,
            customerPhone: acp.phone,
            customerName: acp.customerName || null,
            customerNumber: acp.customerNumber || null,
            city: acp.customerCity || null,
            uf: acp.customerUf || null,
            email: acp.customerEmail || null,
            profilePhotoUrl: acp.profilePhotoUrl || null,
            serviceName: hist.serviceName || null,
            serviceOption: hist.serviceOption || null,
            orderNumber: hist.orderNumber || null,
            answers: hist.answers || null,
            latestStatus: hist.status || null,
            latestStatusAt: hist.latestStatusAt || acp.accessedAt,
            accessedAt: acp.accessedAt,
            note: null,
            subOrderIndex,
            folderId: input.folderId,
          };
        });
        return results;
      }),
  }),

  // ===================== CONFIGURAÍ"¡ÍÆ’O DAS PASTAS FIXAS =====================
  folderConfig: router({
    // Buscar configurações de todas as pastas fixas
    getAll: adminProcedure.query(async () => {
      const { getDb } = await import('./db');
      const { folderConfig: folderConfigTable } = await import('../drizzle/schema');
      const { asc } = await import('drizzle-orm');
      const dbInst = await getDb();
      if (!dbInst) return {};
      const rows = await dbInst.select().from(folderConfigTable).orderBy(asc(folderConfigTable.tabOrder));
      const result: Record<string, { id: number; name: string; icon: string; color: string; tabOrder: number; hidden: number }> = {};
      for (const row of rows) {
        result[row.folderKey] = { id: row.id, name: row.name, icon: row.icon ?? 'Í°Å¸"Â', color: row.color ?? '#8b5cf6', tabOrder: row.tabOrder, hidden: row.hidden ?? 0 };
      }
      return result;
    }),

    // Salvar configuração de uma pasta fixa
    save: adminProcedure
      .input(z.object({ folderKey: z.enum(['entregues', 'arquivo', 'rgcnh']), name: z.string().min(1).max(128), icon: z.string().optional(), color: z.string().optional() }))
      .mutation(async ({ input }) => {
        const { getDb } = await import('./db');
        const { folderConfig: folderConfigTable } = await import('../drizzle/schema');
        const { eq } = await import('drizzle-orm');
        const dbInst = await getDb();
        if (!dbInst) throw new Error('DB not available');
        await dbInst.update(folderConfigTable)
          .set({ name: input.name, icon: input.icon ?? 'Í°Å¸"Â', color: input.color ?? '#8b5cf6' })
          .where(eq(folderConfigTable.folderKey, input.folderKey));
        return { success: true };
      }),

    // Ocultar/mostrar pasta fixa
    toggleHiddenFixed: adminProcedure
      .input(z.object({ folderKey: z.enum(['entregues', 'arquivo', 'rgcnh', 'perguntas']), hidden: z.boolean() }))
      .mutation(async ({ input }) => {
        const { getDb } = await import('./db');
        const { folderConfig: folderConfigTable } = await import('../drizzle/schema');
        const { eq } = await import('drizzle-orm');
        const dbInst = await getDb();
        if (!dbInst) throw new Error('DB not available');
        await dbInst.update(folderConfigTable)
          .set({ hidden: input.hidden ? 1 : 0 })
          .where(eq(folderConfigTable.folderKey, input.folderKey));
        return { success: true };
      }),

    // Ocultar/mostrar pasta personalizada
    toggleHiddenCustom: adminProcedure
      .input(z.object({ id: z.number(), hidden: z.boolean() }))
      .mutation(async ({ input }) => {
        const { getDb } = await import('./db');
        const { customFolders: customFoldersTable } = await import('../drizzle/schema');
        const { eq } = await import('drizzle-orm');
        const dbInst = await getDb();
        if (!dbInst) throw new Error('DB not available');
        await dbInst.update(customFoldersTable)
          .set({ hidden: input.hidden ? 1 : 0 })
          .where(eq(customFoldersTable.id, input.id));
        return { success: true };
      }),

    // Reordenar abas (fixas + personalizadas)
    reorderTabs: adminProcedure
      .input(z.object({
        fixedOrder: z.array(z.object({ folderKey: z.string(), tabOrder: z.number() })),
        customOrder: z.array(z.object({ id: z.number(), sortOrder: z.number() })),
      }))
      .mutation(async ({ input }) => {
        const { getDb } = await import('./db');
        const { folderConfig: folderConfigTable, customFolders: customFoldersTable } = await import('../drizzle/schema');
        const { eq } = await import('drizzle-orm');
        const dbInst = await getDb();
        if (!dbInst) throw new Error('DB not available');
        for (const item of input.fixedOrder) {
          await dbInst.update(folderConfigTable)
            .set({ tabOrder: item.tabOrder })
            .where(eq(folderConfigTable.folderKey, item.folderKey));
        }
        for (const item of input.customOrder) {
          await dbInst.update(customFoldersTable)
            .set({ sortOrder: item.sortOrder })
            .where(eq(customFoldersTable.id, item.id));
        }
        return { success: true };
      }),
  }),

  // â"â‚¬â"â‚¬â"â‚¬ ETAPAS INTERNAS â"â‚¬â"â‚¬â"â‚¬â"â‚¬â"â‚¬â"â‚¬â"â‚¬â"â‚¬â"â‚¬â"â‚¬â"â‚¬â"â‚¬â"â‚¬â"â‚¬â"â‚¬â"â‚¬â"â‚¬â"â‚¬â"â‚¬â"â‚¬â"â‚¬â"â‚¬â"â‚¬â"â‚¬â"â‚¬â"â‚¬â"â‚¬â"â‚¬â"â‚¬â"â‚¬â"â‚¬â"â‚¬â"â‚¬â"â‚¬â"â‚¬â"â‚¬â"â‚¬â"â‚¬â"â‚¬â"â‚¬â"â‚¬â"â‚¬â"â‚¬â"â‚¬â"â‚¬â"â‚¬â"â‚¬â"â‚¬â"â‚¬â"â‚¬â"â‚¬â"â‚¬â"â‚¬â"â‚¬â"â‚¬â"â‚¬
  stages: router({
    list: adminProcedure.query(async () => {
      return await listInternalStages();
    }),
    create: adminProcedure
      .input(z.object({ name: z.string().min(1), icon: z.string().min(1), color: z.string().min(1) }))
      .mutation(async ({ input }) => {
        const stage = await createInternalStage(input);
        return { success: true, stage };
      }),
    update: adminProcedure
      .input(z.object({ id: z.number(), name: z.string().optional(), icon: z.string().optional(), color: z.string().optional() }))
      .mutation(async ({ input }) => {
        const { id, ...data } = input;
        await updateInternalStage(id, data);
        return { success: true };
      }),
    delete: adminProcedure
      .input(z.object({ id: z.number() }))
      .mutation(async ({ input }) => {
        await deleteInternalStage(input.id);
        return { success: true };
      }),
    reorder: adminProcedure
      .input(z.array(z.object({ id: z.number(), sortOrder: z.number() })))
      .mutation(async ({ input }) => {
        await reorderInternalStages(input);
        return { success: true };
      }),
    setOrderStage: adminProcedure
      .input(z.object({ registrationId: z.number(), stageId: z.number() }))
      .mutation(async ({ input }) => {
        await setOrderStage(input.registrationId, input.stageId);
        return { success: true };
      }),
    setOrderStageForOrder: adminProcedure
      .input(z.object({ registrationId: z.number(), subOrderIndex: z.number().int().nonnegative().default(0), stageId: z.number() }))
      .mutation(async ({ input }) => {
        await setOrderStageForOrder(input.registrationId, input.subOrderIndex, input.stageId);
        return { success: true };
      }),
    getOrderStage: adminProcedure
      .input(z.object({ registrationId: z.number() }))
      .query(async ({ input }) => {
        return await getOrderCurrentStage(input.registrationId);
      }),
    getOrderStagesBatch: adminProcedure
      .input(z.object({ registrationIds: z.array(z.number()) }))
      .query(async ({ input }) => {
        const map = await getOrderCurrentStagesBatch(input.registrationIds);
        // Converter Map para array de objetos para serialização
        return Array.from(map.entries()).map(([registrationId, data]) => ({ registrationId, ...data }));
      }),
    getOrderStagesBatchByOrder: adminProcedure
      .input(z.object({ orders: z.array(z.object({ registrationId: z.number(), subOrderIndex: z.number().int().nonnegative().default(0) })) }))
      .query(async ({ input }) => {
        const map = await getOrderCurrentStagesBatchByOrder(input.orders);
        return Array.from(map.values());
      }),
  }),

  viewedOrders: router({
    list: adminProcedure.query(async () => {
      return await getViewedOrderKeys();
    }),
    markViewed: adminProcedure
      .input(z.object({ orderKey: z.string().min(1) }))
      .mutation(async ({ input }) => {
        await markOrderAsViewed(input.orderKey);
        return { success: true };
      }),
  }),

  // Botões extras da tela inicial do cliente (antes do login) — gerenciáveis pelo admin
  homeButtons: router({
    // Público: lista apenas os botões ativos, em ordem (usado no WelcomeScreen)
    listPublic: publicProcedure.query(async () => await listActiveHomeButtons()),
    // Admin: lista todos (ativos e inativos)
    list: adminProcedure.query(async () => await listHomeButtons()),
    create: adminProcedure
      .input(z.object({
        text: z.string().min(1),
        subtitle: z.string().optional(),
        url: z.string().min(1),
        waMsg: z.string().nullish(),
        icon: z.string().optional(),
        color: z.string().optional(),
        textColor: z.string().optional(),
        subColor: z.string().optional(),
        font: z.string().optional(),
        hover: z.string().optional(),
        linkType: z.string().optional(),
        openInNewTab: z.number().optional(),
        vipOnly: z.number().optional(),
        isActive: z.number().optional(),
      }))
      .mutation(async ({ input }) => await createHomeButton(input)),
    update: adminProcedure
      .input(z.object({
        id: z.number(),
        data: z.object({
          text: z.string().optional(),
          subtitle: z.string().optional(),
          url: z.string().optional(),
          waMsg: z.string().nullish(),
          icon: z.string().optional(),
          color: z.string().optional(),
          textColor: z.string().optional(),
          subColor: z.string().optional(),
          font: z.string().optional(),
          hover: z.string().optional(),
          linkType: z.string().optional(),
          openInNewTab: z.number().optional(),
          vipOnly: z.number().optional(),
          isActive: z.number().optional(),
          sortOrder: z.number().optional(),
        }),
      }))
      .mutation(async ({ input }) => {
        await updateHomeButton(input.id, input.data);
        return { success: true };
      }),
    toggle: adminProcedure
      .input(z.object({ id: z.number(), isActive: z.boolean() }))
      .mutation(async ({ input }) => {
        await updateHomeButton(input.id, { isActive: input.isActive ? 1 : 0 });
        return { success: true };
      }),
    delete: adminProcedure
      .input(z.object({ id: z.number() }))
      .mutation(async ({ input }) => {
        await deleteHomeButton(input.id);
        return { success: true };
      }),
    reorder: adminProcedure
      .input(z.object({ ids: z.array(z.number()) }))
      .mutation(async ({ input }) => {
        await reorderHomeButtons(input.ids);
        return { success: true };
      }),
  }),

  // === REFERRER BYPASS CODES ===
  referrerBypass: router({
    generate: adminProcedure
      .input(z.object({ expiresInDays: z.number().min(1).max(365).default(30) }))
      .mutation(async ({ input, ctx }) => {
        const { generateBypassCode } = await import('./db');
        const code = await generateBypassCode(
          ctx.user?.id || 1,
          new Date(Date.now() + input.expiresInDays * 24 * 60 * 60 * 1000)
        );
        return { success: true, code };
      }),

    list: adminProcedure.query(async () => {
      const { getBypassCodes } = await import('./db');
      return await getBypassCodes();
    }),

    delete: adminProcedure
      .input(z.object({ id: z.number() }))
      .mutation(async ({ input }) => {
        const { deleteBypassCode } = await import('./db');
        await deleteBypassCode(input.id);
        return { success: true };
      }),

    validate: publicProcedure
      .input(z.object({ code: z.string().min(1) }))
      .query(async ({ input }) => {
        const { validateBypassCode } = await import('./db');
        return await validateBypassCode(input.code);
      }),
  }),

  // Retorna URL assinada do vídeo tutorial (para streaming direto sem proxy)
  video: router({
    getTutorialUrl: publicProcedure.query(async () => {
      const { ENV } = await import('./_core/env');
      const forgeUrl = new URL(
        'v1/storage/presign/get',
        ENV.forgeApiUrl.replace(/\/+$/, '') + '/'
      );
      forgeUrl.searchParams.set('path', 'tutorial_27dcff60.mp4');
      const resp = await fetch(forgeUrl, {
        headers: { Authorization: `Bearer ${ENV.forgeApiKey}` },
      });
      if (!resp.ok) throw new Error('Failed to get video URL');
      const { url } = await resp.json() as { url: string };
      return { url };
    }),
  }),

  // Rastreamento de Indicacoes
  referrals: router({
    adminTreeDetail: adminProcedure
      .input(z.object({phone:z.string().trim().min(10).max(32)}))
      .query(async ({input})=>{
        const db=await (await import("./db")).getDb();
        if(!db)throw new TRPCError({code:"INTERNAL_SERVER_ERROR",message:"Banco indisponível ao consultar a árvore."});
        const {getAdminReferralTree}=await import("./adminReferralTree");
        try { return await getAdminReferralTree(db,input.phone); }
        catch(error) {
          if(error instanceof TRPCError)throw error;
          const e=error as {code?:unknown;cause?:{code?:unknown}}|null;
          console.error("[admin-referral-tree] read failed",String(e?.cause?.code??e?.code??"unknown").replace(/[^a-zA-Z0-9_-]/g,"").slice(0,80));
          throw new TRPCError({code:"INTERNAL_SERVER_ERROR",message:"Não foi possível consultar os vínculos e pedidos. Tente novamente."});
        }
      }),

    // Comissão manual para indicado sem pedido. Independente do registro de pedidos.
    listManualCommissions: adminProcedure
      .input(z.object({ referrerPhone: z.string() }))
      .query(async ({ input }) => {
        const db = await (await import("./db")).getDb();
        if (!db) throw new TRPCError({ code: "INTERNAL_SERVER_ERROR", message: "Banco indisponível." });
        await db.execute(sql`CREATE TABLE IF NOT EXISTS referralManualCommissions (
          id INT AUTO_INCREMENT PRIMARY KEY,
          referrerPhone VARCHAR(20) NOT NULL,
          referredCustomerId INT NOT NULL,
          referredPhone VARCHAR(20) NOT NULL,
          amountCents INT NOT NULL,
          releaseStatus VARCHAR(20) NOT NULL DEFAULT 'a_liberar',
          createdAt TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
          updatedAt TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
          UNIQUE KEY unique_referral_manual (referrerPhone, referredCustomerId)
        ) ENGINE=InnoDB`);
        const phone = input.referrerPhone.replace(/\\D/g, "").slice(-11);
        const rows: any = await db.execute(sql`SELECT id, referrerPhone, referredCustomerId, referredPhone, amountCents, releaseStatus, createdAt FROM referralManualCommissions WHERE RIGHT(referrerPhone,11)=${phone}`);
        return rows[0] as any[];
      }),
    saveManualCommission: adminProcedure
      .input(z.object({
        referrerPhone: z.string(), referredCustomerId: z.number().int().positive(),
        amountCents: z.number().int().positive().max(100000000),
        releaseStatus: z.enum(["a_liberar","liberado"]),
      }))
      .mutation(async ({ input }) => {
        const db = await (await import("./db")).getDb();
        if (!db) throw new TRPCError({ code: "INTERNAL_SERVER_ERROR", message: "Banco indisponível." });
        await db.execute(sql`CREATE TABLE IF NOT EXISTS referralManualCommissions (
          id INT AUTO_INCREMENT PRIMARY KEY, referrerPhone VARCHAR(20) NOT NULL,
          referredCustomerId INT NOT NULL, referredPhone VARCHAR(20) NOT NULL,
          amountCents INT NOT NULL, releaseStatus VARCHAR(20) NOT NULL DEFAULT 'a_liberar',
          createdAt TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
          updatedAt TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
          UNIQUE KEY unique_referral_manual (referrerPhone, referredCustomerId)
        ) ENGINE=InnoDB`);
        const referrer = input.referrerPhone.replace(/\\D/g, "").slice(-11);
        const rows: any = await db.execute(sql`SELECT id, phone, referredByPhone FROM customers WHERE id=${input.referredCustomerId} LIMIT 1`);
        const customer = rows[0]?.[0];
        if (!customer || String(customer.referredByPhone || "").replace(/\\D/g, "").slice(-11) !== referrer) {
          throw new TRPCError({ code: "BAD_REQUEST", message: "O cliente não pertence às indicações deste indicador." });
        }
        const referredPhone = String(customer.phone || "").replace(/\\D/g, "").slice(-11);
        const existing: any = await db.execute(sql`SELECT acp.id FROM accessCodePhones acp JOIN orderStatusHistory h ON h.registrationId=acp.id WHERE RIGHT(REGEXP_REPLACE(acp.phone,'[^0-9]',''),11)=${referredPhone} LIMIT 1`);
        if (existing[0]?.length) throw new TRPCError({ code: "BAD_REQUEST", message: "Este indicado já possui pedido. Gerencie a comissão no painel de comissões." });
        await db.execute(sql`INSERT INTO referralManualCommissions (referrerPhone,referredCustomerId,referredPhone,amountCents,releaseStatus)
          VALUES (${referrer},${input.referredCustomerId},${referredPhone},${input.amountCents},${input.releaseStatus})
          ON DUPLICATE KEY UPDATE amountCents=VALUES(amountCents),releaseStatus=VALUES(releaseStatus)`);
        return { success: true };
      }),

    getStats: adminProcedure
      .input(z.object({ phone: z.string() }))
      .query(async ({ input }) => {
        const { getReferralStats } = await import('./db');
        return await getReferralStats(input.phone);
      }),

    listAll: adminProcedure.query(async () => {
      const { listAllReferralStats } = await import('./db');
      return await listAllReferralStats();
    }),

    getHistory: adminProcedure
      .input(z.object({ phone: z.string() }))
      .query(async ({ input }) => {
        const { getReferralHistory } = await import('./db');
        return await getReferralHistory(input.phone);
      }),

    getChain: adminProcedure
      .input(z.object({ phone: z.string(), depth: z.number().default(5) }))
      .query(async ({ input }) => {
        const { getReferralChain } = await import('./db');
        return await getReferralChain(input.phone, input.depth);
      }),

    getIndicated: adminProcedure
      .input(z.object({ phone: z.string() }))
      .query(async ({ input }) => {
        const { getIndicatedByReferrer } = await import('./db');
        return await getIndicatedByReferrer(input.phone);
      }),

    getReferred: publicProcedure
      .input(z.object({ referrerPhone: z.string() }))
      .query(async ({ input }) => {
        const { getIndicatedByReferrer } = await import('./db');
        return await getIndicatedByReferrer(input.referrerPhone);
      }),

    getReferralChain: publicProcedure
      .input(z.object({ phone: z.string(), depth: z.number().default(5) }))
      .query(async ({ input }) => {
        const { getReferralChain } = await import('./db');
        return await getReferralChain(input.phone, input.depth);
      }),

    createReport: publicProcedure
      .input(z.object({
        reporterPhone: z.string(),
        reportedCustomerId: z.number(),
        reportedPhone: z.string(),
        reportedName: z.string(),
        reason: z.string(),
      }))
      .mutation(async ({ input }) => {
        const { createReferralReport } = await import('./db');
        return await createReferralReport(input);
      }),

    deleteIndicated: publicProcedure
      .input(z.object({
        referredCustomerId: z.number(),
      }))
      .mutation(async ({ input }) => {
        const { deleteReferralHistory } = await import('./db');
        return await deleteReferralHistory(input.referredCustomerId);
      }),
  }),

  // ===== GRUPOS CUSTOMIZADOS DE PEDIDOS =====
  orderGroups: router({
    list: publicProcedure.query(async () => {
      const { getDb } = await import('./db');
      const { orderCustomGroups, orderCustomGroupMembers } = await import('../drizzle/schema');
      const db = await getDb() as any;
      if (!db) return [];
      const groups = await db.select().from(orderCustomGroups).orderBy(orderCustomGroups.position);
      const members = await db.select().from(orderCustomGroupMembers);
      return groups.map((g: any) => ({
        ...g,
        memberIds: members.filter((m: any) => m.groupId === g.id).map((m: any) => m.registrationId),
      }));
    }),

    create: publicProcedure
      .input(z.object({
        name: z.string().min(1).max(100),
        color: z.string().default('red'),
        icon: z.string().default('Í°Å¸""“'),
      }))
      .mutation(async ({ input }) => {
        const { getDb } = await import('./db');
        const { orderCustomGroups } = await import('../drizzle/schema');
        const db = await getDb() as any;
        if (!db) throw new TRPCError({ code: 'INTERNAL_SERVER_ERROR', message: 'DB indisponível' });
        const existing = await db.select().from(orderCustomGroups);
        const position = existing.length;
        await db.insert(orderCustomGroups).values({ name: input.name, color: input.color, icon: input.icon, position });
        const created = await db.select().from(orderCustomGroups).orderBy(orderCustomGroups.id);
        return created[created.length - 1];
      }),

    update: publicProcedure
      .input(z.object({
        id: z.number(),
        name: z.string().min(1).max(100).optional(),
        color: z.string().optional(),
        icon: z.string().optional(),
      }))
      .mutation(async ({ input }) => {
        const { getDb } = await import('./db');
        const { orderCustomGroups } = await import('../drizzle/schema');
        const { eq } = await import('drizzle-orm');
        const db = await getDb() as any;
        if (!db) throw new TRPCError({ code: 'INTERNAL_SERVER_ERROR', message: 'DB indisponível' });
        const updates: any = {};
        if (input.name !== undefined) updates.name = input.name;
        if (input.color !== undefined) updates.color = input.color;
        if (input.icon !== undefined) updates.icon = input.icon;
        await db.update(orderCustomGroups).set(updates).where(eq(orderCustomGroups.id, input.id));
        return { success: true };
      }),

    delete: publicProcedure
      .input(z.object({ id: z.number() }))
      .mutation(async ({ input }) => {
        const { getDb } = await import('./db');
        const { orderCustomGroups } = await import('../drizzle/schema');
        const { eq } = await import('drizzle-orm');
        const db = await getDb() as any;
        if (!db) throw new TRPCError({ code: 'INTERNAL_SERVER_ERROR', message: 'DB indisponível' });
        await db.delete(orderCustomGroups).where(eq(orderCustomGroups.id, input.id));
        return { success: true };
      }),

    addMember: publicProcedure
      .input(z.object({ groupId: z.number(), registrationId: z.number() }))
      .mutation(async ({ input }) => {
        const { getDb } = await import('./db');
        const { orderCustomGroupMembers } = await import('../drizzle/schema');
        const { and, eq } = await import('drizzle-orm');
        const db = await getDb() as any;
        if (!db) throw new TRPCError({ code: 'INTERNAL_SERVER_ERROR', message: 'DB indisponível' });
        const existing = await db.select().from(orderCustomGroupMembers)
          .where(and(eq(orderCustomGroupMembers.groupId, input.groupId), eq(orderCustomGroupMembers.registrationId, input.registrationId)));
        if (existing.length > 0) return { success: true };
        await db.insert(orderCustomGroupMembers).values({ groupId: input.groupId, registrationId: input.registrationId });
        return { success: true };
      }),

    removeMember: publicProcedure
      .input(z.object({ groupId: z.number(), registrationId: z.number() }))
      .mutation(async ({ input }) => {
        const { getDb } = await import('./db');
        const { orderCustomGroupMembers } = await import('../drizzle/schema');
        const { and, eq } = await import('drizzle-orm');
        const db = await getDb() as any;
        if (!db) throw new TRPCError({ code: 'INTERNAL_SERVER_ERROR', message: 'DB indisponível' });
        await db.delete(orderCustomGroupMembers)
          .where(and(eq(orderCustomGroupMembers.groupId, input.groupId), eq(orderCustomGroupMembers.registrationId, input.registrationId)));
        return { success: true };
      }),

    // Reordenar grupos: recebe array de IDs na nova ordem desejada
    reorder: publicProcedure
      .input(z.object({ orderedIds: z.array(z.number()) }))
      .mutation(async ({ input }) => {
        const { getDb } = await import('./db');
        const { orderCustomGroups } = await import('../drizzle/schema');
        const { eq } = await import('drizzle-orm');
        const db = await getDb() as any;
        if (!db) throw new TRPCError({ code: 'INTERNAL_SERVER_ERROR', message: 'DB indisponível' });
        // Atualiza o campo position de cada grupo conforme a nova ordem
        for (let i = 0; i < input.orderedIds.length; i++) {
          await db.update(orderCustomGroups)
            .set({ position: i })
            .where(eq(orderCustomGroups.id, input.orderedIds[i]));
        }
        return { success: true };
      }),
  }),

  featureCards: router({
    // Listar todos os cards (público - para a página inicial)
    list: publicProcedure.query(async () => {
      const { featureCards } = await import('../drizzle/schema');
      const { asc } = await import('drizzle-orm');
      const { getDb } = await import('./db');
      const db = await getDb() as any;
      if (!db) return [];
      return db.select().from(featureCards).orderBy(asc(featureCards.sortOrder), asc(featureCards.id));
    }),
    // Criar novo card
    create: adminProcedure
      .input(z.object({
        title: z.string().min(1),
        description: z.string().optional(),
        logoUrl: z.string().optional(),
        buttonText: z.string().default('ACESSAR'),
        buttonLink: z.string().optional(),
        bgColor: z.string().default('#6d28d9'),
        buttonColor: z.string().default('#7c3aed'),
        titleColor: z.string().default('#ffffff'),
        descColor: z.string().default('#e9d5ff'),
        isActive: z.number().default(1),
        sortOrder: z.number().default(0),
        openInNewTab: z.number().default(0),
      }))
      .mutation(async ({ input }) => {
        const { featureCards } = await import('../drizzle/schema');
        const { getDb } = await import('./db');
        const { sql } = await import('drizzle-orm');
        const db = await getDb() as any;
        if (!db) throw new TRPCError({ code: 'INTERNAL_SERVER_ERROR', message: 'DB indisponível' });
        // Atribui sortOrder automaticamente como próximo número na sequência
        const maxResult = await db.execute(sql`SELECT COALESCE(MAX(sortOrder), -1) + 1 AS nextOrder FROM featureCards`);
        const nextOrder = maxResult?.[0]?.[0]?.nextOrder ?? 0;
        const result = await db.insert(featureCards).values({ ...input, sortOrder: nextOrder });
        return { success: true, id: result[0]?.insertId };
      }),
    // Atualizar card existente
    update: adminProcedure
      .input(z.object({
        id: z.number(),
        title: z.string().min(1).optional(),
        description: z.string().optional(),
        logoUrl: z.string().optional(),
        buttonText: z.string().optional(),
        buttonLink: z.string().optional(),
        bgColor: z.string().optional(),
        buttonColor: z.string().optional(),
        titleColor: z.string().optional(),
        descColor: z.string().optional(),
        isActive: z.number().optional(),
        sortOrder: z.number().optional(),
        openInNewTab: z.number().optional(),
      }))
      .mutation(async ({ input }) => {
        const { featureCards } = await import('../drizzle/schema');
        const { eq } = await import('drizzle-orm');
        const { getDb } = await import('./db');
        const db = await getDb() as any;
        if (!db) throw new TRPCError({ code: 'INTERNAL_SERVER_ERROR', message: 'DB indisponível' });
        const { id, ...data } = input;
        await db.update(featureCards).set(data).where(eq(featureCards.id, id));
        return { success: true };
      }),
    // Deletar card
    delete: adminProcedure
      .input(z.object({ id: z.number() }))
      .mutation(async ({ input }) => {
        const { featureCards } = await import('../drizzle/schema');
        const { eq } = await import('drizzle-orm');
        const { getDb } = await import('./db');
        const db = await getDb() as any;
        if (!db) throw new TRPCError({ code: 'INTERNAL_SERVER_ERROR', message: 'DB indisponível' });
        await db.delete(featureCards).where(eq(featureCards.id, input.id));
        return { success: true };
      }),
  }),
  media: router({
    // Upload de foto ou vídeo pelo admin — retorna URL pública hospedada no Manus
    upload: adminProcedure
      .input(z.object({
        fileBase64: z.string(),
        mimeType: z.string(),
        fileName: z.string().optional(),
      }))
      .mutation(async ({ input }) => {
        const r = resolveFileExt(input.mimeType);
        const randomSuffix = Math.random().toString(36).substring(2, 10);
        const baseName = (input.fileName || 'media').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/\s+/g, '-').replace(/[^a-z0-9-]/gi, '') || 'media';
        const fileKey = `admin-media/${baseName}-${randomSuffix}.${r.ext}`;
        const { url } = await storagePut(fileKey, Buffer.from(input.fileBase64, 'base64'), r.contentType);
        // url já é a URL completa (CloudFront ou /manus-storage/)
        // Para uso no site (campo de vídeo/imagem), usar a url diretamente
        return { success: true, url, absoluteUrl: url, fileKey };
      }),
  }),

  // === ZOHO MAIL - GERENCIAMENTO DE EMAILS ===
  email: router({
    list: adminProcedure.query(async () => {
      const grouped = await listAllZohoUsersGrouped(200);
      const protectedPrincipal = new Set(['walkajuda@walkajuda.com', 'h2@h2colombiano.com']);
      let typeMap: Record<string, 'principal' | 'membro'> = {};

      // Metadados locais são auxiliares. Uma restauração incompleta desta tabela
      // jamais pode esconder os servidores/contas que vieram do Zoho.
      try {
        const { listEmailAccounts, upsertEmailAccount } = await import('../server/db');
        const foundProtected = grouped.flatMap(group => group.users)
          .map(user => String(user.primaryEmailAddress || '').trim().toLowerCase())
          .filter(email => protectedPrincipal.has(email));
        await Promise.all([...new Set(foundProtected)].map(email => upsertEmailAccount(email, 'principal')));
        const accountTypes = await listEmailAccounts();
        typeMap = Object.fromEntries(accountTypes.map((account: any) => [String(account.emailAddress || '').trim().toLowerCase(), account.type]));
      } catch (error) {
        console.error('[Email] metadados locais indisponíveis; mantendo listagem Zoho:', error);
      }

      return grouped.map(group => ({
        serverId: group.serverId,
        serverName: group.serverName,
        domain: group.domain || 'h2colombiano.com',
        error: group.error || null,
        users: group.users.map(user => {
          const normalized = String(user.primaryEmailAddress || '').trim().toLowerCase();
          return {
            ...user,
            type: typeMap[normalized] || (protectedPrincipal.has(normalized) ? 'principal' : 'membro'),
          };
        }),
      }));
    }),

    create: adminProcedure
      .input(z.object({
        username: z.string().min(2).max(50).regex(/^[a-z0-9._-]+$/i, 'Apenas letras, números, ponto, traço e sublinhado'),
        displayName: z.string().min(2).max(100),
        password: z.string().min(8),
        firstName: z.string().optional(),
        lastName: z.string().optional(),
        type: z.enum(['principal', 'membro']).default('membro'),
        serverId: z.number().optional(),
      }))
      .mutation(async ({ input }) => {
        let primaryEmailAddress = '';
        let reservationCreated = false;
        let remoteCreated = false;
        try {
          let emailDomain = 'h2colombiano.com';
          let selectedConfig: any | null = null;
          let selectedServerUsers: any[] = [];
          if (input.serverId) {
            const { listZohoOAuthConfigs: getConfigs } = await import('../server/db');
            const allCfgs = await getConfigs();
            const cfg = allCfgs.find((c: any) => Number(c.id) === Number(input.serverId));
            if (!cfg) throw new Error(`Servidor não encontrado (id=${input.serverId})`);
            if (Number(cfg.isActive) !== 1) throw new Error(`Servidor ${cfg.name} não está ativo.`);
            selectedServerUsers = await listZohoUsersForConfig(cfg, 10);
            if (selectedServerUsers.length >= 5) throw new Error(`Servidor ${cfg.name} está lotado (5/5 contas). Escolha outro servidor.`);
            emailDomain = resolveZohoProvisioningDomain(cfg.domain, selectedServerUsers);
            if (!emailDomain) throw new Error(`Não foi possível identificar o domínio real do servidor ${cfg.name}. Revise a configuração Zoho.`);
            selectedConfig = cfg;
          }
          primaryEmailAddress = `${input.username.toLowerCase()}@${emailDomain}`.trim().toLowerCase();
          const { reserveEmailAccount, releaseEmailAccountReservation, upsertEmailAccount } = await import('../server/db');
          const reserved = await reserveEmailAccount(primaryEmailAddress, input.type);
          if (!reserved) throw new Error(`O e-mail ${primaryEmailAddress} já está cadastrado ou em criação. Gere outro endereço.`);
          reservationCreated = true;

          const { findZohoUserByEmail } = await import('./zoho');
          const existingRemote = await findZohoUserByEmail(primaryEmailAddress);
          if (existingRemote) throw new Error(`O e-mail ${primaryEmailAddress} já existe no servidor ${existingRemote.serverName}.`);

          let user;
          if (selectedConfig) {
            user = await createZohoUserInConfig(selectedConfig, { primaryEmailAddress, displayName: input.displayName, password: input.password, firstName: input.firstName, lastName: input.lastName });
          } else {
            user = await createZohoUser({ primaryEmailAddress, displayName: input.displayName, password: input.password, firstName: input.firstName, lastName: input.lastName });
          }
          remoteCreated = true;

          const confirmedRemote = await findZohoUserByEmail(primaryEmailAddress);
          if (!confirmedRemote) throw new Error(`A conta ${primaryEmailAddress} não pôde ser confirmada no servidor. Nenhum sucesso foi exibido.`);
          await upsertEmailAccount(primaryEmailAddress, input.type);
          return { success: true, user: confirmedRemote, serverName: confirmedRemote.serverName || (input.serverId ? undefined : 'auto') };
        } catch (err: any) {
          if (reservationCreated && !remoteCreated && primaryEmailAddress) {
            try { const { releaseEmailAccountReservation } = await import('../server/db'); await releaseEmailAccountReservation(primaryEmailAddress); } catch (_) {}
          }
          const msg = err?.message || String(err);
          console.error('[email.create] Erro:', msg);
          throw new TRPCError({ code: 'BAD_REQUEST', message: msg });
        }
      }),

    delete: adminProcedure
      .input(z.object({ email: z.string().email() }))
      .mutation(async ({ input }) => {
        await deleteZohoUser(input.email);
        // Remove email account from database
        const { deleteEmailAccount } = await import('../server/db');
        await deleteEmailAccount(input.email);
        return { success: true };
      }),

    resetPassword: adminProcedure
      .input(z.object({ email: z.string().email(), newPassword: z.string().min(8) }))
      .mutation(async ({ input }) => {
        await resetZohoPassword(input.email, input.newPassword);
        return { success: true };
      }),

    toggle: adminProcedure
      .input(z.object({ email: z.string().email(), enabled: z.boolean() }))
      .mutation(async ({ input }) => {
        await toggleZohoUser(input.email, input.enabled);
        return { success: true };
      }),
    // Inbox
    listAccounts: adminProcedure.query(async () => {
      return await listMailAccounts();
    }),
    listFolders: adminProcedure
      .input(z.object({ accountId: z.string() }))
      .query(async ({ input }) => {
        return await listFolders(input.accountId);
      }),
    listMessages: adminProcedure
      .input(z.object({ accountId: z.string(), folderId: z.string().optional(), limit: z.number().optional(), start: z.number().optional() }))
      .query(async ({ input }) => {
        return await listInboxMessages(input.accountId, input.folderId ?? 'inbox', input.limit ?? 20, input.start ?? 0);
      }),
    getMessage: adminProcedure
      .input(z.object({ accountId: z.string(), messageId: z.string() }))
      .query(async ({ input }) => {
        return await getMessageContent(input.accountId, input.messageId);
      }),
    markRead: adminProcedure
      .input(z.object({ accountId: z.string(), messageId: z.string() }))
      .mutation(async ({ input }) => {
        await markMessageRead(input.accountId, input.messageId);
        return { success: true };
      }),
  }),

  chat: router(chatRouter),
  chatUsers: router(chatUsersRouter),
  onlineSupport: onlineSupportRouter,
  chatFlow: chatFlowRouter,
  consultas: router(consultasRouter),
  whatsappTemplates: router(whatsappTemplatesRouter),
  h2AutoAdmin: h2AutoAdminRouter,
  h2AutoMonitorConsent: router({
    decide: publicProcedure.input(z.object({
      token:z.string().regex(/^[a-f0-9]{64}$/), cpToken:z.string().min(32).max(256),
      action:z.enum(["inspect","approve","revoke"]), accepted:z.literal(true).optional(),
    }).strict().refine(input=>input.action!=="approve" || input.accepted===true))
      .mutation(async ({input,ctx})=>{
        ctx.res.setHeader("Cache-Control","no-store");
        return confirmGroupMonitorCorrection(input);
      }),
  }),
  cartoes: cartoesRouter,
  mercado: mercadoRouter,

  // === ZOHO OAUTH CONFIG ===
  zohoConfig: router({
    list: adminProcedure.query(async () => {
      const { listZohoOAuthConfigs } = await import('../server/db');
      const configs = await listZohoOAuthConfigs();
      return (configs || []).map((c: any) => ({
        id: Number(c.id),
        name: String(c.name || ''),
        zohoOrgId: String(c.zohoOrgId || ''),
        zohoClientId: String(c.zohoClientId || ''),
        zohoClientSecret: '\u2022\u2022\u2022\u2022\u2022\u2022\u2022\u2022',
        zohoRefreshToken: '\u2022\u2022\u2022\u2022\u2022\u2022\u2022\u2022',
        domain: String(c.domain || ''),
        isActive: Number(c.isActive),
        status: String(c.status || 'inactive'),
        createdAt: Number(c.createdAt || 0),
      }));
    }),

    // Gera URL de autorização Zoho e salva dados pendentes para callback automático
    getAuthUrl: adminProcedure
      .input(z.object({
        name: z.string().min(2).max(128),
        zohoOrgId: z.string().min(1),
        zohoClientId: z.string().min(1),
        zohoClientSecret: z.string().min(1),
        domain: z.string().trim().min(3).max(255),
      }))
      .mutation(async ({ input }) => {
        const { savePendingZohoOAuth, getPendingZohoOAuth } = await import('../server/db');
        const crypto = await import('crypto');
        const sessionId = (crypto as any).randomBytes(16).toString('hex');
        const baseUrl = process.env.APP_URL || 'https://h2colombiano.com';
        const redirectUri = `${baseUrl}/api/zoho-oauth-callback`;
        
        const dataToSave = {
          name: input.name,
          zohoOrgId: input.zohoOrgId,
          zohoClientId: input.zohoClientId,
          zohoClientSecret: input.zohoClientSecret,
          domain: input.domain.trim().toLowerCase().replace(/^@+/, ''),
          redirectUri,
        };
        
        console.log('[getAuthUrl] Salvando sessão:', { sessionId: sessionId.substring(0, 8), data: dataToSave });
        await savePendingZohoOAuth(sessionId, dataToSave);
        
        // Verificar imediatamente se foi salvo
        const retrieved = await getPendingZohoOAuth(sessionId);
        console.log('[getAuthUrl] Sessão recuperada imediatamente:', retrieved ? 'SIM' : 'NÍÆ’O');
        if (retrieved) {
          console.log('[getAuthUrl] ClientSecret recuperado:', retrieved.zohoClientSecret.substring(0, 10) + '...');
        }
        
        const authUrl = `https://accounts.zoho.com/oauth/v2/auth?` + new URLSearchParams({
          client_id: input.zohoClientId,
          response_type: 'code',
          scope: 'ZohoMail.organization.accounts.ALL,ZohoMail.accounts.ALL,ZohoMail.messages.ALL,ZohoMail.folders.ALL',
          redirect_uri: redirectUri,
          state: sessionId,
          prompt: 'consent',
          access_type: 'offline',
        }).toString();
        return { authUrl, sessionId };
      }),

    // Adicionar manualmente com refresh token já obtido
    create: adminProcedure
      .input(z.object({
        name: z.string().min(2).max(128),
        zohoOrgId: z.string().min(1),
        zohoClientId: z.string().min(1),
        zohoClientSecret: z.string().min(1),
        zohoRefreshToken: z.string().min(1),
        domain: z.string().optional(),
      }))
      .mutation(async ({ input }) => {
        const { createZohoOAuthConfig } = await import('../server/db');
        await createZohoOAuthConfig(input);
        return { success: true };
      }),

    setActive: adminProcedure
      .input(z.object({ id: z.number() }))
      .mutation(async ({ input }) => {
        const { setActiveZohoOAuthConfig } = await import('../server/db');
        await setActiveZohoOAuthConfig(input.id);
        return { success: true };
      }),

    update: adminProcedure
      .input(z.object({
        id: z.number(),
        name: z.string().min(2).max(128).optional(),
        zohoOrgId: z.string().min(1).optional(),
        zohoClientId: z.string().min(1).optional(),
        zohoClientSecret: z.string().min(1).optional(),
        zohoRefreshToken: z.string().min(1).optional(),
        domain: z.string().optional(),
      }))
      .mutation(async ({ input }) => {
        const db2 = await import('../server/db');
        const dbConn = await (db2 as any).getDb();
        if (!dbConn) throw new Error('Database connection failed');
        const { sql: sqlFn } = await import('drizzle-orm');
        const now = Date.now();
        const sets: string[] = [`updatedAt = ${now}`];
        if (input.name) sets.push(`name = '${input.name.replace(/'/g, "''")}'`);
        if (input.zohoOrgId) sets.push(`zohoOrgId = '${input.zohoOrgId.replace(/'/g, "''")}'`);
        if (input.zohoClientId) sets.push(`zohoClientId = '${input.zohoClientId.replace(/'/g, "''")}'`);
        if (input.zohoClientSecret) sets.push(`zohoClientSecret = '${input.zohoClientSecret.replace(/'/g, "''")}'`);
        if (input.zohoRefreshToken) sets.push(`zohoRefreshToken = '${input.zohoRefreshToken.replace(/'/g, "''")}'`);
        if (input.domain !== undefined) sets.push(`\`domain\` = '${input.domain.replace(/'/g, "''")}'`);
        await dbConn.execute(sqlFn.raw(`UPDATE zohoOAuthConfigs SET ${sets.join(', ')} WHERE id = ${input.id}`));
        return { success: true };
      }),

    test: adminProcedure
      .input(z.object({ id: z.number() }))
      .mutation(async ({ input }) => {
        const { getZohoOAuthConfig, updateZohoOAuthConfig } = await import('../server/db');
        const config = await getZohoOAuthConfig(input.id);
        if (!config) throw new Error('Configuração não encontrada');
        const params = new URLSearchParams({
          refresh_token: config.zohoRefreshToken,
          grant_type: 'refresh_token',
          client_id: config.zohoClientId,
          client_secret: config.zohoClientSecret,
        });
        const res = await fetch('https://accounts.zoho.com/oauth/v2/token', {
          method: 'POST',
          headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
          body: params.toString(),
        });
        const data = await res.json() as { access_token?: string; error?: string };
        if (!data.access_token) {
          await updateZohoOAuthConfig(input.id, { status: 'error' });
          throw new Error(`Token inválido: ${data.error ?? 'credenciais incorretas'}`);
        }
        await updateZohoOAuthConfig(input.id, { status: 'active' });
        return { success: true, message: 'Conexão OK! Token válido.' };
      }),

    delete: adminProcedure
      .input(z.object({ id: z.number() }))
      .mutation(async ({ input }) => {
        const { deleteZohoOAuthConfig } = await import('../server/db');
        await deleteZohoOAuthConfig(input.id);
        return { success: true };
      }),
  }),
});
export type AppRouter = typeof appRouter;
