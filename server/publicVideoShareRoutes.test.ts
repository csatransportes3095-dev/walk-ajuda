import express from "express";
import type { Server } from "node:http";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { registerPublicVideoRoutes, type PublicVideoMedia } from "./publicVideoShareRoutes";
import type { VideoShareCover } from "./videoSharePreview";

const cover: VideoShareCover = {version:"0123456789abcdef0123456789abcdef",mimeType:"image/png",width:1080,height:1080};
const fixture: PublicVideoMedia = {id:1,name:"Teste <script>.mp4",videoSlug:"teste",mimeType:"video/mp4",url:"https://storage.invalid/video.mp4"};
const image = Buffer.from("89504e470d0a1a0a","hex");
const fetchVideo = vi.fn(async (_url: RequestInfo | URL, init?: RequestInit) => {
  const range = new Headers(init?.headers).get("range");
  if(range==="bytes=99-100")return new Response(null,{status:416,headers:{"content-range":"bytes */4"}});
  return new Response(range ? "ab" : "abcd",{status:range?206:200,headers:{"content-type":"video/mp4","content-length":range?"2":"4",...(range?{"content-range":"bytes 0-1/4"}:{})}});
});
let server: Server;
let origin: string;
beforeAll(async()=>{
  const app=express();
  registerPublicVideoRoutes(app,{
    getMedia:async slug=>slug==="teste"?fixture:slug==="padrao"?{...fixture,id:2,videoSlug:slug}:slug==="foto"?{...fixture,id:3,videoSlug:slug,mimeType:"image/png"}:slug==="offline"?undefined:null,
    getCover:async id=>id===1?cover:null,
    loadCover:async()=>image,
    getPreview:async canonicalUrl=>({canonicalUrl,imageUrl:"https://h2colombiano.com/h2-brand-512.png?v=1",profile:{id:"video",label:"Vídeos",description:"Vídeos",title:"H2",summary:"Assista & confira",imageUrl:"/h2-brand-512.png",imageType:"image/png",imageVersion:"1",imageWidth:512,imageHeight:512}}),
    fetchVideo,
  });
  await new Promise<void>(resolve=>{server=app.listen(0,"127.0.0.1",resolve);});
  const address=server.address();
  if(!address||typeof address==="string")throw new Error("Invalid test address");
  origin="http://127.0.0.1:"+address.port;
});
afterAll(async()=>{if(server){server.closeAllConnections();await new Promise<void>(resolve=>server.close(()=>resolve()));}});

describe("video sharing HTTP",()=>{
  it("serves HTML and a versioned individual image to crawler without fetching video bytes",async()=>{
    fetchVideo.mockClear();
    const res=await fetch(origin+"/video/teste",{headers:{"user-agent":"WhatsApp/2.0"}});
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toContain("text/html");
    expect(res.headers.get("cache-control")).toBe("no-store");
    const html=await res.text();
    expect(html).toContain('property="og:image" content="https://h2colombiano.com/video/teste/capa?v='+cover.version+'"');
    expect(html).toContain('property="og:image:width" content="1080"');
    expect(html).toContain("Teste &lt;script&gt;");
    expect(html).not.toContain("<script>");
    expect(html).toContain("Assista &amp; confira");
    expect(html).toContain('src="https://h2colombiano.com/video/teste/arquivo"');
    expect(fetchVideo).not.toHaveBeenCalled();
  });
  it("uses default independently for another video",async()=>{
    const res=await fetch(origin+"/video/padrao");
    expect(await res.text()).toContain('property="og:image" content="https://h2colombiano.com/h2-brand-512.png?v=1"');
  });
  it("serves cover bytes, MIME and length, including HEAD",async()=>{
    const res=await fetch(origin+"/video/teste/capa?v="+cover.version);
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toBe("image/png");
    expect(res.headers.get("content-length")).toBe(String(image.length));
    expect(Buffer.from(await res.arrayBuffer())).toEqual(image);
    const head=await fetch(origin+"/video/teste/capa",{method:"HEAD"});
    expect(head.status).toBe(200);
    expect(await head.text()).toBe("");
  });
  it("rejects missing cover, non-video and missing records",async()=>{
    for(const path of ["/video/padrao/capa","/video/foto/capa","/video/ausente/capa","/video/ausente"])expect((await fetch(origin+path)).status).toBe(404);
    expect((await fetch(origin+"/video/offline")).status).toBe(503);
  });
  it("preserves byte ranges at legacy and explicit file URLs",async()=>{
    for(const path of ["/video/teste","/video/teste/arquivo"]){
      const res=await fetch(origin+path,{headers:{range:"bytes=0-1"}});
      expect(res.status).toBe(206);
      expect(res.headers.get("content-range")).toBe("bytes 0-1/4");
      expect(await res.text()).toBe("ab");
    }
  });
  it("preserves full video and explicit media accept requests",async()=>{
    for(const path of ["/video/teste","/video/teste/arquivo"]){
      const res=await fetch(origin+path,{headers:{accept:"video/mp4"}});
      expect(res.status).toBe(200);
      expect(res.headers.get("content-type")).toBe("video/mp4");
      expect(await res.text()).toBe("abcd");
    }
  });
  it("preserves invalid range status",async()=>{
    const res=await fetch(origin+"/video/teste/arquivo",{headers:{range:"bytes=99-100"}});
    expect(res.status).toBe(416);
    expect(res.headers.get("content-range")).toBe("bytes */4");
  });
});
