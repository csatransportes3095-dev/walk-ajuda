import {describe,it,expect,vi} from "vitest";
import {runValidraWorkerStage,validraWorkerDiagnostic} from "./validraWorkerDiagnostics";

describe("sanitized payment recovery diagnostics",()=>{
  it("identifies nested database errors without disclosing SQL or customer data",()=>{
    const error={message:"SELECT private_snapshot FROM customer WHERE phone = 'fixture-private-phone'",cause:{code:"ER_UNKNOWN_ERROR",errno:1105,message:"SKIP LOCKED is not supported; fixture-private-phone"}};
    const result=validraWorkerDiagnostic("recovery.claim",error);
    expect(result).toEqual({stage:"recovery.claim",category:"unsupported_lock",code:"ER_UNKNOWN_ERROR",errno:1105,httpStatus:null});
    expect(JSON.stringify(result)).not.toMatch(/fixture-private|SELECT|customer|snapshot/i);
  });
  it("never echoes arbitrary codes, identifiers, provider messages or SQL parameters",()=>{
    const error={code:"SECRET_CUSTOMER_ID",status:503,message:"provider returned fixture-secret",requestId:"fixture-token",sql:"fixture-sql"};
    expect(validraWorkerDiagnostic("cart.provider_get",error)).toEqual({stage:"cart.provider_get",category:"provider_http",code:"UNKNOWN",errno:null,httpStatus:503});
  });
  it("preserves the successful result and does not retry a failed operation",async()=>{
    const work=vi.fn().mockResolvedValue(42);
    expect(await runValidraWorkerStage("cart.claim",work)).toBe(42);
    expect(work).toHaveBeenCalledOnce();
    const error=Object.assign(new Error("fixture-sensitive-value"),{code:"ER_NO_SUCH_TABLE",errno:1146});
    const fail=vi.fn().mockRejectedValue(error);
    const log=vi.spyOn(console,"warn").mockImplementation(()=>{});
    try{
      await expect(runValidraWorkerStage("recovery.storage",fail)).rejects.toBe(error);
      expect(fail).toHaveBeenCalledOnce();
      expect(log).toHaveBeenCalledWith("[ValidraPay] worker stage failed",{stage:"recovery.storage",category:"schema",code:"ER_NO_SUCH_TABLE",errno:1146,httpStatus:null});
      expect(JSON.stringify(log.mock.calls)).not.toContain("fixture-sensitive-value");
    }finally{log.mockRestore();}
  });
});
