export const H2_BROWSER_ICON_KINDS = ["favicon", "pwa"] as const;
export type H2BrowserIconKind = (typeof H2_BROWSER_ICON_KINDS)[number];
export type H2BrowserIdentity = Record<H2BrowserIconKind, string>;
export const H2_DEFAULT_IDENTITY: H2BrowserIdentity = {favicon:"default",pwa:"default"};
export const H2_BROWSER_ICON_FILES = {
  favicon: ["16.png","32.png","48.png"],
  pwa: ["150.png","180.png","192.png","512.png","maskable-192.png","maskable-512.png"],
} as const;
export const H2_BROWSER_ASSET_PREFIX = "/h2-browser-identity/";

export function isH2BrowserIconKind(value:string):value is H2BrowserIconKind {
  return (H2_BROWSER_ICON_KINDS as readonly string[]).includes(value);
}
export function isH2BrowserIconVersion(value:unknown):value is string {
  return typeof value==="string" && /^[a-f0-9]{32}$/.test(value);
}
export function h2BrowserIconVersion(value:unknown):string {
  return isH2BrowserIconVersion(value)?value:"default";
}
export function isH2BrowserIconFile(kind:H2BrowserIconKind,file:string):boolean {
  return (H2_BROWSER_ICON_FILES[kind] as readonly string[]).includes(file);
}
export function h2BrowserIconUrl(kind:H2BrowserIconKind,version:string,file:string):string {
  if (!isH2BrowserIconFile(kind,file)) throw Error("Invalid H2 icon file");
  if (isH2BrowserIconVersion(version)) return H2_BROWSER_ASSET_PREFIX+kind+"/"+version+"/"+file;
  const size=file.replace("maskable-","").replace(".png","");
  return "/h2-brand-"+(size==="48"?"32":size)+".png";
}

// Positive allowlist: only the H2 COLOMBIANO public website, not other apps,
// admin PWAs or internal operational routes. The original icons stay unchanged.
export function isH2BrowserIdentityPath(value:string):boolean {
  const pathname=value.split(/[?#]/,1)[0].toLowerCase().replace(/\/+$/,"")||"/";
  return ["/","/login","/acompanhar","/link/acompanhamento","/cadastro","/pre-cadastro",
    "/consultar-cadastro","/atualizarcadastro","/recuperarsenha","/site-access","/ajuda",
    "/tutorial","/video/tutorial","/app","/app-pro","/bot","/vip","/sorteio","/indicacoes","/parcelas-vip"].includes(pathname)
    || /^\/(?:agendar|orcamento|recibo|r|confirmacao-foto|confirmacao-pedido|confirmacao-orientacoes|pedido-entregue)\/[^/]+$/.test(pathname);
}

export function rewriteH2PublicManifest(manifest:Record<string,any>,version:string):Record<string,any> {
  if(!isH2BrowserIconVersion(version))return manifest;
  return {...manifest,
    icons:[192,512].flatMap(size=>[
      {src:h2BrowserIconUrl("pwa",version,size+".png"),sizes:size+"x"+size,type:"image/png",purpose:"any"},
      {src:h2BrowserIconUrl("pwa",version,"maskable-"+size+".png"),sizes:size+"x"+size,type:"image/png",purpose:"maskable"}
    ]),
    shortcuts:Array.isArray(manifest.shortcuts)?manifest.shortcuts.map((shortcut:any)=>({...shortcut,icons:[{src:h2BrowserIconUrl("pwa",version,"192.png"),sizes:"192x192",type:"image/png"}]})):manifest.shortcuts
  };
}
export function injectH2BrowserIdentity(html:string,path:string,identity:H2BrowserIdentity):string {
  if(!isH2BrowserIdentityPath(path))return html;
  // Match only the original identity declarations; never replace a brand
  // image in the body, an OG image, a different manifest or any other tag.
  return html
    .replace(/(<link\s+rel="(?:icon|shortcut icon)"[^>]*\bhref=")\/h2-brand-(16|32)\.png(")/g,(_m,head,size,tail)=>head+h2BrowserIconUrl("favicon",identity.favicon,size+".png")+tail)
    .replace(/(<link\s+rel="apple-touch-icon"[^>]*\bhref=")\/h2-brand-180\.png(")/g,(_m,head,tail)=>head+h2BrowserIconUrl("pwa",identity.pwa,"180.png")+tail)
    .replace(/(<meta\s+name="msapplication-TileImage"[^>]*\bcontent=")\/h2-brand-150\.png(")/g,(_m,head,tail)=>head+h2BrowserIconUrl("pwa",identity.pwa,"150.png")+tail);
}
