export type H2AdsSelectionContext = {
  attempt: number;
  deadlineAt: number;
  signal: AbortSignal;
  remainingMs: () => number;
};

export type H2AdsCandidateDecision<T> =
  | { approved: true; value: T }
  | {
      approved: false;
      category: string;
      message?: string;
      /** Sem prova de morte do proxy; não aprovar, preservar a categoria e avançar. */
      inconclusive?: boolean;
    };

export type H2AdsBoundedSelectionReason =
  | "selected"
  | "empty"
  | "all_rejected"
  | "max_attempts"
  | "budget_exhausted"
  | "aborted"
  | "inconclusive";

export type H2AdsBoundedSelectionResult<C, V> = {
  selected: { candidate: C; value: V } | null;
  reason: H2AdsBoundedSelectionReason;
  attempts: number;
  rejected: number;
  lastCandidate: C | null;
  lastFailureCategory: string | null;
  lastMessage: string | null;
};

export type H2AdsBoundedSelectionOptions<C, V> = {
  maxCandidates?: number;
  budgetMs: number;
  signal?: AbortSignal;
  candidateKey: (candidate: C) => string | number;
  takeCandidate: (context: H2AdsSelectionContext) => Promise<C | null>;
  validateCandidate: (
    candidate: C,
    context: H2AdsSelectionContext
  ) => Promise<H2AdsCandidateDecision<V>>;
  /** Descarta apenas um candidato que a validação rejeitou de forma conclusiva. */
  onRejected?: (
    candidate: C,
    decision: Extract<H2AdsCandidateDecision<V>, { approved: false }>
  ) => Promise<void>;
  /** Libera/preserva um candidato quando a validação ficou inconclusiva. */
  onInconclusive?: (
    candidate: C,
    decision: Extract<H2AdsCandidateDecision<V>, { approved: false }>
  ) => Promise<void>;
  /** Libera um candidato reservado mas que nunca chegou a ser testado. */
  onUntested?: (
    candidate: C,
    reason: "deadline" | "aborted" | "duplicate"
  ) => Promise<void>;
};

function selectionReasonForDeadline(
  externalSignal: AbortSignal | undefined,
  deadlineReached: boolean
): H2AdsBoundedSelectionReason {
  return externalSignal?.aborted && !deadlineReached
    ? "aborted"
    : "budget_exhausted";
}

/**
 * Executa uma seleção em série. O callback takeCandidate pode reservar um item,
 * portanto ele nunca é chamado depois do deadline e itens reservados após uma
 * corrida contra o deadline são devolvidos por onUntested, não marcados como falhos.
 */
export async function selectH2AdsCandidate<C, V>(
  options: H2AdsBoundedSelectionOptions<C, V>
): Promise<H2AdsBoundedSelectionResult<C, V>> {
  const requestedMaxCandidates = options.maxCandidates ?? 8;
  const requestedBudgetMs = options.budgetMs;
  const maxCandidates = Math.max(
    1,
    Math.min(
      8,
      Number.isFinite(requestedMaxCandidates)
        ? Math.floor(requestedMaxCandidates)
        : 8
    )
  );
  const budgetMs = Math.max(
    1,
    Number.isFinite(requestedBudgetMs) ? Math.floor(requestedBudgetMs) : 1
  );
  const deadlineAt = Date.now() + budgetMs;
  const controller = new AbortController();
  const externalSignal = options.signal;
  const abortFromExternal = () => controller.abort(externalSignal?.reason);
  if (externalSignal?.aborted) abortFromExternal();
  else
    externalSignal?.addEventListener("abort", abortFromExternal, {
      once: true,
    });
  let deadlineReached = false;
  const deadlineTimer = setTimeout(() => {
    deadlineReached = true;
    controller.abort(new Error("H2ADS selection deadline exceeded"));
  }, budgetMs);
  const selectionStopped = () => {
    if (Date.now() >= deadlineAt) deadlineReached = true;
    return controller.signal.aborted || deadlineReached;
  };
  const untestedReason = (): "deadline" | "aborted" =>
    externalSignal?.aborted && !deadlineReached ? "aborted" : "deadline";
  const context = (attempt: number): H2AdsSelectionContext => ({
    attempt,
    deadlineAt,
    signal: controller.signal,
    remainingMs: () => Math.max(0, deadlineAt - Date.now()),
  });
  const attemptedKeys = new Set<string | number>();
  let attempts = 0;
  let rejected = 0;
  let lastCandidate: C | null = null;
  let lastFailureCategory: string | null = null;
  let lastMessage: string | null = null;

  try {
    while (attempts < maxCandidates) {
      if (selectionStopped()) {
        return {
          selected: null,
          reason: selectionReasonForDeadline(externalSignal, deadlineReached),
          attempts,
          rejected,
          lastCandidate,
          lastFailureCategory,
          lastMessage,
        };
      }

      const takeContext = context(attempts + 1);
      let candidate: C | null;
      try {
        candidate = await options.takeCandidate(takeContext);
      } catch (error) {
        if (!selectionStopped()) throw error;
        return {
          selected: null,
          reason: selectionReasonForDeadline(externalSignal, deadlineReached),
          attempts,
          rejected,
          lastCandidate,
          lastFailureCategory,
          lastMessage,
        };
      }
      if (selectionStopped()) {
        if (candidate) {
          lastCandidate = candidate;
          await options.onUntested?.(candidate, untestedReason());
        }
        return {
          selected: null,
          reason: selectionReasonForDeadline(externalSignal, deadlineReached),
          attempts,
          rejected,
          lastCandidate,
          lastFailureCategory,
          lastMessage,
        };
      }
      if (!candidate) {
        return {
          selected: null,
          reason: rejected > 0 ? "all_rejected" : "empty",
          attempts,
          rejected,
          lastCandidate,
          lastFailureCategory,
          lastMessage,
        };
      }
      lastCandidate = candidate;

      if (selectionStopped()) {
        await options.onUntested?.(candidate, untestedReason());
        return {
          selected: null,
          reason: selectionReasonForDeadline(externalSignal, deadlineReached),
          attempts,
          rejected,
          lastCandidate,
          lastFailureCategory,
          lastMessage,
        };
      }

      const key = options.candidateKey(candidate);
      if (attemptedKeys.has(key)) {
        await options.onUntested?.(candidate, "duplicate");
        return {
          selected: null,
          reason: "inconclusive",
          attempts,
          rejected,
          lastCandidate,
          lastFailureCategory: lastFailureCategory ?? "verifier_unavailable",
          lastMessage:
            lastMessage ?? "A fila retornou novamente um candidato já testado.",
        };
      }
      attemptedKeys.add(key);

      if (selectionStopped()) {
        await options.onUntested?.(candidate, untestedReason());
        return {
          selected: null,
          reason: selectionReasonForDeadline(externalSignal, deadlineReached),
          attempts,
          rejected,
          lastCandidate,
          lastFailureCategory,
          lastMessage,
        };
      }

      attempts += 1;
      let decision: H2AdsCandidateDecision<V>;
      try {
        decision = await options.validateCandidate(
          candidate,
          context(attempts)
        );
      } catch (error) {
        if (!selectionStopped()) throw error;
        await options.onUntested?.(candidate, untestedReason());
        return {
          selected: null,
          reason: selectionReasonForDeadline(externalSignal, deadlineReached),
          attempts,
          rejected,
          lastCandidate,
          lastFailureCategory,
          lastMessage,
        };
      }

      // A verifier may ignore AbortSignal and resolve after the budget. Its
      // result is too late to activate and the reservation is still untested
      // from the selector's point of view.
      if (selectionStopped()) {
        await options.onUntested?.(candidate, untestedReason());
        return {
          selected: null,
          reason: selectionReasonForDeadline(externalSignal, deadlineReached),
          attempts,
          rejected,
          lastCandidate,
          lastFailureCategory,
          lastMessage,
        };
      }

      if (decision.approved) {
        return {
          selected: { candidate, value: decision.value },
          reason: "selected",
          attempts,
          rejected,
          lastCandidate,
          lastFailureCategory,
          lastMessage,
        };
      }

      lastFailureCategory = decision.category;
      lastMessage = decision.message ?? null;
      rejected += 1;
      if (decision.inconclusive) {
        await options.onInconclusive?.(candidate, decision);
        continue;
      }

      await options.onRejected?.(candidate, decision);
    }

    return {
      selected: null,
      reason: "max_attempts",
      attempts,
      rejected,
      lastCandidate,
      lastFailureCategory,
      lastMessage,
    };
  } finally {
    clearTimeout(deadlineTimer);
    externalSignal?.removeEventListener("abort", abortFromExternal);
  }
}
