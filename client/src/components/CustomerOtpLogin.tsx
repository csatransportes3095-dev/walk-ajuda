import { buildWhatsappMessageUrl } from "@shared/whatsappUrl";
import { beginPendingCustomerRegistration } from "./CustomerRegistrationWaitingGate";
import { useEffect, useState } from "react";
import { flushSync } from "react-dom";
import { H2AutoLoginEmailNotice } from "./H2AutoLoginEmailNotice";
import { H2_AUTO_OTP_COMMAND_DEFAULT, h2AutoOtpCommandOrDefault } from "@shared/h2AutoOtpCommand";
import { H2_AUTO_LOGIN_DRAFT_TTL_MS, H2_AUTO_LOGIN_EMAIL_NOTICE_KEY, h2AutoLoginEmailNoticeAt, h2AutoLoginEmailNoticeText, shouldShowH2AutoLoginEmailNotice } from "@shared/h2AutoLoginEmailNotice";

const OTP_DRAFT_KEY = "h2_customer_otp_login_draft";
const OTP_DRAFT_TTL_MS = H2_AUTO_LOGIN_DRAFT_TTL_MS;
const OTP_RESEND_COOLDOWN_MS = 60 * 1000;
const OTP_MAX_STORED_COOLDOWN_MS = 24 * 60 * 60 * 1000;
type OtpChannel = "email" | "whatsapp" | "both";
type OtpDraft = { phone: string; step: "phone" | "code"; channel: OtpChannel; whatsappPrepared: boolean; emailNoticeAt: number; whatsappCommand: string };
function cooldownKey(phone: string, channel: OtpChannel): string { return "h2_otp_cooldown_" + phone + "_" + channel; }
function savedCooldown(phone: string, channel: OtpChannel): number {
  if (!/^\d{11}$/.test(phone)) return 0;
  try { const until = Number(localStorage.getItem(cooldownKey(phone, channel)) || "0");
    const now = Date.now();
    return Number.isFinite(until) && until > now && until <= now + OTP_MAX_STORED_COOLDOWN_MS + 1000 ? until : 0;
  } catch { return 0; }
}
function storeCooldown(phone: string, channel: OtpChannel, until: number): void {
  if (!/^\d{11}$/.test(phone)) return;
  try { localStorage.setItem(cooldownKey(phone, channel), String(until)); } catch {}
}
function remainingSeconds(until: number, now: number): number { return Math.max(0, Math.ceil((until - now) / 1000)); }
export function formatOtpCooldown(seconds: number): string {
  const total = Math.max(0, Math.ceil(seconds));
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  const remaining = total % 60;
  const mmss = `${String(minutes).padStart(2, "0")}:${String(remaining).padStart(2, "0")}`;
  return hours > 0 ? `${String(hours).padStart(2, "0")}:${mmss}` : mmss;
}
// iOS in-app browsers may discard sessionStorage when returning from an app.
// Mirror only the non-authorizing phone/step for up to 10 minutes, never OTPs.
function readOtpDraft(): OtpDraft | null {
  for (const kind of ["session", "local"] as const) {
    try {
      const storage = kind === "session" ? window.sessionStorage : window.localStorage;
      const raw = storage.getItem(OTP_DRAFT_KEY);
      if (!raw) continue;
      const draft = JSON.parse(raw);
      if (typeof draft.phone === "string" && /^\d{11}$/.test(draft.phone) &&
          Number.isFinite(draft.expiresAt) && draft.expiresAt > Date.now() &&
          draft.expiresAt <= Date.now() + OTP_DRAFT_TTL_MS) {
        return {
          phone: draft.phone,
          step: draft.step === "code" ? "code" : "phone",
          channel: draft.channel === "both" ? "both" : draft.channel === "whatsapp" ? "whatsapp" : "email",
          whatsappPrepared: draft.whatsappPrepared === true,
          whatsappCommand: h2AutoOtpCommandOrDefault(draft.whatsappCommand),
          emailNoticeAt: draft.step === "code"
            ? h2AutoLoginEmailNoticeAt(draft.channel, draft.whatsappPrepared === true, draft.expiresAt - OTP_DRAFT_TTL_MS) : 0,
        };
      }
      storage.removeItem(OTP_DRAFT_KEY);
    } catch { /* Storage may be restricted; login still works. */ }
  }
  return null;
}
function saveOtpDraft(phone: string, step: "phone" | "code", channel: OtpChannel = "both", whatsappPrepared = false, whatsappCommand = H2_AUTO_OTP_COMMAND_DEFAULT) {
  const issuedAt = Date.now();
  const draft = JSON.stringify({phone, step, channel, whatsappPrepared, whatsappCommand, expiresAt: issuedAt + OTP_DRAFT_TTL_MS});
  for (const kind of ["session", "local"] as const) {
    try { (kind === "session" ? window.sessionStorage : window.localStorage).setItem(OTP_DRAFT_KEY, draft); } catch {}
  }
  return step === "code" ? h2AutoLoginEmailNoticeAt(channel, whatsappPrepared, issuedAt) : 0;
}
function clearOtpDraft() {
  for (const kind of ["session", "local"] as const) {
    try { (kind === "session" ? window.sessionStorage : window.localStorage).removeItem(OTP_DRAFT_KEY); } catch {}
  }
}
import { trpc } from "@/lib/trpc";
import { toast } from "sonner";
import { MessageCircle, Phone, ShieldCheck } from "lucide-react";

export type CustomerOtpResult = {
  token: string;
  phone: string;
  profileUpdateRequired: boolean;
  profileUpdateFields: string[];
};

type Props = {
  title?: string;
  initialPhone?: string;
  onAuthenticated: (result: CustomerOtpResult) => void | Promise<void>;
  onRegister?: () => void;
};

export function normalizeOtpPhone(input: string): string {
  let digits = input.replace(/\D/g, "");
  if ((digits.length === 14 || digits.length === 15) && digits.startsWith("0055")) {
    digits = digits.slice(4);
  } else if ((digits.length === 12 || digits.length === 13) && digits.startsWith("55")) {
    digits = digits.slice(2);
  }
  return digits.slice(0, 11);
}

export function normalizeOtpWhatsappDestination(input: string): string {
  const raw = input.trim();
  const digits = raw.replace(/\D/g, "");
  // Explicit international prefixes and full international numbers stay intact.
  if (raw.startsWith("+")) return digits;
  if (digits.startsWith("00")) return digits.slice(2);
  // This product's unprefixed 10/11-digit support numbers are Brazilian.
  if (digits.length === 10 || digits.length === 11) return `55${digits}`;
  return digits;
}

// On iPhone and Android, WhatsApp's native scheme avoids creating an empty
// Safari/webview tab. Desktop retains the usual web link.
export function buildNativeOtpWhatsappUrl(phone: string, message: string): string {
  const digits = phone.replace(/\D/g, "");
  return `whatsapp://send?phone=${encodeURIComponent(digits)}&text=${encodeURIComponent(message)}`;
}
function supportsNativeOtpWhatsappHandoff(): boolean {
  const ua = navigator.userAgent;
  return /iPhone|iPad|iPod|Android/i.test(ua) ||
    (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
}

export function CustomerOtpLogin({ title = "Acesso H2 Colombiano", initialPhone = "", onAuthenticated, onRegister }: Props) {
  const [initialState] = useState<OtpDraft>(() => {
    const draft = readOtpDraft();
    const selectedPhone = normalizeOtpPhone(initialPhone) || draft?.phone || "";
    const matchingDraft = draft?.phone === selectedPhone ? draft : null;
    if (draft && !matchingDraft) clearOtpDraft();
    return { phone: selectedPhone, step: matchingDraft?.step || "phone", channel: matchingDraft?.channel || "both", whatsappPrepared: matchingDraft?.whatsappPrepared === true, emailNoticeAt: matchingDraft?.emailNoticeAt ?? 0, whatsappCommand: matchingDraft?.whatsappCommand ?? H2_AUTO_OTP_COMMAND_DEFAULT };
  });
  const [phone, setPhone] = useState(initialState.phone);
  const [step, setStep] = useState<"phone" | "code">(initialState.step);
  const [deliveryChannel, setDeliveryChannel] = useState<OtpChannel>(initialState.channel);
  const [code, setCode] = useState("");
  const [showHelp, setShowHelp] = useState(false);
  const [showWhatsappLink, setShowWhatsappLink] = useState(initialState.step === "code" && initialState.whatsappPrepared);
  const [emailNoticeAt, setEmailNoticeAt] = useState(initialState.emailNoticeAt);
  const [whatsappCommand, setWhatsappCommand] = useState(initialState.whatsappCommand);
  const [busy, setBusy] = useState(false);
  const [clockNow, setClockNow] = useState(() => Date.now());
  const [cooldowns, setCooldowns] = useState<{email:number;whatsapp:number}>(() => {
    const selectedPhone = initialState.phone;
    return {email:savedCooldown(selectedPhone,"email"),whatsapp:savedCooldown(selectedPhone,"whatsapp")};
  });
  useEffect(() => {
    const updateClock = () => setClockNow(Date.now());
    const id = window.setInterval(updateClock, 250);
    document.addEventListener("visibilitychange", updateClock);
    return () => {
      window.clearInterval(id);
      document.removeEventListener("visibilitychange", updateClock);
    };
  }, []);
  const checkCustomer = trpc.customers.checkByPhoneMutation.useMutation();
  const requestCode = trpc.customerPassword.requestCustomerCode.useMutation();
  const {data: h2AutoDelivery} = trpc.customerPassword.h2AutoOtpAvailable.useQuery(undefined, {refetchOnWindowFocus: true, refetchInterval: 60_000});
  const verifyCode = trpc.customerPassword.verifyCustomerCode.useMutation();
  const cleanPhone = normalizeOtpPhone(phone);
  const remainingEmail = remainingSeconds(Math.max(cooldowns.email,savedCooldown(cleanPhone,"email")),clockNow);
  const remainingWhatsapp = remainingSeconds(Math.max(cooldowns.whatsapp,savedCooldown(cleanPhone,"whatsapp")),clockNow);
  const { data: supportSettings } = trpc.settings.getAll.useQuery();
  const loginSettings = supportSettings;
  const emailNoticeText = h2AutoLoginEmailNoticeText(supportSettings?.[H2_AUTO_LOGIN_EMAIL_NOTICE_KEY]);
  const showEmailNotice = shouldShowH2AutoLoginEmailNotice(step, emailNoticeAt, clockNow);
  const supportNumber = normalizeOtpWhatsappDestination(String(supportSettings?.whatsapp_number || "5511978307371"));
  const nativeWhatsapp = supportsNativeOtpWhatsappHandoff();
  const urlForCommand = (command: string) => nativeWhatsapp
    ? buildNativeOtpWhatsappUrl(supportNumber, command)
    : buildWhatsappMessageUrl(supportNumber, command);
  const whatsappUrl = urlForCommand(whatsappCommand);

  function rememberCooldown(channel: "email" | "whatsapp", seconds: number, scope: "all" | "channel" = "channel") {
    if (!Number.isFinite(seconds) || seconds <= 0) return;
    const until = Date.now() + Math.min(Math.ceil(seconds) * 1000, OTP_MAX_STORED_COOLDOWN_MS);
    if (scope === "all") {
      const emailUntil = Math.max(until, savedCooldown(cleanPhone, "email"));
      const whatsappUntil = Math.max(until, savedCooldown(cleanPhone, "whatsapp"));
      setCooldowns(previous => ({ email: Math.max(previous.email, emailUntil), whatsapp: Math.max(previous.whatsapp, whatsappUntil) }));
      storeCooldown(cleanPhone, "email", emailUntil);
      storeCooldown(cleanPhone, "whatsapp", whatsappUntil);
    } else {
      const channelUntil = Math.max(until, savedCooldown(cleanPhone, channel));
      setCooldowns(previous => ({ ...previous, [channel]: Math.max(previous[channel], channelUntil) }));
      storeCooldown(cleanPhone, channel, channelUntil);
    }
    setClockNow(Date.now());
  }

  function startRegistration() {
    clearOtpDraft();
    // Reuse the existing complete H2 customer registration, not /pre-cadastro.
    // The phone is only a draft field, never an authorization credential.
    if (cleanPhone.length === 11) {
      sessionStorage.setItem("h2_new_registration_phone", cleanPhone);
      sessionStorage.setItem("reg_phone_temp", cleanPhone);
    } else {
      sessionStorage.removeItem("h2_new_registration_phone");
      sessionStorage.removeItem("reg_phone_temp");
    }
    if (onRegister) onRegister();
    else window.location.assign("/cadastro");
  }

  // Keep the code-entry page persisted; attempt the native WhatsApp handoff
  // only after the server confirms preparation, with a manual recovery link.
  async function send(channel: OtpChannel) {
    const remaining = channel === "both" ? Math.max(remainingEmail, remainingWhatsapp) : channel === "email" ? remainingEmail : remainingWhatsapp;
    if (remaining > 0) { toast.info("Aguarde " + formatOtpCooldown(remaining) + " para solicitar outro código."); return; }
    if (cleanPhone.length !== 11) {
      toast.error("Informe um telefone com DDD e 11 números.");
      return;
    }
    if (channel === "whatsapp" && h2AutoDelivery?.available !== true) {
      toast.error("WhatsApp temporariamente indisponível. Use o código enviado ao e-mail.");
      return;
    }
    setBusy(true);
    try {
      const account = await checkCustomer.mutateAsync({ phone: cleanPhone });
      if (account.blocked || account.customerBlocked) {
        toast.error(account.customerBlocked
          ? "Este cadastro está bloqueado. Entre em contato com o atendimento."
          : "Consulta temporariamente bloqueada. Entre em contato com o atendimento.");
        return;
      }
      if (account.exists === false) {
        startRegistration();
        return;
      }
      if (account.exists !== true) {
        toast.error("Não foi possível consultar este número. Tente novamente.");
        return;
      }
      if (!account.customer?.email) {
        toast.error("Seu cadastro está sem e-mail. Entre em contato com o atendimento.");
        return;
      }
      const result = await requestCode.mutateAsync({phone: cleanPhone, channel});
      if (result.resendBlocked) {
        const wait = Math.max(0, result.retryAfterSeconds || 0);
        rememberCooldown(channel === "both" ? "email" : channel, wait,
          channel === "both" ? "all" : result.cooldownScope || (wait > 60 ? "all" : "channel"));
        toast.info(result.message || "Aguarde para solicitar outro código.");
        return;
      }
      if (channel === "both") {
        rememberCooldown("email", result.retryAfterSeconds || OTP_RESEND_COOLDOWN_MS / 1000, "all");
      } else {
        rememberCooldown(channel, result.retryAfterSeconds || OTP_RESEND_COOLDOWN_MS / 1000, result.cooldownScope || "channel");
      }
      const whatsappPrepared = channel !== "email" && result.whatsappPrepared === true;
      const actualChannel: OtpChannel = channel === "both" && !whatsappPrepared ? "email" : channel;
      // Commit and persist the OTP input BEFORE handing off to WhatsApp.
      // This must be the page Safari shows when the customer returns.
      // Freeze the server-confirmed phrase for this challenge, including a return from WhatsApp.
      const selectedCommand = h2AutoOtpCommandOrDefault(result.whatsappCommand);
      const whatsappUrl = urlForCommand(selectedCommand);
      const noticeAt = saveOtpDraft(cleanPhone, "code", actualChannel, whatsappPrepared, selectedCommand);
      flushSync(() => {
        setEmailNoticeAt(noticeAt);
        setWhatsappCommand(selectedCommand);
        setCode("");
        setDeliveryChannel(actualChannel);
        setStep("code");
        setShowHelp(false);
        // Keep a user-initiated link available even when the native scheme
        // opens successfully, since the customer can return without a reply.
        setShowWhatsappLink(whatsappPrepared);
      });
      if (channel === "both" && !whatsappPrepared) {
        toast.info("WhatsApp indisponível nesta solicitação. Confira o e-mail cadastrado ou solicite novamente.");
      }
      if (whatsappPrepared) {
        // On phones, use the native app URI IN THIS TAB. This does not
        // create an about:blank tab or replace the /login document on success.
        // The OTP challenge already exists: the robot can answer immediately.
        if (nativeWhatsapp) {
          let switchedToWhatsapp = document.visibilityState === "hidden";
          const recordSwitch = () => {
            if (document.visibilityState === "hidden") switchedToWhatsapp = true;
          };
          document.addEventListener("visibilitychange", recordSwitch);
          try {
            window.location.assign(whatsappUrl);
          } catch {
            setShowWhatsappLink(true);
          }
          // Some iOS in-app browsers refuse app links after an async request.
          // Only in that case reveal a small recovery link; no intermediary page.
          window.setTimeout(() => {
            document.removeEventListener("visibilitychange", recordSwitch);
            if (!switchedToWhatsapp && document.visibilityState === "visible") {
              setShowWhatsappLink(true);
            }
          }, 1600);
        } else {
          // Desktop keeps the original code page while opening the WhatsApp
          // destination directly. No blank waiting tab is ever created.
          const chatWindow = window.open(whatsappUrl, "_blank");
          if (chatWindow) {
            try { chatWindow.opener = null; } catch {}
          } else {
            setShowWhatsappLink(true);
          }
        }
      }
    } catch (err: any) {
      toast.error(err?.message || "Não foi possível solicitar o código.");
    } finally {
      setBusy(false);
    }
  }

  async function confirm(event: React.FormEvent) {
    event.preventDefault();
    const digits = code.replace(/\D/g, "").slice(0, 6);
    if (digits.length !== 6) {
      toast.error("Informe os 6 números do código.");
      return;
    }
    setBusy(true);
    try {
      const result = await verifyCode.mutateAsync({ phone: cleanPhone, code: digits });
      if (!result.success) {
        toast.error(result.message || "Código inválido ou expirado.");
        return;
      }
      if (!result.token) {
        toast.error("Não foi possível confirmar o acesso.");
        return;
      }
      if (result.pendingApproval) {
        beginPendingCustomerRegistration(result.token);
        clearOtpDraft();
        setEmailNoticeAt(0);
        toast.success("Identidade confirmada. Cadastro em análise.");
        return;
      }
      // Only the server can issue the session after consuming a valid code.
      // Local storage alone is never used to authorize a protected route.
      await onAuthenticated({
        token: result.token,
        phone: cleanPhone,
        profileUpdateRequired: result.profileUpdateRequired,
        profileUpdateFields: result.profileUpdateFields || [],
      });
      // Store only after the route-specific server authorization callback
      // succeeds, preventing failed permissions from leaving a cached token.
      localStorage.setItem("cp_token", result.token);
      // Order, raffle, appointments and old site modules still read the
      // canonical phone. It is NOT an authorization credential.
      localStorage.setItem("walk_client_phone", cleanPhone);
      clearOtpDraft();
      setEmailNoticeAt(0);
      toast.success("Identidade confirmada!");
    } catch (err: any) {
      toast.error(err?.message || "Falha ao verificar o código.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <main className={step === "code" ? "h2g-stage" : "min-h-0 bg-[#050b1b] text-white flex flex-col items-center justify-start px-4 pt-3 pb-0 sm:pt-5"}>
      <div className={step === "code" ? "h2g-login" : "w-full max-w-md rounded-3xl border border-cyan-400/30 bg-slate-950 p-6 sm:p-8 shadow-[0_0_35px_rgba(6,182,212,0.12)]"}>
        {loginSettings?.login_show_image !== "0" && <div className={step === "code" ? "h2g-shield" : "mx-auto mb-4 flex h-16 w-16 items-center justify-center overflow-hidden rounded-2xl border border-cyan-400/50 bg-cyan-400/10"}>
          {loginSettings?.login_image_url ? <img src={loginSettings.login_image_url} alt="Logo do H2 Colombiano" className="h-full w-full object-contain" /> : step === "code" ? (
            <svg width="40" height="40" viewBox="0 0 48 48" fill="none" aria-hidden="true">
              <path d="M24 4L41 11V23C41 33 33 40 24 44C15 40 7 33 7 23V11L24 4Z" stroke="#22d3ee" strokeWidth="2.5" />
              <path d="M15 24L21 30L33 17" stroke="#22d3ee" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" />
            </svg>
          ) : <ShieldCheck className="h-9 w-9 text-cyan-300" aria-hidden />}
        </div>}
        {loginSettings?.login_show_title !== "0" && <h1 className={step === "code" ? "h2g-brand" : "text-center text-2xl font-black"}>{loginSettings?.login_title?.trim() || (step === "code" && title === "Acesso H2 Colombiano" ? "COLOMBIANO" : title)}</h1>}
        {loginSettings?.login_show_subtitle !== "0" && <p className={step === "code" ? "h2g-subtitle" : "mt-2 whitespace-pre-line text-center text-sm text-slate-300"}>
          {loginSettings?.login_subtitle?.trim() || (step === "code" ? "Acesso seguro com telefone e código." : "Acesso seguro com telefone e código. Nenhuma senha é necessária.")}
        </p>}

        {step === "phone" ? (
          <form onSubmit={event => { event.preventDefault(); void send("both"); }} className="mt-7 space-y-4">
            <label htmlFor="h2-otp-phone" className="flex items-center gap-2 text-sm font-semibold">
              <Phone className="h-4 w-4" /> Telefone com DDD
            </label>
            <input
              id="h2-otp-phone"
              type="tel"
              autoComplete="tel-national"
              inputMode="numeric"
              className="w-full rounded-xl border border-white/20 bg-slate-900 p-4 text-center text-xl font-bold outline-none focus:border-cyan-400"
              placeholder="(11) 99999-9999"
              value={phone}
              onChange={e => { const next = normalizeOtpPhone(e.target.value); setPhone(next); setCooldowns({email:savedCooldown(next,"email"),whatsapp:savedCooldown(next,"whatsapp")}); saveOtpDraft(next, "phone", deliveryChannel); }}
              disabled={busy}
              required
            />
            <div className="space-y-3" aria-label="Recebimento do código">
              <button type="submit" disabled={busy || cleanPhone.length !== 11 || remainingEmail > 0 || remainingWhatsapp > 0}
                className="flex min-h-14 w-full items-center justify-center gap-2 rounded-xl bg-cyan-500 p-4 font-black text-slate-950 transition-colors hover:bg-cyan-400 disabled:opacity-50">
                <ShieldCheck className="h-5 w-5" />
                {Math.max(remainingEmail, remainingWhatsapp) > 0
                  ? "AGUARDE " + formatOtpCooldown(Math.max(remainingEmail, remainingWhatsapp))
                  : busy ? "Solicitando..." : "RECEBER CÓDIGO"}
              </button>
              <p className="text-center text-xs leading-relaxed text-slate-300">
                O código será enviado ao e-mail cadastrado.
                {h2AutoDelivery?.available === true
                  ? " O WhatsApp abrirá automaticamente quando o código estiver pronto."
                  : h2AutoDelivery?.available === false ? " WhatsApp temporariamente indisponível; use o e-mail cadastrado." : ""}
              </p>
            </div>
            {onRegister && (
              <button type="button" className="flex min-h-12 w-full items-center justify-center rounded-xl border border-cyan-400/40 bg-cyan-400/10 px-4 py-3 text-center text-sm font-black text-cyan-200 transition-colors hover:bg-cyan-400/20" onClick={startRegistration}>
                Ainda não tenho cadastro
              </button>
            )}
          </form>
        ) : (
          <form onSubmit={confirm}>
            {!showEmailNotice && deliveryChannel !== "email" && <div className="h2g-instructions">
              <MessageCircle className="h-5 w-5 text-[#ff6060]" />
              <span>{deliveryChannel === "both"
                ? "Digite os 6 números do código aqui. Se o WhatsApp não responder, o mesmo código foi enviado ao e-mail cadastrado. Confira também o spam."
                : "Envie a mensagem pronta no WhatsApp e volte aqui para digitar os 6 números."}</span>
            </div>}
            {showEmailNotice && <H2AutoLoginEmailNotice message={emailNoticeText} />}
            {deliveryChannel === "email" && <H2AutoLoginEmailNotice message={emailNoticeText} emailOnly />}
            <label htmlFor="h2-otp-code" className="h2g-label">Código de 6 números</label>
            <input id="h2-otp-code" type="text" inputMode="numeric" autoComplete="one-time-code"
              pattern="[0-9]{6}" maxLength={6} value={code} autoFocus
              onChange={e => setCode(e.target.value.replace(/\D/g, "").slice(0, 6))}
              disabled={busy}
              className="h2g-digits"
              placeholder="0 0 0 0 0 0" required />
            {showWhatsappLink && (
              <div className="h2g-whatsapp" data-testid="h2-otp-whatsapp-direct">
                <a href={whatsappUrl}
                  target={nativeWhatsapp ? undefined : "_blank"}
                  rel={nativeWhatsapp ? undefined : "noopener noreferrer"}
                  data-testid="h2-otp-open-whatsapp"
                  className="h2g-wa-button">
                  <svg width="21" height="21" viewBox="0 0 24 24" fill="none" aria-hidden="true">
                    <path d="M3 21L4.5 16A9 9 0 1 1 8 20L3 21Z" stroke="currentColor" strokeWidth="1.6" strokeLinejoin="round" />
                    <path d="M8 7C5 11 13 19 17 15L14 12L12 14L9 11L10 9Z" fill="currentColor" />
                  </svg>
                  <span>ABRIR WHATSAPP PARA<br />RECEBER CÓDIGO</span>
                </a>
                <p className="h2g-wa-info">
                  Envie a mensagem pronta ao atendimento e volte aqui para digitar o código recebido.
                </p>
              </div>
            )}
            <button type="submit" disabled={busy || code.length !== 6} className="h2g-confirm">
              <span aria-hidden="true">✓ </span>{busy ? "Validando..." : "CONFIRMAR E ACESSAR"}
            </button>
            <button type="button" className="h2g-help" disabled={busy}
              aria-expanded={showHelp} aria-controls="h2-otp-help"
              onClick={() => setShowHelp(previous => !previous)}>
              Não recebi o código
            </button>
            {showHelp && (
              <div id="h2-otp-help" role="region" aria-label="Ajuda para receber o código" className="h2g-recovery">
                <div aria-label="Solicitar outro código">
                  <p>Confira seu e-mail ou solicite novamente.</p>
                  <button type="button" disabled={busy || remainingEmail > 0 || remainingWhatsapp > 0}
                    onClick={() => void send("both")}
                    className="h2g-resend">
                    {Math.max(remainingEmail, remainingWhatsapp) > 0
                      ? "AGUARDE " + formatOtpCooldown(Math.max(remainingEmail, remainingWhatsapp))
                      : "SOLICITAR NOVO CÓDIGO"}
                  </button>
                </div>
                <button type="button" className="h2g-change" disabled={busy}
                  onClick={() => { setStep("phone"); setCode(""); setShowHelp(false); setEmailNoticeAt(0); saveOtpDraft(cleanPhone, "phone", deliveryChannel); }}>
                  Alterar telefone
                </button>
                <a href="https://h2colombiano.com/" className="h2g-change">
                  ← VOLTAR AO SITE
                </a>
              </div>
            )}
          </form>
        )}
        {step === "phone" && <a
          href="https://h2colombiano.com/"
          className="mt-4 flex min-h-11 w-full items-center justify-center gap-2 rounded-xl border border-cyan-400/40 bg-cyan-400/10 px-4 py-3 text-center text-sm font-bold text-cyan-200 transition-colors hover:bg-cyan-400/20"
        >
          ← VOLTAR AO SITE
        </a>}
        {loginSettings?.login_show_footer !== "0" && <p className={step === "code" ? "h2g-security" : "mt-4 whitespace-pre-line text-center text-xs text-slate-400"}>
          {loginSettings?.login_footer?.trim() || (step === "code" ? "O código expira em 10 minutos.\nNunca compartilhe o código recebido." : "O código expira em 10 minutos. Nunca compartilhe o código recebido.")}
        </p>}
      </div>
      <footer className={step === "code" ? "h2g-footer" + (supportSettings?.login_footer_banner_url?.trim() ? " h2g-footer--banner" : "") : "mt-5 w-full flex-1 flex flex-col justify-end overflow-hidden bg-[#050b1b]"} aria-label="Rodapé H2 Colombiano">
        <div className={step === "code" ? "" : "relative mx-auto w-full max-w-[1920px] overflow-hidden border-t border-cyan-400/30 bg-gradient-to-r from-[#07152d] via-[#11102c] to-[#07152d]"}>
          {supportSettings?.login_footer_banner_url?.trim() ? (
            <picture>
              {supportSettings.login_footer_banner_desktop_url?.trim() && <source media="(min-width: 768px)" srcSet={supportSettings.login_footer_banner_desktop_url} />}
              <img src={supportSettings.login_footer_banner_url} alt="Banner do rodapé H2 Colombiano" className="block w-full aspect-[3/1] md:aspect-[6/1] object-cover" />
            </picture>
          ) : step === "code" ? (
            <>
              <div className="h2g-footerbrand">H2 COLOMBIANO 🇨🇴</div>
              <div>Segurança, tecnologia e confiança</div>
            </>
          ) : (
            <div className="flex min-h-36 items-center justify-center px-4 py-6 text-center sm:min-h-40">
              <div className="space-y-1">
                <p className="text-lg font-black tracking-widest text-cyan-100">H2 COLOMBIANO 🇨🇴</p>
                <p className="text-xs font-semibold tracking-wide text-amber-300">Segurança, tecnologia e confiança</p>
              </div>
            </div>
          )}
        </div>
      </footer>
    </main>
  );
}
