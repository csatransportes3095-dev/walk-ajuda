import { beforeEach, describe, expect, it, vi } from "vitest";
import sharp from "sharp";
import { readFileSync } from "node:fs";

const { execute, head, get } = vi.hoisted(() => ({ execute: vi.fn(), head: vi.fn(), get: vi.fn() }));
vi.mock("./db", () => ({ getDb: async () => ({ execute }) }));
vi.mock("./r2Storage", () => ({ r2HeadObject: head, r2GetObjectBuffer: get }));
import { customerCardPhotoKey, getH2AdsCustomerCard } from "./h2adsCustomerCard";
const phone = "11999990001";
const key = "profile-photos/" + phone + "-1796947200000.jpg";
const url = "https://midia.h2colombiano.com/" + key;
const customer = { id: 31, name: "Pessoa Teste", customerNumber: 45, profilePhotoUrl: url };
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
    expect(Object.keys(card).sort()).toEqual(["code","name","photoBase64","revision"]);
    expect(head).toHaveBeenCalledWith(key);
    setup();expect(await getH2AdsCustomerCard(9,card.revision)).toEqual({unchanged:true});
    expect(get).toHaveBeenCalledTimes(1);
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
  it("does not put customer card requests in the browser or Worker runner", () => {
    for(const path of ["workers/windows/browser-session.mjs","workers/windows/browser-runner.mjs","workers/windows/H2AdsWorker.ps1"]){
      expect(readFileSync(path,"utf8")).not.toContain("/customer-card/");
    }
    const visual=readFileSync("workers/windows/h2ads-phone-window.ps1","utf8");
    expect(visual.length).toBeLessThanOrEqual(75000);
    const start=visual.indexOf("public sealed class H2CustomerCard:Panel");
    expect(start).toBeGreaterThan(0);
    const card=visual.slice(start,visual.indexOf("'@ -ReferencedAssemblies",start));
    expect(visual).toContain("$frame.Controls.Add($customerCard)");
    expect(visual).toContain("cardY=(77+$CustomerBand)");
    expect(visual).toContain("144f+CustomerBand");
    expect(card).toContain("customer-card/");
    expect(card).not.toMatch(/MoveWindow|FitHostedChrome|SetParent|SendMessage|Process\.Start|File\.Write|--proxy-server/);
  });
});
