import type { PublicRoom } from "./blackjackDemo";

export type CardCue = { kind: "dealer" | "player"; index: number; flip: boolean; delay: number; inPlace?: boolean };
export type TableMotion = {
  roomId: string;
  revision: number;
  dealing: boolean;
  reveal: boolean;
  cards: CardCue[];
  settled: boolean;
  outcome: "blackjack" | "win" | "push" | "loss" | null;
};
export type DealerClipState = "idle" | "preparing" | "dealing" | "revealing" | "ending";

export const TABLE_CARD_DEAL_DURATION_MS = 390;
export const TABLE_CARD_FLIP_DURATION_MS = 420;
const TABLE_CARD_ANIMATION_BUFFER_MS = 40;

export function tableMotionAnimationDuration(motion: TableMotion | null | undefined): number {
  if (!motion?.cards.length) return 0;
  const lastCardEnd = motion.cards.reduce((latest, card) => (
    Math.max(
      latest,
      card.delay + (card.flip ? TABLE_CARD_FLIP_DURATION_MS : TABLE_CARD_DEAL_DURATION_MS),
    )
  ), 0);
  return lastCardEnd + TABLE_CARD_ANIMATION_BUFFER_MS;
}

export function dealerClipState(
  room: PublicRoom | null | undefined,
  motion: TableMotion | null,
): DealerClipState {
  if (!room || room.phase === "waiting") return "idle";
  const current = motion?.roomId === room.id ? motion : null;
  if (current?.reveal) return "revealing";
  if (current?.dealing) return "preparing";
  if (current?.settled || room.phase === "finished") return "ending";
  return "idle";
}

// Presentation only: derive changes from the server's public view, never invent or predict cards.
export function tableMotion(
  previous: PublicRoom | null | undefined,
  next: PublicRoom | null,
): TableMotion | null {
  if (previous === undefined || !next || (next.phase !== "playing" && next.phase !== "finished")) return null;
  if (previous?.id === next.id && previous.revision === next.revision && previous.phase === next.phase) return null;

  const newHand = !previous || previous.id !== next.id || previous.phase === "waiting";
  const oldDealer = newHand ? [] : previous?.dealer ?? [];
  const oldSelf = newHand ? [] : previous?.seats[previous.self]?.cards ?? [];
  const self = next.seats[next.self];
  const cards: CardCue[] = [];
  const add = (kind: CardCue["kind"], index: number, flip = false, delay?: number) => {
    const cue = {
      kind,
      index,
      flip,
      delay: delay ?? Math.min(cards.length * 45, 270),
    };
    cards.push(cue);
    return cue;
  };

  if (newHand) {
    let nextDealerCardDelay: number | null = null;
    for (let index = 0; index < Math.max(self.cards.length, next.dealer.length); index++) {
      if (index < self.cards.length) add("player", index);
      if (index < next.dealer.length) {
        const revealsHoleCard = next.phase === "finished" && index === 1 && next.dealer[index] !== null;
        const cue = add("dealer", index, revealsHoleCard, nextDealerCardDelay ?? undefined);
        if (revealsHoleCard) {
          nextDealerCardDelay = cue.delay + TABLE_CARD_FLIP_DURATION_MS;
        } else if (nextDealerCardDelay !== null && index > 1) {
          nextDealerCardDelay = cue.delay + TABLE_CARD_DEAL_DURATION_MS;
        }
      }
    }
  } else {
    for (let index = oldSelf.length; index < self.cards.length; index++) add("player", index);
    let nextDealerCardDelay: number | null = null;
    for (let index = 0; index < next.dealer.length; index++) {
      if (index >= oldDealer.length) {
        const cue = add("dealer", index, false, nextDealerCardDelay ?? undefined);
        if (nextDealerCardDelay !== null) {
          nextDealerCardDelay = cue.delay + TABLE_CARD_DEAL_DURATION_MS;
        }
      } else if (oldDealer[index] === null && next.dealer[index] !== null) {
        const cue = add("dealer", index, true);
        (cue as CardCue).inPlace = true;
        nextDealerCardDelay = cue.delay + TABLE_CARD_FLIP_DURATION_MS;
      }
    }
  }

  const settled = next.phase === "finished" && (newHand || previous?.phase !== "finished");
  if (!cards.length && !settled) return null;
  return {
    roomId: next.id,
    revision: next.revision,
    dealing: cards.some((card) => !card.flip),
    reveal: cards.some((card) => card.flip),
    cards,
    settled,
    outcome: settled ? self.outcome : null,
  };
}
