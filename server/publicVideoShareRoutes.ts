import type { Express, Request, Response } from "express";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import type { IncomingHttpHeaders } from "node:http";
import { publicSiteUrl } from "../shared/publicLinks";
import { SHARE_IMAGE_MAX_BYTES } from "../shared/shareImageComposition";
import type { SharePreviewProfile } from "./sharePreviewProfiles";
import type { VideoShareCover } from "./videoSharePreview";

export type PublicVideoMedia = {
  id: number; name: string; videoSlug: string | null; mimeType: string; url: string;
};
export type PublicVideoPreview = {
  profile: SharePreviewProfile; canonicalUrl: string; imageUrl: string | null;
};
export type PublicVideoDependencies = {
  // undefined = database unavailable; null = media not found.
  getMedia(slug: string): Promise<PublicVideoMedia | null | undefined>;
  getPreview(canonicalUrl: string): Promise<PublicVideoPreview>;
  getCover(id: number): Promise<VideoShareCover | null>;
  loadCover(id: number, cover: VideoShareCover): Promise<Buffer>;
  fetchVideo?: typeof fetch;
};

export function isVideoShareMedia(media: { videoSlug: string | null; mimeType: string }): boolean {
  return !!media.videoSlug && media.mimeType.toLowerCase().startsWith("video/");
}

export function videoShareCoverUrl(slug: string, cover: VideoShareCover): string {
  return publicSiteUrl("/video/" + encodeURIComponent(slug) + "/capa?v=" + cover.version);
}

export function wantsVideoBytes(headers: IncomingHttpHeaders): boolean {
  if (headers.range || headers["sec-fetch-dest"] === "video") return true;
  const accept = headers.accept || "";
  return !accept.toLowerCase().includes("text/html") &&
    /(?:^|[, ])(?:video\/[^,; ]+|application\/octet-stream)(?:[,; ]|$)/i.test(accept);
}

function escapeHtml(value: string): string {
  return value.replace(/[&<>"']/g, char => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[char] || char));
}

export function renderVideoSharePage(media: PublicVideoMedia, slug: string, preview: PublicVideoPreview, cover: VideoShareCover | null): string {
  const title = escapeHtml(String(media.name || preview.profile.title).replace(/\.[a-z0-9]{2,5}$/i, ""));
  const summary = escapeHtml(preview.profile.summary);
  const canonical = publicSiteUrl("/video/" + encodeURIComponent(slug));
  const stream = escapeHtml(canonical + "/arquivo");
  const imageUrl = cover ? videoShareCoverUrl(slug, cover) : preview.imageUrl;
  const image = imageUrl ? escapeHtml(imageUrl) : null;
  const mime = cover?.mimeType || preview.profile.imageType;
  const width = cover?.width || preview.profile.imageWidth;
  const height = cover?.height || preview.profile.imageHeight;
  const meta = (property: string, value: string) => '<meta property="' + property + '" content="' + value + '">';
  const imageTags = image ? meta("og:image", image) +
    meta("og:image:secure_url", image) +
    (mime ? meta("og:image:type", escapeHtml(mime)) : "") +
    (width && height ? meta("og:image:width", String(width)) + meta("og:image:height", String(height)) : "") +
    '<meta name="twitter:image" content="' + image + '">' : "";
  return '<!doctype html><html lang="pt-BR"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">' +
    '<title>' + title + '</title>' +
    meta("og:title", title) + meta("og:description", summary) + meta("og:type", "website") +
    meta("og:url", escapeHtml(canonical)) + meta("og:site_name", "H2 COLOMBIANO") + imageTags +
    '<meta name="twitter:card" content="summary_large_image"><meta name="twitter:title" content="' + title + '"><meta name="twitter:description" content="' + summary + '">' +
    '<style>body{margin:0;background:#070711;color:#fff;font:16px system-ui;display:grid;place-items:center;min-height:100vh}main{width:min(94vw,800px);text-align:center}video{width:100%;max-height:75vh;background:#000;border-radius:12px}a{color:#c4b5fd}</style></head>' +
    '<body><main><h1>' + title + '</h1><video controls playsinline preload="metadata" src="' + stream + '"' +
    (image ? ' poster="' + image + '"' : "") + '></video><p><a href="' + stream + '">Abrir arquivo de vídeo</a></p></main></body></html>';
}

export function registerPublicVideoRoutes(app: Express, deps: PublicVideoDependencies) {
  app.get("/video/:slug/capa", async (req, res) => {
    try {
      const media = await deps.getMedia(req.params.slug);
      if (media === undefined) return res.status(503).end();
      if (!media || !isVideoShareMedia(media)) return res.status(404).end();
      const cover = await deps.getCover(media.id);
      if (!cover) return res.status(404).end();
      const buffer = await deps.loadCover(media.id, cover);
      if (!buffer.length || buffer.length > SHARE_IMAGE_MAX_BYTES) return res.status(502).end();
      res.set("Content-Type", cover.mimeType);
      res.set("Content-Length", String(buffer.length));
      res.set("Cache-Control", "public, max-age=300");
      res.set("X-Content-Type-Options", "nosniff");
      return res.end(buffer);
    } catch { return res.status(502).end(); }
  });

  async function serve(req: Request, res: Response, explicitFile: boolean) {
    const { slug } = req.params;
    const abort = new AbortController();
    const timeout = setTimeout(() => abort.abort(), 30_000);
    try {
      const media = await deps.getMedia(slug);
      if (media === undefined) return res.status(503).end();
      if (!media) return res.status(404).end();
      if (!media.url) return res.status(502).end();

      // Do not cache binary and HTML representations of the same old URL
      // interchangeably. Dedicated file URL retains its former streaming cache.
      if (!explicitFile) {
        res.vary("Accept");
        res.vary("Sec-Fetch-Dest");
        res.vary("Range");
        res.set("Cache-Control", "no-store");
        res.set("CDN-Cache-Control", "no-store");
      }
      if (!explicitFile && !wantsVideoBytes(req.headers) && isVideoShareMedia(media)) {
        const canonicalUrl = publicSiteUrl("/video/" + encodeURIComponent(slug));
        const preview = await deps.getPreview(canonicalUrl);
        const cover = await deps.getCover(media.id);
        return res.type("html").send(renderVideoSharePage(media, slug, preview, cover));
      }

      // Preserve byte/range access on old URLs and on /arquivo. Keep the
      // pipeline/disconnect handling that protects the Node process.
      const headers: Record<string, string> = {};
      if (req.headers.range) headers.Range = req.headers.range;
      const upstream = await (deps.fetchVideo || fetch)(media.url, { redirect: "follow", headers, signal: abort.signal });
      if (!upstream.ok && upstream.status !== 206) {
        console.error("[PublicVideo] upstream status", upstream.status, "slug", slug);
        if (upstream.status === 416) {
          const range = upstream.headers.get("content-range");
          if (range) res.set("Content-Range", range);
          return res.status(416).end();
        }
        return res.status(upstream.status === 404 ? 404 : 502).end();
      }
      if (!upstream.body) return res.status(502).end();
      res.status(upstream.status === 206 ? 206 : 200);
      res.setHeader("Content-Type", upstream.headers.get("content-type") || media.mimeType || "video/mp4");
      res.setHeader("Accept-Ranges", upstream.headers.get("accept-ranges") || "bytes");
      if (explicitFile) res.setHeader("Cache-Control", "public, max-age=3600, stale-while-revalidate=86400");
      res.setHeader("Access-Control-Allow-Origin", "*");
      for (const name of ["content-length", "content-range", "etag", "last-modified"] as const) {
        const value = upstream.headers.get(name);
        if (value) res.setHeader(name, value);
      }
      await pipeline(Readable.fromWeb(upstream.body as any), res);
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      console.error("[PublicVideo] falha", slug, message);
      if (!res.headersSent) res.status(message.toLowerCase().includes("abort") ? 504 : 500).end();
    } finally { clearTimeout(timeout); }
  }
  app.get("/video/:slug/arquivo", (req, res) => serve(req, res, true));
  app.get("/video/:slug", (req, res) => serve(req, res, false));
}
