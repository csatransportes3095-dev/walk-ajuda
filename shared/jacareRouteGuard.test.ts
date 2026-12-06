import { describe,it,expect } from "vitest";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
const script=readFileSync(new URL("../client/public/route-fallback-guard-v1.js",import.meta.url),"utf8");
function redirects(pathname:string){
  const targets:string[]=[];
  runInNewContext(script,{URL,window:{location:{pathname,origin:"https://h2colombiano.com",search:"",hash:"",replace:(s:string)=>targets.push(s)}}});
  return targets;
}
describe("Jacaré legacy route fallback",()=>{
  it.each(["/jacar%C3%A9","/jacaré","/jacare","/jacar%C3%A9/","/jacare/","/JACAR%C3%89"])("allows %s",path=>expect(redirects(path)).toEqual([]));
  it("still redirects unknown routes",()=>expect(redirects("/unknown-route")).toEqual(["https://h2colombiano.com/login?rota_invalida=%2Funknown-route"]));
  it("preserves protected admin routes",()=>expect(redirects("/admin/settings")).toEqual([]));
});
