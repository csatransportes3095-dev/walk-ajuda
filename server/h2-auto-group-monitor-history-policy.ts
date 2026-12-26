import { monitorDay, type GroupMonitorSnapshot } from "./h2-auto-group-monitor-policy";

type NamesSnapshot=Extract<GroupMonitorSnapshot,{version:2}>;
type Day=NamesSnapshot["members"][number]["days"][number];
export const HISTORY_RESET_TTL_MS=31*24*60*60*1000;
export type ResetProgress={
  day:string;rawFirst:number;rawLast:number;rawCount:number;first:number;count:number;
};

/** The APK sends cumulative daily ranges, not individual event timestamps.
 * For the day crossing the deletion, only the last event is provably new on
 * the first upload. Later monotonic increments can be counted from that
 * baseline. Never estimate or restore pre-deletion activity. */
export function filterResetDay(day:Day,cutoff:number,previous:ResetProgress|null):{day:Day|null;progress:ResetProgress|null}{
  if(day.last<=cutoff)return {day:null,progress:previous};
  if(day.first>cutoff)return {day,progress:previous};
  let first=day.last,count=1;
  if(previous&&previous.day===day.day&&previous.rawFirst===day.first&&
      day.last>=previous.rawLast&&day.count>=previous.rawCount){
    if(day.last===previous.rawLast){
      first=previous.first;count=previous.count;
    }else{
      first=previous.first;
      // The Android counter is monotonic for one member/day; new timestamps
      // are counted once. A malformed jump cannot exceed the time range.
      count=previous.count+Math.min(day.count-previous.rawCount,day.last-previous.rawLast);
      if(count===previous.count){first=day.last;count=1;}
    }
  }
  count=Math.min(count,day.count,day.last-first+1);
  const progress={day:day.day,rawFirst:day.first,rawLast:day.last,rawCount:day.count,first,count};
  return {day:{...day,first,count},progress};
}

export function filterResetMember(member:NamesSnapshot["members"][number],cutoff:number,previous:ResetProgress|null){
  const days:Day[]=[];
  let progress=previous;
  const cutoffDay=monitorDay(cutoff);
  if(previous&&(previous.day!==cutoffDay||previous.first<=cutoff||previous.rawLast<=cutoff))
    throw new Error("monitor_reset_progress_outside_cutoff");
  for(const day of member.days){
    if(day.day<cutoffDay||day.last<=cutoff)continue;
    const next=filterResetDay(day,cutoff,progress);
    progress=next.progress;
    if(next.day)days.push(next.day);
  }
  return {member:days.length?{...member,observedSince:Math.max(member.observedSince,cutoff+1),days}:null,progress};
}

/** Reject corrupt stored baselines instead of accidentally counting history. */
export function decodeResetProgress(value:unknown):ResetProgress|null {
  if(value==null)return null;
  const p=typeof value==="string"?JSON.parse(value):value;
  if(!p||typeof p!=="object"||!/^\d{4}-\d{2}-\d{2}$/.test(p.day)||
    ![p.rawFirst,p.rawLast,p.rawCount,p.first,p.count].every(n=>Number.isSafeInteger(n)&&n>0)||
    p.rawFirst>p.first||p.first>p.rawLast||p.count>p.rawCount||p.rawCount>100000||
    p.count>p.rawLast-p.first+1)throw new Error("monitor_reset_progress_invalid");
  return p as ResetProgress;
}
