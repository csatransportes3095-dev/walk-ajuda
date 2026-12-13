/**
 * Transicoes seguras do H2ADS. Um comando administrativo atrasado nao pode
 * transformar uma sessao com Chrome aberto em "queued", "preparing" ou "blocked".
 * A efetivacao deve usar comparacao atomica de estado no banco.
 */
export const H2ADS_REPREPARABLE_STATES = [
  "not_prepared",
  "proxy_verified",
  "blocked",
  "closed",
] as const;

export type H2AdsBrowserState =
  | (typeof H2ADS_REPREPARABLE_STATES)[number]
  | "queued"
  | "preparing"
  | "browser_open";

export function canRequestH2AdsPreparation(state: H2AdsBrowserState | null): boolean {
  return state === null || H2ADS_REPREPARABLE_STATES.some(allowed => allowed === state);
}

export function canClaimH2AdsPreparation(state: H2AdsBrowserState | null): boolean {
  return state === "queued";
}

export function canFinishH2AdsPreparation(state: H2AdsBrowserState | null): boolean {
  return state === "preparing";
}

export function shouldWriteH2AdsBrowserCommandState(
  command: "launch_browser" | "close_browser",
  result: "browser_open" | "closed" | "blocked",
  current: H2AdsBrowserState | null,
): boolean {
  // Falha ao fechar NUNCA significa que o Chrome saiu.
  if (command === "close_browser" && result === "blocked") return false;
  // Respostas antigas de launch/close nao substituem uma nova sessao aberta.
  if (command === "launch_browser" && result === "blocked" && current === "browser_open") return false;
  if (command === "close_browser" && result === "closed" && current !== "browser_open") return false;
  return true;
}

/** Recovery evidence must predate the boot; never close a newer or pending launch. */
export function canRecoverH2AdsBrowserAfterBoot(
  workerId: number,
  bootAt: Date,
  lastChangedAt: Date,
  latestLaunch: { workerId: number; status: string; createdAt: Date; claimedAt: Date | null; completedAt: Date | null } | null,
): boolean {
  const cutoff = bootAt.getTime();
  if (!Number.isFinite(cutoff) || cutoff > Date.now()) return false;
  if (!latestLaunch) return Number.isFinite(lastChangedAt.getTime()) && lastChangedAt.getTime() < cutoff;
  if (latestLaunch.workerId !== workerId || latestLaunch.status !== "succeeded" ||
      !latestLaunch.claimedAt || !latestLaunch.completedAt) return false;
  return [latestLaunch.createdAt, latestLaunch.claimedAt, latestLaunch.completedAt]
    .every(at => Number.isFinite(at.getTime()) && at.getTime() < cutoff);
}
