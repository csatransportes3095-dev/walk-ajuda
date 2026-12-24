import { afterEach, describe, expect, it, vi } from "vitest";
import express from "express";
import jwt from "jsonwebtoken";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import { readFileSync } from "node:fs";
import { destinationChange, maskDestination, normalizeDestination, openDestination, sealDestination } from "./validraFinanceDestination";
import { registerValidraFinanceDestinationRoute } from "./validraFinanceDestinationRoute";
import type { FinanceDestinationView } from "../shared/validraFinanceDestination";
const secret="finance-candidate-test-secret-not-production";
const revision="12345678-1234-4234-9234-123456789abc";
const candidate={kind:"email" as const,key:"fixture-recipient@example.test"};
const blank:FinanceDestinationView={revision:null,candidate:null,storageIssue:null,bankVerified:false,payoutEnabled:false};
describe("Finance recipient candidate - local only",()=>{
  it("normalizes local key types without asserting bank ownership",()=>{
    expect(normalizeDestination("cpf","123.456.789-09")).toBe("12345678909");
    expect(normalizeDestination("cnpj","12.345.678/0001-90")).toBe("12345678000190");
    expect(normalizeDestination("phone","(11) 99999-0000")).toBe("+5511999990000");
    expect(normalizeDestination("phone","+55 (11) 99999-0000")).toBe("+5511999990000");
    expect(normalizeDestination("email",candidate.key)).toBe(candidate.key);
    expect(normalizeDestination("random",revision.toUpperCase())).toBe(revision);
  });
  it("rejects malformed and cross-type keys",()=>{
    for(const [kind,value] of [["cpf","11111111111"],["cpf","1.2.3.4.5.6.7.8.9.0.9"],["cnpj","123"],["phone","123"],["email","bad@invalid"],["email","x@x.test\nfoo"],["random","not-uuid"]] as const)
      expect(()=>normalizeDestination(kind,value)).toThrow("invalid_destination");
  });
  it("stores authenticated ciphertext with a random nonce and masks responses",()=>{
    const a=sealDestination(candidate,secret,revision);
    const b=sealDestination(candidate,secret,revision);
    expect(a).not.toContain(candidate.key);
    expect(a).not.toBe(b);
    expect(openDestination(a,secret,revision)).toEqual(candidate);
    expect(maskDestination(candidate.kind,candidate.key)).toBe("f***@***");
    expect(maskDestination("cpf","12345678909")).toBe("***8909");
    expect(()=>sealDestination(candidate,"weak",revision)).toThrow("destination_storage_unavailable");
  });
  it("refuses ciphertext tampering, revision swapping and wrong secrets",()=>{
    const sealed=sealDestination(candidate,secret,revision);
    const other=sealed.slice(0,-1)+(sealed.endsWith("0")?"1":"0");
    expect(()=>openDestination(other,secret,revision)).toThrow();
    expect(()=>openDestination(sealed,secret+"different",revision)).toThrow();
    expect(()=>openDestination(sealed,secret,"12345678-1234-4234-9234-123456789abd")).toThrow();
  });
  it("does not accept bank verification or payout activation from the caller",()=>{
    const request={action:"save",expectedRevision:null,...candidate};
    expect(destinationChange.safeParse(request).success).toBe(true);
    expect(destinationChange.safeParse({...request,bankVerified:true}).success).toBe(false);
    expect(destinationChange.safeParse({...request,payoutEnabled:true}).success).toBe(false);
    expect(destinationChange.safeParse({action:"send",...candidate}).success).toBe(false);
    for(const file of ["server/validraFinanceDestination.ts","server/validraFinanceDestinationStore.ts","server/validraFinanceDestinationRoute.ts"]){
      const code=readFileSync(file,"utf8");expect(code).not.toContain("/v1/payouts");expect(code).not.toMatch(/\bfetch\s*\(/);
    }
  });
});
let server:Server|undefined;
afterEach(async()=>{if(server)await new Promise<void>(r=>server!.close(()=>r()));server=undefined;vi.unstubAllEnvs();});
it("protects read and write with admin JWT and write origin, rejects unknown actions and parser leakage",async()=>{
  vi.stubEnv("JWT_SECRET",secret);
  const read=vi.fn(async()=>blank);
  const change=vi.fn(async()=>blank);
  const app=express();registerValidraFinanceDestinationRoute(app,{read,change});
  server=app.listen(0,"127.0.0.1");await new Promise<void>(r=>server!.once("listening",r));
  const url="http://127.0.0.1:"+(server.address() as AddressInfo).port+"/api/admin/validra-finance/destination-candidate";
  const cookie="admin_token="+jwt.sign({role:"admin",sub:"test"},secret);
  const user="admin_token="+jwt.sign({role:"user",sub:"test"},secret);
  expect((await fetch(url)).status).toBe(403);
  expect((await fetch(url,{headers:{cookie:user}})).status).toBe(403);
  expect(read).not.toHaveBeenCalled();
  const get=await fetch(url,{headers:{cookie}});expect(get.status).toBe(200);expect(get.headers.get("cache-control")).toContain("no-store");
  expect(await get.json()).toEqual(blank);
  const headers={cookie,"Content-Type":"application/json","X-H2-Finance-Control":"1",Origin:"https://h2colombiano.com"};
  const payload={action:"save",expectedRevision:null,...candidate};
  for(const denied of [{...headers,cookie:user},{...headers,Origin:"https://other.example.test"},{...headers,"X-H2-Finance-Control":""}]){
    expect((await fetch(url,{method:"POST",headers:denied,body:JSON.stringify(payload)})).status).toBe(403);
  }
  expect((await fetch(url,{method:"POST",headers,body:JSON.stringify({...payload,payoutEnabled:true})})).status).toBe(400);
  const malformed=await fetch(url,{method:"POST",headers,body:'{"key":"fixture-recipient@example.test",'});
  expect(malformed.status).toBe(400);expect(await malformed.text()).not.toContain(candidate.key);
  expect(change).not.toHaveBeenCalled();
  const valid=await fetch(url,{method:"POST",headers,body:JSON.stringify(payload)});
  expect(valid.status).toBe(200);expect(await valid.json()).toEqual(blank);expect(change).toHaveBeenCalledTimes(1);
});
