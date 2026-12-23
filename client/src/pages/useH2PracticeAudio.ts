import {createContext,useContext,useEffect,useRef} from "react";
import {usePracticeSave} from "./usePracticeSave";
type SoundPrefs={enabled:boolean;volume:number;voice:boolean};
const valid=(v:unknown):v is SoundPrefs=>!!v&&typeof v==="object"&&typeof (v as SoundPrefs).enabled==="boolean"&&typeof (v as SoundPrefs).voice==="boolean"&&Number.isFinite((v as SoundPrefs).volume)&&(v as SoundPrefs).volume>=0&&(v as SoundPrefs).volume<=1;
type EventSound="deal"|"card"|"tile"|"wheel"|"none";
type AudioControls={prefs:SoundPrefs;update:(p:SoundPrefs)=>void;unlock:()=>void;cue:(kind:EventSound,words?:string)=>void};
export const PracticeAudio=createContext<AudioControls|null>(null);
export const useTableAudio=()=>useContext(PracticeAudio);
export function usePracticeAudio(){
 const [prefs,update]=usePracticeSave("audio",()=>({enabled:false,volume:.65,voice:true}),valid);
 const ctx=useRef<AudioContext|null>(null),latest=useRef(prefs),sources=useRef<AudioBufferSourceNode[]>([]);
 latest.current=prefs;
 function stop(){
   for(const s of sources.current){try{s.stop();}catch{}}
   sources.current=[];
   if("speechSynthesis" in window)window.speechSynthesis.cancel();
 }
 function unlock(){
  try{const context=ctx.current??new AudioContext();ctx.current=context;if(context.state!=="running")void context.resume().catch(()=>{});}catch{}
 }
 function change(next:SoundPrefs){latest.current=next;update(next);if(next.enabled)unlock();else stop();}
 function cue(kind:EventSound,words?:string){
  const p=latest.current;if(!p.enabled||!p.volume||document.hidden||!document.hasFocus())return;
  const audio=ctx.current;
  if(kind!=="none"&&audio?.state==="running"){
    // Original short physical foley: shaped paper noise or a wooden tile tap.
    const duration=kind==="deal"?.28:kind==="wheel"?.18:kind==="tile"?.085:.105;
    const buffer=audio.createBuffer(1,Math.ceil(audio.sampleRate*duration),audio.sampleRate);
    const data=buffer.getChannelData(0);
    for(let i=0;i<data.length;i++){
      const t=i/audio.sampleRate,burst=kind==="deal"?(t%.075):t;
      data[i]=(Math.random()*2-1)*Math.exp(-burst*(kind==="tile"?85:44))*Math.min(1,burst*450);
    }
    const source=audio.createBufferSource(),filter=audio.createBiquadFilter(),gain=audio.createGain();
    source.buffer=buffer;filter.type="bandpass";filter.frequency.value=kind==="tile"?780:kind==="wheel"?1450:2200;filter.Q.value=.65;
    gain.gain.value=p.volume*.28;source.connect(filter).connect(gain).connect(audio.destination);
    sources.current.push(source);source.onended=()=>{sources.current=sources.current.filter(s=>s!==source);};source.start();
  }
  if(words&&p.voice&&"speechSynthesis" in window&&"SpeechSynthesisUtterance" in window){
    const utter=new SpeechSynthesisUtterance(words);utter.lang="pt-BR";utter.volume=p.volume;utter.rate=1.05;
    const voice=window.speechSynthesis.getVoices().find(v=>v.lang.toLowerCase()==="pt-br"&&v.localService);
    if(voice)utter.voice=voice;
    window.speechSynthesis.cancel();window.speechSynthesis.speak(utter);
  }
 }
 useEffect(()=>{
  const pause=()=>{if(document.hidden||!document.hasFocus())stop();};
  window.addEventListener("blur",stop);document.addEventListener("visibilitychange",pause);
  return()=>{window.removeEventListener("blur",stop);document.removeEventListener("visibilitychange",pause);stop();if(ctx.current)void ctx.current.close().catch(()=>{});ctx.current=null;};
 },[]);
 return {prefs,update:change,unlock,cue};
}
