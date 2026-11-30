import type { DealerClipState } from "@shared/blackjackPresentation";

const BLACKJACK_DEALER_MEDIA_PATH = "/blackjack-media";

export const BLACKJACK_DEALER_POSTER = `${BLACKJACK_DEALER_MEDIA_PATH}/dealer-poster.webp`;

export const BLACKJACK_DEALER_CLIP_STATES: readonly DealerClipState[] = [
  "idle",
  "preparing",
  "dealing",
  "revealing",
  "ending",
];

export const BLACKJACK_DEALER_CLIP_FILES: Record<DealerClipState, string> = {
  idle: "dealer-idle.webm",
  preparing: "dealer-preparing.webm",
  dealing: "dealer-dealing.webm",
  revealing: "dealer-revealing.webm",
  ending: "dealer-ending.webm",
};

export const BLACKJACK_DEALER_FALLBACK_CLIP_FILES: Record<DealerClipState, string> = {
  idle: "dealer-idle-fallback.mp4",
  preparing: "dealer-preparing-fallback.mp4",
  dealing: "dealer-dealing-fallback.mp4",
  revealing: "dealer-revealing-fallback.mp4",
  ending: "dealer-ending-fallback.mp4",
};

export function browserSupportsBlackjackVp9(): boolean {
  return typeof document === "undefined" ||
    document.createElement("video").canPlayType('video/webm; codecs="vp9"') !== "";
}

const defaultClipFiles = browserSupportsBlackjackVp9()
  ? BLACKJACK_DEALER_CLIP_FILES
  : BLACKJACK_DEALER_FALLBACK_CLIP_FILES;

export const BLACKJACK_DEALER_CLIP_SOURCES: Record<DealerClipState, string | null> = {
  idle: `${BLACKJACK_DEALER_MEDIA_PATH}/${defaultClipFiles.idle}`,
  preparing: `${BLACKJACK_DEALER_MEDIA_PATH}/${defaultClipFiles.preparing}`,
  dealing: `${BLACKJACK_DEALER_MEDIA_PATH}/${defaultClipFiles.dealing}`,
  revealing: `${BLACKJACK_DEALER_MEDIA_PATH}/${defaultClipFiles.revealing}`,
  ending: `${BLACKJACK_DEALER_MEDIA_PATH}/${defaultClipFiles.ending}`,
};
