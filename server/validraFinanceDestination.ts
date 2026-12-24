import { createCipheriv, createDecipheriv, hkdfSync, randomBytes } from "node:crypto";
import { z } from "zod";
import type { FinanceDestinationKind } from "../shared/validraFinanceDestination";

export const destinationKind = z.enum(["cpf","cnpj","email","phone","random"]);
const revision = z.string().uuid().nullable();
export const destinationChange = z.discriminatedUnion("action",[
  z.object({action:z.literal("save"),expectedRevision:revision,kind:destinationKind,key:z.string().min(1).max(128)}).strict(),
  z.object({action:z.literal("remove"),expectedRevision:revision}).strict(),
]);

// Local syntax only: neither ownership nor existence is established here.
export function normalizeDestination(kind: FinanceDestinationKind, raw: string): string {
  const value=raw.trim();
  if (!value || value.length>128 || /[\x00-\x1f\x7f]/.test(value)) throw Error("invalid_destination");
  if (kind==="cpf" || kind==="cnpj") {
    const formatted=kind==="cpf"?/^\d{3}\.\d{3}\.\d{3}-\d{2}$/:/^\d{2}\.\d{3}\.\d{3}\/\d{4}-\d{2}$/;
    const digits=kind==="cpf"?/^\d{11}$/:/^\d{14}$/;
    if (!digits.test(value) && !formatted.test(value)) throw Error("invalid_destination");
    const result=value.replace(/[./-]/g,"");
    if (/^(\d)\1+$/.test(result)) throw Error("invalid_destination");
    return result;
  }
  if (kind==="phone") {
    if (!/^\+?[\d ()-]+$/.test(value)) throw Error("invalid_destination");
    const number=value.replace(/[ ()-]/g,"");
    const result=/^\d{10,11}$/.test(number)?"+55"+number:number;
    if (!/^\+55[1-9]\d{9,10}$/.test(result)) throw Error("invalid_destination");
    return result;
  }
  if (kind==="email") {
    if (value.length>77 || !/^[A-Za-z0-9.!#$%&'*+/=?^_\x60{|}~-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)+$/.test(value)) throw Error("invalid_destination");
    return value;
  }
  if (kind==="random" && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value)) return value.toLowerCase();
  throw Error("invalid_destination");
}
export function maskDestination(kind: FinanceDestinationKind, key: string) {
  if (kind==="email") return key.slice(0,1)+"***@***";
  return "***"+key.slice(-4);
}
type Candidate = {kind:FinanceDestinationKind;key:string};
const candidateSchema=z.object({kind:destinationKind,key:z.string().min(1).max(77)}).strict();
function storageKey(secret:string) {
  if(secret.trim().length<32) throw Error("destination_storage_unavailable");
  // Domain separation: the admin JWT secret itself is never an AES key.
  return Buffer.from(hkdfSync("sha256",secret,Buffer.from("h2-finance-destination-v1"),Buffer.from("candidate-encryption"),32));
}
export function sealDestination(candidate:Candidate, secret:string, revision:string) {
  const key=normalizeDestination(candidate.kind,candidate.key);
  const iv=randomBytes(12);
  const cipher=createCipheriv("aes-256-gcm",storageKey(secret),iv);
  cipher.setAAD(Buffer.from("h2-destination-v1:"+revision));
  const encrypted=Buffer.concat([cipher.update(JSON.stringify({kind:candidate.kind,key}),"utf8"),cipher.final()]);
  return ["v1",iv.toString("hex"),cipher.getAuthTag().toString("hex"),encrypted.toString("hex")].join(".");
}
export function openDestination(value:string,secret:string,revision:string):Candidate {
  const parts=value.split(".");
  if(parts.length!==4||parts[0]!=="v1"||!/^[0-9a-f]{24}$/.test(parts[1])||!/^[0-9a-f]{32}$/.test(parts[2])||
    !/^(?:[0-9a-f]{2}){1,512}$/.test(parts[3]))throw Error("candidate_unreadable");
  const decipher=createDecipheriv("aes-256-gcm",storageKey(secret),Buffer.from(parts[1],"hex"));
  decipher.setAAD(Buffer.from("h2-destination-v1:"+revision));
  decipher.setAuthTag(Buffer.from(parts[2],"hex"));
  const decoded=candidateSchema.parse(JSON.parse(Buffer.concat([decipher.update(Buffer.from(parts[3],"hex")),decipher.final()]).toString("utf8")));
  if(normalizeDestination(decoded.kind,decoded.key)!==decoded.key)throw Error("candidate_unreadable");
  return decoded;
}
