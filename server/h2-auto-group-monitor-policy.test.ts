import { describe, expect, it } from "vitest";
import { monitorDay, monitorCutoff, summarizeGroupMonitor, validateGroupMonitorSnapshot } from "./h2-auto-group-monitor-policy";
import { parseCustomerCodeLabel, exactCodeMatch, describeCodeConflict } from "./h2-auto-group-monitor-code";
const now = Date.parse("2026-12-21T03:10:00Z");
const enabledAt = now - 100000;
const id = "a".repeat(32);
const s = { version: 1, active: true, snapshotAt: now, group: { id, title: "Grupo de teste", enabledAt },
  members: [{ id: "b".repeat(32), label: "Participante", consentAt: now-90000,
    days: [{ day: monitorDay(now), first: now-80000, last: now-70000, count: 2 }] }] } as const;
describe("H2 AUTO MONITOR", () => {
  it("extracts only a bounded numeric prefix and compares the exact normalized first name", () => {
    expect(parseCustomerCodeLabel("*550 FELIPE FERREIRA F")).toEqual({code:550,first:"felipe"});
    expect(parseCustomerCodeLabel("487 Willian")).toEqual({code:487,first:"willian"});
    expect(parseCustomerCodeLabel("  *155  Wéllington Japa SP")).toEqual({code:155,first:"wellington"});
    expect(parseCustomerCodeLabel("408 FABIO DA SILVA MENA")).toEqual({code:408,first:"fabio"});
    for(const label of ["Sem código","Nome 487","*487","0 Nome","2147483648 Nome","487. Nome","487 Nome123","487 +55"])expect(parseCustomerCodeLabel(label)).toBeNull();
    const a={id:10,customerNumber:487,name:"WILLIAN Nome Completo"};
    expect(exactCodeMatch("487 Willian", [a])).toEqual({status:"matched",customer:a});
    expect(exactCodeMatch("487 William",[a]).status).toBe("name_mismatch");
    expect(exactCodeMatch("487 Will",[a]).status).toBe("name_mismatch");
    expect(exactCodeMatch("487 Willian",[a,{...a,id:11}]).status).toBe("ambiguous");
    expect(exactCodeMatch("487 Willian",[]).status).toBe("not_found");
  });
  it("explains ambiguity without exposing entries outside the existing report or private identifiers", () => {
    const today = now - 1000;
    const yesterday = now - 86400000;
    const entry = (id:string,label:string,at:number) => ({
      id,label,observedSince:at,days:[{day:monitorDay(at),count:1,first:at,last:at}],
    });
    const selected=entry("b".repeat(32),"*155 Nome Teste",today);
    const other=entry("c".repeat(32),"155 Nome Teste",yesterday);
    const outside={id:"d".repeat(32),label:"155 OcultoSentinela",observedSince:now-10000,days:[]};
    const unrelated=entry("e".repeat(32),"156 OutroSentinela",today);
    expect(parseCustomerCodeLabel(outside.label)?.code).toBe(155);
    expect(parseCustomerCodeLabel(unrelated.label)?.code).toBe(156);
    expect(parseCustomerCodeLabel("155 Nome_Invalido")).toBeNull();
    const snapshot=validateGroupMonitorSnapshot({
      version:2,active:true,mode:"names_only",snapshotAt:now,
      group:{id,title:"Teste",enabledAt:now-172800000,noticeAt:now-172800000},
      members:[selected,other,outside,unrelated],
    },now);
    if(!snapshot || snapshot.version!==2)throw Error("fixture invalid");
    expect(summarizeGroupMonitor(snapshot,1,now)?.participants).toHaveLength(2);
    const result=describeCodeConflict(snapshot,selected.id,155,now);
    expect(result).toEqual({code:155,total:3,outsideReport:1,observations:[
      {label:selected.label,selected:true,count:1,first:today,last:today},
      {label:other.label,selected:false,count:1,first:yesterday,last:yesterday},
    ]});
    const serialized=JSON.stringify(result);
    for(const forbidden of ["OcultoSentinela","OutroSentinela",selected.id,other.id,"phone","customer"]) {
      expect(serialized).not.toContain(forbidden);
    }
    expect(describeCodeConflict(snapshot,selected.id,155,now+86400000*30).outsideReport).toBe(3);
  });
  it("uses Brasilia calendar days", () => {
    expect(monitorDay(Date.parse("2026-12-21T02:59:59Z"))).toBe("2026-12-20");
    expect(monitorCutoff(now, 7)).toBe("2026-12-15");
  });
  it("accepts valid bounded activity and reports only observed consented members", () => {
    const snapshot = validateGroupMonitorSnapshot(s, now);
    expect(snapshot).not.toBeNull();
    expect(summarizeGroupMonitor(snapshot!, 1, now)).toMatchObject({ activeMembers: 1, observedMessages: 2 });
    expect(summarizeGroupMonitor(snapshot!, 1, now + 86400000)).toMatchObject({ activeMembers: 0, observedMessages: 0 });
  });
  it("rejects duplicates, unknown fields, raw phone labels, pre-consent and replayed snapshots", () => {
    expect(validateGroupMonitorSnapshot({...s, members: [s.members[0], s.members[0]]}, now)).toBeNull();
    expect(validateGroupMonitorSnapshot({...s, members: [{...s.members[0], message: "secret"}]}, now)).toBeNull();
    expect(validateGroupMonitorSnapshot({...s, members: [{...s.members[0], label: "11987654321"}]}, now)).toBeNull();
    expect(validateGroupMonitorSnapshot({...s, members: [{...s.members[0], consentAt: now-50000}]}, now)).toBeNull();
    expect(validateGroupMonitorSnapshot(s, now + 360000)).toBeNull();
  });
  it("allows only explicit bounded customer-link metadata and preserves old APK compatibility", () => {
    const link = { phone: "+5511000000001", consentAt: now-10000, source: "android_tel_uri" as const };
    const linked = {...s, members: [{...s.members[0],customerLink:link}]};
    const snapshot = validateGroupMonitorSnapshot(linked, now);
    expect(snapshot).not.toBeNull();
    expect(summarizeGroupMonitor(snapshot!,1,now)?.participants[0]).toMatchObject({phone:link.phone,phoneConflict:false,count:2});
    const contactSnapshot = validateGroupMonitorSnapshot({...linked,members:[{...linked.members[0],customerLink:{...link,source:"android_contact_lookup"}}]},now);
    expect(contactSnapshot).not.toBeNull();
    expect(summarizeGroupMonitor(contactSnapshot!,1,now)?.participants[0]).toMatchObject({phone:link.phone,phoneConflict:false,count:2});
    expect(summarizeGroupMonitor(validateGroupMonitorSnapshot(s,now)!,1,now)?.participants[0]).toMatchObject({phone:null});
    expect(validateGroupMonitorSnapshot({...linked,members:[{...linked.members[0],customerLink:{...link,phone:"11000000001"}}]},now)).toBeNull();
    expect(validateGroupMonitorSnapshot({...linked,members:[{...linked.members[0],customerLink:{...link,consentAt:now+1}}]},now)).toBeNull();
    expect(validateGroupMonitorSnapshot({...linked,members:[{...linked.members[0],customerLink:{...link,consentAt:now-95000}}]},now)).toBeNull();
    expect(validateGroupMonitorSnapshot({...linked,members:[{...linked.members[0],customerLink:{...link,source:"guessed"}}]},now)).toBeNull();
    const ambiguous = validateGroupMonitorSnapshot({...linked,members:[linked.members[0],{...linked.members[0],id:"c".repeat(32)}]},now);
    expect(summarizeGroupMonitor(ambiguous!,1,now)?.participants.every(row=>row.phoneConflict)).toBe(true);
  });
  it("supports noticed names-only activity from the first observation without member opt-in and rejects extra personal fields", async () => {
    const entry = {id:"b".repeat(32),label:"Nome de exibição",observedSince:now-5000,
      days:[{day:monitorDay(now),first:now-5000,last:now-5000,count:1}]};
    const names = {version:2,active:true,mode:"names_only",snapshotAt:now,
      group:{...s.group,noticeAt:now-10000},members:[entry]};
    const snapshot=validateGroupMonitorSnapshot(names,now);
    expect(snapshot).not.toBeNull();
    const summary=summarizeGroupMonitor(snapshot!,1,now);
    expect(summary).toMatchObject({mode:"names_only",activeMembers:1,observedMessages:1,participants:[{label:entry.label,phone:null}]});
    for (const forbidden of [{phone:"+5511000000001"},{customerLink:{phone:"+5511000000001"}},{photoUrl:"x"},{consentAt:now-5000},{message:"x"}]) {
      expect(validateGroupMonitorSnapshot({...names,members:[{...entry,...forbidden}]},now)).toBeNull();
    }
    expect(validateGroupMonitorSnapshot({...names,group:s.group},now)).toBeNull();
    expect(validateGroupMonitorSnapshot({...names,group:{...names.group,noticeAt:now+1}},now)).toBeNull();
    expect(validateGroupMonitorSnapshot({...names,members:[{...entry,observedSince:now-4999}]},now)).toBeNull();
    expect(validateGroupMonitorSnapshot({...names,members:[{...entry,label:"11987654321"}]},now)).toBeNull();
    const {attachGroupMonitorCustomerCards}=await import("./h2-auto-group-monitor-customer");
    const result=await attachGroupMonitorCustomerCards({execute(){throw Error("must not query customers")}},summary);
    expect(result?.participants[0]).toMatchObject({customer:null,phone:null});
  });
  it("uses replacement state for revocation without retaining an old member", () => {
    const snapshot = validateGroupMonitorSnapshot({...s, members: []}, now);
    expect(summarizeGroupMonitor(snapshot!, 1, now)).toMatchObject({ activeMembers: 0, observedMessages: 0 });
    const off = validateGroupMonitorSnapshot({version: 1, active: false, snapshotAt: now}, now);
    expect(summarizeGroupMonitor(off!, 30, now)).toBeNull();
  });
});
