import {beforeEach,describe,it,expect,vi} from "vitest";
import {readFileSync} from "node:fs";
const {getDb,autoProvisionH2AdsInstance,getH2AdsAutoWorkerStatus}=vi.hoisted(()=>({
  getDb:vi.fn(),autoProvisionH2AdsInstance:vi.fn(),getH2AdsAutoWorkerStatus:vi.fn(),
}));
vi.mock("./db",()=>({getDb}));
vi.mock("./h2adsAutoProvisioning",()=>({autoProvisionH2AdsInstance,getH2AdsAutoWorkerStatus}));
import {assignWalk1ToUnassignedH2AdsInstance,provisionH2AdsOrderInstance} from "./h2adsOrderWorkerAssignment";

function dbWith(rows:unknown[][]) {
  const onDuplicateKeyUpdate=vi.fn().mockResolvedValue(undefined);
  const values=vi.fn(()=>({onDuplicateKeyUpdate}));
  const insert=vi.fn(()=>({values}));
  const select=vi.fn(()=>({from:()=>({where:()=>({limit:async()=>rows.shift()??[]})})}));
  return {select,insert,values,onDuplicateKeyUpdate};
}
const online={found:true,online:true,id:7,name:"WALK1"};
describe("H2ADS pedido — atribuição isolada",()=>{
  beforeEach(()=>{
    vi.resetAllMocks();
    getH2AdsAutoWorkerStatus.mockResolvedValue(online);
  });
  it.each(["awaiting_proxy","proxy_failed","verifier_unavailable","worker_unavailable"])("atribui WALK1 após provisionamento %s sem repetir o motor",async status=>{
    const db=dbWith([[],[],[{workerId:7}]]);
    getDb.mockResolvedValue(db);
    autoProvisionH2AdsInstance.mockResolvedValue({status,instanceId:44,message:"Preparação pendente."});
    expect(await provisionH2AdsOrderInstance(44)).toMatchObject({status,workerId:7,instanceId:44});
    expect(autoProvisionH2AdsInstance).toHaveBeenCalledTimes(1);
    expect(db.values).toHaveBeenCalledWith({instanceId:44,workerId:7});
    expect(db.onDuplicateKeyUpdate).toHaveBeenCalledWith({set:{instanceId:44}});
  });
  it("preserva o sucesso original e não interfere na preparação enviada",async()=>{
    const result={status:"preparing",instanceId:44,workerId:7,proxyPoolId:31,message:"ok"};
    autoProvisionH2AdsInstance.mockResolvedValue(result);
    expect(await provisionH2AdsOrderInstance(44)).toEqual(result);
    expect(getDb).not.toHaveBeenCalled();
    expect(getH2AdsAutoWorkerStatus).not.toHaveBeenCalled();
  });
  it("recupera a atribuição mesmo após exceção do motor, sem repetir a operação",async()=>{
    getDb.mockResolvedValue(dbWith([[],[],[{workerId:7}]]));
    autoProvisionH2AdsInstance.mockRejectedValue(new Error("Falha de validação"));
    expect(await provisionH2AdsOrderInstance(44)).toMatchObject({status:"worker_unavailable",workerId:7});
    expect(autoProvisionH2AdsInstance).toHaveBeenCalledTimes(1);
  });
  it("atribui Worker cadastrado offline sem disparar preparação",async()=>{
    getH2AdsAutoWorkerStatus.mockResolvedValue({...online,online:false});
    const db=dbWith([[],[],[{workerId:7}]]);
    getDb.mockResolvedValue(db);
    expect(await assignWalk1ToUnassignedH2AdsInstance(44)).toEqual({workerId:7,online:false});
    expect(autoProvisionH2AdsInstance).not.toHaveBeenCalled();
  });
  it("não troca outro Worker nem toca em histórico operacional",async()=>{
    const db=dbWith([[{workerId:8}]]);
    getDb.mockResolvedValue(db);
    await expect(assignWalk1ToUnassignedH2AdsInstance(44)).rejects.toThrow("outro Worker");
    expect(db.insert).not.toHaveBeenCalled();
    const withRun=dbWith([[],[{id:2}]]);
    getDb.mockResolvedValue(withRun);
    await expect(assignWalk1ToUnassignedH2AdsInstance(44)).rejects.toThrow("histórico operacional");
    expect(withRun.insert).not.toHaveBeenCalled();
  });
  it("não anuncia sucesso se houver atribuição concorrente a outro Worker",async()=>{
    getDb.mockResolvedValue(dbWith([[],[],[{workerId:8}]]));
    const result={status:"awaiting_proxy",instanceId:44,message:"Fila vazia"};
    autoProvisionH2AdsInstance.mockResolvedValue(result);
    expect(await provisionH2AdsOrderInstance(44)).toEqual(result);
  });
  it("mantém uma atribuição já confirmada a WALK1 sem nova escrita",async()=>{
    const db=dbWith([[{workerId:7}]]);
    getDb.mockResolvedValue(db);
    expect(await assignWalk1ToUnassignedH2AdsInstance(44)).toEqual({workerId:7,online:true});
    expect(db.insert).not.toHaveBeenCalled();
  });
  it("preserva falha original se não houver WALK1 ativo",async()=>{
    getDb.mockResolvedValue(dbWith([]));
    getH2AdsAutoWorkerStatus.mockResolvedValue({found:false,online:false,id:null,name:"WALK1"});
    const result={status:"awaiting_proxy",instanceId:44,message:"Fila vazia"};
    autoProvisionH2AdsInstance.mockResolvedValue(result);
    expect(await provisionH2AdsOrderInstance(44)).toEqual(result);
  });
  it("conecta apenas a criação do pedido e o botão ADM, sem alterar rotação",()=>{
    const router=readFileSync("server/routers/h2ads.ts","utf8");
    expect(router).toContain("const provision = await provisionH2AdsOrderInstance(id)");
    expect(router).toContain("assignWalk1Unassigned: adminProcedure");
    expect(router).toContain("await rotateH2AdsInstanceProxy(input.instanceId)");
    const ui=readFileSync("client/src/components/OrderH2AdsBrowserShortcut.tsx","utf8");
    expect(ui).toContain("ATRIBUIR WALK1");
    expect(ui).toContain("!linkedAssignment && !linkedRun && walk1");
    expect(ui).toContain("disabled={!readyToOpen || pending}");
  });
});
