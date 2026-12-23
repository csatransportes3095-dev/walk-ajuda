import { useEffect, useRef, useState } from "react";
import { handValue, type Card, type PublicRoom } from "@shared/blackjackDemo";
import {
  dealerClipState,
  tableMotionAnimationDuration,
  TABLE_CARD_DEAL_DURATION_MS,
  TABLE_CARD_FLIP_DURATION_MS,
  type DealerClipState,
  type TableMotion,
} from "@shared/blackjackPresentation";
import {
  BLACKJACK_DEALER_CLIP_STATES,
  BLACKJACK_DEALER_CLIP_SOURCES,
  BLACKJACK_DEALER_POSTER,
} from "./blackjackMedia";
import "./BlackjackTable.css";

const suits = { spades: "♠", hearts: "♥", clubs: "♣", diamonds: "♦" } as const;
const suitNames = { spades: "espadas", hearts: "copas", clubs: "paus", diamonds: "ouros" } as const;
const clipStates = BLACKJACK_DEALER_CLIP_STATES;
const clipLabels: Record<DealerClipState, string> = {
  idle: "Dealer aguardando",
  preparing: "Dealer preparando a distribuição",
  dealing: "Dealer distribuindo",
  revealing: "Dealer revelando a carta",
  ending: "Dealer encerrando a rodada",
};
const outcomes = { win: "Vitória", blackjack: "Blackjack", push: "Empate", loss: "Derrota" } as const;

function roundedRect(ctx: CanvasRenderingContext2D, x: number, y: number, width: number, height: number, radius: number) {
  const r = Math.min(radius, width / 2, height / 2);
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.lineTo(x + width - r, y);
  ctx.quadraticCurveTo(x + width, y, x + width, y + r);
  ctx.lineTo(x + width, y + height - r);
  ctx.quadraticCurveTo(x + width, y + height, x + width - r, y + height);
  ctx.lineTo(x + r, y + height);
  ctx.quadraticCurveTo(x, y + height, x, y + height - r);
  ctx.lineTo(x, y + r);
  ctx.quadraticCurveTo(x, y, x + r, y);
  ctx.closePath();
}

function drawCard(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  width: number,
  height: number,
  card: Card | null,
  rotation: number,
  scaleX: number,
  opacity: number,
  premium: boolean,
) {
  ctx.save();
  ctx.globalAlpha = opacity;
  ctx.translate(x + width / 2, y + height / 2);
  ctx.rotate(rotation);
  ctx.scale(scaleX, 1);
  ctx.shadowColor = "rgba(0,0,0,.48)";
  ctx.shadowBlur = Math.max(5, width * 0.12);
  ctx.shadowOffsetY = Math.max(2, height * 0.045);

  const left = -width / 2;
  const top = -height / 2;
  roundedRect(ctx, left, top, width, height, width * 0.1);
  const face = ctx.createLinearGradient(left, top, left + width, top + height);
  if (card) {
    face.addColorStop(0, "#fffdf7");
    if (premium) face.addColorStop(0.6, "#fff9e9");
    face.addColorStop(1, premium ? "#e8dcc3" : "#e9e2d2");
  } else {
    face.addColorStop(0, premium ? "#8d2632" : "#294d38");
    face.addColorStop(1, premium ? "#36101e" : "#102e22");
  }
  ctx.fillStyle = face;
  ctx.fill();
  ctx.shadowColor = "transparent";
  ctx.shadowBlur = 0;
  ctx.shadowOffsetY = 0;

  if (!card) {
    ctx.save();
    roundedRect(ctx, left + width * 0.09, top + height * 0.055, width * 0.82, height * 0.89, width * 0.06);
    ctx.clip();
    ctx.strokeStyle = "rgba(226,203,151,.32)";
    ctx.lineWidth = Math.max(0.7, width * 0.018);
    for (let offset = -height; offset < width; offset += Math.max(5, width * 0.16)) {
      ctx.beginPath();
      ctx.moveTo(left + offset, top);
      ctx.lineTo(left + offset + height, top + height);
      ctx.stroke();
    }
    if (premium) {
      for (let offset = -height; offset < width; offset += Math.max(5, width * 0.16)) {
        ctx.beginPath();ctx.moveTo(left + offset + height, top);ctx.lineTo(left + offset, top + height);ctx.stroke();
      }
    }
    ctx.restore();
    roundedRect(ctx, left + width * 0.09, top + height * 0.055, width * 0.82, height * 0.89, width * 0.06);
    ctx.strokeStyle = "rgba(235,213,162,.78)";
    ctx.lineWidth = Math.max(0.8, width * 0.022);
    ctx.stroke();
    if (premium) {
      ctx.save();
      ctx.beginPath();ctx.moveTo(0,-height*.29);ctx.lineTo(width*.28,0);ctx.lineTo(0,height*.29);ctx.lineTo(-width*.28,0);ctx.closePath();
      ctx.fillStyle="#581d26";ctx.fill();ctx.strokeStyle="#e8c482";ctx.lineWidth=Math.max(.8,width*.02);ctx.stroke();
      ctx.restore();
    }
    ctx.fillStyle = "#f3dfb2";
    ctx.font = `700 ${Math.max(11, width * 0.27)}px Georgia, serif`;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText("H2", 0, 0);
  } else {
    const color = card.suit === "hearts" || card.suit === "diamonds" ? "#a52b39" : "#18251d";
    ctx.fillStyle = color;
    ctx.textAlign = "left";
    ctx.textBaseline = "top";
    ctx.font = `700 ${Math.max(13, width * 0.3)}px Georgia, serif`;
    ctx.fillText(card.rank, left + width * 0.11, top + height * 0.065);
    ctx.font = `700 ${Math.max(10, width * 0.2)}px Georgia, serif`;
    ctx.fillText(suits[card.suit], left + width * 0.13, top + height * (premium ? 0.27 : 0.36));
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.font = `700 ${Math.max(23, width * 0.58)}px Georgia, serif`;
    if (premium && width >= 43 && ["J","Q","K"].includes(card.rank)) {
      roundedRect(ctx,-width*.23,-height*.235,width*.46,height*.47,width*.055);
      const panel=ctx.createLinearGradient(-width*.2,-height*.23,width*.2,height*.23);
      panel.addColorStop(0,"#e5d4a9");panel.addColorStop(.5,"#fff9e8");panel.addColorStop(1,"#bd9b60");
      ctx.fillStyle=panel;ctx.fill();ctx.strokeStyle="#a7894e";ctx.lineWidth=Math.max(.6,width*.013);ctx.stroke();
      ctx.fillStyle=color;ctx.font=`700 ${width*.37}px Georgia,serif`;
      ctx.fillText(card.rank,0,-height*.058);
      ctx.font=`700 ${width*.26}px Georgia,serif`;
      ctx.fillText(suits[card.suit],0,height*.105);
    } else if (premium && width >= 42 && Number(card.rank)>=2 && Number(card.rank)<=10) {
      const n=Number(card.rank);
      // Conventional pip arrangements, with indices kept readable in overlapping hands.
      const rows:Record<number,[number,number][]>={
        2:[[0,-.26],[0,.26]],
        3:[[0,-.26],[0,0],[0,.26]],
        4:[[-.17,-.25],[.17,-.25],[-.17,.25],[.17,.25]],
        5:[[-.17,-.25],[.17,-.25],[0,0],[-.17,.25],[.17,.25]],
        6:[[-.17,-.25],[.17,-.25],[-.17,0],[.17,0],[-.17,.25],[.17,.25]],
        7:[[-.17,-.25],[.17,-.25],[-.17,0],[.17,0],[0,-.13],[-.17,.25],[.17,.25]],
        8:[[-.17,-.25],[.17,-.25],[-.17,0],[.17,0],[0,-.13],[0,.13],[-.17,.25],[.17,.25]],
        9:[[-.17,-.29],[.17,-.29],[-.17,-.10],[.17,-.10],[0,0],[-.17,.10],[.17,.10],[-.17,.29],[.17,.29]],
        10:[[-.17,-.29],[.17,-.29],[-.17,-.10],[.17,-.10],[0,-.20],[0,.20],[-.17,.10],[.17,.10],[-.17,.29],[.17,.29]],
      };
      ctx.font=`700 ${Math.max(8,width*.22)}px Georgia,serif`;
      for(const [px,py] of rows[n])ctx.fillText(suits[card.suit],px*width,py*height);
    } else {
      ctx.fillText(suits[card.suit], 0, 0);
    }
    ctx.save();
    ctx.translate(width * 0.36, height * 0.39);
    ctx.rotate(Math.PI);
    ctx.textAlign = "left";
    ctx.textBaseline = "top";
    ctx.font = `700 ${Math.max(13, width * 0.3)}px Georgia, serif`;
    ctx.fillText(card.rank, 0, 0);
    ctx.font = `700 ${Math.max(10, width * 0.2)}px Georgia, serif`;
    ctx.fillText(suits[card.suit], width * 0.02, height * (premium ? 0.20 : 0.3));
    ctx.restore();
  }

  roundedRect(ctx, left, top, width, height, width * 0.1);
  ctx.strokeStyle = card ? "rgba(75,57,31,.38)" : "rgba(239,217,168,.85)";
  ctx.lineWidth = Math.max(0.8, width * 0.025);
  ctx.stroke();
  ctx.restore();
}

function drawHand(
  ctx: CanvasRenderingContext2D,
  cards: (Card | null)[],
  kind: "dealer" | "player" | null,
  roomId: string,
  motion: TableMotion | null,
  centerX: number,
  topY: number,
  cardWidth: number,
  cardHeight: number,
  width: number,
  height: number,
  elapsed: number,
  reducedMotion: boolean,
  premium: boolean,
) {
  if (!cards.length) return;
  const spacing = cardWidth * (premium ? (cards.length > 4 ? 0.64 : 0.84) : (cards.length > 4 ? 0.57 : 0.7));
  const handWidth = cardWidth + Math.max(0, cards.length - 1) * spacing;

  cards.forEach((card, index) => {
    const cue = kind && motion?.roomId === roomId
      ? motion.cards.find((item) => item.kind === kind && item.index === index)
      : undefined;
    const progress = cue && !reducedMotion
      ? Math.min(1, Math.max(0, (elapsed - cue.delay) / TABLE_CARD_DEAL_DURATION_MS))
      : 1;
    if (cue && !cue.inPlace && !reducedMotion && elapsed < cue.delay) return;
    const eased = 1 - (1 - progress) ** 3;
    const targetX = centerX - handWidth / 2 + index * spacing;
    const targetY = topY + Math.abs(index - (cards.length - 1) / 2) * cardWidth * 0.035;
    const sourceX = premium ? width * 0.86 - cardWidth / 2 : width * 0.83 - cardWidth / 2;
    const sourceY = premium ? height * 0.48 - cardHeight / 2 : height * 0.49;
    const x = cue && !cue.inPlace && !reducedMotion ? sourceX + (targetX - sourceX) * eased : targetX;
    const y = cue && !cue.inPlace && !reducedMotion ? sourceY + (targetY - sourceY) * eased : targetY;
    const flipProgress = cue?.flip && !reducedMotion
      ? Math.min(1, Math.max(0, (elapsed - cue.delay) / TABLE_CARD_FLIP_DURATION_MS))
      : 1;
    const hidden = card === null || (!!cue?.flip && !reducedMotion && flipProgress < 0.5);
    const scaleX = cue?.flip && !reducedMotion
      ? Math.max(0.035, Math.abs(Math.cos(Math.PI * flipProgress)))
      : 1;
    const rotation = (index - (cards.length - 1) / 2) * 0.045 + (cue && !cue.inPlace && !reducedMotion ? (1 - eased) * 0.12 : 0);
    drawCard(ctx, x, y, cardWidth, cardHeight, hidden ? null : card, rotation, scaleX, cue && !cue.inPlace && !reducedMotion ? Math.max(0.1, progress) : 1, premium);
  });
}

function drawScene(
  canvas: HTMLCanvasElement,
  room: PublicRoom | null | undefined,
  motion: TableMotion | null,
  startedAt: number,
  now: number,
  reducedMotion: boolean,
  staticScene: boolean,
) {
  const rect = canvas.getBoundingClientRect();
  if (!rect.width || !rect.height) return;
  const pixelRatio = Math.min(window.devicePixelRatio || 1, 2);
  const pixelWidth = Math.max(1, Math.round(rect.width * pixelRatio));
  const pixelHeight = Math.max(1, Math.round(rect.height * pixelRatio));
  if (canvas.width !== pixelWidth || canvas.height !== pixelHeight) {
    canvas.width = pixelWidth;
    canvas.height = pixelHeight;
  }
  const ctx = canvas.getContext("2d");
  if (!ctx) return;
  ctx.setTransform(pixelRatio, 0, 0, pixelRatio, 0, 0);
  ctx.clearRect(0, 0, rect.width, rect.height);
  if (!room) return;

  const elapsed = now - startedAt;
  const narrow = rect.width <= 600;
  // Give each hand its own vertical lane, independent of viewport aspect ratio.
  const dealerBaseWidth = staticScene ? Math.min(104, rect.width * 0.21, rect.height * 0.205) : Math.min(82, rect.width * 0.115, rect.height * 0.17);
  const dealerSpacingFactor = staticScene ? (room.dealer.length > 4 ? 0.64 : 0.84) : (room.dealer.length > 4 ? 0.57 : 0.7);
  const dealerHandFactor = 1 + Math.max(0, room.dealer.length - 1) * dealerSpacingFactor;
  const dealerCardWidth = Math.min(dealerBaseWidth, rect.width * 0.58 / dealerHandFactor);
  const dealerCardHeight = dealerCardWidth * 1.42;
  drawHand(
    ctx,
    room.dealer,
    "dealer",
    room.id,
    motion,
    rect.width / 2,
    rect.height * (staticScene ? 0.185 : narrow ? 0.39 : 0.38),
    dealerCardWidth,
    dealerCardHeight,
    rect.width,
    rect.height,
    elapsed,
    reducedMotion,
    staticScene,
  );

  const seatCount = Math.max(1, room.seats.length);
  const seatWidth = rect.width * 0.94 / seatCount;
  const longestHand = Math.max(2, ...room.seats.map((seat) => seat.cards.length));
  const playerSpacingFactor = staticScene ? (longestHand > 4 ? 0.64 : 0.84) : (longestHand > 4 ? 0.57 : 0.7);
  const playerHandFactor = 1 + Math.max(0, longestHand - 1) * playerSpacingFactor;
  const playerCardWidth = Math.min(dealerBaseWidth, seatWidth / playerHandFactor * 0.88);
  const playerCardHeight = playerCardWidth * 1.42;
  const playerTopY = rect.height * (staticScene ? 0.625 : narrow ? 0.67 : 0.68);
  room.seats.forEach((seat, index) => {
    const centerX = rect.width * 0.03 + seatWidth * (index + 0.5);
    drawHand(
      ctx,
      seat.cards,
      index === room.self ? "player" : null,
      room.id,
      index === room.self ? motion : null,
      centerX,
      playerTopY,
      playerCardWidth,
      playerCardHeight,
      rect.width,
      rect.height,
      elapsed,
      reducedMotion,
      staticScene,
    );
  });
}

function useReducedMotion() {
  const [reduced, setReduced] = useState(() => typeof window !== "undefined" && window.matchMedia("(prefers-reduced-motion: reduce)").matches);
  useEffect(() => {
    const media = window.matchMedia("(prefers-reduced-motion: reduce)");
    const update = () => setReduced(media.matches);
    update();
    media.addEventListener("change", update);
    return () => media.removeEventListener("change", update);
  }, []);
  return reduced;
}

function cardName(card: Card | null) {
  return card ? `${card.rank} de ${suitNames[card.suit]}` : "carta virada para baixo";
}

export default function BlackjackTable({
  room,
  multiplayer,
  motion,
  outcomesVisible,
  onPresentationComplete,
  clipSources,
  dealerStateOverride,
  mediaMode = "video",
  onDrawCard,
  canDrawCard = false,
}: {
  room: PublicRoom | null | undefined;
  multiplayer: boolean;
  motion: TableMotion | null;
  outcomesVisible: boolean;
  onPresentationComplete: (roomId: string, revision: number) => void;
  clipSources?: Partial<Record<DealerClipState, string | null>>;
  dealerStateOverride?: DealerClipState | null;
  mediaMode?: "video" | "static";
  onDrawCard?: () => void;
  canDrawCard?: boolean;
}) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [presentation, setPresentation] = useState<DealerClipState>("idle");
  const [readyClips, setReadyClips] = useState<Partial<Record<DealerClipState, boolean>>>({});
  const [failedClips, setFailedClips] = useState<Partial<Record<DealerClipState, boolean>>>({});
  const [endedClips, setEndedClips] = useState<Partial<Record<DealerClipState, boolean>>>({});
  const videoRefs = useRef<Partial<Record<DealerClipState, HTMLVideoElement | null>>>({});
  const presentationTimers = useRef<number[]>([]);
  const presentationKey = useRef("");
  const previousRoomId = useRef<string | null>(null);
  const reducedMotion = useReducedMotion();
  const staticScene = mediaMode === "static";
  const resolvedClipSources = staticScene ? {} as Partial<Record<DealerClipState,string|null>> : clipSources
    ? { ...BLACKJACK_DEALER_CLIP_SOURCES, ...clipSources }
    : BLACKJACK_DEALER_CLIP_SOURCES;
  const activePresentation = dealerStateOverride ?? presentation;
  const currentMotion = room && motion?.roomId === room.id && motion.revision === room.revision ? motion : null;

  function clearPresentationTimers() {
    presentationTimers.current.forEach(window.clearTimeout);
    presentationTimers.current = [];
  }

  function schedulePresentation(next: DealerClipState, delay: number) {
    const timer = window.setTimeout(() => {
      presentationTimers.current = presentationTimers.current.filter((item) => item !== timer);
      setPresentation(next);
    }, delay);
    presentationTimers.current.push(timer);
  }

  useEffect(() => {
    const roomId = room?.id ?? null;
    if (previousRoomId.current !== roomId) {
      clearPresentationTimers();
      presentationKey.current = "";
      previousRoomId.current = roomId;
    }
    if (dealerStateOverride !== null && dealerStateOverride !== undefined) return;
    if (!room || room.phase === "waiting") {
      clearPresentationTimers();
      presentationKey.current = `waiting:${roomId ?? "none"}:${room?.revision ?? 0}`;
      setPresentation("idle");
      return;
    }

    if (currentMotion) {
      const eventKey = `motion:${currentMotion.roomId}:${currentMotion.revision}`;
      if (presentationKey.current === eventKey) return;
      clearPresentationTimers();
      presentationKey.current = eventKey;
      const next = dealerClipState(room, currentMotion);
      const duration = tableMotionAnimationDuration(currentMotion);
      setPresentation(next);
      if (next === "preparing") {
        schedulePresentation("dealing", 500);
        schedulePresentation("idle", Math.max(1700, duration + 100));
      } else if (next === "revealing") {
        const flip = currentMotion.cards.find((card) => card.kind === "dealer" && card.flip);
        const revealEnd = (flip?.delay ?? 0) + TABLE_CARD_FLIP_DURATION_MS;
        const dealerDrawFollows = currentMotion.cards.some((card) => card.kind === "dealer" && !card.flip && card.index > 1);
        if (dealerDrawFollows) schedulePresentation("dealing", revealEnd);
        schedulePresentation("ending", Math.max(revealEnd, duration));
        schedulePresentation("idle", Math.max(1800, duration + 1500));
      } else if (next === "ending") {
        schedulePresentation("idle", 1500);
      }
      return;
    }

    if (presentationKey.current === `motion:${room.id}:${room.revision}`) return;
    if (room.phase === "finished") {
      const eventKey = `finished:${room.id}:${room.revision}`;
      if (presentationKey.current === eventKey) return;
      clearPresentationTimers();
      presentationKey.current = eventKey;
      setPresentation("ending");
      schedulePresentation("idle", 1500);
      return;
    }

    const eventKey = `idle:${room.id}:${room.revision}`;
    if (presentationKey.current !== eventKey) {
      clearPresentationTimers();
      presentationKey.current = eventKey;
      setPresentation("idle");
    }
  }, [room?.id, room?.revision, room?.phase, currentMotion, dealerStateOverride]);

  useEffect(() => {
    if (!room || !currentMotion) return;
    const roomId = room.id;
    const revision = room.revision;
    const delay = reducedMotion ? 0 : tableMotionAnimationDuration(currentMotion);
    const timer = window.setTimeout(() => onPresentationComplete(roomId, revision), delay);
    return () => window.clearTimeout(timer);
  }, [room?.id, room?.revision, currentMotion, reducedMotion, onPresentationComplete]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const startedAt = performance.now();
    const animate = !reducedMotion && !!currentMotion?.cards.length;
    const animationEnd = startedAt + tableMotionAnimationDuration(currentMotion);
    let frame = 0;

    const draw = (now: number) => {
      drawScene(canvas, room, currentMotion, startedAt, now, reducedMotion, staticScene);
      if (animate && now < animationEnd) frame = window.requestAnimationFrame(draw);
    };
    const resize = new ResizeObserver(() => {
      if (!animate) draw(performance.now());
    });
    resize.observe(canvas);
    if (animate) frame = window.requestAnimationFrame(draw);
    else draw(performance.now());

    return () => {
      resize.disconnect();
      window.cancelAnimationFrame(frame);
    };
  }, [room?.id, room?.revision, room?.phase, room?.mode, room?.self, room?.seats.length, multiplayer, currentMotion, reducedMotion, staticScene]);

  useEffect(() => {
    for (const state of clipStates) {
      const video = videoRefs.current[state];
      if (!video) continue;
      if (reducedMotion || state !== activePresentation || !readyClips[state]) {
        video.pause();
        continue;
      }
      if (state !== "idle") video.currentTime = 0;
      const playback = video.play();
      if (playback) void playback.catch(() => setFailedClips((current) => ({ ...current, [state]: true })));
    }
  }, [activePresentation, readyClips, reducedMotion]);

  useEffect(() => () => {
    clearPresentationTimers();
    for (const video of Object.values(videoRefs.current)) video?.pause();
  }, []);

  const dealer = room?.dealer ?? [];
  const dealerScoreCards = dealer.filter((card, index): card is Card => card !== null && (index === 0 || outcomesVisible));
  const dealerPoints = dealerScoreCards.length
    ? outcomesVisible && room?.phase === "finished"
      ? `${handValue(dealerScoreCards)} pts`
      : `${handValue(dealerScoreCards)} + ?`
    : "?";
  const seats = room?.seats ?? [];
  const hasVideo = Object.values(resolvedClipSources).some(Boolean);
  const activeVideoSource = resolvedClipSources[activePresentation];
  const videoFailed = !!failedClips[activePresentation];
  const videoNote = staticScene ? "" : videoFailed
    ? "Vídeo indisponível; imagem fixa em exibição."
    : reducedMotion
      ? "Movimento reduzido ativo."
      : !activeVideoSource
        ? hasVideo ? "Vídeo desta ação aguardando produção." : "Clipes WebM do dealer aguardando produção."
        : "";
  const dealerLabel = staticScene ? (room?.phase==="waiting"?(room.seats.length>=2?"Mesa pronta":"Mesa em espera"):room?.phase==="playing"?(room.turn===room.self?"Sua vez":"Rodada em andamento"):room?.phase==="finished"?(outcomesVisible?"Rodada concluída":"Revelando cartas"):"Dealer virtual") : !room || room.phase !== "finished"
    ? clipLabels.idle
    : !outcomesVisible
      ? "Dealer revelando sua mão"
      : clipLabels[activePresentation];
  const screenReaderDealer = dealer.map((card, index) => index === 0 || outcomesVisible ? card : null);
  const seatColumns = `repeat(${Math.max(1, seats.length)}, minmax(0, 1fr))`;
  const singleStaticSeat=staticScene&&room?.mode==="solo"&&seats.length===1;

  return (
    <section className={"bt-stage"+(staticScene?" bt-stage-static":"")+(singleStaticSeat?" bt-stage-single":"")} aria-label="Mesa de Blackjack com dealer virtual">
      <div className={"bt-scene"+(staticScene?" bt-scene-static":"")} data-dealer-state={activePresentation}>
        {staticScene?<div className="bt-felt" aria-hidden="true"><div className="bt-felt-rim"/><span className="bt-felt-brand">H2 <b>21</b></span><span className="bt-felt-dealer">DEALER</span>{!singleStaticSeat&&<span className="bt-felt-player">{seats.length>1?"JOGADORES":"VOCÊ"}</span>}</div>:<img className="bt-scene-poster" src={BLACKJACK_DEALER_POSTER} alt="" draggable={false} />}
        {!staticScene&&clipStates.map((state) => {
          const src = resolvedClipSources[state];
          if (!src) return null;
          return (
            <video
              key={state}
              ref={(node) => { videoRefs.current[state] = node; }}
              className={`bt-dealer-video${state === activePresentation && !reducedMotion && !endedClips[state] ? " bt-dealer-video-active" : ""}${failedClips[state] ? " bt-dealer-video-failed" : ""}`}
              src={src}
              poster={BLACKJACK_DEALER_POSTER}
              muted
              playsInline
              loop={dealerStateOverride ? true : state === "idle"}
              preload="auto"
              aria-hidden="true"
              onCanPlay={() => setReadyClips((current) => current[state] ? current : { ...current, [state]: true })}
              onError={() => setFailedClips((current) => ({ ...current, [state]: true }))}
              onPlay={() => setEndedClips((current) => ({ ...current, [state]: false }))}
              onEnded={() => setEndedClips((current) => ({ ...current, [state]: true }))}
            />
          );
        })}
        <div className="bt-scene-shade" aria-hidden="true" />
        {staticScene&&onDrawCard&&<button type="button" className="bt-physical-deck" aria-label="Comprar carta do baralho" disabled={!canDrawCard} onClick={onDrawCard}><span aria-hidden="true">♠<small>H2</small></span></button>}
        <canvas ref={canvasRef} className="bt-cards-canvas" aria-hidden="true" />

        <div className="bt-dealer-meta">
          <div className="bt-dealer-state">
            <span className="bt-dealer-light" aria-hidden="true" />
            {dealerLabel}
          </div>
          <div className="bt-dealer-score"><span>CASA</span><b>{dealerPoints}</b></div>
        </div>

        <div className="bt-sr-only" aria-live="polite">
          Dealer: {screenReaderDealer.map(cardName).join(", ") || "aguardando cartas"}.{" "}
          {seats.map((seat) => `${seat.label}: ${seat.cards.map(cardName).join(", ") || "aguardando cartas"}.`).join(" ")}
        </div>
      </div>
      <div className={`bt-seats${multiplayer ? " bt-seats-multiplayer" : ""}${singleStaticSeat?" bt-seats-single":""}`} style={{ gridTemplateColumns: seatColumns }} aria-label="Jogadores e resultados">
        {seats.map((seat, index) => {
          const isSelf = index === room?.self;
          const isTurn = room?.phase === "playing" && room.turn === index;
          const outcome = outcomesVisible ? seat.outcome : null;
          return (
            <div
              key={`${index}-${seat.label}`}
              className={`bt-seat${isSelf ? " bt-seat-self" : ""}${isTurn ? " bt-seat-turn" : ""}`}
              data-self={isSelf}
              data-turn={isTurn}
            >
              <span className="bt-seat-name">{seat.label}</span>
              <span className="bt-seat-summary">
                {seat.cards.length ? `${handValue(seat.cards)} pts` : room?.phase==="waiting" ? "Na mesa" : "Aguardando"}
                {outcome && (
                  <>
                    <span className={singleStaticSeat?"bt-sr-only":"bt-seat-outcome-separator"} aria-hidden="true"> · </span>
                    <span className={singleStaticSeat?"bt-sr-only":"bt-seat-outcome"}>{outcomes[outcome]}</span>
                  </>
                )}
              </span>
            </div>
          );
        })}
      </div>
      {videoNote && <p className="bt-media-note" role="status">{videoNote}</p>}
    </section>
  );
}
