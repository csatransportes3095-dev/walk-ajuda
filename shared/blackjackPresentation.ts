import type {PublicRoom} from "./blackjackDemo";
export type CardCue={kind:"dealer"|"player";index:number;flip:boolean;delay:number};
export type TableMotion={roomId:string;revision:number;dealing:boolean;reveal:boolean;cards:CardCue[];settled:boolean;outcome:"blackjack"|"win"|"push"|"loss"|null};
// Presentation only: derive changes from the server's public view, never invent or predict cards.
export function tableMotion(previous:PublicRoom|null|undefined,next:PublicRoom|null):TableMotion|null{
  if(previous===undefined||!next||(next.phase!=="playing"&&next.phase!=="finished"))return null;
  if(previous?.id===next.id&&previous.revision===next.revision&&previous.phase===next.phase)return null;
  const newHand=!previous||previous.id!==next.id||previous.phase==="waiting";
  const oldDealer=newHand?[]:previous?.dealer??[];
  const oldSelf=newHand?[]:previous?.seats[previous.self]?.cards??[];
  const self=next.seats[next.self];
  const cards:CardCue[]=[];
  const add=(kind:CardCue["kind"],index:number,flip=false)=>cards.push({kind,index,flip,delay:Math.min(cards.length*45,270)});
  if(newHand){
    // Alternate visible hands for the initial deal.
    for(let i=0;i<Math.max(self.cards.length,next.dealer.length);i++){
      if(i<self.cards.length)add("player",i);
      if(i<next.dealer.length)add("dealer",i);
    }
  }else{
    for(let i=oldSelf.length;i<self.cards.length;i++)add("player",i);
    for(let i=0;i<next.dealer.length;i++){
      if(i>=oldDealer.length)add("dealer",i);
      else if(oldDealer[i]===null&&next.dealer[i]!==null)add("dealer",i,true);
    }
  }
  const settled=next.phase==="finished"&&(newHand||previous?.phase!=="finished");
  if(!cards.length&&!settled)return null;
  return {roomId:next.id,revision:next.revision,dealing:cards.some(c=>!c.flip),reveal:cards.some(c=>c.flip),cards,settled,outcome:settled?self.outcome:null};
}
