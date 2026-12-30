import { useState, useRef, useEffect } from "react";
import { trpc } from "@/lib/trpc";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Avatar, AvatarImage, AvatarFallback } from "@/components/ui/avatar";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { toast } from "sonner";
import { LoanPixDialog } from "@/components/LoanPixDialog";
import { loanPixResumeTarget, type LoanPixResumeTarget } from "@/lib/loanPixView";
import {isCustomerInterestProof,readCustomerInterestProof} from "@shared/loanInterestProof";
import { summarizeCustomerInstallments, loanReviewKey } from "@shared/loanCustomerPresentation";
import {highlightDate,highlightToday,highlightPaid,highlightTime,selectHighlights} from "@/lib/loanInstallmentHighlights";
import {
  Banknote, Clock, CheckCircle2, XCircle, AlertTriangle, ChevronDown, ChevronUp, ChevronRight,
  Upload, Copy, RefreshCw, Send, CalendarDays, Info, ClipboardCheck,
  Zap, AlertCircle, RotateCcw, Wallet, Flag, Calendar, TrendingUp,
  ShieldAlert, CircleDollarSign, CheckCheck, Timer, UsersRound
} from "lucide-react";

interface LoansTabProps { token: string; standalone?: boolean; }

// ─── helpers ────────────────────────────────────────────────────────────────

function fmt(val: any) {
  return parseFloat(val || 0).toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
}

function fmtDate(d: string | null | undefined) {
  if (!d) return "—";
  const s = highlightDate(d);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return "—";
  const [y, m, day] = s.split("-");
  return `${day}/${m}/${y}`;
}

function fmtDateTimeSP(value: string | null | undefined) {
  if (!value) return "—";
  const raw = String(value).trim();
  const hasTimezone = raw.includes("Z") || /[+-]\d{2}:?\d{2}$/.test(raw);
  const parsed = new Date(hasTimezone ? raw : raw.replace(" ", "T") + "Z");
  if (Number.isNaN(parsed.getTime())) return fmtDate(raw);
  const parts = new Intl.DateTimeFormat("pt-BR", {
    timeZone: "America/Sao_Paulo",
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).formatToParts(parsed);
  const get = (type: Intl.DateTimeFormatPartTypes) => parts.find((part) => part.type === type)?.value || "";
  return `${get("day")}/${get("month")}/${get("year")} às ${get("hour")}:${get("minute")}`;
}

function daysUntil(dateStr: string | null | undefined): number | null {
  if (!dateStr) return null;
  const todayStr = highlightToday();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(highlightDate(dateStr))) return null;
  const [ty, tm, td] = todayStr.split("-").map(Number);
  const [dy, dm, dd] = highlightDate(dateStr).split("-").map(Number);
  const today = Date.UTC(ty, tm - 1, td);
  const due = Date.UTC(dy, dm - 1, dd);
  return Math.round((due - today) / 86400000);
}

type LoanPaymentType = "diario" | "semanal" | "quinzenal" | "mensal" | "parcelado";

const PAYMENT_LABELS: Record<string, string> = {
  diario: "Diário",
  semanal: "Semanal",
  quinzenal: "Quinzenal",
  mensal: "Mensal",
  parcelado: "Parcelado",
};

// ─── StatusBadge ────────────────────────────────────────────────────────────

function StatusBadge({ status, isOverdue }: { status: string; isOverdue?: boolean }) {
  const s = isOverdue ? "atrasado" : status;
  const map: Record<string, { label: string; cls: string; icon: React.ReactNode }> = {
    pendente:             { label: "Aguardando aprovação",     cls: "bg-blue-500/20 text-blue-300 border-blue-500/40",     icon: <Clock className="w-3 h-3" /> },
    aprovado:             { label: "Aprovado",                 cls: "bg-green-500/20 text-green-300 border-green-500/40",   icon: <CheckCircle2 className="w-3 h-3" /> },
    aguardando_pagamento: { label: "Aguardando pagamento",     cls: "bg-yellow-500/20 text-yellow-300 border-yellow-500/40",icon: <CircleDollarSign className="w-3 h-3" /> },
    em_analise:           { label: "Comprovante em análise",   cls: "bg-purple-500/20 text-purple-300 border-purple-500/40",icon: <Timer className="w-3 h-3" /> },
    pago:                 { label: "Quitado",                  cls: "bg-emerald-500/20 text-emerald-300 border-emerald-500/40", icon: <CheckCheck className="w-3 h-3" /> },
    cancelado:            { label: "Cancelado",                cls: "bg-gray-500/20 text-gray-400 border-gray-500/40",      icon: <XCircle className="w-3 h-3" /> },
    reprovado:            { label: "Reprovado",                cls: "bg-red-500/20 text-red-300 border-red-500/40",         icon: <XCircle className="w-3 h-3" /> },
    atrasado:             { label: "Em atraso",                cls: "bg-red-600/20 text-red-400 border-red-600/40",         icon: <AlertTriangle className="w-3 h-3" /> },
  };
  const cfg = map[s] || map.pendente;
  return (
    <span className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-semibold border ${cfg.cls}`}>
      {cfg.icon}{cfg.label}
    </span>
  );
}

// ─── DatesPanel ─────────────────────────────────────────────────────────────

function DatesPanel({ loan, installments }: { loan: any; installments: any[] }) {
  const sorted = [...installments].sort((a, b) => String(a.dueDate).localeCompare(String(b.dueDate)));
  const firstInst = sorted[0];
  const lastInst = sorted[sorted.length - 1];
  const nextPending = sorted.find((i) => ["pendente", "atrasado", "em_analise", "aguardando_confirmacao", "recusado"].includes(i.status));
  const nextDays = daysUntil(nextPending?.dueDate);
  const isUrgent = nextDays !== null && nextDays <= 2 && nextDays >= 0;
  const isOverdueNext = nextDays !== null && nextDays < 0;

  return (
    <div className="rounded-2xl overflow-hidden border border-white/5 bg-gradient-to-br from-slate-800/60 to-slate-900/80 mb-3">
      {/* Header */}
      <div className="px-4 py-2.5 bg-white/5 border-b border-white/5 flex items-center gap-2">
        <CalendarDays className="w-4 h-4 text-violet-400" />
        <span className="text-xs font-bold text-violet-300 uppercase tracking-wider">Datas do Empréstimo</span>
      </div>

      <div className="grid grid-cols-1 gap-2 p-3 sm:grid-cols-3">
        {/* Primeira parcela */}
        <div className="flex flex-col items-center text-center gap-1 bg-white/5 rounded-xl p-3">
          <div className="w-8 h-8 rounded-full bg-blue-500/20 flex items-center justify-center mb-1">
            <Flag className="w-4 h-4 text-blue-400" />
          </div>
          <span className="text-xs text-muted-foreground leading-tight">1ª Parcela</span>
          <span className="text-sm font-bold text-blue-300">{fmtDate(firstInst?.dueDate)}</span>
          <span className="text-xs text-muted-foreground">{fmt(firstInst?.amount)}</span>
        </div>

        {/* Próxima parcela — destaque */}
        <div className={`flex flex-col items-center text-center gap-1 rounded-xl p-3 border-2 relative ${
          isOverdueNext ? "bg-red-500/15 border-red-500/50" :
          isUrgent ? "bg-amber-500/15 border-amber-500/50" :
          nextPending ? "bg-violet-500/15 border-violet-500/50" :
          "bg-emerald-500/10 border-emerald-500/30"
        }`}>
          {(isUrgent || isOverdueNext) && (
            <span className="absolute -top-2 left-1/2 -translate-x-1/2 text-xs font-bold px-2 py-0.5 rounded-full bg-amber-500 text-black whitespace-nowrap">
              {isOverdueNext ? "ATRASADA" : "URGENTE"}
            </span>
          )}
          <div className={`w-8 h-8 rounded-full flex items-center justify-center mb-1 ${
            isOverdueNext ? "bg-red-500/30" : isUrgent ? "bg-amber-500/30" : nextPending ? "bg-violet-500/30" : "bg-emerald-500/20"
          }`}>
            <Zap className={`w-4 h-4 ${isOverdueNext ? "text-red-400" : isUrgent ? "text-amber-400" : nextPending ? "text-violet-400" : "text-emerald-400"}`} />
          </div>
          <span className="text-xs text-muted-foreground leading-tight">Próxima</span>
          {nextPending ? (
            <>
              <span className={`text-sm font-black ${isOverdueNext ? "text-red-300" : isUrgent ? "text-amber-300" : "text-violet-300"}`}>
                {fmtDate(nextPending.dueDate)}
              </span>
              <span className="text-xs font-semibold text-foreground">{fmt(nextPending.amount)}</span>
              {nextDays !== null && (
                <span className={`text-xs font-bold ${isOverdueNext ? "text-red-400" : isUrgent ? "text-amber-400" : "text-muted-foreground"}`}>
                  {isOverdueNext ? `${Math.abs(nextDays)}d atraso` : nextDays === 0 ? "HOJE" : nextDays === 1 ? "amanhã" : `${nextDays} dias`}
                </span>
              )}
            </>
          ) : (
            <>
              <span className="text-sm font-bold text-emerald-400">Nenhum vencimento em aberto</span>
              <CheckCheck className="w-4 h-4 text-emerald-400" />
            </>
          )}
        </div>

        {/* Última parcela */}
        <div className="flex flex-col items-center text-center gap-1 bg-white/5 rounded-xl p-3">
          <div className="w-8 h-8 rounded-full bg-orange-500/20 flex items-center justify-center mb-1">
            <Flag className="w-4 h-4 text-orange-400" style={{ transform: "scaleX(-1)" }} />
          </div>
          <span className="text-xs text-muted-foreground leading-tight">Última Parcela</span>
          <span className="text-sm font-bold text-orange-300">{fmtDate(lastInst?.dueDate)}</span>
          <span className="text-xs text-muted-foreground">{fmt(lastInst?.amount)}</span>
        </div>
      </div>
    </div>
  );
}

// ─── ProgressPanel ──────────────────────────────────────────────────────────

function ProgressPanel({ installments, stale }: { installments: any[]; stale: boolean }) {
  const totals = summarizeCustomerInstallments(installments);
  return <section aria-label="Resumo financeiro" data-testid="loan-financial-summary" className="mb-4 space-y-3 rounded-xl border border-[#58428a] bg-[#141b30] p-4">
    <p className="text-xs font-bold uppercase tracking-wide text-violet-300">Saldo das parcelas em aberto</p>
    <p className="break-words text-3xl font-black tabular-nums text-white">{totals.outstanding === null ? "Indisponível" : fmt(totals.outstanding)}</p>
    <p className="text-xs text-slate-300">Soma das parcelas retornadas pelo sistema, com taxas calculadas na consulta. Não é uma cotação de quitação antecipada.</p>
    {stale && <p role="status" className="text-xs text-amber-300">Última consulta disponível. Confirme o valor atualizado ao pagar.</p>}
    <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[#37405a] pt-3">
      <div className="min-w-0"><p className="text-xs text-slate-300">Pagamentos registrados</p><p className="break-words font-black text-emerald-300">{totals.paid === null ? "Valor incompleto" : fmt(totals.paid)}</p></div>
      <p className="text-sm font-bold text-violet-200">{totals.paidCount} quitada(s) · {totals.openCount} em aberto</p>
    </div>
    {totals.progress !== null && <><div role="progressbar" aria-label="Parcelas integralmente quitadas" aria-valuenow={totals.progress} aria-valuemin={0} aria-valuemax={100} className="h-2 overflow-hidden rounded-full bg-[#30394f]"><div className="h-full rounded-full bg-emerald-400" style={{width: `${totals.progress}%`}} /></div><p className="text-xs text-slate-300">{totals.progress}% das parcelas integrais quitadas</p></>}
    {totals.interestCycles > 0 && <p className="text-xs text-amber-200">{totals.interestCycles} ciclo(s) com juros pagos e dívida renovada. Não contam como parcelas integralmente quitadas.</p>}
    {totals.pendingReview > 0 && <p className="text-xs text-violet-200">{totals.pendingReview} parcela(s) aguardando confirmação; ainda incluídas no saldo.</p>}
  </section>;
}

// ─── LateFeePanel ───────────────────────────────────────────────────────────

function LateFeePanel({ config, installmentAmount, paymentType }: { config: any; installmentAmount?: number; paymentType?: string }) {
  if (!config?.enabled || paymentType !== "diario") return null;
  const amt = installmentAmount || 0;
  const fee18 = parseFloat(config.fee_after_18h || 0);
  const fixedFeeAfter20 = fee18 + parseFloat(config.fee_after_20h || 0);
  const ex18 = amt > 0 ? amt + fee18 : null;
  const ex20 = amt > 0 ? amt + fixedFeeAfter20 : null;
  const exMid = amt > 0 ? amt + Math.max(fixedFeeAfter20, amt * parseFloat(config.fee_after_midnight_pct || 0) / 100) : null;

  return (
    <div className="rounded-2xl overflow-hidden border-2 border-red-500/40 bg-gradient-to-br from-red-950/60 to-slate-900/80 mb-3">
      <div className="px-4 py-2.5 bg-red-500/20 border-b border-red-500/30 flex items-center gap-2">
        <ShieldAlert className="w-4 h-4 text-red-400" />
        <span className="text-xs font-black text-red-300 uppercase tracking-wider">⚠️ Regras de Atraso e Taxas</span>
      </div>
      <div className="p-4 space-y-3">
        <div className="space-y-2">
          <p className="text-sm text-red-200 font-semibold">Pague no prazo para evitar taxas extras:</p>
          <div className="space-y-1.5">
            {fee18 > 0 && (
              <div className="flex items-center gap-2 bg-red-500/10 rounded-lg px-3 py-2">
                <span className="text-lg">🕕</span>
                <div>
                  <span className="text-xs font-bold text-red-300">Das 18:01 até 20:00:</span>
                  <span className="text-xs text-red-200 ml-1">taxa fixa de R$ {fee18.toFixed(2)}</span>
                  {ex18 && <span className="text-xs text-muted-foreground ml-1">(parcela vira {fmt(ex18)})</span>}
                </div>
              </div>
            )}
            {fixedFeeAfter20 > 0 && (
              <div className="flex items-center gap-2 bg-red-500/10 rounded-lg px-3 py-2">
                <span className="text-lg">🕗</span>
                <div>
                  <span className="text-xs font-bold text-red-300">Das 20:01 até 23:58:</span>
                  <span className="text-xs text-red-200 ml-1">taxa fixa acumulada de R$ {fixedFeeAfter20.toFixed(2)}</span>
                  {ex20 && <span className="text-xs text-muted-foreground ml-1">(parcela vira {fmt(ex20)})</span>}
                </div>
              </div>
            )}
            <div className="flex items-center gap-2 bg-red-700/20 rounded-lg px-3 py-2 border border-red-600/30">
              <span className="text-lg">🌙</span>
              <div>
                <span className="text-xs font-black text-red-300">Às 23:59 e depois:</span>
                <span className="text-xs text-red-200 ml-1">taxa diária pelo maior valor entre {fmt(fixedFeeAfter20)} e {Number(config.fee_after_midnight_pct || 0)}% do valor original da parcela. As taxas dos dias encerrados permanecem acumuladas; um novo ciclo começa no dia seguinte.</span>
                {exMid && <span className="text-xs text-red-300 font-bold ml-1">(parcela vira {fmt(exMid)})</span>}
              </div>
            </div>
          </div>
        </div>
        <div className="bg-amber-500/10 border border-amber-500/30 rounded-xl px-3 py-2 flex items-center gap-2">
          <span className="text-base">💡</span>
          <p className="text-xs text-amber-300 font-medium">Horários de Brasília. Consulte o valor atualizado da parcela antes de pagar.</p>
        </div>
      </div>
    </div>
  );
}

// ─── InstallmentTimeline ────────────────────────────────────────────────────

function InstallmentTimeline({
  installments, showSendProof, onUpload, showAutomaticPix, onPix
}: {
  installments: any[];
  showSendProof: boolean;
  onUpload: (id: number,interestCents?:number) => void;
  showAutomaticPix: boolean;
  onPix: (id: number, installmentNumber: number,purpose?:"interest") => void;
}) {
  return (
    <div className="space-y-1 mt-3">
      <div className="flex items-center justify-between mb-3">
        <span className="text-sm font-bold text-foreground">Parcelas</span>
        <span className="text-xs text-muted-foreground">
          {installments.filter((i) => i.status === "pago").length}/{installments.length} pagas
        </span>
      </div>

      <div className="relative">
        {/* Linha vertical da timeline */}
        <div className="absolute left-[19px] top-5 bottom-5 w-0.5 bg-gradient-to-b from-violet-500/40 via-white/10 to-transparent" />

        <div className="space-y-2">
          {installments.map((inst, idx) => {
            const isInterestPaid = inst.status === "pago_juros";
            const isPaid = inst.status === "pago" || isInterestPaid;
            const isAnalysis = inst.status === "em_analise";
            const isRecused = inst.status === "recusado";
            const isOverdueInst = inst.isOverdue && !isPaid;
            const days = daysUntil(inst.dueDate);
            const isUrgentInst = !isPaid && !isOverdueInst && days !== null && days <= 2;
            const isNext = !isPaid && !isAnalysis && installments.slice(0, idx).every((i) => i.status === "pago" || i.status === "pago_juros" || i.status === "em_analise");
            const feeAmount = Number(inst.feeApplied || 0);
            const originalAmount = inst.originalAmount != null ? Number(inst.originalAmount) : null;
            const hasLateFee = !isInterestPaid && originalAmount !== null && feeAmount > 0;

            // Cor do círculo
            const circleClass = isPaid
              ? "bg-emerald-500 border-emerald-400 shadow-emerald-500/40 shadow-md"
              : isAnalysis
              ? "bg-purple-500 border-purple-400 shadow-purple-500/40 shadow-md"
              : isRecused
              ? "bg-red-500 border-red-400"
              : isOverdueInst
              ? "bg-red-600 border-red-500 shadow-red-500/40 shadow-md"
              : isNext
              ? "bg-violet-500 border-violet-400 shadow-violet-500/40 shadow-md"
              : isUrgentInst
              ? "bg-amber-500 border-amber-400"
              : "bg-slate-700 border-slate-600";

            const cardClass = isPaid
              ? "border-emerald-500/20 bg-emerald-500/5"
              : isAnalysis
              ? "border-purple-500/30 bg-purple-500/5"
              : isRecused
              ? "border-red-400/30 bg-red-400/5"
              : isOverdueInst
              ? "border-red-500/40 bg-red-500/8"
              : isNext
              ? "border-violet-500/40 bg-violet-500/8 shadow-violet-500/10 shadow-sm"
              : isUrgentInst
              ? "border-amber-500/30 bg-amber-500/5"
              : "border-white/5 bg-white/3";

            return (
              <div key={inst.id} className="flex gap-3 items-start">
                {/* Círculo da timeline */}
                <div className={`w-10 h-10 rounded-full border-2 flex items-center justify-center text-xs font-black shrink-0 z-10 ${circleClass}`}>
                  {isPaid ? <CheckCheck className="w-4 h-4 text-white" /> :
                   isAnalysis ? <Timer className="w-3.5 h-3.5 text-white" /> :
                   isRecused ? <XCircle className="w-3.5 h-3.5 text-white" /> :
                   isOverdueInst ? <AlertTriangle className="w-3.5 h-3.5 text-white" /> :
                   <span className="text-white">{inst.installmentNumber}</span>}
                </div>

                {/* Card da parcela */}
                <div className={`flex-1 rounded-xl border p-3 transition-all ${cardClass}`}>
                  <div className="flex items-start justify-between gap-2">
                    <div className="flex-1">
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className={`text-base font-black ${
                          isPaid ? "text-emerald-400" :
                          isOverdueInst ? "text-red-400" :
                          isNext ? "text-violet-300" :
                          isUrgentInst ? "text-amber-300" :
                          "text-foreground"
                        }`}>
                          {isPaid && inst.paidAmount == null ? "Valor não registrado" : fmt(isPaid ? inst.paidAmount : inst.amount)}
                        </span>
                        {isInterestPaid && <span className="text-xs font-semibold text-amber-400">JUROS PAGOS — dívida renovada</span>}
                        {isNext && !isOverdueInst && (
                          <span className="text-xs bg-violet-500/30 text-violet-300 px-2 py-0.5 rounded-full font-bold border border-violet-500/40">
                            PRÓXIMA
                          </span>
                        )}
                        {isOverdueInst && (
                          <span className="text-xs bg-red-500/30 text-red-300 px-2 py-0.5 rounded-full font-bold border border-red-500/40">
                            ATRASADA
                          </span>
                        )}
                      </div>
                      {hasLateFee && (
                        <div className="mt-2 rounded-lg border border-amber-400/30 bg-amber-500/10 px-2.5 py-2 text-xs space-y-1">
                          <div className="flex items-center justify-between gap-3 text-muted-foreground"><span>Parcela</span><span>{fmt(originalAmount)}</span></div>
                          <div className="flex items-center justify-between gap-3 text-amber-300"><span>Taxa de atraso</span><span>+ {fmt(feeAmount)}</span></div>
                          <div className="flex items-center justify-between gap-3 border-t border-amber-400/20 pt-1 font-black text-foreground"><span>Total a pagar</span><span>{fmt(inst.amount)}</span></div>
                        </div>
                      )}
                      <div className="flex items-center gap-1 mt-1">
                        <CalendarDays className="w-3 h-3 text-muted-foreground" />
                        <span className="text-xs text-muted-foreground">
                          Vence: <span className={`font-medium ${isOverdueInst ? "text-red-400" : isUrgentInst ? "text-amber-400" : "text-foreground"}`}>
                            {fmtDate(inst.dueDate)}
                          </span>
                          {days !== null && !isPaid && (
                            <span className={`ml-1.5 font-bold ${isOverdueInst ? "text-red-400" : isUrgentInst ? "text-amber-400" : "text-muted-foreground"}`}>
                              {isOverdueInst ? `(${Math.abs(days)}d atrasado)` :
                               days === 0 ? "(hoje!)" :
                               days === 1 ? "(amanhã)" :
                               `(${days} dias)`}
                            </span>
                          )}
                        </span>
                      </div>
                      {isPaid && inst.paidAt && (
                        <div className="flex items-center gap-1 mt-1">
                          <CheckCircle2 className="w-3 h-3 text-emerald-400" />
                          <span className="text-xs text-emerald-400 font-medium">
                            {isInterestPaid ? "Juros pagos em" : "Pago em"} {highlightTime(inst.paidAt)}
                          </span>
                        </div>
                      )}
                      {isAnalysis && (
                        <div className="flex items-center gap-1 mt-1">
                          <Timer className="w-3 h-3 text-purple-400 animate-spin" />
                          <span className="text-xs text-purple-400 font-medium">Comprovante em análise{hasLateFee ? " — valor atualizado acima" : "..."}</span>
                        </div>
                      )}
                      {isRecused && (
                        <div className="flex items-center gap-1 mt-1">
                          <AlertCircle className="w-3 h-3 text-red-400" />
                          <span className="text-xs text-red-400 font-medium">Comprovante recusado — reenvie</span>
                        </div>
                      )}
                    </div>
                  </div>

                  <InstallmentActions inst={inst} showSendProof={showSendProof} showAutomaticPix={showAutomaticPix} onUpload={onUpload} onPix={onPix}/>
                </div>
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}

type InstallmentActionProps={showSendProof:boolean;showAutomaticPix:boolean;onUpload:(id:number,interestCents?:number)=>void;onPix:(id:number,number:number,purpose?:"interest")=>void};
function InstallmentActions({inst,showSendProof,showAutomaticPix,onUpload,onPix}:InstallmentActionProps&{inst:any}){
            const hasActivePix = inst.hasActivePixAttempt === true;
            const canSendProof = ["pendente", "atrasado"].includes(inst.status) && showSendProof && !hasActivePix;
            const canResend = inst.status === "recusado" && showSendProof && !hasActivePix;
            const canPayPix = hasActivePix || (showAutomaticPix && ["pendente","atrasado"].includes(inst.status) && !inst.proofSentAt);

return <>                  {canPayPix && <Button className="mt-2.5 w-full gap-2 bg-emerald-600 hover:bg-emerald-700 text-white"
                    onClick={()=>onPix(Number(inst.id),Number(inst.installmentNumber))}>
                    <CircleDollarSign className="w-4 h-4"/>{hasActivePix?"Ver PIX gerado":"Pagar com PIX"}
                  </Button>}
                  {!hasActivePix&&!inst.proofSentAt&&inst.status==="pendente"&&Number(inst.interestOfferCents)>0&&(showAutomaticPix||showSendProof)&&<>
                    <div data-testid="loan-interest-card" className="mt-3 min-w-0 rounded-2xl border border-fuchsia-300/85 p-2.5 sm:p-3" style={{background:"linear-gradient(125deg, #183d9b 0%, #250b4c 32%, #300b48 70%, #76114f 100%)",boxShadow:"0 0 0 1px #a855f755, 0 0 14px #a855f745, inset 0 0 16px #b339ff25"}}>
                      <div className="mb-2.5 flex items-center justify-center gap-2" aria-hidden="true">
                        <span className="h-px min-w-0 flex-1 bg-gradient-to-r from-transparent to-violet-300/70"/>
                        <span className="shrink-0 rounded-full border border-fuchsia-200/70 px-2.5 py-1 text-[10px] font-black tracking-wider text-white sm:text-xs" style={{background:"linear-gradient(100deg,#6323bd,#99138f)",boxShadow:"0 0 8px #c026d345"}}>SOMENTE JUROS</span>
                        <span className="h-px min-w-0 flex-1 bg-gradient-to-l from-transparent to-fuchsia-300/70"/>
                      </div>
                      <button type="button" data-testid="loan-interest-button" className="flex min-h-14 w-full min-w-0 items-center gap-2 rounded-xl border border-violet-200/90 px-2.5 py-3 text-left text-white shadow-md transition-[filter,transform] hover:brightness-110 active:scale-[0.98] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white sm:gap-3 sm:px-3" style={{background:"linear-gradient(110deg, #264ac6 0%, #5720b7 40%, #7c168d 78%, #9a156d 100%)",boxShadow:"inset 0 1px 1px #ffffff45, 0 0 10px #a855f745"}} onClick={()=>showAutomaticPix?onPix(Number(inst.id),Number(inst.installmentNumber),"interest"):onUpload(Number(inst.id),Number(inst.interestOfferCents))}>
                        <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-white/35 bg-white/10" aria-hidden="true"><Wallet className="h-5 w-5"/></span>
                        <span className="min-w-0 flex-1 text-center text-sm font-bold leading-snug text-white sm:text-base">Pagar somente juros <span className="whitespace-nowrap">· {fmt(Number(inst.interestOfferCents)/100)}</span></span>
                        <ChevronRight className="h-5 w-5 shrink-0" aria-hidden="true"/>
                      </button>
                      <div className="mt-2.5 flex items-start gap-2 rounded-xl border border-violet-200/15 bg-[#180b35] px-2.5 py-2.5 text-xs leading-relaxed text-[#f0e7ff] sm:text-sm">
                        <Info className="mt-0.5 h-4 w-4 shrink-0 text-violet-200" aria-hidden="true"/>
                        <p>O principal permanece em aberto. A dívida será renovada após confirmação.</p>
                      </div>
                    </div>
                  </>}
                  {inst.status==="em_analise"&&isCustomerInterestProof(inst.proofUrl)&&<p className="mt-2 text-xs text-amber-300">Comprovante de juros em análise{readCustomerInterestProof(inst.proofUrl)?" · "+fmt(readCustomerInterestProof(inst.proofUrl)!.amountCents/100):""}</p>}
                  {hasActivePix && showSendProof && <p className="mt-1 text-xs text-amber-400">Existe uma cobrança anterior em conciliação. Não faça outro pagamento.</p>}
                  {/* Botão enviar/reenviar */}
                  {(canSendProof || canResend) && (
                    <button
                      onClick={() => onUpload(inst.id)}
                      className={`w-full mt-2.5 rounded-xl py-2.5 text-sm font-bold flex items-center justify-center gap-2 transition-all active:scale-95 ${
                        canResend
                          ? "bg-gradient-to-r from-red-600 to-red-700 text-white shadow-red-500/20 shadow-md"
                          : "bg-gradient-to-r from-violet-600 to-violet-700 text-white shadow-violet-500/20 shadow-md"
                      }`}
                    >
                      {canResend ? (
                        <><RotateCcw className="w-4 h-4" /> Reenviar Comprovante</>
                      ) : (
                        <><Upload className="w-4 h-4" /> Enviar Comprovante</>
                      )}
                    </button>
                  )}
</>;
}
export function LoanInstallmentHighlights({installments,now=new Date(),...actions}:InstallmentActionProps&{installments:any[];now?:Date}){
  const today=highlightToday(now);
  const {due,overdue,next,last,undated}=selectHighlights(installments,today);
  const renderCard=(inst:any,label:string)=>{
    const paid=highlightPaid(inst),interest=inst.status==="pago_juros",analysis=inst.status==="em_analise"||inst.status==="aguardando_confirmacao";
    const date=highlightDate(inst.dueDate);
    const days=Math.round((Date.parse(date+"T00:00:00Z")-Date.parse(today+"T00:00:00Z"))/86400000);
    const tone=paid?"border-emerald-500/40 bg-[#10251f] text-emerald-300":analysis?"border-violet-500/50 bg-[#221d39] text-violet-300":days<0||inst.status==="recusado"?"border-red-500/50 bg-[#321c26] text-red-300":days===0?"border-amber-500/50 bg-[#292116] text-amber-300":"border-[#344057] bg-[#131c2e] text-violet-200";
    return <article key={inst.id} data-testid="loan-highlight-card" data-tone={paid?"paid":analysis?"analysis":"open"} className={`min-w-0 rounded-xl border p-3 space-y-1.5 ${tone}`}>
      <div className="flex items-center justify-between gap-2"><span className="text-xs font-black uppercase tracking-wide">{label}{last?.id===inst.id&&label!=="Última parcela paga"?" · Última paga":""}</span>{paid?<CheckCircle2 className="w-5 h-5 shrink-0"/>:<Clock className="w-4 h-4 shrink-0"/>}</div>
      <div className="flex flex-wrap items-center justify-between gap-2"><span className="text-sm font-bold text-foreground">Parcela nº {inst.installmentNumber}</span><span className="text-lg font-black">{paid && inst.paidAmount == null ? "Valor não registrado" : fmt(paid ? inst.paidAmount : inst.amount)}</span></div>
      <p className="text-xs text-muted-foreground">Vencimento: {fmtDate(date)}{!paid&&Number.isFinite(days)?" · "+(days<0?Math.abs(days)+" dia(s) de atraso":days===0?"hoje":days===1?"amanhã":days+" dias"):""}</p>
      {paid&&<p className="text-xs font-semibold">{interest?"Juros pagos em":"Pago em"} {highlightTime(inst.paidAt)}</p>}
      <p className="text-xs font-bold">{paid?(interest?"Juros pagos — dívida renovada":"Pagamento confirmado"):analysis?"Comprovante em análise":inst.status==="recusado"?"Comprovante recusado":days<0?"Atrasada":days===0?"Vence hoje":"A vencer"}</p>
      {!paid&&Number(inst.feeApplied)>0&&inst.originalAmount!=null&&<p className="text-xs text-amber-200">Parcela {fmt(inst.originalAmount)} + taxa {fmt(inst.feeApplied)} (incluída no total acima)</p>}
      <InstallmentActions inst={inst} {...actions}/>
    </article>;
  };
  return <section aria-label="Parcelas em destaque" className="mb-4 space-y-2.5">
    <div className="flex items-center gap-2 text-sm font-black text-violet-300"><CalendarDays className="w-4 h-4"/> Parcelas em destaque</div>
    {due.length?due.map(i=>renderCard(i,"Parcela de hoje")):<div className="rounded-xl border border-white/10 bg-white/5 p-3"><p className="text-xs font-bold text-muted-foreground">Parcela de hoje · {fmtDate(today)}</p><p className="text-sm font-semibold text-emerald-300">Nenhuma parcela vence hoje</p></div>}
    {overdue.length>0&&<>{renderCard(overdue[0],"Parcela em atraso")}{overdue.length>1&&<p className="text-xs text-red-300">Mais {overdue.length-1} parcela(s) em atraso na lista completa.</p>}</>}
    {next.map((i,n)=>renderCard(i,n===0?"Próximo vencimento":"Segundo vencimento"))}
    {last&&!due.some(i=>i.id===last.id)&&renderCard(last,"Última parcela paga")}
    {!last&&undated&&<p className="text-xs text-emerald-300">Há parcela(s) paga(s) sem data e horário registrados no histórico.</p>}
  </section>;
}
function LoanInstallmentsSection({loan,token,isExpanded,showHighlights,children,...actions}:InstallmentActionProps&{loan:any;token:string;isExpanded:boolean;showHighlights:boolean;children:React.ReactNode}){
  const q=trpc.loans.getClientInstallments.useQuery({token,loanId:Number(loan.id)},{enabled:showHighlights||isExpanded,refetchOnMount:"always",refetchOnWindowFocus:true,refetchInterval:showHighlights||isExpanded?15000:false});
  const installments=q.data&&Number(q.data.loan.id)===Number(loan.id)?q.data.installments as any[]:null;
  return <>
    {installments && (showHighlights || isExpanded) && !["cancelado", "reprovado"].includes(loan.status) && <ProgressPanel installments={installments} stale={q.isError} />}
    {showHighlights&&installments&&<LoanInstallmentHighlights installments={installments} {...actions}/>}
    {showHighlights&&!installments&&<p className="mb-3 text-xs text-muted-foreground">{q.isError?"Não foi possível carregar os destaques.":"Carregando parcelas em destaque..."}</p>}
    {children}
    {isExpanded&&installments&&<><DatesPanel loan={loan} installments={installments}/><InstallmentTimeline installments={installments} {...actions}/></>}
    {isExpanded&&!installments&&<p className="mt-3 text-xs text-muted-foreground">{q.isError?"Não foi possível carregar as parcelas.":"Carregando parcelas..."}</p>}
  </>;
}

// ─── Main Component ──────────────────────────────────────────────────────────

export function LoansTab({ token, standalone = false }: LoansTabProps) {
  const [expandedLoan, setExpandedLoan] = useState<number | null>(null);
  const [pixTarget,setPixTarget]=useState<{id:number;number:number;purpose?:"interest"}|null>(null);
  const [requestOpen, setRequestOpen] = useState(false);
  const [reviewAcceptedKey, setReviewAcceptedKey] = useState<string | null>(null);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [showReceivePix, setShowReceivePix] = useState(false);
  const [showPayPix, setShowPayPix] = useState(false);
  const [requestAmount, setRequestAmount] = useState("");
  const [paymentType, setPaymentType] = useState<LoanPaymentType>("diario");
  const [workDays, setWorkDays] = useState<"seg_sab" | "seg_dom">("seg_sab");
  const [requestNotes, setRequestNotes] = useState("");
  const [uploadInstallmentId, setUploadInstallmentId] = useState<number | null>(null);
  const [uploadFile, setUploadFile] = useState<File | null>(null);
  const [uploadInterestCents,setUploadInterestCents]=useState<number|null>(null);
  const openUpload=(id:number,interestCents?:number)=>{setUploadFile(null);setUploadInterestCents(interestCents??null);setUploadInstallmentId(id);};
  const [submitted, setSubmitted] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);
  const [simAmount, setSimAmount] = useState(0);
  const [simEnabled, setSimEnabled] = useState(false);
  // Parcelado
  const [parceladoAmount, setParceladoAmount] = useState(0);
  const [parceladoEnabled, setParceladoEnabled] = useState(false);
  const [parceladoSelecionado, setParceladoSelecionado] = useState<number | null>(null);
  const [parceladoConfirm, setParceladoConfirm] = useState(false);
  useEffect(() => {
    setReviewAcceptedKey(null);
    setSimEnabled(false);
    setParceladoEnabled(false);
    setParceladoSelecionado(null);
    setParceladoConfirm(false);
    const v = Number(requestAmount);
    if (!requestOpen || !Number.isFinite(v) || v <= 0) return;
    const t = setTimeout(() => {
      if (paymentType === "parcelado") {
        setParceladoAmount(v); setParceladoEnabled(true);
      } else {
        setSimAmount(v); setSimEnabled(true);
      }
    }, 700);
    return () => clearTimeout(t);
  }, [requestOpen, requestAmount, paymentType, workDays]);

  const normalPaymentType = paymentType === "parcelado" ? "diario" : paymentType;
  const simQuery = trpc.loans.simulateLoan.useQuery(
    { token, amount: simAmount, paymentType: normalPaymentType, workDays },
    { enabled: simEnabled && simAmount > 0, retry: false }
  );

  const { data, isLoading, error, refetch, isFetchedAfterMount } = trpc.loans.getClientLoanInfo.useQuery(
    { token },
    {
      enabled: !!token,
      // Empréstimos criados pelo ADM precisam aparecer sem depender do cache anterior do cliente.
      refetchOnMount: "always",
      refetchOnWindowFocus: true,
      // Evita sobrecarregar a API com uma consulta financeira completa a cada segundo.
      refetchInterval: 60000,
      retry: false,
    }
  );

  const utils = trpc.useUtils();
  const refetchInst = () => utils.loans.getClientInstallments.invalidate();
  const resumeChecked=useRef<string|null>(null);
  const activePixTargets:LoanPixResumeTarget[]=data?.activePixTargets??[];
  // Reopening the loan area restores one existing PIX automatically, once
  // per authenticated visit. Multiple charges are shown for explicit choice.
  useEffect(()=>{
    if(!token||!isFetchedAfterMount||error||!data?.enabled||resumeChecked.current===token)return;
    resumeChecked.current=token;
    if(pixTarget||requestOpen||uploadInstallmentId!==null||data.receiptPaymentMode!=="automatic"||!data.automaticReady)return;
    const target=loanPixResumeTarget(activePixTargets);
    if(target)setPixTarget({id:target.id,number:target.number});
  },[token,isFetchedAfterMount,error,data,pixTarget,requestOpen,uploadInstallmentId,activePixTargets]);


  const { data: lateFeeConfig } = trpc.loans.getLateFeeConfig.useQuery();

  // O modo individual gravado pelo ADM é a prioridade do cliente. O perfil só
  // é usado pelo backend ao criar quem ainda não possui uma configuração própria.
  useEffect(() => {
    const configuredModes = String((data as any)?.client?.allowedPaymentTypes || '')
      .split(',')
      .map((mode) => mode.trim())
      .filter((mode): mode is LoanPaymentType => ["diario", "semanal", "quinzenal", "mensal", "parcelado"].includes(mode));
    if (configuredModes.length > 0 && !configuredModes.includes(paymentType)) {
      setPaymentType(configuredModes[0]);
    }
  }, [(data as any)?.client?.allowedPaymentTypes, paymentType]);

  const [pixKeyInput, setPixKeyInput] = useState("");
  const [pixNameInput, setPixNameInput] = useState("");
  const [pixBankInput, setPixBankInput] = useState("");
  const [editingPix, setEditingPix] = useState(false);
  const [copiedPix, setCopiedPix] = useState<"recebimento" | "pagamento" | null>(null);

  const copyPixKey = async (value: string, kind: "recebimento" | "pagamento") => {
    if (!value) return;
    try {
      await navigator.clipboard.writeText(value);
      setCopiedPix(kind);
      toast.success("Chave PIX copiada!");
      window.setTimeout(() => setCopiedPix((current) => current === kind ? null : current), 1800);
    } catch {
      toast.error("Não foi possível copiar a chave PIX.");
    }
  };

  const savePixKey = trpc.loans.saveClientPixKey.useMutation({
    onSuccess: () => { toast.success("Chave PIX salva!"); setEditingPix(false); refetch(); },
    onError: (e) => toast.error(e.message || "Erro ao salvar chave PIX"),
  });

  const simParceladoQuery = trpc.loans.simulateParcelado.useQuery(
    { token, amount: parceladoAmount },
    { enabled: parceladoEnabled && parceladoAmount > 0, retry: false }
  );

  const requestParceladoMutation = trpc.loans.requestParcelado.useMutation({
    onSuccess: async () => {
      await refetch();
      toast.success('Solicitação enviada! Aguarde a aprovação.');
      setSubmitted(true); setRequestOpen(false); setRequestAmount(""); setRequestNotes("");
      setParceladoEnabled(false); setParceladoAmount(0); setParceladoSelecionado(null); setParceladoConfirm(false);
    },
    onError: (e) => toast.error(e.message || "Erro ao solicitar empréstimo"),
  });

  const requestMutation = trpc.loans.requestLoan.useMutation({
    onSuccess: async () => {
      await refetch();
      toast.success("Solicitação enviada! Aguarde a análise.");
      setSubmitted(true); setRequestOpen(false); setRequestAmount(""); setRequestNotes(""); setSimEnabled(false);
    },
    onError: (e) => toast.error(e.message || "Erro ao solicitar empréstimo"),
  });

  const proofMutation = trpc.loans.submitInstallmentProof.useMutation({
    onSuccess: () => {
      toast.success("Comprovante enviado! Aguardando confirmação.");
      setUploadInstallmentId(null); setUploadFile(null); refetchInst(); refetch();
    },
    onError: (e) => toast.error(e.message || "Erro ao enviar comprovante"),
  });

  const handleSendProof = async () => {
    if (data?.receiptPaymentMode !== "manual") { toast.error("O recebimento manual não está disponível."); return; }
    if (!uploadFile || !uploadInstallmentId) return;
    if (uploadFile.size > 16 * 1024 * 1024) { toast.error("Arquivo muito grande. Máximo 16MB."); return; }
    const reader = new FileReader();
    reader.onload = (e) => {
      const base64 = (e.target?.result as string).split(",")[1];
      proofMutation.mutate({ token, installmentId: uploadInstallmentId, fileBase64: base64, fileName: uploadFile.name, mimeType: uploadFile.type,purpose:uploadInterestCents===null?"full":"interest",...(uploadInterestCents===null?{}:{expectedInterestCents:uploadInterestCents}) });
    };
    reader.readAsDataURL(uploadFile);
  };

  const handleRequest = () => {
    if (paymentType === 'parcelado' || !normalReviewKey || reviewAcceptedKey !== normalReviewKey || requestMutation.isPending) return;
    const v = parseFloat(requestAmount);
    if (!v || v <= 0) { toast.error("Informe um valor válido"); return; }
    if (v > Number(client?.creditLimit || 0)) { toast.error("O valor solicitado excede o seu limite disponível."); return; }
    const pixComplete = Boolean(client?.client_pix_key && client?.client_pix_name && (client as any)?.client_pix_bank);
    if (!pixComplete) {
      toast.error("Complete sua chave PIX para recebimento antes de solicitar.");
      setRequestOpen(false);
      setPixKeyInput(client?.client_pix_key || "");
      setPixNameInput(client?.client_pix_name || "");
      setPixBankInput((client as any)?.client_pix_bank || "");
      setEditingPix(true);
      return;
    }
    requestMutation.mutate({ token, amount: v, paymentType, workDays, notes: requestNotes });
  };

  if (isLoading) {
    return (
      <div className="flex flex-col items-center justify-center py-20 gap-4">
        <div className="relative w-16 h-16">
          <div className="absolute inset-0 rounded-full border-4 border-violet-500/20" />
          <div className="absolute inset-0 rounded-full border-4 border-t-violet-500 animate-spin" />
          <Banknote className="absolute inset-0 m-auto w-6 h-6 text-violet-400" />
        </div>
        <p className="text-sm text-muted-foreground">Carregando seus empréstimos...</p>
      </div>
    );
  }

  if (error) {
    return (
      <div className="flex flex-col items-center justify-center py-16 text-center gap-4">
        <div className="w-20 h-20 rounded-full border bg-red-500/10 border-red-500/30 flex items-center justify-center">
          <AlertTriangle className="w-10 h-10 text-red-400" />
        </div>
        <div>
          <p className="font-semibold text-red-300">Não foi possível carregar seus empréstimos</p>
          <p className="text-sm text-muted-foreground/80 mt-1 max-w-sm">{error.message || 'Falha temporária ao consultar seus dados.'}</p>
        </div>
        <Button type="button" variant="outline" onClick={() => refetch()}>
          <RefreshCw className="w-4 h-4 mr-2" /> Tentar novamente
        </Button>
      </div>
    );
  }

  if (!data?.enabled) {
    const profileIncomplete = Boolean((data as any)?.profileIncomplete);
    return (
      <div className="flex flex-col items-center justify-center py-16 text-center gap-4">
        <div className={`w-20 h-20 rounded-full border flex items-center justify-center ${profileIncomplete ? 'bg-amber-500/10 border-amber-500/30' : 'bg-muted/20 border-muted/30'}`}>
          {profileIncomplete ? <AlertTriangle className="w-10 h-10 text-amber-400" /> : <Banknote className="w-10 h-10 text-muted-foreground/30" />}
        </div>
        <div>
          <p className="font-semibold text-muted-foreground">{profileIncomplete ? 'Complete seu cadastro principal' : 'Empréstimos não habilitados'}</p>
          <p className="text-sm text-muted-foreground/70 mt-1 max-w-sm">{profileIncomplete ? ((data as any)?.message || 'Foto, e-mail, CPF e telefone são obrigatórios antes de acessar empréstimos.') : 'Entre em contato com o administrador.'}</p>
        </div>
      </div>
    );
  }

  const { client, loans, pixConfig, receiptPaymentMode } = data;
  const manualReceiptEnabled = receiptPaymentMode === "manual";
  const automaticReceiptEnabled=receiptPaymentMode==="automatic"&&data.automaticReady===true;
  const h2Score: any = (data as any).h2Score || {};
  const h2TotalPoints = Number(h2Score.account?.totalPoints ?? h2Score.totalPoints ?? 0);
  const h2Level = h2Score.level || { slug: 'bronze', label: 'Bronze', icon: '🥉', nextLevel: 'Prata', pointsToNext: Math.max(0, 60 - h2TotalPoints) };
  const h2Config = h2Score.config || { bronzeMin: 0, prataMin: 60, ouroMin: 90, diamanteMin: 100 };
  const h2ScoreProfiles: any[] = Array.isArray((data as any).h2ScoreProfiles) ? (data as any).h2ScoreProfiles : [];
  const h2CurrentProfile = h2ScoreProfiles.find((profile) => profile.slug === h2Level.slug) || {
    name: client.profileSlug || h2Level.label,
    interestRate: Number(client.interestRate || 0),
    creditLimit: Number(client.creditLimit || 0),
  };
  const h2NextProfile = h2Level.nextLevel
    ? h2ScoreProfiles.find((profile) => profile.slug === String(h2Level.nextLevel).toLowerCase()) || null
    : null;
  const h2NearPromotion = Boolean(h2Level.nextLevel && Number(h2Level.pointsToNext || 0) > 0 && Number(h2Level.pointsToNext || 0) <= 5);
  const h2LevelRank: Record<string, number> = { bronze: 1, prata: 2, ouro: 3, diamante: 4 };
  const h2ToneByLevel: Record<string, { border: string; background: string; text: string }> = {
    bronze: { border: 'border-amber-600/45', background: 'bg-amber-500/10', text: 'text-amber-200' },
    prata: { border: 'border-slate-300/45', background: 'bg-slate-200/10', text: 'text-slate-100' },
    ouro: { border: 'border-yellow-400/50', background: 'bg-yellow-500/10', text: 'text-yellow-200' },
    diamante: { border: 'border-cyan-300/55', background: 'bg-cyan-400/10', text: 'text-cyan-100' },
  };
  const h2CurrentTone = h2ToneByLevel[h2Level.slug] || h2ToneByLevel.bronze;
  const h2ProgressLevels = [
    { slug: 'bronze', icon: '🥉', label: 'Bronze', benefit: `${Number(h2ScoreProfiles.find((profile) => profile.slug === 'bronze')?.interestRate || 0)}%` },
    { slug: 'prata', icon: '🥈', label: 'Prata', benefit: `${Number(h2ScoreProfiles.find((profile) => profile.slug === 'prata')?.interestRate || 0)}%` },
    { slug: 'ouro', icon: '🥇', label: 'Ouro', benefit: `${Number(h2ScoreProfiles.find((profile) => profile.slug === 'ouro')?.interestRate || 0)}%` },
    { slug: 'diamante', icon: '💎', label: 'Diamante', benefit: 'Pagamento semanal' },
  ];
  const allowedTypes: LoanPaymentType[] = (client.allowedPaymentTypes || "diario")
    .split(",").map((t: string) => t.trim())
    .filter((t: string): t is LoanPaymentType => ["diario", "semanal", "quinzenal", "mensal", "parcelado"].includes(t));

  const activeLoans = (loans as any[]).filter((l) => !["pago", "cancelado", "reprovado"].includes(l.status));
  const hasActive = activeLoans.length > 0;
  const hasReleasedLoan = activeLoans.some((l) => l.status !== "pendente" && !(l.status === "aprovado" && !l.pixSentAt));
  const requestedValue = Number(requestAmount);
  const requestEligible = !hasActive && requestOpen && Number.isFinite(requestedValue) && requestedValue > 0 && requestedValue <= Number(client.creditLimit || 0) && allowedTypes.includes(paymentType);
  const sim = requestEligible && paymentType !== 'parcelado' && simEnabled && simAmount === requestedValue && simQuery.isSuccess && !simQuery.isFetching ? simQuery.data : undefined;
  const normalReviewKey = loanReviewKey(requestedValue, paymentType, workDays, sim ?? null);
  const parceladoFresh = requestEligible && paymentType === 'parcelado' && parceladoEnabled && parceladoAmount === requestedValue && simParceladoQuery.isSuccess && !simParceladoQuery.isFetching;
  const parceladoOption = parceladoFresh ? simParceladoQuery.data?.opcoes.find((op: any) => op.parcelas === parceladoSelecionado) : null;
  const parceladoReviewKey = parceladoOption ? loanReviewKey(requestedValue, 'parcelado', 'mensal', { installments: parceladoOption.parcelas, perInstallment: parceladoOption.valorParcela, totalAmount: parceladoOption.valorTotal, dueDate: '30 dias após liberação' }) : null;
  const rejectedLoans = (loans as any[]).filter((l) => l.status === "reprovado").slice(0, 3);
  // O empréstimo atual vem sempre antes de históricos quitados, mesmo que existam registros antigos.
  const clientLoanPriority: Record<string, number> = { pendente: 0, aprovado: 1, aguardando_pagamento: 2, em_analise: 3, pago: 4, cancelado: 5 };
  const visibleLoans = [...(loans as any[])]
    .filter((l) => l.status !== "reprovado")
    .sort((a, b) => {
      const historyOrder = Number(["pago","cancelado"].includes(a.status)) - Number(["pago","cancelado"].includes(b.status));
      if (historyOrder !== 0) return historyOrder;
      const priority = (clientLoanPriority[a.status] ?? 9) - (clientLoanPriority[b.status] ?? 9);
      if (priority !== 0) return priority;
      return String(b.createdAt || "").localeCompare(String(a.createdAt || ""));
    });

  const renderLoanCards = (items: any[]) => (<div className="space-y-4">{items.map((loan: any, index: number) => {
            const isHistoryLoan = ["pago", "cancelado"].includes(loan.status);
            const isPaidLoan = loan.status === "pago";
            const isFirstHistory = isHistoryLoan && !items.slice(0, index).some((item: any) => ["pago", "cancelado"].includes(item.status));
            const isFirstCurrent = index === 0 && !isHistoryLoan;
            const isExpanded = expandedLoan === loan.id;
            const isPreRelease = loan.status === "pendente" || (loan.status === "aprovado" && !loan.pixSentAt);
            const plannedReleaseAt = loan.plannedReleaseAt || null;
            const showSendProof = manualReceiptEnabled && !["pago", "cancelado", "reprovado"].includes(loan.status) && !!loan.pixSentAt;
            const paidCount = parseInt(loan.paidInstallments || 0);
            const totalCount = parseInt(loan.totalInstallments || 1);

            return (
              <div key={loan.id} className="space-y-2">
                {isFirstCurrent && (
                  <div className="px-1 pt-1">
                    <p className="text-xs font-black uppercase tracking-wider text-violet-300">Empréstimo atual</p>
                    <p className="text-xs text-muted-foreground">Acompanhe a solicitação, liberação e parcelas em aberto.</p>
                  </div>
                )}
                {isFirstHistory && (
                  <div className="mt-6 border-t border-white/10 px-1 pt-5">
                    <p className="text-xs font-black uppercase tracking-wider text-emerald-300">Histórico de empréstimos</p>
                    <p className="text-xs text-muted-foreground">Empréstimos quitados ou cancelados ficam somente nesta área.</p>
                  </div>
                )}
                <div data-testid={isHistoryLoan ? "loan-history-card" : "loan-current-card"} className={`min-w-0 overflow-hidden rounded-2xl border ${
                loan.isOverdue ? "border-red-500/50" :
                isPaidLoan ? "border-emerald-400/50" :
                loan.status === "pendente" ? "border-blue-500/30" :
                "border-[#58428a]"
              }`}>
                {/* Faixa de cor no topo */}
                <div className={`w-full ${isPaidLoan ? "h-2" : "h-1.5"} ${
                  loan.isOverdue ? "bg-gradient-to-r from-red-600 to-red-400" :
                  isPaidLoan ? "bg-gradient-to-r from-emerald-700 via-lime-400 to-emerald-500" :
                  loan.status === "pendente" ? "bg-gradient-to-r from-blue-600 to-blue-400" :
                  "bg-gradient-to-r from-violet-600 to-violet-400"
                }`} />

                <div className={`${isPaidLoan ? "bg-[#10251f]" : "bg-[#10182d]"} min-w-0 p-3 sm:p-4`}>

                  {automaticReceiptEnabled&&activePixTargets.filter(target=>target.loanId===Number(loan.id)).map(target=>
                    <div key={target.id} className="mb-3 rounded-xl border border-cyan-500/40 bg-cyan-950/30 p-3" data-testid="loan-existing-pix">
                      <p className="text-sm font-bold text-cyan-200">PIX gerado · Parcela #{target.number}</p>
                      <p className="mt-1 text-xs text-slate-300">{target.purpose==="interest"?"Somente juros":"Pagamento integral"} · {fmt(target.amountCents/100)} · Aguardando conferência</p>
                      <Button type="button" className="mt-2 w-full bg-emerald-600 hover:bg-emerald-700 text-white" onClick={()=>setPixTarget({id:target.id,number:target.number})}>Ver PIX desta parcela</Button>
                    </div>)}
                  {/* Banner de quitação: visual exclusivo para não confundir com empréstimo ativo */}
                  {isPaidLoan && (
                    <div className="mb-4 flex items-center gap-3 rounded-2xl border-2 border-emerald-400/60 bg-emerald-500/15 px-4 py-3 shadow-lg shadow-emerald-500/10">
                      <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-emerald-400 text-emerald-950 shadow-lg shadow-emerald-400/40">
                        <CheckCheck className="h-6 w-6" />
                      </div>
                      <div className="min-w-0 flex-1">
                        <p className="text-base font-black tracking-wide text-emerald-300">EMPRÉSTIMO QUITADO</p>
                        <p className="text-xs font-medium text-emerald-100/80">Todas as parcelas foram pagas. Não há cobrança pendente.</p>
                      </div>
                      <span className="rounded-full border border-emerald-300/50 bg-emerald-400/20 px-2.5 py-1 text-[10px] font-black uppercase text-emerald-200">100% pago</span>
                    </div>
                  )}

                  {/* Solicitação antes da liberação: sem cobrança ativa */}
                  {loan.status === "pendente" && (
                    <div className="mb-4 rounded-xl border border-blue-500/30 bg-blue-500/10 px-3 py-3">
                      <div className="flex items-start gap-2">
                        <Clock className="mt-0.5 h-4 w-4 shrink-0 text-blue-400" />
                        <div>
                          <p className="text-sm font-black text-blue-200">Solicitação em análise — aguardando aprovação.</p>
                          <p className="mt-1 text-xs leading-relaxed text-blue-100/75">Nenhuma parcela está ativa neste momento. O prazo de pagamento só começa depois da confirmação do PIX.</p>
                          <p className="mt-2 text-xs font-bold text-blue-100/70">A previsão de liberação será calculada após a aprovação.</p>
                        </div>
                      </div>
                    </div>
                  )}
                  {/* Empréstimo aprovado, aguardando a transferência PIX pelo ADM */}
                  {loan.status === "aprovado" && !loan.pixSentAt && (
                    <div className="mb-4 rounded-xl border border-amber-500/30 bg-amber-500/10 px-3 py-3">
                      <div className="flex items-start gap-2">
                        <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-amber-300" />
                        <div>
                          <p className="text-sm font-black text-amber-200">Solicitação aprovada ✅</p>
                          <p className="mt-1 text-xs leading-relaxed text-amber-100/75">Aguardando a liberação do PIX. As parcelas ainda não estão ativas.</p>
                          <p className="mt-2 text-xs font-bold text-amber-100/80">✅ Aprovado em: <span className="font-black text-amber-200">{fmtDateTimeSP(loan.approvedAt)}</span></p>
                          <p className="mt-1 text-xs font-black text-amber-200">🕐 Previsão de liberação (24h após aprovação): {fmtDateTimeSP(plannedReleaseAt)}</p>
                        </div>
                      </div>
                    </div>
                  )}
                  {loan.status === "aprovado" && loan.pixSentAt && (
                    <div className="flex items-center gap-2 bg-emerald-500/10 border border-emerald-500/20 rounded-xl px-3 py-2 mb-4">
                      <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
                      <p className="text-xs text-emerald-300 font-medium">PIX liberado. Seu empréstimo está ativo e as parcelas já estão disponíveis.</p>
                    </div>
                  )}

                  {/* Status + valores principais */}
                  <div className="mb-4 flex flex-wrap items-start justify-between gap-2">
                    <StatusBadge status={loan.status} isOverdue={loan.isOverdue} />
                    <div className="text-right">
                      <p className="text-xs text-muted-foreground">{isPreRelease ? "Total previsto c/ juros" : "Total contratado"}</p>
                      <p className={`text-xl font-black ${isPaidLoan ? "text-emerald-300" : "text-yellow-400"}`}>{fmt(loan.totalAmount)}</p>
                    </div>
                  </div>

                  {/* Grid de informações */}
                  <div className="grid grid-cols-2 gap-3 mb-4">
                    <div className="bg-white/5 rounded-xl p-3">
                      <p className="text-xs text-muted-foreground mb-1">💰 Solicitado</p>
                      <p className="text-base font-bold">{fmt(loan.amount)}</p>
                    </div>
                    {!isPreRelease && (
                      <div className="bg-white/5 rounded-xl p-3">
                        <p className="text-xs text-muted-foreground mb-1">📅 Vencimento final</p>
                        <p className={`text-base font-bold ${loan.isOverdue ? "text-red-400" : ""}`}>{fmtDate(loan.dueDate)}</p>
                      </div>
                    )}
                    {isPreRelease ? (
                      <div className="col-span-2 rounded-xl border border-cyan-500/25 bg-cyan-500/10 p-3">
                        <p className="text-xs font-bold text-cyan-100/75 mb-1">🕐 Previsão automática de liberação</p>
                        <p className="text-base font-black text-cyan-200">{fmtDateTimeSP(plannedReleaseAt)}</p>
                        <p className="mt-1 text-[11px] text-cyan-100/65">24 horas após a aprovação da solicitação.</p>
                      </div>
                    ) : loan.releaseDate ? (
                      <div className="bg-emerald-500/8 border border-emerald-500/20 rounded-xl p-3">
                        <p className="text-xs text-muted-foreground mb-1">🟢 Liberação real</p>
                        <p className="text-base font-bold text-emerald-400">{fmtDate(loan.releaseDate)}</p>
                      </div>
                    ) : null}
                    <div className="bg-white/5 rounded-xl p-3">
                      <p className="text-xs text-muted-foreground mb-1">📋 Modo</p>
                      <p className="text-sm font-bold capitalize">
                        {PAYMENT_LABELS[loan.paymentType] || loan.paymentType}
                        {loan.workDays === "seg_sab" ? " · Seg–Sáb" : loan.workDays === "seg_dom" ? " · Seg–Dom" : ""}
                      </p>
                    </div>
                    {!isPreRelease && (
                      <div className="bg-white/5 rounded-xl p-3">
                        <p className="text-xs text-muted-foreground mb-1">🔢 Parcelas</p>
                        <p className="text-base font-bold">{paidCount}/{totalCount}</p>
                      </div>
                    )}
                  </div>

                  {/* Progresso financeiro só depois da liberação */}

                  {!isPreRelease && <LoanInstallmentsSection loan={loan} token={token} isExpanded={isExpanded} showHighlights={!isHistoryLoan && !!loan.pixSentAt}
                    showSendProof={showSendProof} showAutomaticPix={automaticReceiptEnabled && !["pago","cancelado","reprovado","pendente"].includes(loan.status) && !!loan.pixSentAt}
                    onUpload={openUpload} onPix={(id,number,purpose)=>setPixTarget({id,number,purpose})}>
                  <button type="button" aria-expanded={isExpanded} onClick={() => setExpandedLoan(isExpanded ? null : loan.id)}
                    className="flex min-h-12 w-full items-center justify-center gap-2 rounded-xl border border-violet-400/40 bg-[#262040] px-3 py-3 text-center text-sm font-bold text-violet-200 hover:bg-violet-900/60">
                    {isExpanded ? "Ocultar parcelas" : isPaidLoan ? "Ver parcelas quitadas" : "Ver todas as parcelas"}
                    {isExpanded ? <ChevronUp className="h-4 w-4 shrink-0" /> : <ChevronDown className="h-4 w-4 shrink-0" />}
                  </button>
                  </LoanInstallmentsSection>}

                  {/* Regras de atraso dentro do empréstimo ativo */}
                  {lateFeeConfig?.enabled && !isPreRelease && !["pago", "cancelado", "reprovado"].includes(loan.status) && (
                    <LateFeePanel config={lateFeeConfig} paymentType={loan.paymentType} />
                  )}


                </div>
              </div>
              </div>
            );
          })}</div>);

  return (
    <div data-testid="loan-center-content" className="min-w-0 space-y-4 pb-12">
      {!standalone && <h2 className="text-xl font-black text-foreground">Meus Empréstimos</h2>}

      {/* Aviso de solicitação enviada */}
      {submitted && (
        <div className="flex items-start gap-3 bg-blue-500/10 border border-blue-500/30 rounded-2xl px-4 py-3">
          <ClipboardCheck className="w-5 h-5 text-blue-400 mt-0.5 shrink-0" />
          <div className="flex-1">
            <p className="text-sm font-bold text-blue-300">Solicitação enviada com sucesso!</p>
            <p className="text-xs text-muted-foreground mt-0.5">Sua solicitação está em análise. Aguarde a aprovação.</p>
          </div>
          <button onClick={() => setSubmitted(false)}><XCircle className="w-4 h-4 text-muted-foreground" /></button>
        </div>
      )}

      {/* Avisos de reprovação */}
      {rejectedLoans.map((loan: any) => (
        <div key={loan.id} className="flex items-start gap-3 bg-red-500/10 border border-red-500/30 rounded-2xl px-4 py-3">
          <XCircle className="w-5 h-5 text-red-400 mt-0.5 shrink-0" />
          <div>
            <p className="text-sm font-bold text-red-300">Solicitação não aprovada</p>
            <p className="text-xs text-muted-foreground mt-0.5">
              Valor: <span className="font-semibold text-foreground">{fmt(loan.amount)}</span>
              {loan.rejectedReason && <> — <span className="text-red-300">{loan.rejectedReason}</span></>}
            </p>
          </div>
        </div>
      ))}

      {!hasActive && <section className="space-y-3 rounded-2xl border border-[#58428a] bg-[#141b30] p-4">
        <p className="text-xs font-bold uppercase tracking-wide text-violet-300">Limite disponível</p>
        <p className="break-words text-3xl font-black tabular-nums text-emerald-300">{fmt(client.creditLimit)}</p>
        <p className="text-sm text-slate-300">Você não possui empréstimo ativo. Consulte as condições antes de solicitar.</p>
        <button type="button" disabled={Number(client.creditLimit || 0) <= 0 || !allowedTypes.length} onClick={() => setRequestOpen(true)} className="flex min-h-12 w-full items-center justify-center gap-2 rounded-xl bg-white px-3 py-3 text-sm font-black text-[#171127] disabled:opacity-50"><Zap className="h-4 w-4" /> SIMULAR EMPRÉSTIMO</button>
      </section>}

      {activeLoans.length > 0 && renderLoanCards(visibleLoans.filter(l => !["pago","cancelado"].includes(l.status)))}
      {hasActive && <p className="px-1 text-xs text-slate-300">Limite de crédito cadastrado: <strong className="text-emerald-300">{fmt(client.creditLimit)}</strong>. Não é saldo devedor nem valor liberado.</p>}
      {/* ─── H2 SCORE PERMANENTE DO CLIENTE ─────────────────────────────── */}
      <details className="group rounded-2xl border border-[#6c758a] bg-[#171e30]">
          <summary className="flex min-h-16 cursor-pointer list-none items-center gap-3 p-3 focus-visible:outline focus-visible:outline-violet-300 [&::-webkit-details-marker]:hidden">
            <span className={`grid h-12 w-12 shrink-0 place-items-center rounded-xl border text-2xl ${h2CurrentTone.background} ${h2CurrentTone.border}`}>{h2Level.icon}</span>
            <span className="min-w-0 flex-1"><span className="block text-sm font-black text-white">H2 SCORE · {h2Level.label.toUpperCase()}</span><span className="block text-xs text-slate-300">{h2Level.nextLevel ? `Faltam ${h2Level.pointsToNext} pontos para ${h2Level.nextLevel}` : "Nível máximo"}</span></span>
            <span className="shrink-0 text-right"><span className="block text-2xl font-black text-violet-200">{h2TotalPoints}</span><span className="text-xs text-slate-300">pontos</span></span><ChevronDown className="h-4 w-4 shrink-0 text-violet-300 group-open:rotate-180" />
          </summary>
          <div className="space-y-3 border-t border-white/10 p-3">

            <div className="h-3 overflow-hidden rounded-full bg-slate-950/80"><div className="h-full rounded-full bg-gradient-to-r from-amber-600 via-yellow-300 to-cyan-300 transition-all duration-300" style={{ width: `${Math.min(100, Math.max(0, h2TotalPoints))}%` }} /></div>
            <div className="grid grid-cols-2 gap-2 text-center sm:grid-cols-4">
              {h2ProgressLevels.map((level) => {
                const achieved = h2LevelRank[h2Level.slug] >= h2LevelRank[level.slug];
                const tone = h2ToneByLevel[level.slug];
                return <div key={level.slug} className={`rounded-lg border px-1 py-1.5 transition-opacity ${achieved ? `${tone.border} ${tone.background} ${tone.text}` : 'border-white/10 bg-white/[0.02] text-slate-500 opacity-55'}`}><p className="text-sm leading-none">{level.icon}</p><p className="mt-1 break-words text-xs font-bold uppercase">{level.label}</p><p className="mt-0.5 break-words text-xs font-bold leading-tight">{level.benefit}</p></div>;
              })}
            </div>

            <div className="grid gap-2 sm:grid-cols-2">
              <section className={`rounded-xl border p-3 ${h2CurrentTone.border} ${h2CurrentTone.background}`}>
                <p className={`text-[10px] font-black uppercase tracking-wider ${h2CurrentTone.text}`}>{h2Level.icon} Seu benefício atual</p>
                <p className={`mt-1 text-sm font-black ${h2CurrentTone.text}`}>{h2Level.label.toUpperCase()}</p>
                {h2Level.slug === 'diamante' ? <p className="mt-2 text-[12px] font-black text-cyan-50">PAGAMENTO SEMANAL <span className="text-cyan-200">DESBLOQUEADO</span></p> : <p className="mt-2 text-[11px] text-slate-200">Taxa <strong className={`ml-1 text-2xl leading-none ${h2CurrentTone.text}`}>{Number(h2CurrentProfile.interestRate || 0)}%</strong></p>}
              </section>
              <section className={`rounded-xl border p-3 ${h2NextProfile ? 'border-violet-300/30 bg-violet-500/10' : 'border-cyan-300/45 bg-cyan-400/10'}`}>
                {h2NextProfile ? <>
                  <p className="text-[10px] font-black uppercase tracking-wider text-violet-200">🔓 Próxima conquista</p>
                  <p className="mt-1 text-sm font-black text-white">{String(h2Level.nextLevel).toUpperCase()}</p>
                  <p className="mt-1 text-[11px] font-bold text-violet-100">Faltam {h2Level.pointsToNext} pontos</p>
                  {h2NextProfile.slug === 'diamante' ? <><p className="mt-2 text-[10px] font-black uppercase tracking-wider text-cyan-100">Benefício máximo</p><p className="mt-1 text-sm font-black text-cyan-50">PAGAMENTO SEMANAL</p></> : <><p className="mt-2 text-[10px] font-black uppercase tracking-wider text-violet-200">Reduza sua taxa</p><p className="mt-1 text-[12px] text-slate-100"><span className="font-black text-slate-300">{Number(h2CurrentProfile.interestRate || 0)}%</span><span className="mx-2 text-violet-300">→</span><strong className="text-2xl leading-none text-violet-100">{Number(h2NextProfile.interestRate || 0)}%</strong></p></>}
                  <p className="mt-2 text-[10px] text-violet-100/80">Continue pagando no prazo para desbloquear.</p>
                </> : <>
                  <p className="text-[10px] font-black uppercase tracking-wider text-cyan-100">💎 Diamante</p>
                  <p className="mt-1 text-sm font-black text-cyan-50">NÍVEL MÁXIMO</p>
                  <p className="mt-2 text-sm font-black text-cyan-100">PAGAMENTO SEMANAL DESBLOQUEADO</p>
                </>}
              </section>
            </div>

            {h2NearPromotion && <div className="rounded-xl border border-amber-300/40 bg-amber-400/10 px-3 py-2 text-xs text-amber-50"><strong>🔥 FALTAM APENAS {h2Level.pointsToNext} PONTOS!</strong><p className="mt-0.5 text-amber-100/85">Você está perto de alcançar {h2Level.nextLevel} e melhorar as condições do seu próximo empréstimo.</p></div>}
            <div className="rounded-xl border border-emerald-400/25 bg-emerald-500/8 px-3 py-3"><p className="text-xs font-black text-emerald-100">🎯 PAGUE EM DIA E PAGUE MENOS</p><p className="mt-1 text-[11px] leading-relaxed text-emerald-50/80">Envie seus comprovantes dentro do prazo, acumule pontos e conquiste taxas menores no próximo empréstimo.</p></div>

          </div>
        </details>

      {/* Quem indicou — somente leitura, vindo do cadastro principal */}
      <section className="relative overflow-hidden rounded-2xl border-2 border-fuchsia-400/55 bg-gradient-to-br from-fuchsia-950/75 via-violet-950/65 to-slate-950/85 p-4 shadow-[0_12px_34px_rgba(192,38,211,0.18)] backdrop-blur-xl">
        <div className="pointer-events-none absolute -right-10 -top-10 h-28 w-28 rounded-full bg-fuchsia-400/15 blur-2xl" aria-hidden="true" />
        <div className="relative flex items-start gap-3">
          <Avatar className="size-14 shrink-0 rounded-xl border border-fuchsia-300/45 bg-fuchsia-400/20 shadow-lg shadow-fuchsia-500/20">
            {client.referrerPhotoUrl && <AvatarImage src={client.referrerPhotoUrl} alt="Foto do indicador" className="object-cover" referrerPolicy="no-referrer" />}
            <AvatarFallback className="rounded-xl bg-fuchsia-400/20"><UsersRound className="h-6 w-6 text-fuchsia-100" /></AvatarFallback>
          </Avatar>
          <div className="min-w-0 flex-1">
            <p className="text-[11px] font-black uppercase tracking-[0.14em] text-fuchsia-100">Quem indicou você</p>
            {client.referredBy ? (
              <>
                <p className="mt-1 truncate text-base font-black text-white">{client.referredBy}</p>
                {client.referredByPhone && <p className="mt-0.5 text-xs font-semibold text-fuchsia-100/80">Telefone do indicador: {client.referredByPhone}</p>}
              </>
            ) : (
              <p className="mt-1 text-sm font-semibold text-fuchsia-100/75">Indicação não informada no cadastro principal.</p>
            )}
          </div>
          <span className="shrink-0 rounded-full border border-fuchsia-300/35 bg-fuchsia-400/15 px-2 py-1 text-[10px] font-black uppercase text-fuchsia-100">Cadastro</span>
        </div>
      </section>

      {hasActive && h2Score.promotionEvent && (
        <div className="flex items-start gap-3 rounded-2xl border border-emerald-400/35 bg-emerald-500/10 px-4 py-3">
          <span className="text-xl">{h2Score.promotionEvent.level?.icon || h2Level.icon}</span>
          <div><p className="text-sm font-black text-emerald-200">🎉 NOVO NÍVEL DESBLOQUEADO</p><p className="mt-0.5 text-xs font-bold text-emerald-100">Parabéns! Você alcançou o nível {h2Score.promotionEvent.level?.label || h2Level.label}.</p><p className="mt-0.5 text-xs text-emerald-100/80">Suas novas condições serão consideradas no próximo empréstimo. O seu contrato atual não será alterado.</p></div>
        </div>
      )}

      {/* Chave PIX do cliente */}
      {(() => {
        const hasPixKey = !!(client?.client_pix_key && client?.client_pix_name && (client as any)?.client_pix_bank);
        return (
          <div className={`relative overflow-hidden rounded-2xl border-2 p-4 shadow-[0_12px_34px_rgba(16,185,129,0.16)] backdrop-blur-xl ${hasPixKey ? "border-emerald-300/65 bg-gradient-to-br from-emerald-950/85 via-teal-950/70 to-slate-950/90" : "border-amber-300/65 bg-gradient-to-br from-amber-950/80 via-orange-950/60 to-slate-950/90"}`}>
            <div className="pointer-events-none absolute -right-8 -top-8 h-24 w-24 rounded-full bg-emerald-300/15 blur-2xl" aria-hidden="true" />
            <div className="relative flex items-start gap-3">
              <div className={`flex h-11 w-11 shrink-0 items-center justify-center rounded-xl border shadow-lg ${hasPixKey ? "border-emerald-200/50 bg-emerald-400/20 shadow-emerald-500/20" : "border-amber-200/50 bg-amber-400/20 shadow-amber-500/20"}`}><span className="text-2xl">{hasPixKey ? "💳" : "⚠️"}</span></div>
              <div className="flex-1 min-w-0">
                <p className={`text-sm font-black uppercase tracking-wide mb-1 ${hasPixKey ? "text-emerald-100" : "text-amber-100"}`}>
                  {hasPixKey ? "Sua chave PIX para recebimento" : "Cadastre sua chave PIX"}
                </p>
                {!hasPixKey && (
                  <p className="text-xs text-muted-foreground mb-3">Necessário para receber o empréstimo aprovado.</p>
                )}
                {hasPixKey && !editingPix ? (
                  <div className="space-y-2">
                    <div className="rounded-xl border-2 border-emerald-200/40 bg-black/30 p-3 shadow-inner shadow-emerald-500/10">
                      <p className="mb-1 text-[10px] font-black uppercase tracking-[0.14em] text-emerald-200/80">Chave cadastrada</p>
                      <p className="break-all font-mono text-sm font-bold text-white">{showReceivePix ? client.client_pix_key : "••••••••"}</p>
                  <button type="button" onClick={() => setShowReceivePix(v => !v)} className="mt-2 min-h-10 rounded-lg px-2 text-sm font-semibold text-emerald-200">{showReceivePix ? "Ocultar chave" : "Mostrar chave de recebimento"}</button>
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                      <button onClick={() => copyPixKey(client.client_pix_key, "recebimento")} className="inline-flex items-center gap-1.5 rounded-xl border border-emerald-200/55 bg-emerald-400/25 px-3 py-2 text-xs font-black text-emerald-50 shadow-lg shadow-emerald-500/15 transition-all hover:bg-emerald-400/35 active:scale-95" aria-label="Copiar chave PIX de recebimento">
                        {copiedPix === "recebimento" ? <CheckCheck className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
                        {copiedPix === "recebimento" ? "Chave copiada" : "Copiar chave PIX"}
                      </button>
                      <button onClick={() => { setPixKeyInput(client.client_pix_key || ""); setPixNameInput((client as any).client_pix_name || ""); setPixBankInput((client as any).client_pix_bank || ""); setEditingPix(true); }} className="text-xs font-semibold text-emerald-100/80 underline decoration-emerald-300/40 underline-offset-2 hover:text-white">Alterar</button>
                    </div>
                    {client.client_pix_name && <div className="text-xs text-emerald-50/75">Titular: <span className="font-semibold text-white">{client.client_pix_name}</span></div>}
                    {(client as any).client_pix_bank && <div className="text-xs text-emerald-50/75">Banco: <span className="font-semibold text-white">{(client as any).client_pix_bank}</span></div>}
                  </div>
                ) : (
                  <div className="space-y-2">
                    <input className="w-full px-3 py-2 rounded-xl bg-background border border-border text-sm focus:outline-none focus:ring-2 focus:ring-amber-500/50"
                      placeholder="Chave PIX (CPF, telefone, e-mail ou aleatória)" value={pixKeyInput} onChange={(e) => setPixKeyInput(e.target.value)} />
                    <input className="w-full px-3 py-2 rounded-xl bg-background border border-border text-sm focus:outline-none focus:ring-2 focus:ring-amber-500/50"
                      placeholder="Nome completo do titular" value={pixNameInput} onChange={(e) => setPixNameInput(e.target.value)} />
                    <input className="w-full px-3 py-2 rounded-xl bg-background border border-border text-sm focus:outline-none focus:ring-2 focus:ring-amber-500/50"
                      placeholder="Banco (ex: Nubank, Itau, Bradesco)" value={pixBankInput} onChange={(e) => setPixBankInput(e.target.value)} />
                    <div className="flex gap-2">
                      <button onClick={() => savePixKey.mutate({ token, pixKey: pixKeyInput.trim(), pixName: pixNameInput.trim(), pixBank: pixBankInput.trim() })}
                        disabled={pixKeyInput.trim().length < 5 || pixNameInput.trim().length < 2 || pixBankInput.trim().length < 2 || savePixKey.isPending}
                        className="flex-1 bg-amber-600 hover:bg-amber-700 disabled:opacity-50 text-white font-bold py-2 rounded-xl text-sm transition-all">
                        {savePixKey.isPending ? "Salvando..." : "Salvar PIX"}
                      </button>
                      {editingPix && (
                        <button onClick={() => setEditingPix(false)} className="px-3 text-sm text-muted-foreground hover:text-foreground">Cancelar</button>
                      )}
                    </div>
                  </div>
                )}
              </div>
            </div>
          </div>
        );
      })()}

      {/* PIX para pagamento */}
      {manualReceiptEnabled && pixConfig && hasReleasedLoan && (
        <div className="relative overflow-hidden rounded-2xl border-2 border-cyan-300/70 bg-gradient-to-br from-cyan-950/90 via-blue-950/80 to-violet-950/90 p-4 shadow-[0_14px_38px_rgba(34,211,238,0.22)] backdrop-blur-xl">
          <div className="pointer-events-none absolute -right-8 -top-8 h-28 w-28 rounded-full bg-cyan-300/20 blur-2xl" aria-hidden="true" />
          <div className="relative flex items-center justify-between gap-3 mb-3">
            <div className="flex items-center gap-2">
              <div className="flex h-10 w-10 items-center justify-center rounded-xl border border-cyan-200/55 bg-cyan-400/20 shadow-lg shadow-cyan-500/20"><Info className="h-5 w-5 text-cyan-100" /></div>
              <div><p className="text-sm font-black uppercase tracking-wide text-cyan-50">PIX para pagamento</p><p className="text-[10px] font-semibold uppercase tracking-wider text-cyan-200/75">Copie a chave para pagar</p></div>
            </div>
            <span className="rounded-full border border-cyan-200/45 bg-cyan-300/15 px-2 py-1 text-[10px] font-black uppercase text-cyan-50">Destacado</span>
          </div>
          <div className="relative space-y-2">
            <div className="rounded-xl border-2 border-cyan-200/55 bg-black/35 p-3 shadow-inner shadow-cyan-500/10">
              <p className="mb-1 text-[10px] font-black uppercase tracking-[0.14em] text-cyan-200/80">Chave PIX</p>
              <p className="break-all font-mono text-sm font-bold text-white">{showPayPix ? pixConfig.pixKey : "••••••••"}</p>
              <button type="button" onClick={() => setShowPayPix(v => !v)} className="mt-2 min-h-10 rounded-lg px-2 text-sm font-semibold text-cyan-200">{showPayPix ? "Ocultar chave" : "Mostrar chave para pagamento"}</button>
            </div>
            <button onClick={() => copyPixKey(pixConfig.pixKey, "pagamento")} className="flex w-full items-center justify-center gap-2 rounded-xl border-2 border-cyan-100/70 bg-cyan-400 px-4 py-3 text-sm font-black text-slate-950 shadow-lg shadow-cyan-400/25 transition-all hover:bg-cyan-300 active:scale-[0.98]" aria-label="Copiar chave PIX para pagamento">
              {copiedPix === "pagamento" ? <CheckCheck className="h-4 w-4" /> : <Copy className="h-4 w-4" />}
              {copiedPix === "pagamento" ? "Chave copiada" : "Copiar chave PIX"}
            </button>
          </div>
          {pixConfig.pixName && <p className="relative mt-2 text-xs font-semibold text-cyan-50/80">Titular: {pixConfig.pixName}{pixConfig.bankName ? ` · ${pixConfig.bankName}` : ""}</p>}
        </div>
      )}

      {receiptPaymentMode === "automatic" && hasReleasedLoan && (
        <div className="rounded-xl border border-emerald-500/30 bg-emerald-500/10 p-3 text-sm">
          <p className="font-semibold">PIX automático</p>
          <p className="text-xs text-muted-foreground">Abra as parcelas e escolha Pagar com PIX. O banco confirma o pagamento automaticamente, sem envio de comprovante.</p>
        </div>
      )}


      {visibleLoans.some(l => ["pago","cancelado"].includes(l.status)) && <section className="rounded-xl border border-[#344057] bg-[#131c2e] p-3">
        <button type="button" aria-expanded={historyOpen} onClick={() => setHistoryOpen(v => !v)} className="flex min-h-12 w-full items-center gap-2 text-left text-sm font-bold text-white"><ClipboardCheck className="h-5 w-5 shrink-0 text-violet-300" /><span className="min-w-0 flex-1">Histórico de empréstimos</span>{historyOpen ? <ChevronUp className="h-4 w-4" /> : <ChevronDown className="h-4 w-4" />}</button>
        {historyOpen && <div className="space-y-3 pt-2">{renderLoanCards(visibleLoans.filter(l => ["pago","cancelado"].includes(l.status)))}</div>}
      </section>}
      {/* Regras de atraso — destaque */}
      {lateFeeConfig?.enabled && !hasActive && allowedTypes.includes("diario") && (
        <LateFeePanel config={lateFeeConfig} paymentType="diario" />
      )}

      {/* Dialog: Solicitar */}
      <Dialog open={requestOpen} onOpenChange={open => {setRequestOpen(open);setReviewAcceptedKey(null);}}>
        <DialogContent className="max-w-sm max-h-[calc(100dvh-1rem)] overflow-y-auto p-0 gap-0">
          <DialogHeader className="px-5 pt-5 pb-3">
            <DialogTitle className="flex items-center gap-2">
              <div className="w-8 h-8 rounded-xl bg-violet-500/20 flex items-center justify-center">
                <Banknote className="w-4 h-4 text-violet-400" />
              </div>
              Solicitar Empréstimo
            </DialogTitle>
          </DialogHeader>
          <div className="space-y-4 px-5 pb-5">
            <div className="flex items-start gap-2 bg-blue-500/10 border border-blue-500/30 rounded-xl px-3 py-2">
              <Clock className="w-4 h-4 text-blue-400 mt-0.5 shrink-0" />
              <p className="text-xs text-blue-300">Após enviar, sua solicitação passará por análise. Você será informado se aprovada.</p>
            </div>
            <div className="rounded-2xl border border-emerald-400/35 bg-gradient-to-r from-emerald-500/15 via-teal-500/10 to-cyan-500/10 px-4 py-3">
              <div className="flex items-center justify-between gap-3">
                <div>
                  <p className="text-[11px] font-black uppercase tracking-[0.12em] text-emerald-200">Limite disponível</p>
                  <p className="mt-0.5 text-xs text-emerald-100/70">Este é o valor máximo que você pode solicitar.</p>
                </div>
                <p className="shrink-0 text-xl font-black text-emerald-300">{fmt(client.creditLimit)}</p>
              </div>
            </div>
            <div className="space-y-3">
              <div>
                <Label className="text-base font-black text-foreground">Quanto você deseja solicitar?</Label>
                <p className="mt-1 text-xs text-muted-foreground">Digite o valor ou escolha um atalho abaixo.</p>
              </div>
              <div className="flex items-center rounded-2xl border-2 border-violet-400/70 bg-violet-500/10 px-4 py-1 shadow-[0_0_22px_rgba(139,92,246,0.16)] transition-colors focus-within:border-violet-300 focus-within:bg-violet-500/15">
                <span className="mr-2 text-2xl font-black text-violet-300">R$</span>
                <Input
                  type="number"
                  inputMode="decimal"
                  step="0.01"
                  placeholder="0,00"
                  className="h-14 border-0 bg-transparent px-0 text-2xl font-black text-white shadow-none placeholder:text-muted-foreground/45 focus-visible:ring-0"
                  value={requestAmount}
                  onChange={(e) => {setReviewAcceptedKey(null);setRequestAmount(e.target.value);}}
                  min={1}
                  max={parseFloat(client.creditLimit)}
                  aria-label="Valor que deseja solicitar"
                />
              </div>
              <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                {([0.25, 0.5, 0.75, 1] as const).map((percent) => {
                  const amount = Number(client.creditLimit || 0) * percent;
                  const label = percent === 1 ? 'Limite total' : `${Math.round(percent * 100)}%`;
                  return (
                    <button
                      key={percent}
                      type="button"
                      onClick={() => {setReviewAcceptedKey(null);setRequestAmount(amount.toFixed(2));}}
                      disabled={amount <= 0}
                      className={`min-h-14 rounded-xl border px-1 py-2 text-center transition-all active:scale-95 disabled:cursor-not-allowed disabled:opacity-40 ${percent === 1 ? 'border-emerald-400/50 bg-emerald-500/15 text-emerald-200 hover:bg-emerald-500/25' : 'border-violet-400/30 bg-violet-500/10 text-violet-200 hover:border-violet-300/60 hover:bg-violet-500/20'}`}
                    >
                      <span className="block text-xs font-bold uppercase leading-tight">{label}</span>
                      <span className="mt-1 block break-words text-xs font-semibold leading-tight opacity-80">{fmt(amount)}</span>
                    </button>
                  );
                })}
              </div>
              <p className="text-center text-[11px] text-muted-foreground">Você pode solicitar qualquer valor entre R$ 1,00 e {fmt(client.creditLimit)}.</p>
            </div>
            <div className="space-y-2">
              <Label>Modo de pagamento</Label>
              <div className={`grid gap-2 ${allowedTypes.length === 1 ? "grid-cols-1" : allowedTypes.length === 2 ? "grid-cols-2" : "grid-cols-3"}`}>
                {allowedTypes.map((m) => (
                  <button key={m} type="button" aria-pressed={paymentType===m} onClick={() => {setReviewAcceptedKey(null);setPaymentType(m);}}
                    className={`rounded-xl border p-2.5 text-xs font-bold transition-all ${paymentType === m ? "border-violet-500 bg-violet-500/20 text-violet-300" : "border-border/50 text-muted-foreground hover:border-violet-500/40"}`}>
                    {PAYMENT_LABELS[m]}
                  </button>
                ))}
              </div>
            </div>
            {paymentType === "diario" && allowedTypes.includes("diario") && (
              <div className="space-y-2">
                <Label>Dias de pagamento</Label>
                <div className="grid grid-cols-2 gap-2">
                  {(["seg_sab", "seg_dom"] as const).map((d) => (
                    <button key={d} type="button" aria-pressed={workDays===d} onClick={() => {setReviewAcceptedKey(null);setWorkDays(d);}}
                      className={`rounded-xl border p-2.5 text-xs font-bold transition-all flex flex-col items-center gap-1 ${workDays === d ? "border-violet-500 bg-violet-500/20 text-violet-300" : "border-border/50 text-muted-foreground hover:border-violet-500/40"}`}>
                      <Calendar className="w-3.5 h-3.5" />
                      {d === "seg_sab" ? "Segunda a sábado" : "Segunda a domingo"}
                    </button>
                  ))}
                </div>
              </div>
            )}

            {/* Simulação para modos normais */}
            {requestAmount && paymentType !== 'parcelado' && (
              <div className="rounded-xl border border-violet-500/30 bg-violet-500/5 p-3 space-y-2">
                {!simEnabled || simAmount !== requestedValue || simQuery.isFetching ? (
                  <div className="flex items-center gap-2 text-xs text-muted-foreground">
                    <RefreshCw className="w-3.5 h-3.5 animate-spin" /> Calculando...
                  </div>
                ) : simQuery.isError ? (
                  <p className="text-xs text-red-400">{simQuery.error?.message}</p>
                ) : sim ? (
                  <>
                    <p className="text-sm font-black text-violet-300 uppercase tracking-wide">Revise sua simulação</p>
                    <div className="grid grid-cols-2 gap-x-4 gap-y-1.5">
                      <span className="text-xs text-muted-foreground">Parcelas</span><span className="text-sm font-bold text-right">{sim.installments}x</span>
                      <span className="text-xs text-muted-foreground">Por parcela</span><span className="text-sm font-bold text-right text-violet-300">{fmt(sim.perInstallment)}</span>
                      <span className="text-xs text-muted-foreground">Valor solicitado</span><span className="text-sm font-bold text-right">{fmt(requestedValue)}</span>
                      <span className="text-xs text-muted-foreground">Custo adicional previsto</span><span className="text-sm font-bold text-right">{fmt(sim.totalAmount - requestedValue)}</span>
                      <span className="text-sm font-bold">Total a pagar</span><span className="text-lg font-black text-right text-emerald-300">{fmt(sim.totalAmount)}</span>
                      <span className="text-xs text-muted-foreground">Último venc.</span><span className="text-sm font-bold text-right">{fmtDate(sim.dueDate)}</span>
                    </div>
                    <p className="text-xs text-slate-300">Simulação sujeita à análise e à data real de liberação.</p>
                    <label className="flex items-start gap-2 rounded-lg border border-violet-400/30 p-3 text-sm"><input type="checkbox" className="mt-0.5 h-5 w-5 shrink-0 accent-violet-500" checked={!!normalReviewKey && reviewAcceptedKey===normalReviewKey} disabled={!normalReviewKey} onChange={e => setReviewAcceptedKey(e.target.checked ? normalReviewKey : null)} /><span>Revisei o valor, o número de parcelas e o total a pagar.</span></label>
                  </>
                ) : null}
              </div>
            )}

            {/* Parcelado: escolha de parcelas */}
            {paymentType === 'parcelado' && requestAmount && !parceladoConfirm && (
              <div className="space-y-3">
                {!parceladoEnabled || parceladoAmount !== requestedValue || simParceladoQuery.isFetching ? (
                  <div className="flex items-center gap-2 text-xs text-muted-foreground"><RefreshCw className="w-3.5 h-3.5 animate-spin" /> Calculando opções...</div>
                ) : simParceladoQuery.isError ? (
                  <p className="text-xs text-red-400">{simParceladoQuery.error?.message}</p>
                ) : parceladoFresh && simParceladoQuery.data?.opcoes?.length ? (
                  <>
                    <Label>Escolha o parcelamento</Label>
                    <div className="space-y-2 max-h-48 overflow-y-auto pr-1">
                      {simParceladoQuery.data.opcoes.map((op: any) => (
                        <button key={op.parcelas} type="button" aria-pressed={parceladoSelecionado===op.parcelas} onClick={() => {setParceladoSelecionado(op.parcelas);setReviewAcceptedKey(null);}}
                          className={`w-full rounded-xl border p-3 text-left transition-all ${
                            parceladoSelecionado === op.parcelas
                              ? 'border-violet-500 bg-violet-500/20'
                              : 'border-border/50 hover:border-violet-500/40'
                          }`}>
                          <div className="flex justify-between items-center">
                            <span className="font-bold text-sm">{op.parcelas}x de <span className="text-violet-300">{fmt(op.valorParcela)}</span></span>
                            <span className="text-xs text-muted-foreground">Total: {fmt(op.valorTotal)}</span>
                          </div>
                        </button>
                      ))}
                    </div>
                    {parceladoSelecionado && (
                      <div className="space-y-2">
                        <div className="flex items-center gap-2 bg-amber-500/10 border border-amber-500/20 rounded-xl px-3 py-2">
                          <Clock className="w-4 h-4 text-amber-400 shrink-0" />
                          <p className="text-xs text-amber-300">Após aprovação, o PIX será enviado em até 24h. O primeiro vencimento será 30 dias após a liberação.</p>
                        </div>
                        <Button disabled={!parceladoReviewKey} className="w-full bg-violet-600 hover:bg-violet-700" onClick={() => {setParceladoConfirm(true);setReviewAcceptedKey(null);}}>
                          Ver resumo da solicitação
                        </Button>
                      </div>
                    )}
                  </>
                ) : null}
              </div>
            )}

            {/* Parcelado: tela de confirmação */}
            {paymentType === 'parcelado' && parceladoConfirm && parceladoOption && (() => {
              const op = parceladoOption;
              return (
                <div className="rounded-xl border border-violet-500/30 bg-violet-500/5 p-4 space-y-3">
                  <p className="text-sm font-black text-violet-300 uppercase tracking-wide">Resumo da Solicitação</p>
                  <div className="space-y-2">
                    <div className="flex justify-between text-sm"><span className="text-muted-foreground">Valor solicitado</span><span className="font-bold">{fmt(parseFloat(requestAmount))}</span></div>
                    <div className="flex justify-between text-sm"><span className="text-muted-foreground">Parcelamento</span><span className="font-bold text-violet-300">{op.parcelas}x de {fmt(op.valorParcela)}</span></div>
                    <div className="flex flex-wrap justify-between gap-2 text-sm"><span className="text-muted-foreground">Custo adicional previsto</span><span className="font-bold">{fmt(op.valorTotal-requestedValue)}</span></div>
                    <div className="flex flex-wrap justify-between gap-2 text-sm"><span className="font-bold">Total a pagar</span><span className="text-xl font-black text-emerald-300">{fmt(op.valorTotal)}</span></div>
                    <div className="flex justify-between text-sm"><span className="text-muted-foreground">Frequência</span><span className="font-bold">Mensal</span></div>
                  </div>
                  <div className="flex items-center gap-2 bg-amber-500/10 border border-amber-500/20 rounded-xl px-3 py-2">
                    <Clock className="w-4 h-4 text-amber-400 shrink-0" />
                    <p className="text-xs text-amber-300">Após aprovação, o PIX será enviado em até 24h. O 1º vencimento será 30 dias após a liberação.</p>
                  </div>
                  <label className="flex items-start gap-2 rounded-lg border border-violet-400/30 p-3 text-sm"><input type="checkbox" className="mt-0.5 h-5 w-5 shrink-0 accent-violet-500" checked={!!parceladoReviewKey && reviewAcceptedKey===parceladoReviewKey} disabled={!parceladoReviewKey} onChange={e => setReviewAcceptedKey(e.target.checked ? parceladoReviewKey : null)} /><span>Revisei o valor, o número de parcelas e o total a pagar.</span></label>
                  <Button
                    onClick={() => {
                      if (!parceladoSelecionado || !parceladoReviewKey || reviewAcceptedKey !== parceladoReviewKey || requestParceladoMutation.isPending) return;
                      if (!client.client_pix_key || !client.client_pix_name || !(client as any).client_pix_bank) {
                        toast.error("Complete sua chave PIX para recebimento antes de solicitar.");
                        setPixKeyInput(client.client_pix_key || ""); setPixNameInput(client.client_pix_name || ""); setPixBankInput((client as any).client_pix_bank || ""); setEditingPix(true); setRequestOpen(false); return;
                      }
                      requestParceladoMutation.mutate({ token, amount: parseFloat(requestAmount), parcelas: parceladoSelecionado, frequencia: 'mensal' });
                    }}
                    disabled={!parceladoReviewKey || reviewAcceptedKey !== parceladoReviewKey || requestParceladoMutation.isPending}
                    className="w-full bg-violet-600 hover:bg-violet-700">
                    {requestParceladoMutation.isPending ? 'Enviando...' : <><Send className="w-4 h-4 mr-1" /> Confirmar Solicitação</>}
                  </Button>
                  <button onClick={() => {setParceladoConfirm(false);setReviewAcceptedKey(null);}} className="text-xs text-muted-foreground underline w-full text-center">Voltar e alterar</button>
                </div>
              );
            })()}
            <div className="space-y-2">
              <Label>Observações (opcional)</Label>
              <Textarea placeholder="Motivo do empréstimo..." value={requestNotes} onChange={(e) => setRequestNotes(e.target.value)} rows={2} />
            </div>
          </div>
          <DialogFooter className="sticky bottom-0 z-30 flex-row gap-2 border-t border-violet-500/25 bg-[#0b0a16]/98 px-5 pt-3 pb-[calc(env(safe-area-inset-bottom)+5rem)] sm:pb-3 backdrop-blur-md">
            <Button variant="outline" onClick={() => setRequestOpen(false)} className="h-12 flex-1">Cancelar</Button>
            {paymentType !== 'parcelado' && (
              <Button onClick={handleRequest} disabled={!normalReviewKey || reviewAcceptedKey !== normalReviewKey || requestMutation.isPending}
                className="min-h-12 h-auto min-w-0 flex-1 whitespace-normal bg-violet-600 hover:bg-violet-700">
                {requestMutation.isPending ? "Enviando..." : <><Send className="w-4 h-4 mr-1" /> Confirmar solicitação</>}
              </Button>
            )}
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {pixTarget&&<LoanPixDialog key={token+":"+pixTarget.id} token={token} installmentId={pixTarget.id}
        installmentNumber={pixTarget.number} preferredPurpose={pixTarget.purpose} onClose={()=>{setPixTarget(null);void refetchInst();void refetch();}}
        onReleased={()=>{void refetchInst();void refetch();}}
        onSettled={()=>{void refetchInst();void refetch();}}/>}

      {/* Dialog: Comprovante */}
      <Dialog open={manualReceiptEnabled && !!uploadInstallmentId} onOpenChange={(o) => { if (!o) { setUploadInstallmentId(null); setUploadFile(null); } }}>
        <DialogContent className="max-w-sm max-h-[calc(100dvh-1rem)] overflow-y-auto p-0 gap-0">
          <DialogHeader className="px-5 pt-5 pb-3">
            <DialogTitle className="flex items-center gap-2">
              <div className="w-8 h-8 rounded-xl bg-violet-500/20 flex items-center justify-center">
                <Upload className="w-4 h-4 text-violet-400" />
              </div>
              {uploadInterestCents===null?"Enviar Comprovante":"Pagamento somente dos juros"}
            </DialogTitle>
          </DialogHeader>
          <div className="space-y-4 px-5 pb-5">
            {uploadInterestCents!==null&&<div className="rounded-xl border border-amber-400/40 bg-amber-500/10 p-3 space-y-2">
              <p className="font-bold text-amber-300">Valor dos juros: {fmt(uploadInterestCents/100)}</p>
              <p className="text-xs">Pague somente este valor. A dívida será renovada após conferência do ADM; o principal não será quitado.</p>
              {pixConfig?.pixKey?<><p className="text-xs break-all">Chave PIX: {pixConfig.pixKey}</p><p className="text-xs">{pixConfig.pixName}</p><Button type="button" variant="outline" className="w-full" onClick={()=>copyPixKey(pixConfig.pixKey,"pagamento")}>Copiar chave PIX</Button></>:<p className="text-xs text-amber-300">Chave PIX indisponível. Consulte o ADM.</p>}
            </div>}
            <p className="text-sm text-muted-foreground">Envie a foto ou arquivo do comprovante de pagamento.</p>
            <div className="border-2 border-dashed border-border/50 rounded-2xl p-8 text-center cursor-pointer hover:border-violet-500/50 hover:bg-violet-500/5 transition-all"
              onClick={() => fileRef.current?.click()}>
              {uploadFile ? (
                <div className="space-y-2">
                  <div className="w-12 h-12 rounded-full bg-emerald-500/20 flex items-center justify-center mx-auto">
                    <CheckCircle2 className="w-6 h-6 text-emerald-400" />
                  </div>
                  <p className="text-sm font-bold">{uploadFile.name}</p>
                  <p className="text-xs text-muted-foreground">{(uploadFile.size / 1024).toFixed(0)} KB</p>
                  <p className="text-xs text-emerald-400">Clique para trocar</p>
                </div>
              ) : (
                <div className="space-y-2">
                  <div className="w-12 h-12 rounded-full bg-muted/30 flex items-center justify-center mx-auto">
                    <Upload className="w-6 h-6 text-muted-foreground/50" />
                  </div>
                  <p className="text-sm font-medium text-muted-foreground">Clique para selecionar</p>
                  <p className="text-xs text-muted-foreground/60">JPG, PNG ou PDF — máx. 16MB</p>
                </div>
              )}
            </div>
            <input ref={fileRef} type="file" className="hidden" accept="image/*,application/pdf"
              onChange={(e) => setUploadFile(e.target.files?.[0] ?? null)} />
          </div>
          <DialogFooter className="sticky bottom-0 z-30 flex-row gap-2 border-t border-violet-500/25 bg-[#0b0a16]/98 px-5 pt-3 pb-[calc(env(safe-area-inset-bottom)+5rem)] sm:pb-3 backdrop-blur-md">
            <Button variant="outline" onClick={() => { setUploadInstallmentId(null); setUploadFile(null); }} className="h-12 flex-1">Cancelar</Button>
            <Button onClick={handleSendProof} disabled={!uploadFile || proofMutation.isPending} className="h-12 flex-1 bg-violet-600 hover:bg-violet-700">
              {proofMutation.isPending ? "Enviando..." : <><Send className="w-4 h-4 mr-1" /> Enviar</>}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
