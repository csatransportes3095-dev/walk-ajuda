import { beforeEach, describe, expect, it, vi } from "vitest";
import sharp from "sharp";
import express from "express";
import { readFileSync } from "node:fs";
import path from "node:path";
import { once } from "node:events";
import { H2_BROWSER_ICON_FILES, H2_DEFAULT_IDENTITY, h2BrowserIconUrl, injectH2BrowserIdentity, isH2BrowserIdentityPath, rewriteH2PublicManifest } from "../shared/h2BrowserIdentity";

const mocks=vi.hoisted(()=>({settings:new Map<string,string>(),files:new Map<string,Buffer>(),failUpload:false}));
vi.mock("./db",()=>({
  getDb:async()=>({}),
  getSetting:async(key:string)=>mocks.settings.get(key)??null,
  upsertSetting:async(key:string,value:string)=>{mocks.settings.set(key,value)},
}));
vi.mock("./storage",()=>({storagePut:async(key:string,buffer:Buffer)=>{
  if(mocks.failUpload&&key.endsWith("/32.png"))throw Error("storage unavailable");
  mocks.files.set(key,buffer);
  return {key,url:"https://example.invalid/"+key};
}}));
vi.mock("./r2Storage",()=>({r2GetObjectBuffer:async(key:string)=>{
  const value=mocks.files.get(key);
  if(!value)throw Error("missing");
  return value;
}}));
import { generateH2BrowserIcons, getH2BrowserIdentity, publishH2BrowserIcon, restoreH2BrowserIcon } from "./h2BrowserIdentity";
import { registerH2BrowserIdentityRoutes } from "./h2BrowserIdentityRoutes";

const originalManifest=JSON.parse(readFileSync("client/public/manifest.json","utf8"));
const source=async(width=512,height=512)=> (await sharp({create:{width,height,channels:4,background:{r:23,g:145,b:180,alpha:0.7}}}).png().toBuffer()).toString("base64");
beforeEach(()=>{mocks.settings.clear();mocks.files.clear();mocks.failUpload=false;});

describe("identidade pública H2 COLOMBIANO",()=>{
  it("preserva o padrão inicial e separa rotas públicas das operacionais",async()=>{
    expect(await getH2BrowserIdentity()).toEqual(H2_DEFAULT_IDENTITY);
    for(const p of ["/","/login","/acompanhar","/cadastro","/agendar/abc","/app-pro"])expect(isH2BrowserIdentityPath(p)).toBe(true);
    for(const p of ["/admin/settings","/h2ads","/h2ads/anything","/adm/placa","/cartoes","/locadora","/emprestimo","/gastos","/api/trpc","/unknown"])expect(isH2BrowserIdentityPath(p)).toBe(false);
    const html=readFileSync("client/index.html","utf8");
    const identity={favicon:"a".repeat(32),pwa:"b".repeat(32)};
    const output=injectH2BrowserIdentity(html,"/",identity);
    expect(output).toContain(h2BrowserIconUrl("favicon",identity.favicon,"16.png"));
    expect(output).toContain(h2BrowserIconUrl("favicon",identity.favicon,"32.png"));
    expect(output).toContain(h2BrowserIconUrl("pwa",identity.pwa,"180.png"));
    expect(output).toContain('href="/manifest.json"');
    expect(injectH2BrowserIdentity(html,"/h2ads",identity)).toEqual(html);
    expect(injectH2BrowserIdentity(html,"/admin/settings",identity)).toEqual(html);
    const og='<meta property="og:image" content="https://h2colombiano.com/h2-brand-512.png?v=1" />';
    expect(injectH2BrowserIdentity(html+og,"/",identity)).toContain(og);
  });
  it.each(["favicon","pwa"] as const)("gera PNGs no tamanho correto para %s",async kind=>{
    const images=await generateH2BrowserIcons(kind,await source());
    expect(Object.keys(images)).toEqual([...H2_BROWSER_ICON_FILES[kind]]);
    for(const [name,png] of Object.entries(images)){
      const size=Number(name.replace("maskable-","").replace(".png",""));
      const meta=await sharp(png).metadata();
      expect(meta.format).toBe("png");expect(meta.width).toBe(size);expect(meta.height).toBe(size);
      if(name.startsWith("maskable-"))expect(meta.hasAlpha).toBe(false);
    }
  });
  it("rejeita conteúdo inválido, SVG, dimensões incorretas e imagens acima do limite",async()=>{
    for(const invalid of ["bad!","",Buffer.from("<svg xmlns='http://www.w3.org/2000/svg' width='512' height='512'></svg>").toString("base64"),await source(256,256),await source(512,256),"a".repeat(7_000_000)]){
      await expect(generateH2BrowserIcons("favicon",invalid)).rejects.toMatchObject({code:"BAD_REQUEST"});
    }
    expect(mocks.files.size).toBe(0);
  });
  it("publica independentemente e restaura somente o tipo escolhido",async()=>{
    const favicon=await publishH2BrowserIcon("favicon",await source());
    expect(favicon.favicon).toMatch(/^[a-f0-9]{32}$/);expect(favicon.pwa).toBe("default");
    const both=await publishH2BrowserIcon("pwa",await source());
    expect(both.favicon).toBe(favicon.favicon);expect(both.pwa).not.toBe("default");
    expect(mocks.files.size).toBe(9);
    expect(await restoreH2BrowserIcon("favicon")).toEqual({favicon:"default",pwa:both.pwa});
    expect(await restoreH2BrowserIcon("pwa")).toEqual(H2_DEFAULT_IDENTITY);
    expect(mocks.files.size).toBe(9); // old installed manifests can still load their version
    expect([...mocks.settings.keys()]).toEqual(["h2_browser_identity_favicon_version","h2_browser_identity_pwa_version"]);
  });
  it("não troca a versão publicada se o armazenamento falhar",async()=>{
    const previous=await publishH2BrowserIcon("favicon",await source());
    mocks.failUpload=true;
    await expect(publishH2BrowserIcon("favicon",await source())).rejects.toThrow("storage unavailable");
    expect(await getH2BrowserIdentity()).toEqual(previous);
  });
  it("mantém a identidade de instalação, atalhos e escudo original do manifesto",()=>{
    expect(rewriteH2PublicManifest(originalManifest,"default")).toEqual(originalManifest);
    const version="c".repeat(32),changed=rewriteH2PublicManifest(originalManifest,version);
    for(const key of ["id","start_url","scope","name","display","theme_color"])expect(changed[key]).toEqual(originalManifest[key]);
    expect(changed.icons).toHaveLength(4);
    expect(changed.icons.every((x:any)=>x.src.startsWith("/h2-browser-identity/pwa/"+version+"/"))).toBe(true);
    expect(changed.icons.filter((x:any)=>x.purpose==="maskable").map((x:any)=>x.src)).toEqual([h2BrowserIconUrl("pwa",version,"maskable-192.png"),h2BrowserIconUrl("pwa",version,"maskable-512.png")]);
    expect(changed.shortcuts.map((x:any)=>x.url)).toEqual(originalManifest.shortcuts.map((x:any)=>x.url));
  });
  it("serve manifesto atual e apenas arquivos PNG permitidos, sem fallback HTML",async()=>{
    const both=await publishH2BrowserIcon("pwa",await source());
    const app=express();
    registerH2BrowserIdentityRoutes(app,path.resolve("client/public"));
    app.use((_req,res)=>{res.status(200).type("text/html").send("<html>fallback</html>")});
    const server=app.listen(0,"127.0.0.1");await once(server,"listening");
    const address=server.address();if(!address||typeof address==="string")throw Error("missing address");
    const base="http://127.0.0.1:"+address.port;
    try{
      const response=await fetch(base+"/manifest.json");
      expect(response.headers.get("cache-control")).toContain("no-store");
      expect((await response.json()).icons[0].src).toBe(h2BrowserIconUrl("pwa",both.pwa,"192.png"));
      const png=await fetch(base+h2BrowserIconUrl("pwa",both.pwa,"192.png"));
      expect(png.headers.get("content-type")).toContain("image/png");
      expect(png.headers.get("cache-control")).toContain("immutable");
      expect((await sharp(Buffer.from(await png.arrayBuffer())).metadata()).width).toBe(192);
      for(const url of ["/h2-browser-identity/pwa/default/192.png","/h2-browser-identity/pwa/"+both.pwa+"/secret.txt","/h2-browser-identity/invalid/"+both.pwa+"/192.png","/h2-browser-identity/bad"]){
        const missing=await fetch(base+url);expect(missing.status).toBe(404);expect(missing.headers.get("cache-control")).toContain("no-store");
      }
      await restoreH2BrowserIcon("pwa");
      expect(await (await fetch(base+"/manifest.json")).json()).toEqual(originalManifest);
      expect((await fetch(base+h2BrowserIconUrl("pwa",both.pwa,"192.png"))).status).toBe(200);
    }finally{await new Promise<void>((resolve,reject)=>server.close(error=>error?reject(error):resolve()))}
  });
});
