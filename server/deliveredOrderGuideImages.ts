// Only the admin's existing public image-library aliases are eligible.
// Do not fetch the URL or follow redirects. The canonical storage URL must
// independently pass the existing storage allowlist before it is persisted.
export type GuideImageLibraryRow={slug:string|null;url:string;mimeType:string};
type ImageBlock={mediaType:string;imageUrl:string};
type Lookup=(slug:string)=>Promise<GuideImageLibraryRow[]>;
export function guideImageSlug(value:string):string|null {
  return /^https:\/\/(?:www\.)?h2colombiano\.com\/foto\/([a-zA-Z0-9_-]{1,128})$/.exec(value)?.[1]??null;
}
const rasterMime=/^image\/(?:jpeg|png|gif|webp|avif|bmp|x-ms-bmp)$/i;
export async function canonicalizeGuideImages<T extends ImageBlock>(blocks:readonly T[],allowed:(url:string)=>boolean,lookup:Lookup):
  Promise<{ok:true;blocks:T[]}|{ok:false;index:number}>{
  const resolved:T[]=[];
  const cache=new Map<string,string>();
  for(const [index,block] of blocks.entries()){
    if(block.mediaType==="video"||!block.imageUrl){resolved.push({...block});continue;}
    const slug=guideImageSlug(block.imageUrl);
    if(!slug){
      if(!allowed(block.imageUrl))return {ok:false,index};
      resolved.push({...block});continue;
    }
    let url=cache.get(slug);
    if(url===undefined){
      const rows=await lookup(slug);
      if(rows.length!==1)return {ok:false,index};
      const row=rows[0];
      // Check exact slug after the DB query (collations can be insensitive).
      if(row.slug!==slug||!rasterMime.test(row.mimeType)||!row.url||row.url.length>2048||guideImageSlug(row.url)||!allowed(row.url))return {ok:false,index};
      url=row.url;
      cache.set(slug,url);
    }
    resolved.push({...block,imageUrl:url});
  }
  return {ok:true,blocks:resolved};
}
