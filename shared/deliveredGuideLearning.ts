// Learning confirmations are evidence of interaction, not proof of identity or comprehension.
// The confirmation is an additional business prerequisite, never standalone authorization.
export const MAX_GUIDE_VIDEO_MS = 4 * 60 * 60 * 1000;
export type GuideRange = [number, number];
export type GuideLearningProgress = {
  version: string;
  blockId: string;
  required: boolean;
  minReadMs: number;
  videoTracked: boolean;
  readMs: number;
  seenEnd: boolean;
  durationMs: number | null;
  ranges: GuideRange[];
  confirmedAt: string | null;
};
export function guideReadingTarget(title: string, text: string, imageUrl: string): number {
  const words = (title + " " + text).trim().split(/\s+/).filter(Boolean).length;
  return Math.max(8000, Math.ceil(words * 60000 / 220), imageUrl ? 12000 : 0);
}
export function mergeGuideRanges(ranges: GuideRange[], durationMs: number): GuideRange[] {
  if (!Number.isFinite(durationMs) || durationMs <= 0 || durationMs > MAX_GUIDE_VIDEO_MS) return [];
  const sorted = ranges.filter(([a,b]) => Number.isFinite(a) && Number.isFinite(b) && b > a && a >= 0)
    .map(([a,b]): GuideRange => [Math.min(durationMs, Math.round(a)), Math.min(durationMs, Math.round(b))])
    .filter(([a,b]) => b > a).sort((a,b) => a[0] - b[0]);
  const merged: GuideRange[] = [];
  for (const [a,b] of sorted) {
    const last = merged[merged.length - 1];
    if (last && a <= last[1]) last[1] = Math.max(last[1], b);
    else merged.push([a,b]);
  }
  return merged.slice(0, 128);
}
export function guideWatchedMs(ranges: GuideRange[], durationMs: number): number {
  return mergeGuideRanges(ranges, durationMs).reduce((total,[a,b]) => total + b - a, 0);
}
export function guideVideoComplete(progress: Pick<GuideLearningProgress,"videoTracked"|"durationMs"|"ranges">): boolean {
  if (!progress.videoTracked) return true;
  const duration = progress.durationMs;
  // Media timestamps differ slightly between browsers. Do not count skipped spans.
  return Boolean(duration && guideWatchedMs(progress.ranges, duration) >= duration - Math.min(500, duration * .005));
}
export function guideReady(progress: GuideLearningProgress): boolean {
  return progress.required && progress.seenEnd && progress.readMs >= progress.minReadMs && guideVideoComplete(progress);
}
export function guideReadIncrement(reportedMs: number, elapsedMs: number): number {
  return Math.max(0, Math.min(8000, Math.floor(reportedMs), Math.floor(elapsedMs)));
}
export function guideAllConfirmed(progress: GuideLearningProgress[]): boolean {
  const required = progress.filter(item => item.required);
  return required.length > 0 && required.every(item => Boolean(item.confirmedAt) && guideReady(item));
}
export function guideSummary(progress: GuideLearningProgress[]) {
  const required = progress.filter(p => p.required);
  const completed = required.filter(p => p.confirmedAt !== null).length;
  return { total: required.length, completed, percent: required.length ? Math.round(completed * 100 / required.length) : 0 };
}

/** HTMLMediaElement.played contains played intervals, not the seek position. */
export function guidePlayedRanges(played: Pick<TimeRanges,"length"|"start"|"end">, durationMs: number): GuideRange[] {
  const ranges: GuideRange[] = [];
  for (let index=0; index<Math.min(played.length,1024); index++) {
    ranges.push([Math.round(played.start(index)*1000),Math.round(played.end(index)*1000)]);
  }
  return mergeGuideRanges(ranges,durationMs);
}
