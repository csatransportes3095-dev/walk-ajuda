import assert from "node:assert/strict";
import {createServer} from "node:http";
import {readFile,mkdir,writeFile} from "node:fs/promises";
import {createRequire} from "node:module";
import path from "node:path";
const {chromium,webkit}=createRequire(import.meta.url)(process.env.VIP_BROWSER);
const dist=path.resolve("tmp/vip-protection-dist"),shots=path.resolve("artifacts/vip-protection");
await mkdir(shots,{recursive:true});
const mime={".html":"text/html; charset=utf-8",".js":"text/javascript",".css":"text/css",".woff2":"font/woff2"};
const server=createServer(async(req,res)=>{
 try{const name=new URL(req.url,"http://localhost").pathname;const p=path.resolve(dist,"."+(name==="/"?"/index.html":name));if(!p.startsWith(dist+path.sep))return res.writeHead(403).end();const body=await readFile(p);res.writeHead(200,{"content-type":mime[path.extname(p)]||"application/octet-stream"}).end(body);}
 catch{res.writeHead(404).end();}
});
await new Promise(r=>server.listen(0,"127.0.0.1",r));
const origin="http://127.0.0.1:"+server.address().port,results=[];
try{
 for(const [engine,type] of [["chromium",chromium],["webkit",webkit]]){
  const browser=await type.launch({headless:true});
  try{for(const width of [320,390,768,1280]){
   const page=await browser.newPage({viewport:{width,height:960}}),errors=[];
   page.on("pageerror",e=>errors.push(e.message));
   await page.route("**/*",r=>r.request().url().startsWith(origin+"/")?r.continue():r.abort());
   await page.goto(origin);
   const banner=page.getByTestId("public-banner"),mark=banner.getByTestId("vip-protection-mark");
   await mark.waitFor();
   assert.equal(await mark.getByTestId("vip-mark-title").textContent(),"VIP");
   assert.equal(await mark.getByTestId("vip-mark-duration").textContent(),"30 DIAS");
   const geometry=await mark.evaluate(el=>{
    const box=el.getBoundingClientRect(),a=el.querySelector('[data-testid="vip-mark-title"]').getBoundingClientRect(),b=el.querySelector('[data-testid="vip-mark-duration"]').getBoundingClientRect();
    return {inside:a.left>=box.left&&a.right<=box.right&&b.left>=box.left&&b.right<=box.right&&b.bottom<=box.bottom&&a.bottom<=b.top,center:Math.abs((a.left+a.right-b.left-b.right)/2),overflow:document.documentElement.scrollWidth>document.documentElement.clientWidth+1,images:el.querySelectorAll("img").length};
   });
   assert.ok(geometry.inside&&geometry.center<=2&&!geometry.overflow&&!geometry.images,JSON.stringify(geometry));
   await banner.screenshot({path:path.join(shots,engine+"-"+width+"-banner.png")});
   const editor=page.getByTestId("vip-protection-editor");
   await editor.getByLabel("Título principal",{exact:true}).fill("Proteção personalizada");
   await editor.getByLabel("Texto do botão",{exact:true}).fill("CONHECER COBERTURA");
   await editor.getByTestId("vip-protection-save").click();
   await banner.getByText("Proteção personalizada",{exact:true}).waitFor();
   await banner.getByText("CONHECER COBERTURA",{exact:true}).waitFor();
   await editor.getByLabel("Produto ou categoria da campanha").selectOption("101:201");
   await editor.getByRole("button",{name:"Adicionar campanha"}).click();
   await editor.getByLabel("Título principal",{exact:true}).fill("Campanha específica");
   await editor.getByLabel("Ativar esta divulgação").check();
   await editor.getByLabel("Local de exibição").selectOption("both");
   await editor.getByLabel("Usar esta campanha como destaque da entrada (quando elegível)").check();
   await editor.getByTestId("vip-protection-save").click();
   await banner.getByText("Campanha específica",{exact:true}).waitFor();
   await page.getByTestId("public-product").getByText("Campanha específica",{exact:true}).waitFor();
   assert.ok((await banner.getByRole("link",{name:"CONHECER COBERTURA"}).getAttribute("href")).includes("vipCampaign=101%3A201"));
   await editor.getByLabel("Público").selectOption("nonactive");
   await editor.getByLabel("Simular cliente").selectOption("active");
   await editor.getByText("Destaque oculto para este cenário.",{exact:false}).waitFor();
   await editor.getByLabel("Simular cliente").selectOption("none");
   await editor.getByLabel("Público").selectOption("all");
   await editor.getByLabel("Simular local").selectOption("entry");
   const preview=editor.getByTestId("vip-protection-preview");
   await preview.getByText("Campanha específica",{exact:true}).waitFor();
   const assertPreviewLayout=async()=>{
    const report=await preview.evaluate(el=>{
     const surface=el.querySelector(".h2-vip-protection-surface"),grid=el.querySelector('[data-testid="vip-protection-layout"]'),title=el.querySelector("h2");
     const surfaceWidth=surface.clientWidth-parseFloat(getComputedStyle(surface).paddingLeft)-parseFloat(getComputedStyle(surface).paddingRight);
     const columns=getComputedStyle(grid).gridTemplateColumns.split(" ").filter(Boolean).length;
     return {surfaceWidth,columns,titleWidth:title.getBoundingClientRect().width,titleHeight:title.getBoundingClientRect().height,overflow:surface.scrollWidth>surface.clientWidth+1||document.documentElement.scrollWidth>document.documentElement.clientWidth+1};
    });
    assert.equal(report.columns,report.surfaceWidth>=700?3:1,JSON.stringify(report));
    assert.ok(report.titleWidth>=100&&report.titleHeight>0&&!report.overflow,JSON.stringify(report));
    return report;
   };
   const mobilePreview=await assertPreviewLayout();
   assert.equal(mobilePreview.columns,1,"Mobile preview must remain stacked at desktop viewport widths");
   await preview.screenshot({path:path.join(shots,engine+"-"+width+"-preview.png")});
   await editor.getByRole("button",{name:"Computador",exact:true}).click();
   await preview.getByText("Campanha específica",{exact:true}).waitFor();
   const desktopPreview=await assertPreviewLayout();
   await preview.screenshot({path:path.join(shots,engine+"-"+width+"-desktop-preview.png")});
   assert.deepEqual(errors,[]);
   results.push({engine,width,passed:true,geometry,mobilePreview,desktopPreview});
   await page.close();
  }}finally{await browser.close();}
 }
 await writeFile(path.join(shots,"results.json"),JSON.stringify(results,null,2));
 console.log(results.length+"/8 VIP protection browser scenarios passed");
}finally{server.close();}
