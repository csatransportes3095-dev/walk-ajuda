import {describe,it,expect} from "vitest";
import {makeValidraCartDrafts,buildValidraCartForms,validraCartDocumentScopeLabel,validraAttemptStorageKey} from "../shared/validraCartCheckoutFlow";
import type {ValidraItemRequirements} from "../shared/validraCartForms";

const id="f5313197-166c-4b91-85c6-702505b18a51";
const spec:ValidraItemRequirements={productId:1,optionId:2,service:"Serviço",option:"Opção",
  questions:[{id:3,question:"Nome",fieldType:"text",required:true,parentQuestionId:null,triggerOption:null,sortOrder:0,choices:[]}],
  documents:[{fieldId:"dynamic:4",label:"Documento",pdfOnly:false,imageOnly:false,inputSource:"both"}]};
describe("cart forms are isolated by item position",()=>{
  it("keeps repeated options separate and requires all fields",()=>{
    const specs=[spec,spec],drafts=makeValidraCartDrafts(specs);
    drafts[0].answers[3]="Primeiro";
    drafts[0].documents["dynamic:4"]="order-docs/one.pdf";
    expect(drafts[1].answers[3]).toBeUndefined();
    expect(drafts[1].documents["dynamic:4"]).toBeUndefined();
    expect(()=>buildValidraCartForms(specs,drafts,id)).toThrow("Item 2");
    drafts[1].answers[3]="Segundo";
    drafts[1].documents["dynamic:4"]="order-docs/two.pdf";
    expect(buildValidraCartForms(specs,drafts,id).map(f=>[f.answers[0].answer,f.documents[0].fileKey]))
      .toEqual([["Primeiro","order-docs/one.pdf"],["Segundo","order-docs/two.pdf"]]);
  });
  it("rejects a document key reused in another item",()=>{
    const drafts=makeValidraCartDrafts([spec,spec]);
    drafts.forEach((d,i)=>{d.answers[3]="Nome "+i;d.documents["dynamic:4"]="order-docs/one.pdf";});
    expect(()=>buildValidraCartForms([spec,spec],drafts,id)).toThrow("separadamente");
  });
  it("omits hidden answers instead of borrowing them from another form",()=>{
    const conditional:ValidraItemRequirements={...spec,documents:[],questions:[...spec.questions,
      {id:8,question:"Outro",fieldType:"text",required:true,parentQuestionId:3,triggerOption:"Sim",sortOrder:1,choices:[]}]};
    const drafts=makeValidraCartDrafts([conditional]);drafts[0].answers={3:"Não",8:"Antigo"};
    expect(buildValidraCartForms([conditional],drafts,id)[0].answers).toEqual([{questionId:3,answer:"Não"}]);
  });
  it("binds the same field on repeated products to different positions and attempts",()=>{
    const scope={externalId:id,itemIndex:0,productId:1,optionId:2,fieldId:"dynamic:4"};
    const first=validraCartDocumentScopeLabel(scope);
    expect(first).not.toBe(validraCartDocumentScopeLabel({...scope,itemIndex:1}));
    expect(first).not.toBe(validraCartDocumentScopeLabel({...scope,externalId:"a5313197-166c-4b91-85c6-702505b18a51"}));
    expect(()=>validraCartDocumentScopeLabel({...scope,fieldId:"Documento"})).toThrow();
    expect(()=>validraCartDocumentScopeLabel({...scope,itemIndex:30})).toThrow();
    expect(validraAttemptStorageKey("(11) 99999-9999")).toBe(validraAttemptStorageKey("11999999999"));
  });
});
