import { beforeEach, describe, expect, it, vi } from "vitest";
import sharp from "sharp";
import { readFileSync } from "node:fs";
import { buildH2AdsPhoneVisualPayload } from "./h2adsPhoneVisualPayload";

const { execute, head, get } = vi.hoisted(() => ({ execute: vi.fn(), head: vi.fn(), get: vi.fn() }));
vi.mock("./db", () => ({ getDb: async () => ({ execute }) }));
vi.mock("./r2Storage", () => ({ r2HeadObject: head, r2GetObjectBuffer: get, buildR2PublicUrl: (key: string) => `https://configured.example/media/${key}` }));
import { customerCardPhotoKey, getH2AdsCustomerCard } from "./h2adsCustomerCard";
const phone = "11999990001";
const key = "profile-photos/" + phone + "-1796947200000.jpg";
const url = "https://midia.h2colombiano.com/" + key;
const customer = { id: 31, name: "Pessoa Teste", customerNumber: 45, profilePhotoUrl: url, hasRegisteredCpf: 1 };
function setup(row: unknown = customer) {
  execute.mockResolvedValueOnce([[{ phone }], []]).mockResolvedValueOnce([[row], []]);
}
beforeEach(() => { execute.mockReset(); head.mockReset(); get.mockReset(); });
describe("H2ADS customer card", () => {
  it("scopes the photo key to the exact registered customer and authorized storage domain", () => {
    expect(customerCardPhotoKey(url, "55" + phone)).toBe(key);
    for (const invalid of [url+"?token=x", url.replace("https:", "http:"), url.replace("midia.h2colombiano.com", "external.example"), url.replace(phone, "11999990002"), "https://midia.h2colombiano.com/private/document.jpg", url+"#test"]) {
      expect(customerCardPhotoKey(invalid, phone)).toBeNull();
    }
  });
  it("loads the saved registration photo from the configured R2 public base", async () => {
    const configured = "https://configured.example/media/" + key;
    expect(customerCardPhotoKey(configured, phone)).toBe(key);
    expect(customerCardPhotoKey(configured.replace("/media/", "/other/"), phone)).toBeNull();
    expect(customerCardPhotoKey(configured.replace(phone, "11999990002"), phone)).toBeNull();
    expect(customerCardPhotoKey(configured + "?token=x", phone)).toBeNull();
    const fixture = await sharp({create:{width:128,height:128,channels:3,background:"#4278bd"}}).jpeg().toBuffer();
    setup({...customer, profilePhotoUrl: configured});
    head.mockResolvedValue({contentLength:fixture.length});
    get.mockResolvedValue(fixture);
    const card = await getH2AdsCustomerCard(9);
    expect(card).toMatchObject({name:"Pessoa Teste",code:45,photoBase64:expect.any(String)});
    expect(head).toHaveBeenCalledWith(key);
  });
  it("accepts only the exact internal customer ID for legacy registration uploads", async () => {
    const legacyKey = "profile-photos/customer-31-1796947200000.jpg";
    const legacyUrl = "https://midia.h2colombiano.com/" + legacyKey;
    expect(customerCardPhotoKey(legacyUrl, phone, 31)).toBe(legacyKey);
    expect(customerCardPhotoKey(legacyUrl, phone, 45)).toBeNull();
    expect(customerCardPhotoKey(legacyUrl, phone)).toBeNull();
    expect(customerCardPhotoKey(legacyUrl.replace("customer-31", "customer-32"), phone, 31)).toBeNull();
    expect(customerCardPhotoKey(legacyUrl.replace("midia.h2colombiano.com", "external.example"), phone, 31)).toBeNull();
    const fixture = await sharp({create:{width:128,height:128,channels:3,background:"#4278bd"}}).jpeg().toBuffer();
    setup({...customer,profilePhotoUrl:legacyUrl});
    head.mockResolvedValue({contentLength:fixture.length});
    get.mockResolvedValue(fixture);
    expect(await getH2AdsCustomerCard(9)).toMatchObject({name:"Pessoa Teste",code:45,photoBase64:expect.any(String)});
    expect(head).toHaveBeenCalledWith(legacyKey);
  });
  it("returns no customer for an unlinked, deleted or ambiguous record", async () => {
    execute.mockResolvedValueOnce([[], []]);
    expect(await getH2AdsCustomerCard(9)).toBeNull();
    execute.mockResolvedValueOnce([[{ phone }], []]).mockResolvedValueOnce([[customer,{ ...customer,id:32 }], []]);
    expect(await getH2AdsCustomerCard(9)).toBeNull();
    expect(head).not.toHaveBeenCalled();
  });
  it("delivers a bounded real photo thumbnail and only name/code, never a URL or phone", async () => {
    const fixture = await sharp({create:{width:300,height:200,channels:3,background:"#4278bd"}}).jpeg().toBuffer();
    setup();head.mockResolvedValue({contentLength:fixture.length});get.mockResolvedValue(fixture);
    const card = await getH2AdsCustomerCard(9);
    expect(card).toMatchObject({name:"Pessoa Teste",code:45});
    if (!card || !("photoBase64" in card) || !card.photoBase64) throw new Error("missing thumbnail");
    const meta = await sharp(Buffer.from(card.photoBase64,"base64")).metadata();
    expect(meta).toMatchObject({width:128,height:128,format:"jpeg"});
    expect(Object.keys(card).sort()).toEqual(["code","hasRegisteredCpf","name","photoBase64","revision"]);
    expect(card.hasRegisteredCpf).toBe(true);
    expect(head).toHaveBeenCalledWith(key);
    setup();expect(await getH2AdsCustomerCard(9,card.revision)).toEqual({unchanged:true});
    expect(get).toHaveBeenCalledTimes(1);
  });
  it("exposes only a boolean from the linked official registration, never CPF digits", async () => {
    setup({...customer, profilePhotoUrl:null, cpf:"00000000000"});
    const first=await getH2AdsCustomerCard(9);
    expect(first).toMatchObject({hasRegisteredCpf:true});
    expect(JSON.stringify(first)).not.toContain("00000000000");
    expect(first).not.toHaveProperty("cpf");
    if(!first||!("revision" in first))throw new Error("missing revision");
    setup({...customer, profilePhotoUrl:null, hasRegisteredCpf:0});
    const second=await getH2AdsCustomerCard(9, first.revision);
    expect(second).toMatchObject({hasRegisteredCpf:false});
    expect(second).not.toHaveProperty("cpf");
    const source=readFileSync("server/h2adsCustomerCard.ts","utf8");
    expect(source).toContain("END AS hasRegisteredCpf");
    expect(source).not.toContain("row.cpf");
  });
  it("shows name and code with initials fallback instead of reading an unsafe key", async () => {
    setup({...customer,profilePhotoUrl:url.replace(phone,"11999990002")});
    expect(await getH2AdsCustomerCard(9)).toMatchObject({name:"Pessoa Teste",code:45,photoBase64:null});
    expect(head).not.toHaveBeenCalled();
  });
  it("allows later retry after storage failure and caps downloads", async () => {
    setup();head.mockResolvedValue({contentLength:6*1024*1024});
    expect(await getH2AdsCustomerCard(9)).toMatchObject({name:"Pessoa Teste",photoBase64:null,revision:null});
    expect(get).not.toHaveBeenCalled();
    setup();head.mockRejectedValue(new Error("storage failure"));
    expect(await getH2AdsCustomerCard(9)).toMatchObject({name:"Pessoa Teste",photoBase64:null,revision:null});
  });
  it("queues a third simultaneous request and still returns every photo", async () => {
    const fixture = await sharp({create:{width:128,height:128,channels:3,background:"#4278bd"}}).jpeg().toBuffer();
    // All queries use a synthetic customer fixture; no real customer data.
    execute.mockResolvedValue([[{...customer,phone}],[]]);
    let unblock!: () => void;
    const gate = new Promise<void>(resolve => { unblock=resolve; });
    head.mockImplementation(async () => { await gate; return {contentLength:fixture.length}; });
    get.mockResolvedValue(fixture);
    const requests = [9,10,11].map(id => getH2AdsCustomerCard(id));
    try {
      await vi.waitFor(() => expect(head).toHaveBeenCalledTimes(2));
      expect(get).not.toHaveBeenCalled();
    } finally {
      unblock();
      await Promise.allSettled(requests);
    }
    const cards = await Promise.all(requests);
    expect(cards.every(c => c && "photoBase64" in c && !!c.photoBase64)).toBe(true);
    expect(head).toHaveBeenCalledTimes(3);
  });
  it("bounds the queue and times out instead of starting excess storage work", async () => {
    execute.mockResolvedValue([[{...customer,phone}],[]]);
    let unblock!: () => void;
    const gate = new Promise<void>(resolve => { unblock=resolve; });
    head.mockImplementation(async () => { await gate; throw new Error("synthetic storage failure"); });
    const active = [getH2AdsCustomerCard(9),getH2AdsCustomerCard(10)];
    const waiting: ReturnType<typeof getH2AdsCustomerCard>[] = [];
    try {
      await vi.waitFor(() => expect(head).toHaveBeenCalledTimes(2));
      for(let i=0;i<6;i++) waiting.push(getH2AdsCustomerCard(20+i));
      await vi.waitFor(() => expect(execute).toHaveBeenCalledTimes(16));
      const excess = await getH2AdsCustomerCard(99);
      expect(excess).toMatchObject({photoBase64:null,revision:null});
      expect(head).toHaveBeenCalledTimes(2);
      const results=await Promise.all(waiting);
      expect(results.every(c => c && "photoBase64" in c && c.photoBase64===null && c.revision===null)).toBe(true);
      expect(head).toHaveBeenCalledTimes(2);
    } finally {
      unblock();
      await Promise.allSettled([...active,...waiting]);
    }
    // A subsequent normal request must not inherit an occupied slot.
    head.mockResolvedValue({contentLength:0});
    expect(await getH2AdsCustomerCard(100)).toMatchObject({photoBase64:null,revision:null});
    expect(head).toHaveBeenCalledTimes(3);
  }, 10000);
  it("does not disclose a previous linked customer's photo after waiting", async () => {
    const fixture = await sharp({create:{width:128,height:128,channels:3,background:"#4278bd"}}).jpeg().toBuffer();
    execute.mockResolvedValue([[{...customer,phone}],[]]);
    let unblock!: () => void;
    const gate = new Promise<void>(resolve => { unblock=resolve; });
    head.mockImplementation(async () => { await gate; return {contentLength:fixture.length}; });
    get.mockResolvedValue(fixture);
    const requests=[9,10,11].map(id => getH2AdsCustomerCard(id));
    try {
      await vi.waitFor(() => {
        expect(head).toHaveBeenCalledTimes(2);
        expect(execute).toHaveBeenCalledTimes(6);
      });
      // The registration link is removed before the queued request completes.
      execute.mockResolvedValue([[],[]]);
    } finally {
      unblock();
      await Promise.allSettled(requests);
    }
    expect(await requests[2]).toBeNull();
    expect(head).toHaveBeenCalledTimes(3);
  });
  it("does not attempt a storage lookup when the registration has no saved photo", async () => {
    setup({...customer,profilePhotoUrl:null});
    expect(await getH2AdsCustomerCard(9)).toMatchObject({name:"Pessoa Teste",code:45,photoBase64:null});
    expect(head).not.toHaveBeenCalled();
  });
  it("does not put customer card requests in the browser or Worker runner", () => {
    for(const path of ["workers/windows/browser-session.mjs","workers/windows/browser-runner.mjs","workers/windows/H2AdsWorker.ps1"]){
      expect(readFileSync(path,"utf8")).not.toContain("/customer-card/");
    }
    const visual=readFileSync("workers/windows/h2ads-phone-window.ps1","utf8");
    // The runner receives the packed visual, not the uncompressed source.
    // Keep the existing 75,000-character limit on the exact delivered script.
    expect(buildH2AdsPhoneVisualPayload(visual).length).toBeLessThanOrEqual(75000);
    const start=visual.indexOf("public sealed class H2CustomerCard:Panel");
    expect(start).toBeGreaterThan(0);
    const card=visual.slice(start,visual.indexOf("'@ -ReferencedAssemblies",start));
    expect(visual).toContain("$frame.Controls.Add($customerCard)");
    expect(visual).toContain("cardY=(77+$CustomerBand)");
    expect(visual).toContain("144f+CustomerBand");
    expect(card).toContain("customer-card/");
    expect(card).toContain("CPF  ***.***.***-**");
    expect(card).not.toMatch(/public string cpf\b|http\.PostAsync|http\.PutAsync|http\.DeleteAsync/);
    expect(card).not.toMatch(/MoveWindow|FitHostedChrome|SetParent|SendMessage|Process\.Start|File\.Write|--proxy-server/);
  });
});
