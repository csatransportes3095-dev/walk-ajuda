import { describe, expect, it } from "vitest";
import sharp from "sharp";
import { SHARE_IMAGE_FORMATS, SHARE_IMAGE_SIZES, SHARE_IMAGE_DEFAULT_FORMAT, shareImageContainRect } from "../shared/shareImageComposition";
import { validateShareImageUpload } from "./shareImageUpload";
import { SHARE_PREVIEW_PROFILE_IDS, getSharePreviewProfileSettingKeys, resolveSharePreviewProfileFromSettings } from "./sharePreviewProfiles";
import { injectOgMeta } from "./_core/vite";

describe("miniatura com logo inteiro",()=>{
  it("usa quadrado como padrão e conserva todos os pixels dentro da região central dos dois formatos",()=>{
    expect(SHARE_IMAGE_DEFAULT_FORMAT).toBe("square");
    for(const format of SHARE_IMAGE_FORMATS){
      const {width,height}=SHARE_IMAGE_SIZES[format],side=Math.min(width,height);
      for(const [w,h] of [[512,512],[1400,500],[500,1400],[128,256],[2000,100]]){
        const r=shareImageContainRect(w,h,format);
        expect(r.x).toBeGreaterThanOrEqual((width-side)/2);
        expect(r.y).toBeGreaterThanOrEqual((height-side)/2);
        expect(r.x+r.width).toBeLessThanOrEqual((width+side)/2);
        expect(r.y+r.height).toBeLessThanOrEqual((height+side)/2);
        expect(r.width).toBeGreaterThan(0);expect(r.height).toBeGreaterThan(0);
        expect(Math.abs(r.width-r.height*w/h)).toBeLessThanOrEqual(Math.max(1,w/h));
      }
    }
  });
  it.each(SHARE_IMAGE_FORMATS)("valida os pixels reais de %s",async format=>{
    const {width,height}=SHARE_IMAGE_SIZES[format];
    const image=sharp({create:{width,height,channels:3,background:"#096bad"}});
    const png=await image.png().toBuffer();
    const result=await validateShareImageUpload(png.toString("base64"),"image/png");
    expect(result.width).toBe(width);expect(result.height).toBe(height);expect(result.buffer).toEqual(png);
    const jpeg=await image.jpeg().toBuffer();
    await expect(validateShareImageUpload(jpeg.toString("base64"),"image/jpeg")).resolves.toMatchObject({width,height});
    const webp=await image.webp().toBuffer();
    await expect(validateShareImageUpload(webp.toString("base64"),"image/webp")).resolves.toMatchObject({width,height});
    await expect(validateShareImageUpload(png.toString("base64"),"image/jpeg")).rejects.toMatchObject({code:"BAD_REQUEST"});
  });
  it("rejeita medidas erradas, dados inválidos e imagem acima de 5 MB",async()=>{
    const wrong=await sharp({create:{width:512,height:512,channels:3,background:"#000"}}).png().toBuffer();
    for(const base64 of [wrong.toString("base64"),"bad!",Buffer.from("not an image").toString("base64"),"a".repeat(7_000_000)]){
      await expect(validateShareImageUpload(base64,"image/png")).rejects.toMatchObject({code:"BAD_REQUEST"});
    }
  });
  it("guarda as medidas verificadas somente na versão correspondente dos oito perfis",()=>{
    for(const id of SHARE_PREVIEW_PROFILE_IDS){
      const [, , imageKey,typeKey,versionKey,dimensionsKey]=getSharePreviewProfileSettingKeys(id);
      const url="https://example.invalid/"+id+".png",version="abc";
      const settings={[imageKey]:url,[typeKey]:"image/png",[versionKey]:version,[dimensionsKey]:JSON.stringify({url,version,width:1080,height:1080})};
      const profile=resolveSharePreviewProfileFromSettings(id,settings);
      expect(profile.imageWidth).toBe(1080);expect(profile.imageHeight).toBe(1080);
      const og={title:profile.title,description:profile.summary,imageUrl:"/share-preview/"+id,imageVersion:version,imageWidth:profile.imageWidth,imageHeight:profile.imageHeight};
      const html=injectOgMeta("<head></head>",og,"/");
      expect(html).toContain('property="og:image:width" content="1080"');
      expect(html).toContain('property="og:image:height" content="1080"');
      expect(resolveSharePreviewProfileFromSettings(id,{...settings,[versionKey]:"new"}).imageWidth).toBeUndefined();
      expect(resolveSharePreviewProfileFromSettings(id,{...settings,[imageKey]:"https://example.invalid/other.png"}).imageWidth).toBeUndefined();
      expect(resolveSharePreviewProfileFromSettings(id,{...settings,[imageKey]:""}).imageWidth).toBeUndefined();
      expect(resolveSharePreviewProfileFromSettings(id,{...settings,[imageKey]:"/h2-brand-512.png"}).imageWidth).toBe(512);
      expect(resolveSharePreviewProfileFromSettings(id,{}).imageWidth).toBe(512);
    }
  });
});
