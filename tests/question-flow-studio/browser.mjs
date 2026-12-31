import assert from "node:assert/strict";
import {createServer} from "node:http";
import {readFile,mkdir,writeFile} from "node:fs/promises";
import {createRequire} from "node:module";
import path from "node:path";
const {chromium,webkit}=createRequire(import.meta.url)(process.env.STUDIO_BROWSER);
const dist=path.resolve("tmp/question-flow-studio-dist"),shots=path.resolve("artifacts/question-flow-studio");
await mkdir(shots,{recursive:true});
const mime={".html":"text/html; charset=utf-8",".js":"text/javascript",".css":"text/css",".woff2":"font/woff2",".svg":"image/svg+xml"};
// Read files before sending HTTP headers. Missing optional assets must
// receive a normal 404 instead of crashing the isolated test server.
const server=createServer(async(req,res)=>{
  try {
    const pathname=new URL(req.url,"http://127.0.0.1").pathname;
    const file=path.resolve(dist,"."+(pathname==="/"?"/index.html":decodeURIComponent(pathname)));
    if(!file.startsWith(dist+path.sep))return res.writeHead(403).end();
    const body=await readFile(file);
    res.writeHead(200,{"content-type":mime[path.extname(file)]||"application/octet-stream"}).end(body);
  } catch(error) {
    if(res.headersSent){res.destroy();return;}
    if(error?.code==="ENOENT"||error?.code==="EISDIR")return res.writeHead(404).end();
    console.error("Fixture server error:",error?.code||error?.message);
    res.writeHead(500).end();
  }
});
await new Promise(r=>server.listen(0,"127.0.0.1",r));
const origin="http://127.0.0.1:"+server.address().port;
const results=[];
const initialOptions=JSON.stringify([{label:"SIM",color:"#22c55e",blocking:false,custom:{keep:1}},{label:"NÃO",color:"#ef4444",blocking:false}]);
const q=(id,question,sortOrder,fieldType,options,parentQuestionId=null,triggerOption=null)=>({id,productId:10,optionId:20,question,sortOrder,fieldType,options,parentQuestionId,triggerOption,isRequired:1,helpText:null,audioMinDurationSeconds:1,audioMaxDurationSeconds:120,allowAudioRerecord:1,allowAudioFileUpload:1,questionPresentation:"text",questionAudioUrl:null,questionAudioStorageKey:null,showQuestionTextWithAudio:0});
for(const [engine,type] of [["chromium",chromium],["webkit",webkit]]){
 const browser=await type.launch({headless:true});
 try{for(const width of [320,390,768,1280]){
  const name=engine+"-"+width,ctx=await browser.newContext({viewport:{width,height:900},locale:"pt-BR"}),page=await ctx.newPage();
  const rows=[q(1,"Pergunta inicial",0,"select",initialOptions),q(2,"Detalhes adicionais",1,"select","A, B",1,"SIM"),q(3,"Destino compartilhado",2,"text",null),q(4,"Pergunta final",3,"select",JSON.stringify([{label:"OK"},{label:"BLOQUEAR",blocking:true}]))];
  const writes=[],errors=[],unexpected=[];let conflictOnRead=false;let managed=false;
  page.on("pageerror",error=>errors.push(error.message));
  await ctx.route("**/*",async route=>{
   const req=route.request(),url=new URL(req.url());
   if(url.origin!==origin)return route.abort();
   if(!url.pathname.startsWith("/mock-trpc/"))return route.continue();
   const proc=url.pathname.split("/").pop(),reply=data=>route.fulfill({contentType:"application/json",body:JSON.stringify({result:{data:{json:data}}})});
   if(proc==="settings.getAll"&&req.method()==="GET")return reply({});
   if(proc==="productQuestions.listByOption"&&req.method()==="GET"){
    const input=JSON.parse(url.searchParams.get("input")||"{}").json;if(managed&&input.optionId===21)return reply([{...q(99,"Pergunta importada",0,"text",null),optionId:21}]);assert.equal(input.optionId,20);
    if(conflictOnRead){conflictOnRead=false;rows[3].question="Pergunta alterada por outro ADM";}
    return reply(rows);
   }
   if(proc==="productQuestions.update"&&req.method()==="POST"){
    const input=req.postDataJSON().json;writes.push({proc,input});if(!managed)assert.deepEqual(Object.keys(input).sort(),["id","options"]);
    const row=rows.find(q=>q.id===input.id);assert.ok(row);if(managed)Object.assign(row,input);else row.options=input.options;return reply({success:true});
   }
   if(proc==="productQuestions.create"&&req.method()==="POST"){
    const input=req.postDataJSON().json;writes.push({proc,input});assert.equal(input.productId,10);assert.equal(input.optionId,20);
    const created={...q(Math.max(0,...rows.map(x=>x.id))+1,input.question,input.sortOrder,input.fieldType,input.options??null,input.parentQuestionId,input.triggerOption),isRequired:input.isRequired?1:0};
    rows.push(created);return reply({success:true,question:created});
   }
   if(managed&&proc==="productQuestions.reorder"&&req.method()==="POST"){
    const input=req.postDataJSON().json;writes.push({proc,input});for(const item of input.items){const row=rows.find(q=>q.id===item.id);assert.ok(row);row.sortOrder=item.sortOrder;}rows.sort((a,b)=>a.sortOrder-b.sortOrder);return reply({success:true});
   }
   if(managed&&proc==="productQuestions.delete"&&req.method()==="POST"){
    const input=req.postDataJSON().json;writes.push({proc,input});const i=rows.findIndex(q=>q.id===input.id);assert.ok(i>=0);rows.splice(i,1);return reply({success:true});
   }
   if(managed&&proc==="productQuestions.copyFromOption"&&req.method()==="POST"){
    const input=req.postDataJSON().json;writes.push({proc,input});
    assert.deepEqual({fromOptionId:input.fromOptionId,toOptionId:input.toOptionId,toProductId:input.toProductId},{fromOptionId:21,toOptionId:20,toProductId:10});
    assert.equal(input.confirmReplaceRules,true);assert.equal(input.expectedBlockingManifest,"");
    assert.ok(input.expectedSourceSignature.includes("Pergunta importada"));
    assert.ok(input.expectedDestinationSignature.includes("Pergunta inicial"));
    rows.splice(0,rows.length,q(199,"Pergunta importada",0,"text",null));return reply({success:true,count:1,copiedRules:0,audioFailures:[]});
   }
   unexpected.push(proc);return route.fulfill({status:404,body:"Unexpected procedure"});
  });
  try{
   await page.goto(origin);
   const studio=page.getByTestId("question-studio"),rules=page.getByTestId("question-studio-rules"),preview=page.getByTestId("question-studio-preview"),list=page.getByTestId("question-studio-list");
   const mobile=width<1024,pane=async(label)=>{if(mobile)await studio.getByRole("navigation",{name:"Áreas do construtor"}).getByRole("button",{name:label,exact:true}).click();};
   await studio.waitFor({state:"visible"});
   // Navigation is read-only; search reveals the full ancestor path temporarily.
   await pane("Perguntas");
   const toggle=list.getByTestId("studio-toggle-1"),child=list.getByTestId("studio-question-2");
   await toggle.waitFor({state:"visible"});
   assert.equal(await toggle.getAttribute("aria-expanded"),"true");
   await toggle.click();await child.waitFor({state:"hidden"});
   assert.equal(await toggle.getAttribute("aria-expanded"),"false");
   await list.getByRole("textbox",{name:"Buscar pergunta"}).fill("detalhes");
   await child.waitFor({state:"visible"});
   await list.getByTestId("studio-question-1").waitFor({state:"visible"});
   await list.getByTestId("studio-question-3").waitFor({state:"hidden"});
   assert.equal(await toggle.getAttribute("aria-expanded"),"true");
   await list.getByRole("textbox",{name:"Buscar pergunta"}).fill("");
   await child.waitFor({state:"hidden"});
   await list.getByRole("button",{name:"Expandir todos",exact:true}).click();
   await child.waitFor({state:"visible"});
   await list.getByRole("button",{name:"Recolher todos",exact:true}).click();
   await child.waitFor({state:"hidden"});
   await toggle.click();await child.waitFor({state:"visible"});
   assert.equal(writes.length,0);
   await studio.screenshot({path:path.join(shots,name+"-tree.png"),animations:"disabled"});
   await pane("Fluxos");
   const yes=rules.getByLabel("Ação quando responder SIM",{exact:true}),no=rules.getByLabel("Ação quando responder NÃO",{exact:true});
   await yes.selectOption("jump");await rules.getByLabel("Destino quando responder SIM").selectOption("3");
   await no.selectOption("jump");await rules.getByLabel("Destino quando responder NÃO").selectOption("3");
   assert.equal(writes.length,0);
   const bounds=await studio.evaluate(el=>({width:el.clientWidth,scroll:el.scrollWidth,rect:el.getBoundingClientRect().right,viewport:innerWidth}));
   assert.ok(bounds.scroll<=bounds.width+1&&bounds.rect<=bounds.viewport+1,JSON.stringify(bounds));
   await studio.screenshot({path:path.join(shots,name+"-rules.png"),animations:"disabled"});
   await pane("Simular");await preview.getByRole("button",{name:"SIM",exact:true}).click();
   await preview.getByText("Destino compartilhado",{exact:true}).waitFor();assert.equal(await preview.getByText("Detalhes adicionais",{exact:true}).count(),0);
   await preview.getByRole("button",{name:"Voltar resposta"}).click();await preview.getByRole("button",{name:"NÃO",exact:true}).click();
   await preview.getByText("Destino compartilhado",{exact:true}).waitFor();
   await preview.getByRole("textbox",{name:"Resposta de teste"}).fill("Resposta fictícia");await preview.getByRole("button",{name:"Responder",exact:true}).click();
   await preview.getByRole("button",{name:"BLOQUEAR",exact:true}).click();
   await preview.getByText(/Pedido bloqueado na simulação/).waitFor();assert.equal(writes.length,0);
   await preview.getByRole("button",{name:"Reiniciar"}).click();await pane("Fluxos");
   await rules.getByRole("button",{name:"Salvar fluxos",exact:true}).click();
   await rules.getByText("Fluxos desta pergunta salvos e conferidos.",{exact:true}).waitFor();
   assert.equal(writes.length,1);assert.equal(writes[0].proc,"productQuestions.update");
   const saved=JSON.parse(rows[0].options);
   assert.deepEqual(saved[0],{...JSON.parse(initialOptions)[0],flowAction:"jump",flowTarget:3});
   assert.deepEqual(saved[1],{...JSON.parse(initialOptions)[1],flowAction:"jump",flowTarget:3});assert.equal(rows.length,4);
   await pane("Perguntas");await list.getByRole("textbox",{name:"Buscar pergunta"}).fill("Destino compartilhado");await list.getByTestId("studio-question-3").getByText("2 regra(s) de destino",{exact:true}).waitFor();await list.getByTestId("studio-question-3").click();
   await rules.getByText("Esta pergunta é destino de 2 regra(s)",{exact:true}).waitFor();
   await pane("Perguntas");await list.getByRole("textbox",{name:"Buscar pergunta"}).fill("");await list.getByTestId("studio-question-1").click();
   await yes.selectOption("finish_after");await rules.getByLabel("Última pergunta quando responder SIM").selectOption("2");
   await pane("Simular");await preview.getByRole("button",{name:"SIM",exact:true}).click();await preview.getByText("Detalhes adicionais",{exact:true}).waitFor();
   await preview.getByRole("button",{name:"A",exact:true}).click();await preview.getByText(/Questionário encerrado na simulação/).waitFor();assert.equal(writes.length,1);
   await pane("Fluxos");conflictOnRead=true;await rules.getByRole("button",{name:"Salvar fluxos",exact:true}).click();
   await rules.getByText(/O formulário foi alterado/).waitFor();assert.equal(writes.length,1);assert.ok(await rules.getByRole("button",{name:"Salvar fluxos",exact:true}).isDisabled());
   await rules.getByRole("button",{name:"Descartar",exact:true}).click();
   await pane("Perguntas");await list.getByRole("button",{name:"Recolher todos",exact:true}).click();await child.waitFor({state:"hidden"});await pane("Fluxos");
   await rules.getByTestId("studio-answer-1").getByRole("button",{name:"+ Criar pergunta neste ramo",exact:true}).click();
   await rules.getByRole("textbox",{name:"Texto da nova pergunta"}).fill("Nova pergunta de teste");assert.equal(writes.length,1);
   await rules.getByRole("button",{name:"Criar pergunta",exact:true}).click();
   await rules.getByText("Pergunta criada neste formulário.",{exact:true}).waitFor();
   assert.equal(writes.length,2);assert.equal(writes[1].input.parentQuestionId,1);assert.equal(writes[1].input.triggerOption,"NÃO");assert.equal(rows.length,5);
   await pane("Perguntas");await list.getByTestId("studio-question-5").waitFor({state:"visible"});assert.equal(await toggle.getAttribute("aria-expanded"),"true");assert.equal(writes.length,2);
   await studio.getByRole("button",{name:"Fechar construtor"}).click();await studio.waitFor({state:"hidden"});
   await page.getByRole("button",{name:"Abrir construtor visual"}).click();await studio.waitFor({state:"visible"});await pane("Perguntas");await list.getByTestId("studio-question-5").waitFor();
   assert.deepEqual(errors,[]);assert.deepEqual(unexpected,[]);
   managed=true;
   await page.goto(origin+"?managed=1");
   const manager=page.getByTestId("unified-question-manager");
   await manager.getByRole("button",{name:"Gerenciar perguntas",exact:true}).click();
   await studio.waitFor({state:"visible"});
   const nav=studio.getByRole("navigation",{name:"Áreas do construtor"});
   const showArea=label=>nav.getByRole("button",{name:label,exact:true}).click();
   await list.waitFor({state:"visible"});
   await rules.waitFor({state:"hidden"});
   await preview.waitFor({state:"hidden"});
   const beforeViewWrites=writes.length;
   await studio.screenshot({path:path.join(shots,name+"-simple-list.png"),animations:"disabled"});
   if(!mobile){
     const view=studio.getByTestId("studio-view-toggle");
     await view.click();
     await list.waitFor({state:"visible"});await rules.waitFor({state:"visible"});await preview.waitFor({state:"visible"});
     await view.click();
     await rules.waitFor({state:"hidden"});await preview.waitFor({state:"hidden"});
   }
   await showArea("Testar formulário");await preview.waitFor({state:"visible"});await list.waitFor({state:"hidden"});await rules.waitFor({state:"hidden"});
   await showArea("Lista de perguntas");await list.getByTestId("studio-question-1").click();
   await rules.waitFor({state:"visible"});await list.waitFor({state:"hidden"});await preview.waitFor({state:"hidden"});
   assert.equal(writes.length,beforeViewWrites);
   await studio.screenshot({path:path.join(shots,name+"-simple-edit.png"),animations:"disabled"});
   await rules.getByRole("button",{name:"Configurações avançadas",exact:true}).click();
   const edit=rules.getByTestId("studio-managed-edit");
   await edit.getByRole("textbox",{name:"Texto da pergunta",exact:true}).fill("Pergunta inicial editada");
   await edit.getByRole("button",{name:"Salvar",exact:true}).click();
   await rules.getByRole("heading",{name:"Pergunta inicial editada",exact:true}).waitFor();
   assert.deepEqual(JSON.parse(rows[0].options),saved);
   await rules.getByTestId("studio-answer-0").getByRole("button",{name:"+ Adicionar pergunta para esta resposta",exact:true}).click();
   const create=rules.getByTestId("studio-managed-create");
   await create.getByRole("textbox",{name:"Texto da nova pergunta",exact:true}).fill("Nova subpergunta unificada");
   await create.getByRole("combobox",{name:"Tipo da nova pergunta",exact:true}).selectOption("select");
   await create.getByRole("textbox",{name:"Respostas da nova pergunta",exact:true}).fill("Sim, Não");
   await create.getByTitle("Verde",{exact:true}).first().click();
   await create.getByRole("checkbox",{name:"Bloquear pedido"}).last().check();
   await create.getByRole("button",{name:"Criar pergunta",exact:true}).click();
   await rules.getByRole("heading",{name:"Nova subpergunta unificada",exact:true}).waitFor();
   assert.equal(rows.at(-1).parentQuestionId,1);assert.equal(rows.at(-1).triggerOption,"SIM");
   assert.equal(JSON.parse(rows.at(-1).options)[0].color,"#22c55e");
   assert.equal(JSON.parse(rows.at(-1).options)[1].blocking,true);
   await studio.screenshot({path:path.join(shots,name+"-unified.png"),animations:"disabled"});
   await rules.getByText("Mais ações",{exact:true}).click();
   // The destructive action and the expanded copy menu must occupy
   // separate rows, including at 390px. Do not bypass pointer hit testing.
   const actionArea=rules.getByTestId("studio-question-actions");
   const copyAction=actionArea.getByRole("button",{name:"Copiar para nova pergunta",exact:true});
   const deleteAction=actionArea.getByRole("button",{name:"Excluir pergunta",exact:true});
   await copyAction.scrollIntoViewIfNeeded();
   const copyRect=await copyAction.boundingBox(),deleteRect=await deleteAction.boundingBox();
   assert.ok(copyRect&&deleteRect,"Both actions must be rendered");
   assert.ok(copyRect.y>=deleteRect.y+deleteRect.height-1,"Copy and delete actions must not overlap");
   await copyAction.click();
   assert.equal(await rules.getByRole("textbox",{name:"Texto da nova pergunta",exact:true}).inputValue(),"Nova subpergunta unificada");
   await rules.getByTestId("studio-managed-create").getByRole("button",{name:"Cancelar",exact:true}).click();
   await rules.getByText("Mais ações",{exact:true}).click();
   page.once("dialog",d=>d.accept());
   await rules.getByRole("button",{name:"Excluir pergunta",exact:true}).click();
   await rules.getByRole("heading",{name:"Pergunta inicial editada",exact:true}).waitFor();
   await page.waitForFunction(()=>!document.querySelector('[data-testid="question-studio"] button[aria-label="Fechar construtor"]')?.disabled);
   // Regression: after deleting the selected child, the replacement root must
   // start with a closed action menu, not inherit the deleted child's open state.
   const menu=rules.getByTestId("studio-more-actions");
   assert.equal(await menu.getAttribute("open"),null);
   await menu.locator("summary").click();
   const beforeReorder=writes.length;
   await menu.getByRole("button",{name:"Mover para baixo",exact:true}).click();
   await studio.getByRole("alert").filter({hasText:/A movimentação quebraria vínculos/}).waitFor();
   assert.equal(writes.length,beforeReorder);
   assert.deepEqual(rows.filter(q=>!q.parentQuestionId).map(q=>q.id),[1,3,4]);
   // Moving an unrelated principal is safe; the two saved jumps still point forward.
   await showArea("Lista de perguntas");await list.getByTestId("studio-question-4").click();
   await rules.getByTestId("studio-more-actions").locator("summary").click();
   await rules.getByRole("button",{name:"Mover para cima",exact:true}).click();
   await studio.getByText("Ordem atualizada e conferida.",{exact:true}).waitFor();
   assert.equal(writes.at(-1).proc,"productQuestions.reorder");
   assert.deepEqual(rows.filter(q=>!q.parentQuestionId).map(q=>q.id),[1,4,3]);
   assert.deepEqual(rows.filter(q=>q.parentQuestionId===1).map(q=>q.id),[2,5]);
   assert.deepEqual(JSON.parse(rows.find(q=>q.id===1).options),saved);
   await showArea("Lista de perguntas");
   await list.getByRole("button",{name:"Copiar perguntas de outro produto",exact:true}).click();
   await rules.getByTestId("studio-managed-copy").getByRole("button",{name:/Outro formulário/}).click();
   page.once("dialog",d=>d.accept());
   await rules.getByTestId("studio-managed-copy").getByRole("button",{name:/Copiar Perguntas/}).click();
   await rules.getByRole("heading",{name:"Pergunta importada",exact:true}).waitFor();
   await studio.getByRole("button",{name:"Fechar construtor"}).click();await studio.waitFor({state:"hidden"});
   rows.splice(0);
   await page.goto(origin+"?managed=empty");
   await page.getByRole("button",{name:"Gerenciar perguntas",exact:true}).click();
   await rules.getByRole("button",{name:"Criar primeira pergunta",exact:true}).click();
   await rules.getByRole("textbox",{name:"Texto da nova pergunta",exact:true}).fill("Primeira pergunta");
   await rules.getByRole("button",{name:"Criar pergunta",exact:true}).click();
   await rules.getByRole("heading",{name:"Primeira pergunta",exact:true}).waitFor();assert.equal(rows.length,1);
   assert.deepEqual(errors,[]);assert.deepEqual(unexpected,[]);
   await studio.getByRole("button",{name:"Fechar construtor"}).click();await studio.waitFor({state:"hidden"});
   rows.splice(0,rows.length,q(1,"Escolha do serviço",0,"select","A, B"),q(2,"Modalidade",1,"select","1, 2, OUTRA",1,"A"),q(3,"Detalhes comuns",2,"text",null,2,"OUTRA"),q(4,"Etapa final",3,"text",null));
   await page.goto(origin+"?managed=1");
   await page.getByRole("button",{name:"Gerenciar perguntas",exact:true}).click();
   await list.getByTestId("studio-question-2").click();
   const beforeShared=writes.length;
   for(const answer of ["1","2"]){
    await rules.getByRole("button",{name:"Configurar resposta "+answer,exact:true}).click();
    await rules.getByLabel("Ação quando responder "+answer,{exact:true}).selectOption("jump");
    const dest=rules.getByLabel("Destino quando responder "+answer,{exact:true});
    assert.equal(await dest.locator('option[value="2"]').count(),0);
    await dest.selectOption("3");
   }
   await showArea("Testar formulário");
   await preview.getByRole("button",{name:"A",exact:true}).click();
   await preview.getByRole("button",{name:"1",exact:true}).click();
   await preview.getByText("Detalhes comuns",{exact:true}).waitFor();
   await preview.getByRole("button",{name:"Voltar resposta"}).click();
   await preview.getByRole("button",{name:"2",exact:true}).click();
   await preview.getByText("Detalhes comuns",{exact:true}).waitFor();
   assert.equal(writes.length,beforeShared);
   const saveBar=studio.getByTestId("studio-save-bar");
   await saveBar.getByRole("button",{name:"Salvar alterações",exact:true}).waitFor({state:"visible"});
   await saveBar.getByRole("button",{name:"Salvar alterações",exact:true}).click();
   await studio.getByText("Pergunta e respostas salvas e conferidas.",{exact:true}).waitFor();
   assert.equal(writes.length,beforeShared+1);
   assert.equal(rows.length,4);assert.equal(rows[2].parentQuestionId,2);assert.equal(rows[2].triggerOption,"OUTRA");
   const sharedRows=JSON.parse(rows[1].options);
   for(const row of sharedRows.slice(0,2)){assert.equal(row.flowTarget,3);assert.equal(row.flowTargetMode,"shared_subquestion");assert.equal(row.flowTargetSourceId,2);}
   // Keep a single visible answer editor, explain a missing endpoint, and
   // permit saving a complete draft from the list or simulator without writes on navigation.
   await showArea("Editar pergunta");
   const finishRow=rules.getByTestId("studio-answer-2");
   await finishRow.getByRole("button",{name:"Configurar resposta OUTRA",exact:true}).click();
   assert.equal(await rules.getByLabel("Ação quando responder 1",{exact:true}).count(),0);
   const beforeFinish=writes.length;
   await finishRow.getByRole("combobox",{name:"Ação quando responder OUTRA",exact:true}).selectOption("message");
   await finishRow.getByRole("textbox",{name:"Mensagem quando responder OUTRA"}).fill("Seu questionário foi concluído.");
   await finishRow.getByRole("combobox",{name:"Ação quando responder OUTRA",exact:true}).selectOption("finish_after");
   await saveBar.getByText("Resposta OUTRA: Escolha a última pergunta antes de salvar.",{exact:true}).waitFor();
   assert.equal(await saveBar.getByRole("button",{name:"Salvar alterações",exact:true}).isDisabled(),true);
   await showArea("Lista de perguntas");await saveBar.getByRole("button",{name:"Revisar pendência"}).click();
   await finishRow.getByRole("combobox",{name:"Última pergunta quando responder OUTRA",exact:true}).selectOption("3");
   await showArea("Lista de perguntas");
   assert.equal(writes.length,beforeFinish);
   await saveBar.getByRole("button",{name:"Salvar alterações",exact:true}).click();
   await studio.getByText("Pergunta e respostas salvas e conferidas.",{exact:true}).waitFor();
   assert.equal(writes.length,beforeFinish+1);
   const finishSaved=JSON.parse(rows[1].options);
   assert.equal(finishSaved[2].flowAction,"finish_after");assert.equal(finishSaved[2].flowTarget,3);
   assert.equal(finishSaved[0].flowTargetMode,"shared_subquestion");
   assert.equal(finishSaved[1].flowTargetMode,"shared_subquestion");
   await showArea("Editar pergunta");
   // Clicking the already selected group must not erase its configured endpoint.
   const finishAction=finishRow.getByRole("combobox",{name:"Ação quando responder OUTRA",exact:true});
   await finishAction.selectOption("finish_after");
   assert.equal(await finishAction.inputValue(),"finish_after");
   assert.equal(await finishRow.getByRole("combobox",{name:"Última pergunta quando responder OUTRA",exact:true}).inputValue(),"3");
   assert.equal(await saveBar.getByRole("button",{name:"Salvar alterações",exact:true}).isDisabled(),true);
   await finishAction.selectOption("finish");
   await finishAction.selectOption("message");
   assert.equal(await finishRow.getByRole("textbox",{name:"Mensagem quando responder OUTRA"}).inputValue(),"Seu questionário foi concluído.");
   await saveBar.getByRole("button",{name:"Salvar alterações",exact:true}).click();
   await studio.getByText("Pergunta e respostas salvas e conferidas.",{exact:true}).waitFor();
   assert.equal(JSON.parse(rows[1].options)[2].flowAction,"message");
   assert.equal(writes.length,beforeFinish+2);
   await studio.screenshot({path:path.join(shots,name+"-clear-actions.png"),animations:"disabled"});
   // An existing message on a non-first answer must be discoverable,
   // editable, verified on re-entry and removable without changing its
   // sibling paths or silently activating stored inactive text.
   const originalRows=JSON.parse(rows[1].options);
   const startMessages=writes.length;
   await studio.getByRole("button",{name:"Fechar construtor"}).click();
   await page.reload();
   await page.getByRole("button",{name:"Gerenciar perguntas",exact:true}).click();
   await studio.getByRole("button",{name:"Mensagens salvas (1)",exact:true}).click();
   const messages=list.getByRole("region",{name:"Mensagens salvas do formulário"});
   await messages.getByText("Seu questionário foi concluído.",{exact:true}).waitFor();
   await messages.getByTestId("studio-saved-message-2-2").click();
   const legacy=rules.getByRole("textbox",{name:"Mensagem quando responder OUTRA",exact:true});
   assert.equal(await legacy.inputValue(),"Seu questionário foi concluído.");
   assert.equal(writes.length,startMessages);
   await legacy.fill("Texto de conclusão atualizado.");
   await saveBar.getByRole("button",{name:"Salvar alterações",exact:true}).click();
   await studio.getByText("Pergunta e respostas salvas e conferidas.",{exact:true}).waitFor();
   assert.equal(writes.length,startMessages+1);
   const edited=JSON.parse(rows[1].options);
   assert.deepEqual(edited.slice(0,2),originalRows.slice(0,2));
   assert.equal(edited[2].flowMessage,"Texto de conclusão atualizado.");
   await showArea("Testar formulário");
   await preview.getByRole("button",{name:"A",exact:true}).click();
   await preview.getByRole("button",{name:"OUTRA",exact:true}).click();
   await preview.getByText("Texto de conclusão atualizado.",{exact:true}).waitFor();
   assert.equal(writes.length,startMessages+1);
   await studio.getByRole("button",{name:"Fechar construtor"}).click();
   await page.reload();
   await page.getByRole("button",{name:"Gerenciar perguntas",exact:true}).click();
   await studio.getByRole("button",{name:"Mensagens salvas (1)",exact:true}).click();
   await messages.getByText("Texto de conclusão atualizado.",{exact:true}).waitFor();
   assert.equal(await messages.getByText("Seu questionário foi concluído.",{exact:true}).count(),0);
   await messages.getByTestId("studio-saved-message-2-2").click();
   assert.equal(await legacy.inputValue(),"Texto de conclusão atualizado.");
   await rules.getByTestId("studio-message-editor-2").getByRole("button",{name:"Remover mensagem",exact:true}).click();
   assert.equal(writes.length,startMessages+1);
   await saveBar.getByRole("button",{name:"Salvar alterações",exact:true}).click();
   await studio.getByText("Pergunta e respostas salvas e conferidas.",{exact:true}).waitFor();
   assert.equal(writes.length,startMessages+2);
   const removed=JSON.parse(rows[1].options);
   assert.equal(removed[2].flowAction,"finish");assert.equal(removed[2].flowMessage,undefined);
   assert.deepEqual(removed.slice(0,2),originalRows.slice(0,2));
   assert.equal(await studio.getByRole("button",{name:"Mensagens salvas (1)",exact:true}).count(),0);
   await showArea("Testar formulário");
   await preview.getByRole("button",{name:"A",exact:true}).click();
   await preview.getByRole("button",{name:"OUTRA",exact:true}).click();
   await preview.getByText("Questionário encerrado na simulação",{exact:true}).waitFor();
   assert.equal(await preview.getByText("Texto de conclusão atualizado.",{exact:true}).count(),0);
   await studio.screenshot({path:path.join(shots,name+"-message-removed.png"),animations:"disabled"});
   // Legacy dormant text belongs to its answer, not to the active route.
   // It must remain editable even while the field is temporarily empty.
   rows[1].options=JSON.stringify([{...removed[0],flowMessage:"Texto antigo guardado"},...removed.slice(1)]);
   await studio.getByRole("button",{name:"Fechar construtor"}).click();
   await page.reload();
   await page.getByRole("button",{name:"Gerenciar perguntas",exact:true}).click();
   await studio.getByRole("button",{name:"Mensagens salvas (1)",exact:true}).click();
   await messages.getByTestId("studio-saved-message-2-0").getByText(/Texto guardado · não exibido/).waitFor();
   await messages.getByTestId("studio-saved-message-2-0").click();
   const dormant=rules.getByRole("textbox",{name:"Mensagem quando responder 1",exact:true});
   assert.equal(await dormant.inputValue(),"Texto antigo guardado");
   await dormant.fill("");await dormant.fill("Texto guardado atualizado");
   await saveBar.getByRole("button",{name:"Salvar alterações",exact:true}).click();
   await studio.getByText("Pergunta e respostas salvas e conferidas.",{exact:true}).waitFor();
   const dormantSaved=JSON.parse(rows[1].options);
   assert.deepEqual(dormantSaved,[{...removed[0],flowMessage:"Texto guardado atualizado"},...removed.slice(1)]);
   await rules.getByTestId("studio-message-editor-0").getByRole("button",{name:"Remover mensagem",exact:true}).click();
   await saveBar.getByRole("button",{name:"Salvar alterações",exact:true}).click();
   await studio.getByText("Pergunta e respostas salvas e conferidas.",{exact:true}).waitFor();
   assert.deepEqual(JSON.parse(rows[1].options),removed);
   assert.equal(writes.length,startMessages+4);
   await studio.getByRole("button",{name:"Fechar construtor"}).click();
   rows.splice(0,rows.length,q(1,"Escolha inicial",0,"select",JSON.stringify([{label:"A",color:"#22c55e"},{label:"ERRO",custom:{keep:1}}])),q(2,"Detalhe vinculado",1,"text",null,1,"A"));
   await page.reload();
   await page.getByRole("button",{name:"Gerenciar perguntas",exact:true}).click();
   await list.getByTestId("studio-question-1").click();
   const countBefore=writes.length;
   await rules.getByRole("textbox",{name:"Texto da pergunta (edição direta)",exact:true}).fill("Escolha revisada");
   await rules.getByRole("button",{name:"Configurar resposta ERRO",exact:true}).click();
   await rules.getByRole("textbox",{name:"Texto da resposta 2",exact:true}).fill("CERTO");
   await rules.getByRole("button",{name:"+ Adicionar resposta",exact:true}).click();
   await rules.getByRole("textbox",{name:"Texto da resposta 3",exact:true}).fill("OUTRA");
   await rules.getByRole("combobox",{name:"Ação quando responder OUTRA",exact:true}).selectOption("message");
   await rules.getByRole("textbox",{name:"Mensagem quando responder OUTRA",exact:true}).fill("Mensagem nova.");
   assert.equal(writes.length,countBefore);
   await saveBar.getByRole("button",{name:"Salvar alterações",exact:true}).click();
   await studio.getByText("Pergunta e respostas salvas e conferidas.",{exact:true}).waitFor();
   assert.equal(writes.length,countBefore+1);
   assert.equal(rows[0].question,"Escolha revisada");
   assert.deepEqual(JSON.parse(rows[0].options),[{label:"A",color:"#22c55e"},{label:"CERTO",custom:{keep:1}},{label:"OUTRA",flowAction:"message",flowMessage:"Mensagem nova."}]);
   await rules.getByRole("button",{name:"Configurar resposta A",exact:true}).click();
   await rules.getByRole("textbox",{name:"Texto da resposta 1",exact:true}).fill("ALTERADA");
   await saveBar.getByText(/Subperguntas vinculadas: Detalhe vinculado/).waitFor();
   assert.equal(await saveBar.getByRole("button",{name:"Salvar alterações",exact:true}).isDisabled(),true);
   await saveBar.getByRole("button",{name:"Descartar",exact:true}).click();
   await rules.getByRole("button",{name:"Excluir pergunta",exact:true}).click();
   await studio.getByRole("alert").filter({hasText:/Exclusão protegida/}).waitFor();
   assert.equal(writes.length,countBefore+1);
   await rules.getByRole("button",{name:"Configurar resposta CERTO",exact:true}).click();
   page.once("dialog",d=>d.accept());
   await rules.getByRole("button",{name:"Excluir resposta 2",exact:true}).click();
   assert.equal(writes.length,countBefore+1);
   await saveBar.getByRole("button",{name:"Salvar alterações",exact:true}).click();
   await studio.getByText("Pergunta e respostas salvas e conferidas.",{exact:true}).waitFor();
   assert.equal(writes.length,countBefore+2);
   assert.deepEqual(JSON.parse(rows[0].options).map(r=>r.label),["A","OUTRA"]);
   assert.equal(rows[1].triggerOption,"A");
   await studio.screenshot({path:path.join(shots,name+"-direct-edit.png"),animations:"disabled"});
   // Editing only the text must not serialize the saved options or silently
   // modify an existing unrelated invalid destination.
   rows[0].options=JSON.stringify([{label:"A",flowAction:"jump",flowTarget:999},{label:"OUTRA",flowAction:"message",flowMessage:"Mensagem nova."}]);
   const rawBeforeTextEdit=rows[0].options;
   await studio.getByRole("button",{name:"Fechar construtor"}).click();
   await page.reload();
   await page.getByRole("button",{name:"Gerenciar perguntas",exact:true}).click();
   await list.getByTestId("studio-question-1").click();
   await rules.getByRole("textbox",{name:"Texto da pergunta (edição direta)",exact:true}).fill("Somente enunciado");
   await saveBar.getByRole("button",{name:"Salvar alterações",exact:true}).click();
   await studio.getByText("Pergunta e respostas salvas e conferidas.",{exact:true}).waitFor();
   assert.equal(writes.length,countBefore+3);
   assert.deepEqual(writes.at(-1).input,{id:1,question:"Somente enunciado"});
   assert.equal(rows[0].options,rawBeforeTextEdit);
   // Response-local detach: run both paths in the real Studio, save/reopen,
   // restore, and ensure every write is confined to the selected parent's options.
   await studio.getByRole("button",{name:"Fechar construtor"}).click();
   rows.splice(0,rows.length,
     q(1,"Escolha inicial",0,"select",JSON.stringify([{label:"SIM",flowAction:"continue",color:"#22c55e"},{label:"NÃO",flowAction:"continue",custom:{keep:1}}])),
     q(2,"Etapa exclusiva SIM",2,"select",'[{"label":"OK SIM"},{"label":"Outra"}]',1,"SIM"),
     q(3,"Etapa exclusiva NÃO",1,"select",'[{"label":"OK NÃO"},{"label":"Outra"}]',1,"NÃO"),
     q(4,"Detalhe exclusivo NÃO",1,"select",'[{"label":"OK detalhe"},{"label":"Outra"}]',3,"OK NÃO"),
     q(5,"Principal seguinte",4,"select",'[{"label":"OK seguinte"},{"label":"Outra"}]'),
     q(6,"Principal final",5,"select",'[{"label":"OK final"},{"label":"Outra"}]'));
   const baseline=JSON.parse(JSON.stringify(rows)),beforeDetach=writes.length;
   await page.reload();
   await page.getByRole("button",{name:"Gerenciar perguntas",exact:true}).click();
   await list.getByTestId("studio-question-1").click();
   await rules.getByRole("button",{name:"Configurar resposta NÃO",exact:true}).click();
   const noRow=rules.getByTestId("studio-answer-1");
   await noRow.getByTestId("studio-child-link-3").getByRole("button",{name:"Remover Etapa exclusiva NÃO da resposta NÃO",exact:true}).click();
   await noRow.getByTestId("studio-removed-child-3").waitFor();
   assert.equal(writes.length,beforeDetach);
   assert.equal(await noRow.getByLabel("Ação quando responder NÃO",{exact:true}).inputValue(),"continue");
   await saveBar.getByRole("button",{name:"Salvar alterações",exact:true}).click();
   await studio.getByText("Pergunta e respostas salvas e conferidas.",{exact:true}).waitFor();
   assert.equal(writes.length,beforeDetach+1);
   assert.equal(writes.at(-1).proc,"productQuestions.update");
   assert.deepEqual(Object.keys(writes.at(-1).input).sort(),["id","options"]);assert.equal(writes.at(-1).input.id,1);
   assert.deepEqual(rows.slice(1),baseline.slice(1));assert.deepEqual(JSON.parse(rows[0].options)[0],JSON.parse(baseline[0].options)[0]);
   const finishPreview=async()=>{
     await preview.getByText("Principal seguinte",{exact:true}).waitFor();
     assert.equal(await preview.getByText("Questionário encerrado na simulação",{exact:true}).count(),0);
     await preview.getByRole("button",{name:"OK seguinte",exact:true}).click();
     await preview.getByText("Principal final",{exact:true}).waitFor();
     await preview.getByRole("button",{name:"OK final",exact:true}).click();
     await preview.getByText("Questionário encerrado na simulação",{exact:true}).waitFor();
   };
   await studio.getByRole("button",{name:"Fechar construtor"}).click();
   await page.reload();await page.getByRole("button",{name:"Gerenciar perguntas",exact:true}).click();
   await list.getByTestId("studio-question-1").click();await rules.getByRole("button",{name:"Configurar resposta NÃO",exact:true}).click();
   await noRow.getByTestId("studio-removed-child-3").waitFor();
   await showArea("Testar formulário");
   await preview.getByRole("button",{name:"SIM",exact:true}).click();
   await preview.getByText("Etapa exclusiva SIM",{exact:true}).waitFor();
   await preview.getByRole("button",{name:"OK SIM",exact:true}).click();
   await finishPreview();
   assert.equal(await preview.getByText("Etapa exclusiva NÃO",{exact:true}).count(),0);
   await preview.getByRole("button",{name:"Reiniciar",exact:true}).click();
   await preview.getByRole("button",{name:"NÃO",exact:true}).click();
   await finishPreview();
   assert.equal(await preview.getByText("Etapa exclusiva SIM",{exact:true}).count(),0);
   assert.equal(await preview.getByText("Etapa exclusiva NÃO",{exact:true}).count(),0);
   assert.equal(await preview.getByText("Detalhe exclusivo NÃO",{exact:true}).count(),0);
   await showArea("Editar pergunta");await rules.getByRole("button",{name:"Configurar resposta NÃO",exact:true}).click();
   await noRow.getByTestId("studio-removed-child-3").getByRole("button",{name:"Restaurar Etapa exclusiva NÃO na resposta NÃO",exact:true}).click();
   await noRow.getByTestId("studio-child-link-3").waitFor();
   await saveBar.getByRole("button",{name:"Salvar alterações",exact:true}).click();
   await studio.getByText("Pergunta e respostas salvas e conferidas.",{exact:true}).waitFor();
   assert.equal(writes.length,beforeDetach+2);
   await showArea("Testar formulário");
   await preview.getByRole("button",{name:"NÃO",exact:true}).click();
   await preview.getByText("Etapa exclusiva NÃO",{exact:true}).waitFor();
   await preview.getByRole("button",{name:"OK NÃO",exact:true}).click();
   await preview.getByText("Detalhe exclusivo NÃO",{exact:true}).waitFor();
   await preview.getByRole("button",{name:"OK detalhe",exact:true}).click();
   await finishPreview();
   assert.equal(await preview.getByText("Etapa exclusiva SIM",{exact:true}).count(),0);
   assert.deepEqual(rows.slice(1),baseline.slice(1));
   assert.ok(writes.slice(beforeDetach).every(w=>w.proc==="productQuestions.update"&&w.input.id===1));
   await studio.screenshot({path:path.join(shots,name+"-independent-branches.png"),animations:"disabled"});
   // An old, unrelated destination must be preserved verbatim, and cannot
   // prevent removing a valid conditional link from the other answer.
   await studio.getByRole("button",{name:"Fechar construtor"}).click();
   const oldOptions=JSON.parse(rows[0].options);
   oldOptions[0]={...oldOptions[0],flowAction:"jump",flowTarget:999,flowMessage:"Texto guardado",extra:{keep:true}};
   rows[0].options=JSON.stringify(oldOptions);
   await page.reload();await page.getByRole("button",{name:"Gerenciar perguntas",exact:true}).click();
   await list.getByTestId("studio-question-1").click();await rules.getByRole("button",{name:"Configurar resposta NÃO",exact:true}).click();
   await noRow.getByTestId("studio-child-link-3").getByRole("button",{name:"Remover Etapa exclusiva NÃO da resposta NÃO",exact:true}).click();
   await saveBar.getByRole("button",{name:"Salvar alterações",exact:true}).click();
   await studio.getByText("Pergunta e respostas salvas e conferidas.",{exact:true}).waitFor();
   assert.deepEqual(JSON.parse(rows[0].options)[0],oldOptions[0]);
   assert.deepEqual(rows.slice(1),baseline.slice(1));
   assert.deepEqual(errors,[]);assert.deepEqual(unexpected,[]);
   results.push({name,status:"passed"});console.log("PASS "+name);
  }catch(error){results.push({name,status:"failed",error:String(error)});console.error("FAIL "+name+" "+error.stack);await page.screenshot({path:path.join(shots,name+"-failure.png")}).catch(()=>{});}
  finally{await ctx.close();}
 }}finally{await browser.close();}
}
await new Promise(r=>server.close(r));await writeFile(path.join(shots,"report.json"),JSON.stringify(results,null,2));
console.log(results.filter(r=>r.status==="passed").length+"/"+results.length+" browser scenarios passed");
if(results.some(r=>r.status==="failed"))process.exitCode=1;
