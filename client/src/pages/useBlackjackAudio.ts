import { useCallback, useEffect, useRef, useState } from "react";
import { tableMotionAnimationDuration, type TableMotion } from "@shared/blackjackPresentation";
import {usePracticeSave} from "./usePracticeSave";

type AudioRig = {
  ctx: AudioContext;
  master: GainNode;
  effects: GainNode;
  ambience: GainNode;
  cardNoise: AudioBuffer;
  roomTone: AudioBuffer;
  roomToneSource: AudioBufferSourceNode | null;
};

function makeNoise(ctx: AudioContext, seconds: number, smooth: boolean) {
  const length = Math.ceil(ctx.sampleRate * seconds);
  const buffer = ctx.createBuffer(1, length, ctx.sampleRate);
  const samples = buffer.getChannelData(0);
  let low = 0;
  for (let index = 0; index < length; index++) {
    const white = Math.random() * 2 - 1;
    if (smooth) low = low * 0.98 + white * 0.02;
    const fade = Math.min(1, index / (ctx.sampleRate * 0.16), (length - index) / (ctx.sampleRate * 0.16));
    samples[index] = (smooth ? low * 2 : white) * fade;
  }
  return buffer;
}

function createAudioRig(): AudioRig {
  const ctx = new AudioContext();
  const master = ctx.createGain();
  const effects = ctx.createGain();
  const ambience = ctx.createGain();
  master.gain.value = 0.72;
  effects.gain.value = 0;
  ambience.gain.value = 0;
  effects.connect(master);
  ambience.connect(master);
  master.connect(ctx.destination);
  return {
    ctx,
    master,
    effects,
    ambience,
    cardNoise: makeNoise(ctx, 0.24, false),
    roomTone: makeNoise(ctx, 4, true),
    roomToneSource: null,
  };
}

function rampGain(node: GainNode, ctx: AudioContext, value: number) {
  node.gain.cancelScheduledValues(ctx.currentTime);
  node.gain.setTargetAtTime(value, ctx.currentTime, 0.035);
}

function playCardSound(rig: AudioRig, at: number, flip: boolean) {
  const { ctx } = rig;
  const source = ctx.createBufferSource();
  const filter = ctx.createBiquadFilter();
  const gain = ctx.createGain();
  source.buffer = rig.cardNoise;
  filter.type = flip ? "highpass" : "bandpass";
  filter.frequency.setValueAtTime(flip ? 2200 : 1350, at);
  filter.Q.value = 0.55;
  gain.gain.setValueAtTime(0.001, at);
  gain.gain.exponentialRampToValueAtTime(flip ? 0.12 : 0.15, at + 0.01);
  gain.gain.exponentialRampToValueAtTime(0.001, at + 0.19);
  source.connect(filter);
  filter.connect(gain);
  gain.connect(rig.effects);
  source.start(at);
  source.stop(at + 0.21);
  source.onended = () => {
    source.disconnect();
    filter.disconnect();
    gain.disconnect();
  };
}

function playCardTap(rig: AudioRig, at: number) {
  const oscillator = rig.ctx.createOscillator();
  const gain = rig.ctx.createGain();
  oscillator.type = "triangle";
  oscillator.frequency.setValueAtTime(165, at);
  oscillator.frequency.exponentialRampToValueAtTime(76, at + 0.09);
  gain.gain.setValueAtTime(0.001, at);
  gain.gain.exponentialRampToValueAtTime(0.095, at + 0.006);
  gain.gain.exponentialRampToValueAtTime(0.001, at + 0.11);
  oscillator.connect(gain);
  gain.connect(rig.effects);
  oscillator.start(at);
  oscillator.stop(at + 0.12);
  oscillator.onended = () => {
    oscillator.disconnect();
    gain.disconnect();
  };
}

// All audio is opt-in and synthesized locally; audio-device failures never affect a round.
export function useBlackjackAudio() {
  const [volume,setVolume]=usePracticeSave("blackjack-volume",()=>.72,(v):v is number=>typeof v==="number"&&Number.isFinite(v)&&v>=0&&v<=1);
  const volumeRef=useRef(volume);volumeRef.current=volume;
  const [enabled, setEnabled] = useState(false);
  const [ambientEnabled, setAmbientEnabled] = useState(false);
  const audio = useRef<AudioRig | null>(null);
  const enabledRef = useRef(false);
  const ambientRef = useRef(false);
  const lastCue = useRef("");
  const effectsGeneration = useRef(0);
  const ambienceGeneration = useRef(0);

  const toggle = useCallback(async () => {
    const version = ++effectsGeneration.current;
    if (enabledRef.current) {
      enabledRef.current = false;
      setEnabled(false);
      if (audio.current) rampGain(audio.current.effects, audio.current.ctx, 0);
      return;
    }
    try {
      const rig = audio.current ?? (audio.current = createAudioRig());
      rampGain(rig.master,rig.ctx,volumeRef.current);
      await rig.ctx.resume();
      if (version !== effectsGeneration.current || audio.current !== rig) return;
      enabledRef.current = rig.ctx.state === "running";
      rampGain(rig.effects, rig.ctx, enabledRef.current ? 0.8 : 0);
      setEnabled(enabledRef.current);
    } catch {
      enabledRef.current = false;
      setEnabled(false);
    }
  }, []);

  const toggleAmbient = useCallback(async () => {
    const version = ++ambienceGeneration.current;
    if (ambientRef.current) {
      ambientRef.current = false;
      setAmbientEnabled(false);
      if (audio.current) rampGain(audio.current.ambience, audio.current.ctx, 0);
      return;
    }
    try {
      const rig = audio.current ?? (audio.current = createAudioRig());
      rampGain(rig.master,rig.ctx,volumeRef.current);
      await rig.ctx.resume();
      if (version !== ambienceGeneration.current || audio.current !== rig) return;
      if (rig.ctx.state !== "running") {
        setAmbientEnabled(false);
        return;
      }
      if (!rig.roomToneSource) {
        const source = rig.ctx.createBufferSource();
        source.buffer = rig.roomTone;
        source.loop = true;
        source.connect(rig.ambience);
        source.start();
        rig.roomToneSource = source;
      }
      ambientRef.current = true;
      rampGain(rig.ambience, rig.ctx, 0.18);
      setAmbientEnabled(true);
    } catch {
      ambientRef.current = false;
      setAmbientEnabled(false);
    }
  }, []);

  const resume = useCallback(() => {
    const rig = audio.current;
    if ((enabledRef.current || ambientRef.current) && rig && rig.ctx.state === "suspended") {
      void rig.ctx.resume().catch(() => {});
    }
  }, []);

  const cue = useCallback((motion: TableMotion) => {
    const rig = audio.current;
    const key = `${motion.roomId}:${motion.revision}`;
    if (lastCue.current === key) return;
    lastCue.current = key;
    if (!enabledRef.current || !rig || rig.ctx.state !== "running") return;
    try {
      const start = rig.ctx.currentTime;
      for (const card of motion.cards) {
        const at = start + card.delay / 1000 + 0.08;
        playCardSound(rig, at, card.flip);
        if (!card.flip) playCardTap(rig, at + 0.14);
      }
      if (motion.settled && motion.outcome) {
        const resultAt = start + tableMotionAnimationDuration(motion) / 1000 + 0.02;
        const notes = motion.outcome === "win" || motion.outcome === "blackjack"
          ? [392, 523]
          : motion.outcome === "push" ? [440, 440] : [392, 330];
        notes.forEach((frequency, index) => {
          const oscillator = rig.ctx.createOscillator();
          const gain = rig.ctx.createGain();
          const at = resultAt + index * 0.11;
          oscillator.type = "sine";
          oscillator.frequency.value = frequency;
          gain.gain.setValueAtTime(0.001, at);
          gain.gain.linearRampToValueAtTime(0.16, at + 0.02);
          gain.gain.exponentialRampToValueAtTime(0.001, at + 0.1);
          oscillator.connect(gain);
          gain.connect(rig.effects);
          oscillator.start(at);
          oscillator.stop(at + 0.12);
          oscillator.onended = () => {
            oscillator.disconnect();
            gain.disconnect();
          };
        });
      }
    } catch {
      // An unavailable audio device must not interrupt confirmed gameplay.
    }
  }, []);

  useEffect(() => () => {
    effectsGeneration.current++;
    ambienceGeneration.current++;
    enabledRef.current = false;
    ambientRef.current = false;
    const rig = audio.current;
    audio.current = null;
    if (rig) void rig.ctx.close().catch(() => {});
  }, []);

  useEffect(()=>{const rig=audio.current;if(rig)rampGain(rig.master,rig.ctx,volume);},[volume]);
  useEffect(()=>{const pause=()=>{const rig=audio.current;if(rig&&rig.ctx.state==="running")void rig.ctx.suspend().catch(()=>{});};const visibility=()=>{if(document.hidden)pause();else resume();};window.addEventListener("blur",pause);window.addEventListener("focus",resume);document.addEventListener("visibilitychange",visibility);return()=>{window.removeEventListener("blur",pause);window.removeEventListener("focus",resume);document.removeEventListener("visibilitychange",visibility);};},[resume]);
  return { enabled, ambientEnabled, toggle, toggleAmbient, resume, cue,volume,setVolume };
}
