import { afterEach, describe, expect, it, vi } from "vitest";

afterEach(()=>{vi.unstubAllEnvs();vi.unstubAllGlobals();vi.resetModules();});
describe("loan PIX inline attachment (no network)",()=>{
  it("serializes the CID for Resend and preserves the PDF and legacy attachment format",async()=>{
    vi.stubEnv("RESEND_API_KEY","fake-ci-only");
    vi.resetModules();
    const mock=vi.fn(async (_url:unknown,_init:RequestInit)=>({ok:true}));
    vi.stubGlobal("fetch",mock);
    const {sendMailDirect}=await import("../_core/sendMailDirect");
    await sendMailDirect({to:"client@example.test",subject:"Test",html:'<img src="cid:photo">',privateNotice:true,
      attachments:[{filename:"receipt.pdf",content:Buffer.from("pdf"),contentType:"application/pdf"},
        {filename:"photo.jpg",content:Buffer.from("photo"),contentType:"image/jpeg",cid:"photo"}]});
    const body=JSON.parse(String(mock.mock.calls[0][1].body));
    expect(body.attachments).toEqual([
      {filename:"receipt.pdf",content:Buffer.from("pdf").toString("base64")},
      {filename:"photo.jpg",content:Buffer.from("photo").toString("base64"),content_id:"photo",content_type:"image/jpeg"}
    ]);
  });
});
