import { beforeEach,describe,expect,it,vi } from "vitest";
const mocks=vi.hoisted(()=>({execute:vi.fn(),fetchCharge:vi.fn(),isPaid:vi.fn(),ensureStorage:vi.fn()}));
vi.mock("./validraAttemptStorage",()=>({ensureValidraAttemptStorage:mocks.ensureStorage,reserveValidraAttempt:vi.fn(),fetchBoundValidraCharge:mocks.fetchCharge}));
vi.mock("./validraCheckout",()=>({validraPurchaseDigest:()=>"digest"}));
vi.mock("./validraPilot",()=>({claimValidraPilot:vi.fn(),ensureValidraPilotStorage:vi.fn(),validraPilotEnabled:vi.fn()}));
vi.mock("./validraPay",()=>({ValidraPayClient:vi.fn(),validraChargeIsPaid:mocks.isPaid,validraApiConfigured:vi.fn()}));
import { recoverOwnedBoundValidraPayment } from "./validraPaymentRecovery";
const snapshot={version:1,input:{validraAttemptId:"old-payment",phone:"customer"},pricing:{customerId:1,phone:"customer",amountCents:500,service:"Test",nameOption:"Test",price:"R$ 5,00"},audioDrafts:[],promotionalOrderAtCheckout:false,couponAppliedAtCheckout:false};
const row={external_id:"old-payment",customer_id:1,amount_cents:500,purchase_digest:"digest",registration_id:null,attempt_state:"pending",state:"pending",snapshot_json:JSON.stringify(snapshot),lease_token:null};
describe("recover existing bound Pix when checkout is blocked",()=>{
 beforeEach(()=>{vi.resetAllMocks();mocks.ensureStorage.mockResolvedValue({execute:mocks.execute});mocks.execute.mockResolvedValueOnce([]).mockResolvedValueOnce([[row]]);mocks.fetchCharge.mockResolvedValue({id:"existing-charge"});});
 it("verifies existing charge and only unlocks after original order completed",async()=>{
   mocks.execute.mockResolvedValueOnce([{affectedRows:1}]).mockResolvedValueOnce([[{attempt_state:"consumed",state:"complete"}]]).mockResolvedValueOnce([]);
   mocks.isPaid.mockReturnValue(true);
   const resume=vi.fn().mockResolvedValue({});
   expect(await recoverOwnedBoundValidraPayment("old-payment",1,resume)).toBe(true);
   expect(mocks.fetchCharge).toHaveBeenCalledWith("old-payment",1);
   expect(resume).toHaveBeenCalledOnce();
 });
 it("does not complete an unpaid charge",async()=>{
   mocks.execute.mockResolvedValueOnce([{affectedRows:1}]).mockResolvedValueOnce([]);
   mocks.isPaid.mockReturnValue(false);
   const resume=vi.fn();
   expect(await recoverOwnedBoundValidraPayment("old-payment",1,resume)).toBe(false);
   expect(resume).not.toHaveBeenCalled();
 });
 it("does not query the provider if a worker already owns the lease",async()=>{
   mocks.execute.mockResolvedValueOnce([{affectedRows:0}]);
   const resume=vi.fn();
   expect(await recoverOwnedBoundValidraPayment("old-payment",1,resume)).toBe(false);
   expect(mocks.fetchCharge).not.toHaveBeenCalled();
   expect(resume).not.toHaveBeenCalled();
 });
 it("does not unlock a paid charge whose original order failed to complete",async()=>{
   mocks.execute.mockResolvedValueOnce([{affectedRows:1}]).mockResolvedValueOnce([[{attempt_state:"pending",state:"pending"}]]).mockResolvedValueOnce([]);
   mocks.isPaid.mockReturnValue(true);
   const resume=vi.fn().mockResolvedValue({});
   expect(await recoverOwnedBoundValidraPayment("old-payment",1,resume)).toBe(false);
 });
});
