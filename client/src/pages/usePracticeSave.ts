import {createContext,useContext,useEffect,useLayoutEffect,useRef,useState,type SetStateAction} from "react";
export const PracticeScope=createContext<string|null>(null);
const prefix="h2.practice.v4.";
export async function sessionScope(token:string):Promise<string|null>{
 try{const hash=await crypto.subtle.digest("SHA-256",new TextEncoder().encode(token));return Array.from(new Uint8Array(hash),b=>b.toString(16).padStart(2,"0")).join("");}catch{return null;}
}
export function readSave<T>(scope:string|null,key:string,validate:(value:unknown)=>value is T):T|null{
 if(!scope)return null;
 try{const raw=localStorage.getItem(prefix+scope+"."+key);if(!raw)return null;const value:unknown=JSON.parse(raw);return validate(value)?value:null;}catch{return null;}
}
export function writeSave(scope:string|null,key:string,value:unknown):boolean{
 if(!scope)return false;
 try{localStorage.setItem(prefix+scope+"."+key,JSON.stringify(value));return true;}catch{return false;}
}
// Store each action synchronously, including an unresolved computer turn.
// No authentication token or authoritative balance is saved in this store.
export function usePracticeSave<T>(key:string,initial:()=>T,validate:(value:unknown)=>value is T){
 const scope=useContext(PracticeScope);
 const [state,setState]=useState<T>(()=>readSave(scope,key,validate)??initial());
 const current=useRef(state),[saveFailed,setSaveFailed]=useState(false);
 function persist(value:T){setSaveFailed(!writeSave(scope,key,value));}
 useEffect(()=>{persist(current.current);},[scope,key]);
 function update(action:SetStateAction<T>){
   const next=typeof action==="function"?(action as (old:T)=>T)(current.current):action;
   current.current=next;persist(next);setState(next);
 }
 return [state,update,saveFailed] as const;
}
// A pending transition is resumed, not discarded, when the app is foregrounded.
export function useForegroundStep(enabled:boolean,delay:number,callback:()=>void,version:unknown){
 const latest=useRef(callback);
 useLayoutEffect(()=>{latest.current=callback;});
 useEffect(()=>{
   if(!enabled)return;
   let timer:number|undefined,alive=true,focused=document.hasFocus();
   function stop(){if(timer!==undefined)window.clearTimeout(timer);timer=undefined;}
   function schedule(){stop();if(alive&&focused&&!document.hidden)timer=window.setTimeout(()=>{timer=undefined;if(alive&&focused&&!document.hidden)latest.current();},delay);}
   function blur(){focused=false;stop();}
   function focus(){focused=true;schedule();}
   function visibility(){focused=document.hasFocus();schedule();}
   window.addEventListener("blur",blur);window.addEventListener("focus",focus);
   document.addEventListener("visibilitychange",visibility);schedule();
   return()=>{alive=false;stop();window.removeEventListener("blur",blur);window.removeEventListener("focus",focus);document.removeEventListener("visibilitychange",visibility);};
 },[enabled,delay,version]);
}
