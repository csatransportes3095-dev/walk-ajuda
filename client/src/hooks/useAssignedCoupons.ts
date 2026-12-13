import {useEffect,useState} from "react";
import {trpc} from "@/lib/trpc";
import type {AutomaticCoupon} from "@shared/automaticCouponPolicy";
const EMPTY:AutomaticCoupon[]=[];
export function useAssignedCoupons(cpToken:string,phone:string,enabled=true) {
  const active=enabled&&cpToken.length>=32&&phone.replace(/\D/g,"").length>=8;
  const key=active?cpToken+":"+phone:"";
  const {mutateAsync}=trpc.coupons.myAutomatic.useMutation({retry:false});
  const [state,setState]=useState<{key:string;coupons:AutomaticCoupon[];ready:boolean;failed:boolean}>({key:"",coupons:EMPTY,ready:false,failed:false});
  const [revision,setRevision]=useState(0);
  useEffect(()=>{
    if(!key)return;
    let cancelled=false,busy=false;
    const refresh=async()=>{
      if(busy)return;busy=true;
      try {
        const coupons=await mutateAsync({cpToken,phone});
        if(!cancelled)setState({key,coupons,ready:true,failed:false});
      } catch {
        if(!cancelled)setState({key,coupons:EMPTY,ready:false,failed:true});
      } finally {busy=false;}
    };
    void refresh();
    const interval=window.setInterval(()=>{if(document.visibilityState==="visible")void refresh()},30000);
    const focus=()=>{void refresh()};
    window.addEventListener("focus",focus);
    return()=>{cancelled=true;window.clearInterval(interval);window.removeEventListener("focus",focus)};
  },[key,cpToken,phone,revision,mutateAsync]);
  return {coupons:key&&state.key===key?state.coupons:EMPTY,ready:Boolean(key&&state.key===key&&state.ready),failed:Boolean(key&&state.key===key&&state.failed),refresh:()=>setRevision(v=>v+1)};
}
