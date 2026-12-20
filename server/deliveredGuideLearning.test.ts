import { describe, it, expect } from "vitest";
import { buildGuideCompletionNotice, confirmedCompletionIdentity, completionNoticePhotoKey } from "./deliveredGuideCompletionNotice";
import { guideReadingTarget, guideReadIncrement, mergeGuideRanges, guideWatchedMs, guidePlayedRanges, guideReady, guideSummary, guideAllConfirmed, type GuideLearningProgress } from "../shared/deliveredGuideLearning";
const progress: GuideLearningProgress = {version:"a",blockId:"a",required:true,minReadMs:8000,videoTracked:true,readMs:8000,seenEnd:true,durationMs:60000,ranges:[],confirmedAt:null};
describe("isolated orientation learning telemetry", () => {
  it("estimates reading time and caps reported time by server elapsed time", () => {
    expect(guideReadingTarget("Title","word ".repeat(220),"")).toBeGreaterThanOrEqual(60000);
    expect(guideReadIncrement(8000,2000)).toBe(2000);
    expect(guideReadIncrement(8000,-50)).toBe(0);
  });
  it("does not count skipped spans or duplicate playback", () => {
    expect(mergeGuideRanges([[0,10000],[30000,60000],[0,5000]],60000)).toEqual([[0,10000],[30000,60000]]);
    expect(guideWatchedMs([[0,10000],[30000,60000]],60000)).toBe(40000);
    expect(guideReady({...progress,ranges:[[0,10000],[30000,60000]]})).toBe(false);
    expect(guideReady({...progress,ranges:[[0,10000],[30000,60000],[10000,30000]]})).toBe(true);
  });
  it("uses played intervals instead of treating a seek as playback", () => {
    const played = {length:2,start:(i:number)=>i===0?0:50,end:(i:number)=>i===0?5:60};
    expect(guidePlayedRanges(played,60000)).toEqual([[0,5000],[50000,60000]]);
    expect(guideReady({...progress,ranges:guidePlayedRanges(played,60000)})).toBe(false);
  });
  it("unlocks only when all mandatory blocks are valid and confirmed", () => {
    const full = {...progress,ranges:[[0,60000]] as [number,number][],confirmedAt:"2026-01-01T00:00:00Z"};
    for (let completed=0; completed<=4; completed++) {
      const items=Array.from({length:4},(_,i)=>({...full,blockId:String(i),confirmedAt:i<completed?full.confirmedAt:null}));
      expect(guideAllConfirmed(items)).toBe(completed===4);
    }
    expect(guideAllConfirmed([])).toBe(false);
    expect(guideAllConfirmed([{...full,required:false}])).toBe(false);
    expect(guideAllConfirmed([full,{...full,required:false,confirmedAt:null}])).toBe(true);
    expect(guideAllConfirmed([{...full,ranges:[[0,20000]]}])).toBe(false);
    expect(guideAllConfirmed([{...full,readMs:7999}])).toBe(false);
    expect(guideAllConfirmed([{...full,seenEnd:false}])).toBe(false);
  });
  it("requires the reading time, end of the block, full video and explicit confirmation", () => {
    const full = {...progress,ranges:[[0,60000]] as [number,number][]};
    expect(guideReady({...full,seenEnd:false})).toBe(false);
    expect(guideReady({...full,readMs:7999})).toBe(false);
    expect(guideReady(full)).toBe(true);
    expect(guideSummary([full])).toEqual({total:1,completed:0,percent:0});
    expect(guideSummary([{...full,confirmedAt:"2026-01-01T00:00:00Z"},{...full,required:false}])).toEqual({total:1,completed:1,percent:100});
  });
});


describe("notificação ADM ao concluir orientações",()=>{
  const identity={id:7,registrationId:23,orderNumber:100};
  const complete={...progress,ranges:[[0,60000]] as [number,number][],confirmedAt:"2026-01-01T12:00:00Z"};
  it("cria identidade apenas ao concluir todas as etapas obrigatórias",()=>{
    for(let done=0;done<=4;done++){
      const blocks=Array.from({length:4},(_,i)=>({...complete,blockId:String(i),confirmedAt:i<done?complete.confirmedAt:null}));
      expect(confirmedCompletionIdentity(identity,blocks)).toEqual(done===4?{guideId:7,registrationId:23,orderNumber:100}:null);
    }
    expect(confirmedCompletionIdentity(identity,[])).toBeNull();
    expect(confirmedCompletionIdentity(identity,[{...complete,readMs:0}])).toBeNull();
    expect(confirmedCompletionIdentity({...identity,orderNumber:null},[complete])).toBeNull();
  });
  it("não afirma liberação pendente e protege campos HTML",()=>{
    const event={guideId:7,registrationId:23,orderNumber:100,customerName:"Cliente <b>Teste</b>",customerPhone:"11999990000",customerNumber:32,service:"Serviço",option:null,completed:4,total:4,confirmedAt:complete.confirmedAt,photoKey:null,accessReleased:false};
    const pending=buildGuideCompletionNotice(event,false);
    expect(pending.subject).toContain("ACESSO PENDENTE");
    expect(pending.html).toContain("Cliente &lt;b&gt;Teste&lt;/b&gt;");
    expect(pending.html).toContain("Foto de perfil não disponível");
    const released=buildGuideCompletionNotice({...event,accessReleased:true},true);
    expect(released.subject).toContain("ACESSO DO CLIENTE LIBERADO");
    expect(released.html).toContain("100% CONCLUÍDO");
    expect(released.html).toContain("foto de perfil cadastrada segue em anexo");
  });
  it("só aceita foto cadastrada no storage H2 e vinculada ao telefone exato",()=>{
    const base="https://midia.h2colombiano.com";
    const key="profile-photos/11999990000-1790000000000.jpg";
    expect(completionNoticePhotoKey(base+"/"+key,"11999990000",base)).toBe(key);
    expect(completionNoticePhotoKey(base+"/"+key,"11999990001",base)).toBeNull();
    expect(completionNoticePhotoKey("https://other.example/"+key,"11999990000",base)).toBeNull();
    expect(completionNoticePhotoKey(base+"/"+key+"?token=x","11999990000",base)).toBeNull();
    expect(completionNoticePhotoKey(base+"/documents/11999990000.png","11999990000",base)).toBeNull();
  });
});
