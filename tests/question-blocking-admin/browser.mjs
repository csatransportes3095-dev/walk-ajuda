import assert from "node:assert/strict";
import {createServer} from "node:http";
import {readFile,mkdir,writeFile} from "node:fs/promises";
import {createRequire} from "node:module";
import path from "node:path";
const {chromium,webkit}=createRequire(import.meta.url)(process.env.BLOCKING_BROWSER);
const dist=path.resolve("tmp/question-blocking-admin-dist"),shots=path.resolve("artifacts/question-blocking-admin");
await mkdir(shots,{recursive:true});
const mime={".html":"text/html; charset=utf-8",".js":"text/javascript",".css":"text/css",".woff2":"font/woff2",".svg":"image/svg+xml"};
const server=createServer(async(req,res)=>{
 try{
  const pathname=new URL(req.url,"http://127.0.0.1").pathname;
  const file=path.resolve(dist,"."+((pathname==="/"||pathname==="/admin/products")?"/index.html":decodeURIComponent(pathname)));
  if(!file.startsWith(dist+path.sep))return res.writeHead(403).end();
  const body=await readFile(file);res.writeHead(200,{"content-type":mime[path.extname(file)]||"application/octet-stream"}).end(body);
 }catch(error){if(res.headersSent){res.destroy();return;}res.writeHead(error?.code==="ENOENT"||error?.code==="EISDIR"?404:500).end();}
});
await new Promise(r=>server.listen(0,"127.0.0.1",r));
const origin="http://127.0.0.1:"+server.address().port,key="question_blocking_manifest_rules_v1";
const q=(id,question,fieldType,options,optionId)=>({id,question,fieldType,options,optionId});
const products=[{id:10,name:"Serviços gerais",options:[
 {id:20,label:"Cadastro",questions:[q(1,"Você aceita a condição?", "select","SIM, NÃO",20),q(2,"Observação adicional","text",null,20)]},
 {id:21,label:"Renovação",questions:[q(3,"Você aceita a condição?","select","SIM, NÃO",21)]}
]},{id:11,name:"Outro produto",options:[{id:22,label:"Agendamento",questions:[q(4,"Confirmação de horário","select","SIM, NÃO",22)]}]}];
const make=(id,enabled=true)=>({id:id+":NÃO",questionId:id,answer:"NÃO",title:"Antes de continuar",message:"Confira a condição",buttonLabel:"Voltar",enabled,custom:{keep:id}});
const initial=[make(1),{...make(3,false),id:"3:NAO",answer:"NAO"},make(2),make(90),make(99)];
const results=[];
try{
 for(const [engine,type] of [["chromium",chromium],["webkit",webkit]]){
  const browser=await type.launch({headless:true});
  try{for(const width of [320,390,768,1280]){
   const name=engine+"-"+width,ctx=await browser.newContext({viewport:{width,height:900},locale:"pt-BR"}),page=await ctx.newPage();
   let rows=structuredClone(initial);const writes=[],reads=[],errors=[],unexpected=[];
   page.on("pageerror",error=>errors.push(error.message));
   await ctx.route("**/*",async route=>{
    const req=route.request(),url=new URL(req.url());if(url.origin!==origin)return route.abort();
    if(!url.pathname.startsWith("/mock-trpc/"))return route.continue();
    const proc=url.pathname.split("/").pop(),reply=data=>route.fulfill({contentType:"application/json",body:JSON.stringify({result:{data:{json:data}}})});
    if(proc==="products.list"&&req.method()==="GET")return reply(products);
    if(proc==="settings.getAll"&&req.method()==="GET")return reply({[key]:JSON.stringify(rows)});
    if(proc==="productQuestions.list"&&req.method()==="GET"){
      const input=JSON.parse(url.searchParams.get("input")||"{}").json;reads.push(input.productId);
      const product=products.find(p=>p.id===input.productId);
      const list=product?.options.flatMap(o=>o.questions)||[];
      return reply(input.productId===10?[...list,q(90,"Pergunta do cadastro antigo","select","SIM, NÃO",null)]:list);
    }
    if(proc==="settings.update"&&req.method()==="POST"){
      const input=req.postDataJSON().json;
      assert.deepEqual(Object.keys(input.settings),[key]);rows=JSON.parse(input.settings[key]);writes.push(structuredClone(rows));return reply({success:true});
    }
    unexpected.push(proc);return route.fulfill({status:404,body:"Unexpected procedure"});
   });
   try{
    await page.goto(origin+"/admin/products");
    await page.getByRole("button",{name:/Regras de bloqueio/}).click();
    const modal=page.getByTestId("blocking-manager"),cards=modal.getByTestId("blocking-rule");
    await modal.waitFor();await modal.getByText("5 de 5 regras encontradas",{exact:true}).waitFor();
    assert.equal(await cards.count(),5);
    await modal.getByText("Serviços gerais / Cadastro",{exact:true}).waitFor();
    await modal.getByText("Serviços gerais / Renovação",{exact:true}).waitFor();
    assert.equal(await modal.getByText("Pergunta não localizada",{exact:true}).count(),2);
    await page.screenshot({path:path.join(shots,name+"-rules.png"),animations:"disabled"});
    const ruleSearch=modal.getByRole("textbox",{name:"Buscar pergunta, resposta, mensagem ou código",exact:true});
    await ruleSearch.fill("aceita condicao");
    await modal.getByText("2 de 5 regras encontradas",{exact:true}).waitFor();
    await modal.getByRole("combobox",{name:"Filtrar produto"}).selectOption("10");
    await modal.getByRole("combobox",{name:"Filtrar serviço"}).selectOption("21");
    await modal.getByText("1 de 5 regras encontradas",{exact:true}).waitFor();
    assert.equal(await cards.count(),1);
    await modal.getByRole("combobox",{name:"Filtrar situação das regras"}).selectOption("active");
    await modal.getByText("0 de 5 regras encontradas",{exact:true}).waitFor();
    await modal.getByRole("button",{name:"Limpar filtros"}).click();
    await modal.getByRole("combobox",{name:"Filtrar situação das regras"}).selectOption("missing");
    await modal.getByText("2 de 5 regras encontradas",{exact:true}).waitFor();
    await modal.getByRole("button",{name:"Localizar referências antigas"}).click();
    await modal.getByText(/Consulta concluída: 1 pergunta/).waitFor();
    await modal.getByText("1 de 5 regras encontradas",{exact:true}).waitFor();
    assert.equal(await cards.count(),1);
    await modal.getByRole("combobox",{name:"Filtrar situação das regras"}).selectOption("all");
    await modal.getByText("Pergunta do cadastro antigo",{exact:true}).waitFor();
    assert.equal(writes.length,0);assert.deepEqual([...reads].sort((a,b)=>a-b),[10,11]);
    // An existing inactive rule is edited in place, retaining its identity and status.
    const inactive=cards.filter({has:page.getByText("Inativa",{exact:true})});
    await inactive.getByRole("button",{name:"Editar mensagem"}).click();
    await modal.getByRole("heading",{name:"Editar mensagem da regra",exact:true}).waitFor();
    const edit=modal.getByTestId("blocking-selected");
    await edit.waitFor();
    const editAnswer=edit.getByRole("combobox",{name:"Resposta que bloqueia",exact:true});
    assert.equal(await editAnswer.inputValue(),"NÃO");
    assert.equal(await editAnswer.isDisabled(),true);
    const editMessage=edit.getByRole("textbox",{name:"Explicação para o cliente",exact:true});
    await editMessage.waitFor();
    assert.equal(await editMessage.inputValue(),"Confira a condição");
    assert.equal(await edit.getByRole("textbox",{name:"Título da mensagem de bloqueio",exact:true}).inputValue(),"Antes de continuar");
    assert.equal(await edit.getByRole("textbox",{name:"Texto do botão de retorno",exact:true}).inputValue(),"Voltar");
    await editMessage.fill("Mensagem revisada");
    await edit.getByRole("button",{name:"Salvar alterações",exact:true}).click();
    await cards.getByText("Mensagem revisada",{exact:true}).waitFor();
    assert.equal(writes.length,1);assert.equal(rows.find(r=>r.questionId===3).enabled,false);
    assert.deepEqual(rows.find(r=>r.questionId===3).custom,{keep:3});
    assert.equal(rows.find(r=>r.questionId===3).message,"Mensagem revisada");
    assert.equal(rows.find(r=>r.questionId===3).id,"3:NAO");assert.equal(rows.find(r=>r.questionId===3).answer,"NAO");
    assert.deepEqual(rows.map(r=>r.id),initial.map(r=>r.id));
    assert.deepEqual(rows.find(r=>r.questionId===99),initial.find(r=>r.questionId===99));
    // New rule: filter to a different product, select one question, then answer.
    await modal.getByRole("button",{name:"+ Nova regra",exact:true}).click();
    await modal.getByRole("textbox",{name:"Buscar pergunta ou código",exact:true}).fill("horario");
    await modal.getByRole("combobox",{name:"Filtrar produto"}).selectOption("11");
    await modal.getByRole("combobox",{name:"Filtrar serviço"}).selectOption("22");
    await modal.getByText("1 perguntas disponíveis",{exact:true}).waitFor();
    await modal.getByRole("button",{name:/Confirmação de horário/}).click();
    const selected=modal.getByTestId("blocking-selected");
    await selected.waitFor();await modal.getByRole("textbox",{name:"Buscar pergunta ou código",exact:true}).waitFor({state:"hidden"});
    await selected.getByRole("combobox",{name:"Resposta que bloqueia"}).selectOption("NÃO");
    const createMessage=selected.getByRole("textbox",{name:"Explicação para o cliente",exact:true});
    await createMessage.waitFor();assert.equal(await createMessage.inputValue(),"");
    await createMessage.fill("Escolha um horário válido");
    await page.screenshot({path:path.join(shots,name+"-create.png"),animations:"disabled"});
    await selected.getByRole("button",{name:"Salvar regra de bloqueio"}).click();
    await cards.getByText("Escolha um horário válido",{exact:true}).waitFor();
    assert.equal(writes.length,2);assert.equal(rows.length,6);assert.equal(rows.find(r=>r.questionId===4).answer,"NÃO");
    const added=cards.filter({has:page.getByText("Confirmação de horário",{exact:true})});
    await added.getByRole("button",{name:"Desativar",exact:true}).click();await added.getByText("Inativa",{exact:true}).waitFor();
    assert.equal(writes.length,3);assert.equal(rows.find(r=>r.questionId===4).enabled,false);
    page.once("dialog",d=>d.accept());await added.getByRole("button",{name:"Excluir",exact:true}).click();
    await modal.getByText("5 de 5 regras encontradas",{exact:true}).waitFor();assert.equal(writes.length,4);
    assert.deepEqual(rows.find(r=>r.questionId===99),initial.find(r=>r.questionId===99));
    const bounds=await modal.evaluate(el=>({width:el.clientWidth,scroll:el.scrollWidth,right:el.getBoundingClientRect().right,viewport:innerWidth}));
    assert.ok(bounds.scroll<=bounds.width+1&&bounds.right<=bounds.viewport+1,JSON.stringify(bounds));
    assert.deepEqual(errors,[]);assert.deepEqual(unexpected,[]);
    results.push({name,status:"passed"});console.log("PASS "+name);
   }catch(error){results.push({name,status:"failed",error:String(error)});console.error("FAIL "+name+" "+error.stack);await page.screenshot({path:path.join(shots,name+"-failure.png")}).catch(()=>{});}
   finally{await ctx.close();}
  }}finally{await browser.close();}
 }
}finally{await new Promise(r=>server.close(r));}
await writeFile(path.join(shots,"report.json"),JSON.stringify(results,null,2));console.log(results.filter(r=>r.status==="passed").length+"/"+results.length+" browser scenarios passed");if(results.some(r=>r.status==="failed"))process.exitCode=1;
