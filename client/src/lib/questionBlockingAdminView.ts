import {matchExactBlockingOption} from "./questionBlockingMatch";
// Administrative display only. Never use search normalization to match a
// blocking rule to a different question or to change its persisted answer.
export type BlockingRule = {
  id:string; questionId:number; answer:string; title:string; message:string; buttonLabel:string; enabled:boolean;
};
export type CatalogQuestion = {
  id:number; question:string; fieldType:string; options:string|null; optionId?:number|null;
};
export type CatalogProduct = {
  id:number; name:string; options?:Array<{id:number;label:string;questions?:CatalogQuestion[]}>;
};
export type BlockingQuestion = CatalogQuestion & {
  productId:number; productName:string; optionId:number|null; optionName:string; legacy?:boolean;
};
export type BlockingFilters={search:string;productId:string;optionId:string};
export type BlockingStatus="all"|"active"|"inactive"|"missing";
export const emptyBlockingFilters:BlockingFilters={search:"",productId:"",optionId:""};
export function normalizeBlockingSearch(value:string){
  return value.normalize("NFD").replace(/[\u0300-\u036f]/g,"").toLocaleLowerCase("pt-BR").trim();
}
export function parseBlockingOptions(raw:string|null):Array<{label:string;blocking?:boolean;blockingMessage?:string}>{
  if(!raw)return [];
  try{
    const parsed=JSON.parse(raw);
    if(Array.isArray(parsed))return parsed.map(item=>typeof item==="string"?{label:item}:{
      label:String(item?.label||""),blocking:item?.blocking===true,
      blockingMessage:typeof item?.blockingMessage==="string"?item.blockingMessage:undefined,
    }).filter(item=>item.label.trim());
  }catch{}
  return raw.split(",").map(label=>({label:label.trim()})).filter(item=>item.label);
}
// Resolve an old answer spelling only within the SAME question and only
// when a single complete option matches the existing runtime normalization.
export function blockingAnswerLabel(q:BlockingQuestion,answer:string):string|undefined{
  const matches=parseBlockingOptions(q.options).filter(opt=>matchExactBlockingOption(answer,[opt]));
  return matches.length===1?matches[0].label:undefined;
}
export function buildBlockingCatalog(products:CatalogProduct[]):BlockingQuestion[]{
  return products.flatMap(product=>(product.options||[]).flatMap(option=>(option.questions||[]).map(q=>({
    ...q,id:Number(q.id),productId:Number(product.id),productName:String(product.name||"Produto"),
    optionId:Number(option.id),optionName:String(option.label||"Opção"),
  }))));
}
export function selectableBlockingQuestion(q:BlockingQuestion){
  return !q.legacy&&q.fieldType==="select"&&parseBlockingOptions(q.options).length>0;
}
export function blockingQuestionIndex(catalog:BlockingQuestion[],legacy:BlockingQuestion[]=[]){
  // Duplicate IDs are ambiguous: do not pick a question by text or by list order.
  const map=new Map<number,BlockingQuestion>(),ambiguous=new Set<number>();
  for(const q of catalog){
    if(map.has(q.id)){map.delete(q.id);ambiguous.add(q.id);}
    else if(!ambiguous.has(q.id))map.set(q.id,q);
  }
  for(const q of legacy)if(!map.has(q.id)&&!ambiguous.has(q.id))map.set(q.id,q);
  return map;
}
export function blockingMatches(q:BlockingQuestion|undefined,filters:BlockingFilters,extra:string[]=[]){
  if(filters.productId&&String(q?.productId)!==filters.productId)return false;
  if(filters.optionId&&String(q?.optionId)!==filters.optionId)return false;
  const haystack=normalizeBlockingSearch([q?.question,q?.productName,q?.optionName,q?.id,...extra].filter(x=>x!==undefined).join(" "));
  return normalizeBlockingSearch(filters.search).split(/\s+/).filter(Boolean).every(word=>haystack.includes(word.replace(/^#(?=\d)/,"")));
}
export function filterBlockingQuestions(questions:BlockingQuestion[],filters:BlockingFilters){
  return questions.filter(q=>selectableBlockingQuestion(q)&&blockingMatches(q,filters,parseBlockingOptions(q.options).map(o=>o.label)));
}
export function filterBlockingRules(rules:BlockingRule[],index:Map<number,BlockingQuestion>,filters:BlockingFilters,status:BlockingStatus){
  return rules.filter(rule=>{
    const q=index.get(rule.questionId);
    if(status==="active"&&!rule.enabled)return false;
    if(status==="inactive"&&rule.enabled)return false;
    if(status==="missing"&&q)return false;
    return blockingMatches(q,filters,[String(rule.questionId),rule.answer,rule.title,rule.message,rule.buttonLabel]);
  }).map(rule=>({rule,question:index.get(rule.questionId)}));
}
