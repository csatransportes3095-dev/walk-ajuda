// These are the output sizes of the editor, not a promise that a third-party
// messaging app will always display the same layout.
export const SHARE_IMAGE_FORMATS=["square","wide"] as const;
export type ShareImageFormat=(typeof SHARE_IMAGE_FORMATS)[number];
export const SHARE_IMAGE_SIZES={
  square:{width:1080,height:1080,label:"Logo inteiro / quadrado",description:"1080 × 1080 px (1:1) — recomendado para logos e prévias compactas."},
  wide:{width:1200,height:630,label:"Banner horizontal",description:"1200 × 630 px (1,91:1) — recomendado para banners e cartões horizontais."},
} as const;
export const SHARE_IMAGE_DEFAULT_FORMAT:ShareImageFormat="square";
export const SHARE_IMAGE_BACKGROUND="#090910";
export const SHARE_IMAGE_MAX_BYTES=5*1024*1024;
export type ShareImageMode="contain"|"crop";
export type ImageRect={x:number;y:number;width:number;height:number};

export function isShareImageSize(width:unknown,height:unknown):boolean{
  return SHARE_IMAGE_FORMATS.some(format=>SHARE_IMAGE_SIZES[format].width===width&&SHARE_IMAGE_SIZES[format].height===height);
}
// Keep every source pixel within the central square, including when a
// landscape image is presented as a center-cropped compact thumbnail.
// 8% padding on each side keeps round logos away from the edges.
export function shareImageContainRect(sourceWidth:number,sourceHeight:number,format:ShareImageFormat):ImageRect{
  if(!Number.isFinite(sourceWidth)||!Number.isFinite(sourceHeight)||sourceWidth<=0||sourceHeight<=0)throw Error("Invalid image size");
  const {width,height}=SHARE_IMAGE_SIZES[format];
  const safeSide=Math.floor(Math.min(width,height)*0.84);
  const scale=Math.min(safeSide/sourceWidth,safeSide/sourceHeight);
  const w=Math.max(1,Math.round(sourceWidth*scale)),h=Math.max(1,Math.round(sourceHeight*scale));
  return {x:Math.floor((width-w)/2),y:Math.floor((height-h)/2),width:w,height:h};
}
