import {afterEach,describe,expect,it,vi} from "vitest";
import {createHash,createHmac} from "node:crypto";
import {exerciseSandboxSubmission} from "./validraFinanceSandboxProtocol";
import {parseOfficialPreview,planSimulation,type SimulationEvidence} from "./validraFinancePayoutSimulation";
const now=Date.parse("2026-12-26T12:00:00Z"),stamp=new Date(now).toISOString();
const preview={id:"pvw_"+"a".repeat(32),status:"ready",recipient:{name:"FIXTURE",document_masked:"***.123.456-**",institution_name:"BANCO FIXTURE",ispb:"12345678"},ownership:"own",new_destination:false,amount:"99.50",fee:"0.50",total:"100.00",checks:{within_limits:true,balance_covers_fee:true,max_sendable:"99.50"},expires_at:"2026-12-26T12:10:00Z"};
const evidence:SimulationEvidence={mode:"simulation",role:"holder",writeScope:true,readScope:true,mandateConfirmed:false,cooldownUntilMs:now-1000,checkedAtMs:now,availableCents:10000,institutionAvailableCents:10000,reserveCents:0,maxOrderCents:10000};
const input={cycleId:"b".repeat(64),rawPreview:preview,expectedAmountCents:9950,confirmedPreviewHash:parseOfficialPreview(preview,9950,now).confirmationHash,evidence,nowMs:now};
const plan=planSimulation(input),id="pay_"+"c".repeat(32);
const observation={id,status:"processing",amount:"99.50",fee:"0.50",recipient:preview.recipient,ownership:"own",end_to_end_id:null,created_at:stamp,updated_at:stamp};
const response={status:202,location:"/v1/payouts/"+id,body:observation};
function ledger(created=true){return {reserve:vi.fn(async()=>({created,orderId:plan.orderId,orderKey:plan.orderKey,state:"reserved"})),acknowledgeFixture:vi.fn(async()=>"reserved"),recordObservation:vi.fn(async()=>"reserved"),markReview:vi.fn(async()=>"review")};}
afterEach(()=>vi.unstubAllEnvs());
describe("Isolated payout submission protocol rehearsal",()=>{
  it("reserves first, signs exact body and binds the accepted observation without marking paid",async()=>{
    const l=ledger(),send=vi.fn(async()=>response);
    expect(await exerciseSandboxSubmission(input,l,send)).toEqual({state:"processing",orderId:plan.orderId});
    expect(l.reserve.mock.invocationCallOrder[0]).toBeLessThan(send.mock.invocationCallOrder[0]);
    const req=(send.mock.calls as unknown as [{path:string;method:string;body:string;headers:Record<string,string>}][])[0][0];
    expect(req.path).toBe("/v1/payouts");expect(req.method).toBe("POST");
    expect(req.body).toBe(JSON.stringify({preview_id:preview.id,amount:"99.50"}));
    expect(req.headers["Idempotency-Key"]).toBe(plan.orderKey);expect(req.headers).not.toHaveProperty("Authorization");
    const t=Math.floor(now/1000),hash=createHash("sha256").update(req.body).digest("hex");
    expect(req.headers["Validra-Request-Signature"]).toBe("t="+t+",v1="+createHmac("sha256","vps_ABCDEFGHIJKLMNOPQRSTUVWXYZ234567ABCDEFGHIJKLMNOPQRST").update([t,"POST","/v1/payouts",plan.orderKey,hash].join(".")).digest("hex"));
    expect(l.acknowledgeFixture).toHaveBeenCalledWith(plan.orderId,id);expect(l.recordObservation).toHaveBeenCalledWith(plan.orderId,observation,now);expect(l.markReview).not.toHaveBeenCalled();
  });
  it("preserves pending approval as pending rather than a settlement or retry",async()=>{
    const l=ledger(),send=vi.fn(async()=>({...response,body:{...observation,status:"pending_approval"}}));
    expect(await exerciseSandboxSubmission(input,l,send)).toMatchObject({state:"pending_approval"});expect(send).toHaveBeenCalledTimes(1);
  });
  it("never submits when the durable reservation already exists",async()=>{
    const l=ledger(false),send=vi.fn(async()=>response);
    expect(await exerciseSandboxSubmission(input,l,send)).toMatchObject({state:"already_reserved"});expect(send).not.toHaveBeenCalled();
  });
  it("fences uncertain, refused, contradictory or malformed acknowledgments",async()=>{
    for(const reply of [{...response,status:503},{...response,location:"/v1/payouts/other"},{...response,body:{...observation,fee:"0.51"}},{...response,body:{...observation,status:"settled"}},{...response,body:{...observation,recipient:{...observation.recipient,name:"OTHER"}}}]){
      const l=ledger(),send=vi.fn(async()=>reply);
      expect(await exerciseSandboxSubmission(input,l,send)).toMatchObject({state:"review"});expect(l.markReview).toHaveBeenCalledWith(plan.orderId);expect(l.acknowledgeFixture).not.toHaveBeenCalled();expect(send).toHaveBeenCalledTimes(1);
    }
    const l=ledger(),send=vi.fn(async()=>{throw Error("fixture timeout");});expect(await exerciseSandboxSubmission(input,l,send)).toMatchObject({state:"review"});expect(send).toHaveBeenCalledTimes(1);
  });
  it("does not submit without confirmation or outside test mode",async()=>{
    const l=ledger(),send=vi.fn(async()=>response);
    await expect(exerciseSandboxSubmission({...input,confirmedPreviewHash:null},l,send)).rejects.toThrow("recipient_not_confirmed");
    vi.stubEnv("NODE_ENV","production");await expect(exerciseSandboxSubmission(input,l,send)).rejects.toThrow("fixture_only");expect(l.reserve).not.toHaveBeenCalled();expect(send).not.toHaveBeenCalled();
  });
});
