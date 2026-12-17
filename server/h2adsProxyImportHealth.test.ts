import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { beforeEach,describe,it,expect,vi } from "vitest";
const mocks=vi.hoisted(()=>({getDb:vi.fn(),importH2AdsProxyPool:vi.fn(),validateH2AdsProxyRoute:vi.fn()}));
vi.mock("./db",()=>({getDb:mocks.getDb}));
vi.mock("./h2adsProxyPool",()=>({importH2AdsProxyPool:mocks.importH2AdsProxyPool}));
vi.mock("./h2adsProxyValidation",async importOriginal=>({...await importOriginal<typeof import("./h2adsProxyValidation")>(),validateH2AdsProxyRoute:mocks.validateH2AdsProxyRoute}));
import { importVerifiedH2AdsProxyPool } from "./h2adsProxyImportHealth";
const line=(n:number)=>`proxy.example:1080:synthetic-${n}:fixture`;
const input=(lines:string[])=>({proxies:lines.join("\n"),proxyProtocol:"socks5" as const});
const accepted={ip:"8.8.4.4",countryCode:null,city:null,asn:null,isp:null,latencyMs:5};
function db(existing:string[]=[]){
  const where=vi.fn().mockResolvedValue(existing.map(fingerprint=>({fingerprint})));
  const select=vi.fn(()=>({from:()=>({where})}));
  mocks.getDb.mockResolvedValue({select});
}
describe("health gate for new pool imports",()=>{
  beforeEach(()=>{
    vi.resetAllMocks();
    db();
    mocks.validateH2AdsProxyRoute.mockResolvedValue(accepted);
    mocks.importH2AdsProxyPool.mockImplementation(async({proxies})=>({added:proxies.split("\n").length,duplicates:0,invalid:0}));
  });
  it("inserts only approved lines and returns retry indices without credentials",async()=>{
    mocks.validateH2AdsProxyRoute.mockResolvedValueOnce(accepted)
      .mockRejectedValueOnce({category:"proxy_authentication"})
      .mockRejectedValueOnce({category:"verifier_unavailable"})
      .mockRejectedValueOnce({category:"proxy_timeout"});
    const result=await importVerifiedH2AdsProxyPool(input([line(1),line(2),line(3),line(4)]));
    expect(result).toEqual({added:1,failed:1,inconclusive:2,duplicates:0,invalid:0,total:4,retryIndices:[2,3]});
    expect(mocks.importH2AdsProxyPool).toHaveBeenCalledTimes(1);
    expect(mocks.importH2AdsProxyPool).toHaveBeenCalledWith(input([line(1)]));
    expect(JSON.stringify(result)).not.toContain("fixture");
  });
  it("skips verification of duplicate or malformed entries",async()=>{
    const existing=createHash("sha256").update(["socks5","proxy.example","1080","synthetic-1","fixture"].join("\u001f"),"utf8").digest("hex");
    db([existing]);
    expect(await importVerifiedH2AdsProxyPool(input([line(1),line(2),line(2),"invalid"]))).toMatchObject({added:1,duplicates:2,invalid:1});
    expect(mocks.validateH2AdsProxyRoute).toHaveBeenCalledTimes(1);
    expect(mocks.importH2AdsProxyPool).toHaveBeenCalledWith(input([line(2)]));
  });
  it.each(["proxy_dns","proxy_timeout","verifier_unavailable"])("retains uncertain %s for manual retry",async category=>{
    mocks.validateH2AdsProxyRoute.mockRejectedValue({category});
    expect(await importVerifiedH2AdsProxyPool(input([line(1)]))).toMatchObject({inconclusive:1,retryIndices:[0],added:0,failed:0});
    expect(mocks.importH2AdsProxyPool).not.toHaveBeenCalled();
  });
  it("rejects refused connections and never accepts private IP proof",async()=>{
    mocks.validateH2AdsProxyRoute.mockRejectedValueOnce({category:"proxy_connection_refused"}).mockResolvedValueOnce({...accepted,ip:"127.0.0.1"});
    expect(await importVerifiedH2AdsProxyPool(input([line(1),line(2)]))).toMatchObject({failed:1,inconclusive:1,added:0,retryIndices:[1]});
    expect(mocks.importH2AdsProxyPool).not.toHaveBeenCalled();
  });
  it("limits simultaneous checks and releases the guard",async()=>{
    let running=0,peak=0;
    const releases:Array<()=>void>=[];
    mocks.validateH2AdsProxyRoute.mockImplementation(async()=>{
      running++;peak=Math.max(peak,running);
      await new Promise<void>(resolve=>releases.push(resolve));
      running--;return accepted;
    });
    const pending=importVerifiedH2AdsProxyPool(input([line(1),line(2),line(3),line(4)]));
    await vi.waitFor(()=>expect(releases).toHaveLength(2));
    await expect(importVerifiedH2AdsProxyPool(input([line(5)]))).rejects.toThrow("Outra validação");
    releases[0]();releases[1]();
    await vi.waitFor(()=>expect(releases).toHaveLength(4));
    releases[2]();releases[3]();
    expect((await pending).added).toBe(4);
    expect(peak).toBe(2);
    mocks.validateH2AdsProxyRoute.mockResolvedValue(accepted);
    expect((await importVerifiedH2AdsProxyPool(input([line(5)]))).added).toBe(1);
  });
  it("rejects oversized requests before network or database work",async()=>{
    await expect(importVerifiedH2AdsProxyPool(input([1,2,3,4,5].map(line)))).rejects.toThrow("até 4 linhas");
    expect(mocks.getDb).not.toHaveBeenCalled();
    expect(mocks.validateH2AdsProxyRoute).not.toHaveBeenCalled();
  });
  it("sanitizes importer errors and permits retry",async()=>{
    mocks.importH2AdsProxyPool.mockRejectedValueOnce(new Error("private credential fixture"));
    await expect(importVerifiedH2AdsProxyPool(input([line(1)]))).rejects.toThrow("Não foi possível concluir");
    expect((await importVerifiedH2AdsProxyPool(input([line(1)]))).added).toBe(1);
  });
  it("leaves provisioning and route selection in the existing engine",()=>{
    const router=readFileSync("server/routers/h2ads.ts","utf8");
    expect(router).toContain("await importVerifiedH2AdsProxyPool(input)");
    expect(router).toContain("await provisionH2AdsOrderInstance(id)");
    expect(router).toContain("await rotateH2AdsInstanceProxy(input.instanceId)");
    const ui=readFileSync("client/src/pages/H2Ads.tsx","utf8");
    expect(ui).toContain("TESTAR E ADICIONAR À FILA");
    expect(ui).toContain("H2ADS_PROXY_IMPORT_BATCH_SIZE");
    expect(ui).toContain("retryLines.join");
  });
});
