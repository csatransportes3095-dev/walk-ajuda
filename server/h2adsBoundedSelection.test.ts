import { describe, expect, it } from "vitest";
import { selectH2AdsCandidate } from "./h2adsBoundedSelection";

function rejected(category = "proxy_unreachable") {
  return { approved: false as const, category, message: category };
}

describe("seleção bounded de candidatos H2ADS", () => {
  it("tenta o segundo candidato depois de uma rejeição conclusiva", async () => {
    let cursor = 0;
    const rejectedCandidates: number[] = [];

    const result = await selectH2AdsCandidate({
      budgetMs: 500,
      maxCandidates: 8,
      candidateKey: candidate => candidate,
      takeCandidate: async () => [1, 2][cursor++] ?? null,
      validateCandidate: async candidate =>
        candidate === 1
          ? rejected()
          : { approved: true as const, value: { candidate } },
      onRejected: async candidate => {
        rejectedCandidates.push(candidate);
      },
    });

    expect(result).toMatchObject({
      reason: "selected",
      attempts: 2,
      rejected: 1,
    });
    expect(result.selected).toEqual({ candidate: 2, value: { candidate: 2 } });
    expect(rejectedCandidates).toEqual([1]);
  });

  it("processa vários candidatos ruins e para no limite de oito", async () => {
    let next = 0;
    const result = await selectH2AdsCandidate({
      budgetMs: 500,
      maxCandidates: 8,
      candidateKey: candidate => candidate,
      takeCandidate: async () => ++next,
      validateCandidate: async () => rejected(),
    });

    expect(result).toMatchObject({
      reason: "max_attempts",
      attempts: 8,
      rejected: 8,
    });
    expect(result.selected).toBeNull();
  });

  it("diferencia fila vazia de fila esgotada após rejeições", async () => {
    const empty = await selectH2AdsCandidate({
      budgetMs: 500,
      candidateKey: candidate => candidate,
      takeCandidate: async () => null,
      validateCandidate: async () => ({ approved: true as const, value: true }),
    });
    expect(empty).toMatchObject({ reason: "empty", attempts: 0, rejected: 0 });

    let cursor = 0;
    const allRejected = await selectH2AdsCandidate({
      budgetMs: 500,
      candidateKey: candidate => candidate,
      takeCandidate: async () => [11, 12][cursor++] ?? null,
      validateCandidate: async () => rejected(),
    });
    expect(allRejected).toMatchObject({
      reason: "all_rejected",
      attempts: 2,
      rejected: 2,
    });
  });

  it("não ativa aprovação que chega depois do deadline e devolve a reserva como não testada", async () => {
    const untested: Array<{ candidate: number; reason: string }> = [];
    const result = await selectH2AdsCandidate({
      budgetMs: 15,
      candidateKey: candidate => candidate,
      takeCandidate: async () => 7,
      validateCandidate: async () => {
        await new Promise(resolve => setTimeout(resolve, 40));
        return { approved: true as const, value: "late" };
      },
      onUntested: async (candidate, reason) => {
        untested.push({ candidate, reason });
      },
    });

    expect(result).toMatchObject({ reason: "budget_exhausted", attempts: 1 });
    expect(result.selected).toBeNull();
    expect(untested).toEqual([{ candidate: 7, reason: "deadline" }]);
  });

  it("classifica abort externo e libera a reserva em andamento", async () => {
    const controller = new AbortController();
    const untested: string[] = [];
    const pending = selectH2AdsCandidate({
      budgetMs: 500,
      signal: controller.signal,
      candidateKey: candidate => candidate,
      takeCandidate: async () => 8,
      validateCandidate: async () => {
        await new Promise(resolve => setTimeout(resolve, 40));
        return { approved: true as const, value: "late" };
      },
      onUntested: async (_candidate, reason) => {
        untested.push(reason);
      },
    });

    setTimeout(() => controller.abort(), 5);
    const result = await pending;

    expect(result).toMatchObject({ reason: "aborted", attempts: 1 });
    expect(result.selected).toBeNull();
    expect(untested).toEqual(["aborted"]);
  });

  it("preserva o budget quando takeCandidate termina tarde sem devolver item", async () => {
    const result = await selectH2AdsCandidate({
      budgetMs: 15,
      candidateKey: candidate => candidate,
      takeCandidate: async () => {
        await new Promise(resolve => setTimeout(resolve, 40));
        return null;
      },
      validateCandidate: async () => ({ approved: true as const, value: true }),
    });

    expect(result).toMatchObject({ reason: "budget_exhausted", attempts: 0 });
  });
});

it("avança após candidato inconclusivo sem perder a categoria real", async () => {
  let cursor = 0;
  const inconclusive: Array<{ candidate: number; category: string }> = [];
  const result = await selectH2AdsCandidate({
    budgetMs: 500,
    candidateKey: (candidate: number) => candidate,
    takeCandidate: async () => [1, 2][cursor++] ?? null,
    validateCandidate: async candidate =>
      candidate === 1
        ? {
            approved: false as const,
            category: "verifier_unavailable",
            inconclusive: true,
          }
        : { approved: true as const, value: "verified" },
    onInconclusive: async (candidate, decision) => {
      inconclusive.push({ candidate, category: decision.category });
    },
  });
  expect(result.selected).toEqual({ candidate: 2, value: "verified" });
  expect(result).toMatchObject({ attempts: 2, rejected: 1 });
  expect(inconclusive).toEqual([
    { candidate: 1, category: "verifier_unavailable" },
  ]);
});

it("liberta o candidato reservado quando takeCandidate termina depois do prazo", async () => {
  const released: Array<{ candidate: number; reason: string }> = [];
  let validations = 0;
  const result = await selectH2AdsCandidate({
    budgetMs: 15,
    candidateKey: (candidate: number) => candidate,
    takeCandidate: async () => {
      await new Promise(resolve => setTimeout(resolve, 40));
      return 42;
    },
    validateCandidate: async () => {
      validations += 1;
      return { approved: true as const, value: "never" };
    },
    onUntested: async (candidate, reason) => {
      released.push({ candidate, reason });
    },
  });
  expect(result).toMatchObject({
    selected: null,
    reason: "budget_exhausted",
    attempts: 0,
  });
  expect(validations).toBe(0);
  expect(released).toEqual([{ candidate: 42, reason: "deadline" }]);
});
