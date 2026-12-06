import { resolveValidraQuestionFlow, type ValidraItemRequirements, type ValidraItemFormInput, type ValidraAnswerMap } from "./validraCartForms";

export type ValidraCartSelection={productId:number;optionId:number;priceModelId?:number;warrantyTierId?:number};
export type ValidraCartDraft={answers:ValidraAnswerMap;documents:Record<string,string>};
export const validraAttemptStorageKey=(phone:string)=>"h2_validra_cart_pending_v1:"+phone.replace(/\D/g,"");
export const isValidraCartAttemptId=(id:unknown):id is string=>typeof id==="string"&&/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id);
export function makeValidraCartDrafts(specs:ValidraItemRequirements[]):ValidraCartDraft[]{
  return specs.map(()=>({answers:{},documents:{}}));
}
export function buildValidraCartForms(specs:ValidraItemRequirements[],drafts:ValidraCartDraft[],flowId:string):ValidraItemFormInput[]{
  if(specs.length!==drafts.length||!isValidraCartAttemptId(flowId))throw new Error("Formulário do carrinho incompleto.");
  const keys=new Set<string>();
  function claim(key:string){
    if(!key||keys.has(key)||keys.size>=60)throw new Error("Cada documento ou áudio deve ser anexado separadamente ao seu item (limite de 60 arquivos).");
    keys.add(key);
  }
  return specs.map((spec,index)=>{
    const draft=drafts[index],flow=resolveValidraQuestionFlow(spec.questions,draft.answers);
    if(flow.invalid)throw new Error("Revise as respostas do item "+(index+1)+".");
    const answers=flow.questions.flatMap(q=>{
      const answer=draft.answers[q.id]?.trim()||"";
      if(!answer&&q.required)throw new Error("Item "+(index+1)+": responda "+q.question+".");
      if(!answer)return [];
      if(q.fieldType==="audio")claim(answer);
      return [{questionId:q.id,answer}];
    });
    const documents=spec.documents.map(doc=>{
      const fileKey=draft.documents[doc.fieldId];
      if(!fileKey)throw new Error("Item "+(index+1)+": envie "+doc.label+".");
      claim(fileKey);
      return {fieldId:doc.fieldId,fileKey};
    });
    return {audioFlowId:flowId,answers,documents};
  });
}
/** Scope is computed from the catalogue and the immutable checkout identifier,
 * not from a human-readable document label or a browser-supplied filename. */
export function validraCartDocumentScopeLabel(scope:{externalId:string;itemIndex:number;productId:number;optionId:number;fieldId:string}){
  if(!isValidraCartAttemptId(scope.externalId)||!Number.isSafeInteger(scope.itemIndex)||scope.itemIndex<0||scope.itemIndex>=30||
    ![scope.productId,scope.optionId].every(id=>Number.isSafeInteger(id)&&id>0&&id<=2147483647)||
    !/^(legacy:(photo|car|alvara|condutaxi|pdf)|dynamic:[1-9][0-9]{0,9})$/.test(scope.fieldId))
    throw new Error("validra_cart_form_invalid");
  return ["cart",scope.externalId,scope.itemIndex,scope.productId,scope.optionId,scope.fieldId].join(":");
}
