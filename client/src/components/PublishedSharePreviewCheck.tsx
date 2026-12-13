import { useEffect, useRef, useState } from "react";
import { CheckCircle2, ExternalLink, RefreshCw } from "lucide-react";
import { PUBLIC_SITE_ORIGIN } from "@shared/publicLinks";
import { SHARE_PREVIEW_CATALOG, expectedPublishedPreviewImage, resolveSharePreviewTestPath, safePublishedPreviewImagePath, type PublishedPreviewProfile } from "@shared/sharePreviewCatalog";

type Result = { ok: boolean; message: string; title?: string; description?: string; image?: string; dimensions?: string; warning?: string };

async function limitedBody(response: Response, max: number): Promise<Uint8Array<ArrayBuffer>> {
  const reader = response.body?.getReader();
  if (!reader) throw new Error("Resposta sem conteúdo.");
  const chunks: Uint8Array[] = [];
  let length = 0;
  try {
    for (;;) {
      const {done, value} = await reader.read();
      if (done) break;
      length += value.length;
      if (length > max) throw new Error("Resposta excede o limite de tamanho do teste.");
      chunks.push(value);
    }
  } finally { await reader.cancel().catch(() => {}); reader.releaseLock(); }
  const buffer = new Uint8Array(length);
  let offset = 0;
  for (const chunk of chunks) { buffer.set(chunk, offset); offset += chunk.length; }
  return buffer;
}

export function PublishedSharePreviewCheck({ profile, disabled }: { profile: PublishedPreviewProfile; disabled: boolean }) {
  const [path, setPath] = useState(SHARE_PREVIEW_CATALOG[profile.id].testPath);
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<Result | null>(null);
  const controller = useRef<AbortController | null>(null);
  useEffect(() => () => { const request = controller.current; controller.current = null; request?.abort(); }, []);
  const testPath = resolveSharePreviewTestPath(profile.id, path);

  const run = async () => {
    if (!testPath || busy || disabled) return;
    const request = new AbortController();
    controller.current?.abort();
    controller.current = request;
    setBusy(true);
    setResult(null);
    const timeout = window.setTimeout(() => request.abort(), 20_000);
    const options: RequestInit = { credentials: "omit", cache: "no-store", redirect: "error", referrerPolicy: "no-referrer", headers: { "X-H2-Preview-Check": "1" }, signal: request.signal };
    try {
      // Request only a known public path on the same server as this ADM.
      // Do not follow redirects or execute/render the returned document.
      if (window.location.origin !== PUBLIC_SITE_ORIGIN) throw new Error("Abra o ADM em " + PUBLIC_SITE_ORIGIN + " para conferir a miniatura do domínio público.");
      const response = await fetch(testPath, options);
      if (!response.ok) { await response.body?.cancel(); throw new Error("O link respondeu HTTP " + response.status + ". Confira se o endereço está ativo."); }
      if (!/^text\/html\b/i.test(response.headers.get("content-type") || "")) {
        await response.body?.cancel();
        throw new Error("O link entrega um arquivo direto, não uma página HTML com miniatura de compartilhamento.");
      }
      const html = new TextDecoder().decode(await limitedBody(response, 2 * 1024 * 1024));
      // Extract only metadata. Never mount the returned HTML or load its scripts.
      const head = html.match(/<head(?:\s[^>]*)?>[\s\S]*?<\/head>/i)?.[0] || "";
      const tags = head.match(/<meta\b(?:[^>"']|"[^"]*"|'[^']*')*>/gi) || [];
      const doc = new DOMParser().parseFromString("<head>" + tags.join("") + "</head>", "text/html");
      const meta = (name: string) => Array.from(doc.querySelectorAll("meta")).filter(tag => tag.getAttribute("property") === name).map(tag => tag.getAttribute("content") || "");
      const title = meta("og:title"), description = meta("og:description"), canonical = meta("og:url"), image = meta("og:image");
      const actual: Result = { ok: false, message: "", title: title[0], description: description[0], image: image[0] };
      const expectedImage = expectedPublishedPreviewImage(profile);
      const imageMatches = expectedImage ? image.length === 1 && image[0] === expectedImage : image.length === 0;
      if (title.length !== 1 || title[0] !== profile.title || description.length !== 1 || description[0] !== profile.summary || canonical.length !== 1 || canonical[0] !== PUBLIC_SITE_ORIGIN + testPath || !imageMatches) {
        setResult({...actual, message: "Os metadados publicados não correspondem ao perfil salvo, ou estão ausentes. Confira o link e a configuração."});
        return;
      }
      if (expectedImage) {
        const imagePath = safePublishedPreviewImagePath(profile, image[0]);
        if (!imagePath) throw new Error("A imagem publicada não está em um endereço de miniatura reconhecido.");
        const imageResponse = await fetch(imagePath, options);
        const type = imageResponse.headers.get("content-type")?.split(";")[0] || "";
        if (!imageResponse.ok || !/^image\/(png|jpeg|webp|gif)$/i.test(type)) {
          await imageResponse.body?.cancel();
          throw new Error("A URL da miniatura não retornou uma imagem válida (HTTP " + imageResponse.status + ").");
        }
        const bytes = await limitedBody(imageResponse, 5 * 1024 * 1024);
        const bitmap = await createImageBitmap(new Blob([bytes], { type }));
        try {
          actual.dimensions = bitmap.width + " × " + bitmap.height + " px";
          const width = meta("og:image:width")[0], height = meta("og:image:height")[0];
          if ((width && Number(width) !== bitmap.width) || (height && Number(height) !== bitmap.height)) actual.warning = "As dimensões declaradas no link diferem da imagem real.";
        } finally { bitmap.close(); }
      }
      setResult({...actual, ok: true, message: expectedImage ? "Metadados conferidos e imagem pública carregada com sucesso." : "Perfil conferido: sem miniatura, conforme a configuração salva."});
    } catch (error) {
      if (controller.current === request) setResult({ok: false, message: request.signal.aborted ? "O teste excedeu o tempo limite. Tente novamente." : error instanceof Error ? error.message : "Não foi possível conferir o link."});
    } finally {
      window.clearTimeout(timeout);
      if (controller.current === request) { controller.current = null; setBusy(false); }
    }
  };

  return <div className="mt-4 space-y-3 rounded-xl border border-cyan-500/25 bg-cyan-500/5 p-3">
    <h4 className="text-sm font-bold text-cyan-200">Conferir miniatura publicada</h4>
    <p className="text-xs text-slate-300">Testa o HTML e a imagem pública do link neste servidor, usando a configuração salva. Não envia mensagem ao WhatsApp nem limpa seu cache.</p>
    <label className="block text-xs text-gray-400" htmlFor="share-preview-test-path">Link público real</label>
    <input id="share-preview-test-path" value={path} onChange={event => { setPath(event.target.value); setResult(null); }} disabled={busy || disabled} placeholder={PUBLIC_SITE_ORIGIN + SHARE_PREVIEW_CATALOG[profile.id].paths[0]} className="w-full rounded-lg border border-white/15 bg-[#0a0a1a] px-3 py-2 text-xs text-white" />
    <p className="text-[11px] text-gray-400">Use somente o link público deste perfil. Parâmetros e fragmentos são ignorados. Não cole links privados.</p>
    <div className="flex flex-wrap gap-2">
      <button type="button" disabled={!testPath || busy || disabled} onClick={() => void run()} className="inline-flex items-center gap-1.5 rounded-lg bg-cyan-600 px-3 py-2 text-xs font-bold text-white disabled:opacity-40"><RefreshCw className="h-4 w-4" />{busy ? "Conferindo..." : "Testar miniatura publicada"}</button>
      {testPath && <a href={PUBLIC_SITE_ORIGIN + testPath} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1.5 rounded-lg border border-white/15 px-3 py-2 text-xs text-cyan-200"><ExternalLink className="h-3.5 w-3.5" />Abrir link</a>}
    </div>
    {result && <div role="status" className={`space-y-1 break-words rounded-lg border p-3 text-xs ${result.ok ? "border-emerald-500/30 text-emerald-200" : "border-amber-500/30 text-amber-200"}`}>
      <p className="font-bold">{result.ok && <CheckCircle2 className="mr-1 inline h-4 w-4" />}{result.message}</p>
      {result.title && <p>Título: {result.title}</p>}
      {result.description && <p>Descrição: {result.description}</p>}
      {result.dimensions && <p>Imagem: {result.dimensions}</p>}
      {result.warning && <p className="text-amber-200">{result.warning}</p>}
    </div>}
  </div>;
}
