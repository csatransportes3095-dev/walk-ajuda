import { randomUUID } from "node:crypto";
import sharp from "sharp";
import { TRPCError } from "@trpc/server";
import { getDb, getSetting, upsertSetting } from "./db";
import { storagePut } from "./storage";
import { H2_BROWSER_ICON_FILES, H2_BROWSER_ICON_KINDS, H2_DEFAULT_IDENTITY, h2BrowserIconVersion, type H2BrowserIconKind, type H2BrowserIdentity } from "../shared/h2BrowserIdentity";

const MAX_INPUT_BYTES=5*1024*1024;
const ALLOWED_FORMATS=new Set(["png","jpeg","webp"]);
const settingKey=(kind:H2BrowserIconKind)=>"h2_browser_identity_"+kind+"_version";
export const h2BrowserStorageKey=(kind:H2BrowserIconKind,version:string,file:string)=>"h2-browser-identity/"+kind+"/"+version+"/"+file;

export async function getH2BrowserIdentity():Promise<H2BrowserIdentity>{
  const [favicon,pwa]=await Promise.all(H2_BROWSER_ICON_KINDS.map(kind=>getSetting(settingKey(kind))));
  return {favicon:h2BrowserIconVersion(favicon),pwa:h2BrowserIconVersion(pwa)};
}
export async function readH2BrowserIdentityOrDefault():Promise<H2BrowserIdentity>{
  try{return await getH2BrowserIdentity()}catch{return {...H2_DEFAULT_IDENTITY}}
}
function invalidImage(message:string):never{
  throw new TRPCError({code:"BAD_REQUEST",message});
}
export async function generateH2BrowserIcons(kind:H2BrowserIconKind,base64:string):Promise<Record<string,Buffer>>{
  if(base64.length>Math.ceil(MAX_INPUT_BYTES/3)*4||!base64||!/^[A-Za-z0-9+/]+={0,2}$/.test(base64))invalidImage("Envie uma imagem JPG, PNG ou WEBP de até 5 MB.");
  const source=Buffer.from(base64,"base64");
  if(!source.length||source.length>MAX_INPUT_BYTES)invalidImage("Imagem inválida ou maior que 5 MB.");
  let square:Buffer;
  try{
    const input=sharp(source,{limitInputPixels:512*512,failOn:"error",animated:false});
    const meta=await input.metadata();
    if(!ALLOWED_FORMATS.has(meta.format||"")||meta.width!==512||meta.height!==512||(meta.pages??1)>1)invalidImage("Envie uma imagem estática quadrada de exatamente 512 × 512 pixels.");
    square=await input.rotate().toColourspace("srgb").png().toBuffer();
  }catch(error){
    if(error instanceof TRPCError)throw error;
    invalidImage("Não foi possível abrir a imagem. Use JPG, PNG ou WEBP estático de 512 × 512 pixels.");
  }
  const entries=await Promise.all(H2_BROWSER_ICON_FILES[kind].map(async file=>{
    const size=Number(file.replace("maskable-","").replace(".png",""));
    // An opaque padded version keeps the logo inside the safe maskable circle.
    const maskable=file.startsWith("maskable-");
    const png=maskable
      ? await sharp(square).resize(Math.floor(size*0.56),Math.floor(size*0.56)).extend({top:Math.floor((size-Math.floor(size*0.56))/2),bottom:Math.ceil((size-Math.floor(size*0.56))/2),left:Math.floor((size-Math.floor(size*0.56))/2),right:Math.ceil((size-Math.floor(size*0.56))/2),background:"#0a0a1a"}).flatten({background:"#0a0a1a"}).png().toBuffer()
      : await sharp(square).resize(size,size,{fit:"fill"}).png().toBuffer();
    return [file,png] as const;
  }));
  return Object.fromEntries(entries);
}
export async function publishH2BrowserIcon(kind:H2BrowserIconKind,base64:string):Promise<H2BrowserIdentity>{
  if(!await getDb())throw new TRPCError({code:"INTERNAL_SERVER_ERROR",message:"Configurações indisponíveis. Nenhuma imagem foi publicada."});
  const images=await generateH2BrowserIcons(kind,base64);
  const version=randomUUID().replace(/-/g,"");
  // A single setting is committed only after every variant is uploaded.
  // Existing assets and the other icon type are not touched.
  await Promise.all(Object.entries(images).map(([file,buffer])=>storagePut(h2BrowserStorageKey(kind,version,file),buffer,"image/png")));
  await upsertSetting(settingKey(kind),version);
  const result=await getH2BrowserIdentity();
  if(result[kind]!==version)throw new TRPCError({code:"CONFLICT",message:"A configuração mudou durante a publicação. Atualize o painel e confira a versão publicada."});
  return result;
}
export async function restoreH2BrowserIcon(kind:H2BrowserIconKind):Promise<H2BrowserIdentity>{
  if(!await getDb())throw new TRPCError({code:"INTERNAL_SERVER_ERROR",message:"Configurações indisponíveis."});
  await upsertSetting(settingKey(kind),"default");
  const result=await getH2BrowserIdentity();
  if(result[kind]!=="default")throw new TRPCError({code:"CONFLICT",message:"A configuração mudou. Atualize o painel."});
  return result;
}
