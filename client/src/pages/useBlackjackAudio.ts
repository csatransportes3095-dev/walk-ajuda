import {useCallback,useEffect,useRef,useState} from "react";
import type {TableMotion} from "@shared/blackjackPresentation";
// Opt-in audio. No network requests, loops, or dependence on the audio engine for gameplay.
export function useBlackjackAudio(){
  const [enabled,setEnabled]=useState(false);
  const audio=useRef<{ctx:AudioContext;master:GainNode;noise:AudioBuffer}|null>(null);
  const enabledRef=useRef(false);
  const lastCue=useRef("");
  const generation=useRef(0);
  const toggle=useCallback(async()=>{
    const version=++generation.current;
    if(enabledRef.current){
      enabledRef.current=false;setEnabled(false);
      if(audio.current)audio.current.master.gain.value=0;
      return;
    }
    try{
      if(!audio.current){
        const ctx=new AudioContext(),master=ctx.createGain();
        master.gain.value=0;master.connect(ctx.destination);
        const noise=ctx.createBuffer(1,Math.ceil(ctx.sampleRate*.085),ctx.sampleRate);
        const samples=noise.getChannelData(0);
        for(let i=0;i<samples.length;i++)samples[i]=(Math.random()*2-1)*(1-i/samples.length)**2;
        audio.current={ctx,master,noise};
      }
      const a=audio.current;
      await a.ctx.resume();
      if(version!==generation.current||audio.current!==a)return;
      enabledRef.current=a.ctx.state==="running";
      a.master.gain.value=enabledRef.current?.17:0;
      setEnabled(enabledRef.current);
    }catch{enabledRef.current=false;setEnabled(false);}
  },[]);
  const resume=useCallback(()=>{
    const a=audio.current;
    if(enabledRef.current&&a&&a.ctx.state==="suspended")void a.ctx.resume().catch(()=>{});
  },[]);
  const cue=useCallback((motion:TableMotion)=>{
    const a=audio.current,key=motion.roomId+":"+motion.revision;
    if(lastCue.current===key)return;
    lastCue.current=key;
    if(!enabledRef.current||!a||a.ctx.state!=="running")return;
    try{
      const t=a.ctx.currentTime;
      for(const card of motion.cards){
        const source=a.ctx.createBufferSource(),filter=a.ctx.createBiquadFilter(),gain=a.ctx.createGain();
        source.buffer=a.noise;filter.type="bandpass";filter.frequency.value=card.flip?2300:1250;
        gain.gain.value=.25;source.connect(filter);filter.connect(gain);gain.connect(a.master);
        source.start(t+card.delay/1000+.12);source.onended=()=>{source.disconnect();filter.disconnect();gain.disconnect();};
      }
      // Short, quiet result notification, including losses and ties. No prolonged celebration.
      if(motion.settled&&motion.outcome){
        const start=t+(motion.cards.length?Math.max(...motion.cards.map(c=>c.delay))/1000+.32:.04);
        const notes=motion.outcome==="win"||motion.outcome==="blackjack"?[392,523]:motion.outcome==="push"?[440,440]:[392,330];
        notes.forEach((frequency,i)=>{
          const oscillator=a.ctx.createOscillator(),gain=a.ctx.createGain(),at=start+i*.11;
          oscillator.type="sine";oscillator.frequency.value=frequency;
          gain.gain.setValueAtTime(.001,at);gain.gain.linearRampToValueAtTime(.22,at+.02);gain.gain.exponentialRampToValueAtTime(.001,at+.10);
          oscillator.connect(gain);gain.connect(a.master);oscillator.start(at);oscillator.stop(at+.12);oscillator.onended=()=>{oscillator.disconnect();gain.disconnect();};
        });
      }
    }catch{/* An unavailable audio device must not block the game. */}
  },[]);
  useEffect(()=>()=>{generation.current++;enabledRef.current=false;const a=audio.current;audio.current=null;if(a)void a.ctx.close().catch(()=>{});},[]);
  return {enabled,toggle,resume,cue};
}
