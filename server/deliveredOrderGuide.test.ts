import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { canonicalizeGuideImages, guideImageSlug } from "./deliveredOrderGuideImages";

const admin = readFileSync("client/src/pages/AdminOrders.tsx", "utf8");
const editor = readFileSync("client/src/components/OrderDeliveredGuide.tsx", "utf8");
const page = readFileSync("client/src/pages/DeliveredOrderGuidePage.tsx", "utf8");
const router = readFileSync("server/routers/deliveredOrderGuide.ts", "utf8");
const app = readFileSync("client/src/App.tsx", "utf8");
const api = readFileSync("server/routers.ts", "utf8");

describe("Pedido Entregue: orientações visuais por pedido", () => {
  it("cadastra o texto e as imagens uma única vez, mas cria token separado por pedido", () => {
    expect(router).toContain("getGlobal: adminProcedure");
    expect(router).toContain("saveGlobal: adminProcedure");
    expect(router).toContain("publishGlobal: adminProcedure");
    expect(router).toContain("createLinkForOrder: adminProcedure");
    expect(router).toContain("getByOrder(input.registrationId, input.subOrderIndex)");
    expect(router).toContain("randomBytes(24)");
    expect(editor).toContain("GERAR LINK INDIVIDUAL DESTE PEDIDO");
    expect(editor).toContain("getForOrder.useQuery(orderKey");
    expect(editor).toContain('publicSiteUrl("/pedido-entregue/" + orderRecord.token)');
    expect(editor).not.toContain('publicSiteUrl("/pedido-entregue")');
  });
  it("abre apenas por token individual e usa o conteúdo global publicado", () => {
    expect(page).toContain('useRoute("/pedido-entregue/:token")');
    expect(page).toContain("getPublic.useMutation(");
    expect(page).not.toContain("getPublicGlobal");
    expect(router).toContain("const record = await getByToken(input.token)");
    expect(router).toContain("publicGlobalGuide(global)");
    expect(router).not.toContain("getPublicGlobal:");
  });
  it("não cria perguntas nem altera status do pedido", () => {
    expect(router).not.toContain("addOrderStatus");
    expect(page).not.toContain("saveAnswer");
  });

  it("insere terceiro botão ao lado das confirmações nas duas visões do ADM", () => {
    expect(admin.match(/<OrderDeliveredGuide/g)?.length).toBe(2);
    expect(admin).toContain('import OrderPhotoConfirmation');
    expect(admin).toContain('import OrderConfirmation');
  });
  it("tem editor de imagens/prints e textos, sem questionário nem alterar status", () => {
    expect(editor).toContain("ADICIONAR FOTO OU PRINT");
    expect(editor).toContain("ADICIONAR BLOCO");
    expect(editor).toContain("SALVAR ORIENTAÇÕES");
    expect(editor).toContain("/api/upload/admin-image");
    expect(router).not.toContain("addOrderStatus");
    expect(router).not.toContain("orderStatus");
    expect(page).not.toContain("saveAnswer");
  });
  it("mantém o guia em rascunho até publicar e limita acesso ao token publicado", () => {
    expect(router).toContain("status VARCHAR(16) NOT NULL DEFAULT 'draft'");
    expect(router).toContain("status='published' LIMIT 1");
    expect(router).toContain("getPublic: publicProcedure");
    expect(router).toContain("publish: adminProcedure");
    expect(router).toContain("unpublish: adminProcedure");
    expect(router).toContain("randomBytes(24)");
  });
  it("registra rota pública isolada e envio por WhatsApp", () => {
    expect(app).toContain('path={"/pedido-entregue/:token"}');
    expect(app).toContain("isDeliveredGuideRoute");
    expect(api).toContain("deliveredOrderGuide: deliveredOrderGuideRouter");
    expect(editor).toContain("buildWhatsappMessageUrl");
    expect(editor).toContain("COPIAR");
  });
});

describe("Canonical image-library references for admin content",()=>{
  const direct="https://midia.h2colombiano.com/fixture/illustration.png";
  const alias="https://h2colombiano.com/foto/fixture-illustration";
  const allowed=(value:string)=>value===direct;
  const row={slug:"fixture-illustration",url:direct,mimeType:"image/png"};
  const block={id:"fixture",mediaType:"image",imageUrl:alias,title:"Fixture"};
  it("normalizes a registered image alias while preserving block metadata and direct URLs",async()=>{
    let calls=0;
    const input=[block,{...block,id:"second"},{...block,id:"direct",imageUrl:direct},{...block,id:"video",mediaType:"video",imageUrl:""},{...block,id:"text",imageUrl:""}];
    const result=await canonicalizeGuideImages(input,allowed,async slug=>{calls++;expect(slug).toBe(row.slug);return [row];});
    expect(result).toEqual({ok:true,blocks:[{...block,imageUrl:direct},{...block,id:"second",imageUrl:direct},...input.slice(2)]});
    expect(calls).toBe(1);
    expect(input[0].imageUrl).toBe(alias);
    expect(guideImageSlug("https://www.h2colombiano.com/foto/fixture-illustration")).toBe(row.slug);
  });
  it("rejects external hosts, lookalikes, protected paths, query strings and encoded aliases without looking them up",async()=>{
    for(const url of ["http://h2colombiano.com/foto/fixture-illustration","https://h2colombiano.com.evil.test/foto/fixture-illustration","https://evil.test/foto/fixture-illustration","https://h2colombiano.com/admin/fixture","https://h2colombiano.com/foto/fixture-illustration?url=external","https://h2colombiano.com/foto/%66ixture-illustration","https://h2colombiano.com/foto/../fixture-illustration","https://h2colombiano.com/foto/fixture-illustration#test","https://h2colombiano.com:443/foto/fixture-illustration"]){
      expect(guideImageSlug(url)).toBeNull();
      expect(await canonicalizeGuideImages([{...block,imageUrl:url}],allowed,async()=>{throw Error("unexpected lookup");})).toEqual({ok:false,index:0});
    }
  });
  it("rejects missing, ambiguous, mismatched, nonimage and untrusted library entries without mutating input",async()=>{
    for(const rows of [[],[row,row],[{...row,slug:"Fixture-illustration"}],[{...row,mimeType:"video/mp4"}],[{...row,mimeType:"image/svg+xml"}],[{...row,url:"https://evil.test/image.png"}],[{...row,url:alias}],[{...row,url:""}]]){
      expect(await canonicalizeGuideImages([{...block,imageUrl:direct},block],allowed,async()=>rows)).toEqual({ok:false,index:1});
      expect(block.imageUrl).toBe(alias);
    }
  });
  it("keeps the strict schema and admin gate ahead of the existing save",()=>{
    const save=router.slice(router.indexOf("saveGlobal: adminProcedure"),router.indexOf("publishGlobal: adminProcedure"));
    expect(save).toContain("canonicalizeGuideImages(input.blocks, allowedImageUrl");
    expect(save).toContain("globalGuideInputSchema.safeParse");
    expect(save.indexOf("globalGuideInputSchema.safeParse")).toBeLessThan(save.indexOf("return saveGlobalGuide("));
    expect(router).toContain("globalGuideStoredSchema = globalGuideInputSchema.safeExtend");
  });
});
