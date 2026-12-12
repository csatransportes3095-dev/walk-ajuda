import sharp from "sharp";
import { TRPCError } from "@trpc/server";
import { isShareImageSize, SHARE_IMAGE_MAX_BYTES } from "../shared/shareImageComposition";

// Only the sharing upload accepts these output sizes. Existing stored previews
// are not rewritten, and the separate favicon/PWA pipeline is not involved.
export async function validateShareImageUpload(base64:string,mimeType:string){
  const bad=(message:string):never=>{throw new TRPCError({code:"BAD_REQUEST",message});};
  if(!base64||base64.length>Math.ceil(SHARE_IMAGE_MAX_BYTES/3)*4||!/^[A-Za-z0-9+/]+={0,2}$/.test(base64))
    return bad("Imagem inválida ou maior que 5 MB.");
  const buffer=Buffer.from(base64,"base64");
  if(!buffer.length||buffer.length>SHARE_IMAGE_MAX_BYTES)return bad("A miniatura deve ter no máximo 5 MB.");
  try{
    const decoder=sharp(buffer,{limitInputPixels:1080*1080,failOn:"error",animated:false});
    const meta=await decoder.metadata();
    if(!isShareImageSize(meta.width,meta.height)||(meta.pages??1)>1)
      return bad("Use 1080 × 1080 px para logo ou 1200 × 630 px para banner. O editor gera essas medidas.");
    const formats:Record<string,string>={"image/jpeg":"jpeg","image/png":"png","image/webp":"webp"};
    const expected=formats[mimeType];
    if(!expected||meta.format!==expected)return bad("Formato de imagem inválido.");
    // Force decoding, not just reading the header.
    await decoder.raw().toBuffer();
    return {buffer,width:meta.width!,height:meta.height!};
  }catch(error){
    if(error instanceof TRPCError)throw error;
    return bad("Não foi possível abrir a miniatura. Confira o formato e a medida.");
  }
}
