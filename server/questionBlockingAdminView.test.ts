import {describe,it,expect} from "vitest";
import {buildBlockingCatalog,blockingQuestionIndex,filterBlockingQuestions,filterBlockingRules,emptyBlockingFilters,parseBlockingOptions,blockingAnswerLabel,type BlockingRule} from "../client/src/lib/questionBlockingAdminView";
const products=[
 {id:10,name:"Serviços Gerais",options:[{id:20,label:"Cadastro",questions:[
   {id:1,question:"Você aceita a condição?",fieldType:"select",options:'[{"label":"SIM"},{"label":"NÃO","blocking":true}]'},
   {id:2,question:"Observação adicional",fieldType:"text",options:null}
 ]},{id:21,label:"Renovação",questions:[{id:3,question:"Você aceita a condição?",fieldType:"select",options:"SIM, NÃO"}]}]},
 {id:11,name:"Outro produto",options:[{id:22,label:"Cadastro",questions:[{id:4,question:"Confirmação de horário",fieldType:"select",options:"A, B"}]}]},
];
const catalog=buildBlockingCatalog(products);
const rule=(id:number,enabled=true):BlockingRule=>({id:id+":NÃO",questionId:id,answer:"NÃO",title:"Antes de continuar",message:"Confira a condição",buttonLabel:"Voltar",enabled});
const rules=[rule(1),rule(3,false),rule(2),rule(99)];
describe("visualização administrativa de regras de bloqueio",()=>{
 it("resolve somente por ID, inclusive perguntas que deixaram de ser seleção",()=>{
   const index=blockingQuestionIndex(catalog);
   expect(index.get(1)?.optionName).toBe("Cadastro");
   expect(index.get(3)?.optionName).toBe("Renovação");
   expect(index.get(2)?.question).toBe("Observação adicional");
   expect(index.get(99)).toBeUndefined();
   expect(filterBlockingRules(rules,index,emptyBlockingFilters,"missing").map(x=>x.rule.questionId)).toEqual([99]);
   expect(filterBlockingRules(rules,index,emptyBlockingFilters,"active").map(x=>x.rule.questionId)).toEqual([1,2,99]);
   expect(filterBlockingRules(rules,index,emptyBlockingFilters,"inactive").map(x=>x.rule.questionId)).toEqual([3]);
 });
 it("filtra seleção por texto sem acentos, produto e serviço; não oferece perguntas de texto",()=>{
   expect(filterBlockingQuestions(catalog,{...emptyBlockingFilters,search:"aceita condicao",productId:"10",optionId:"21"}).map(q=>q.id)).toEqual([3]);
   expect(filterBlockingQuestions(catalog,{...emptyBlockingFilters,search:"observacao"})).toEqual([]);
   expect(filterBlockingQuestions(catalog,{...emptyBlockingFilters,search:"horario",productId:"11"}).map(q=>q.id)).toEqual([4]);
   expect(parseBlockingOptions(catalog[0].options)[1]).toMatchObject({label:"NÃO",blocking:true});
   expect(blockingAnswerLabel(catalog[0],"NAO")).toBe("NÃO");
   expect(blockingAnswerLabel(catalog[0],"NÃO TENHO CUPOM")).toBeUndefined();
   expect(blockingAnswerLabel({...catalog[0],options:"NAO, NÃO"},"NÃO")).toBeUndefined();
 });
 it("busca códigos e mensagens sem modificar as regras nem resolver referências por texto parecido",()=>{
   const index=blockingQuestionIndex(catalog);const snapshot=JSON.stringify(rules);
   expect(filterBlockingRules(rules,index,{...emptyBlockingFilters,search:"#99"},"all").map(x=>x.rule.questionId)).toEqual([99]);
   expect(filterBlockingRules(rules,index,{...emptyBlockingFilters,search:"aceita condicao",productId:"10",optionId:"21"},"all").map(x=>x.rule.questionId)).toEqual([3]);
   expect(JSON.stringify(rules)).toBe(snapshot);
 });
 it("referência legada exata é informativa e IDs ambíguos não são escolhidos automaticamente",()=>{
   const legacy={...catalog[0],id:99,legacy:true,optionId:null,optionName:"Cadastro geral"};
   const index=blockingQuestionIndex(catalog,[legacy]);expect(index.get(99)).toEqual(legacy);
   expect(filterBlockingQuestions([legacy],emptyBlockingFilters)).toEqual([]);
   expect(blockingQuestionIndex([...catalog,{...catalog[0],question:"Duplicada"}]).has(1)).toBe(false);
 });
});
