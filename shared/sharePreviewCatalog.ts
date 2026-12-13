import { PUBLIC_SITE_ORIGIN } from "./publicLinks";

export const SHARE_PREVIEW_CATALOG_IDS = ["institutional", "tracking", "schedule", "quote", "receipt", "video", "tutorial", "app"] as const;
export type SharePreviewCatalogId = (typeof SHARE_PREVIEW_CATALOG_IDS)[number];

type CatalogEntry = { label: string; description: string; paths: readonly string[]; testPath: string };

export const SHARE_PREVIEW_CATALOG: Record<SharePreviewCatalogId, CatalogEntry> = {
  institutional: { label: "Institucional", description: "Página inicial, login e links gerais", paths: ["/", "/login"], testPath: "/" },
  tracking: { label: "Acompanhamento", description: "Acompanhamento do pedido e link enviado no WhatsApp", paths: ["/acompanhar", "/link/acompanhamento"], testPath: "/link/acompanhamento" },
  schedule: { label: "Agendamento", description: "Agendamento e reagendamento", paths: ["/agendar/:token"], testPath: "" },
  quote: { label: "Orçamento", description: "Orçamentos públicos enviados ao cliente", paths: ["/orcamento/:token"], testPath: "" },
  receipt: { label: "Recibo", description: "Recibos públicos enviados ao cliente", paths: ["/recibo/:token"], testPath: "" },
  video: { label: "Vídeos", description: "Links públicos de vídeo; arquivos diretos podem não ter preview HTML", paths: ["/video/:slug"], testPath: "" },
  tutorial: { label: "Tutorial", description: "Link público do tutorial em vídeo", paths: ["/video/tutorial"], testPath: "/video/tutorial" },
  app: { label: "App Android", description: "Páginas App Android e App Pro", paths: ["/app", "/app-pro"], testPath: "/app" },
};

// Only the public routes listed above are accepted. Never fetch a user-provided
// host, an administrative route, an API, or a document/credential endpoint.
export function resolveSharePreviewTestPath(id: SharePreviewCatalogId, input: string): string | null {
  const value = input.trim();
  if (!value || value.length > 2048 || /[\\\u0000-\u001f\u007f]/.test(value) || !(value.startsWith("/") && !value.startsWith("//") || value.startsWith("https://"))) return null;
  let url: URL;
  try { url = new URL(value, PUBLIC_SITE_ORIGIN); } catch { return null; }
  if (url.origin !== PUBLIC_SITE_ORIGIN || url.username || url.password) return null;
  const path = url.pathname;
  // Query strings and fragments are not part of a preview's canonical URL.
  if (id === "institutional") return path === "/" || path === "/login" ? path : null;
  if (id === "tracking") return path === "/acompanhar" || path === "/link/acompanhamento" ? path : null;
  if (id === "schedule") return /^\/agendar\/[a-f0-9]{32}$/i.test(path) ? path : null;
  if (id === "quote") return /^\/orcamento\/[a-z0-9._~-]{1,200}$/i.test(path) ? path : null;
  if (id === "receipt") return /^\/recibo\/[a-z0-9._~-]{1,200}$/i.test(path) ? path : null;
  if (id === "video") return path.toLowerCase() !== "/video/tutorial" && /^\/video\/[a-z0-9._~-]{1,200}$/i.test(path) ? path : null;
  if (id === "tutorial") return path === "/video/tutorial" ? path : null;
  if (id === "app") return path === "/app" || path === "/app-pro" ? path : null;
  return null;
}

export type PublishedPreviewProfile = { id: SharePreviewCatalogId; title: string; summary: string; imageUrl: string | null; imageVersion: string };

// Mirrors the current server's public image route, not the external storage URL.
export function expectedPublishedPreviewImage(profile: PublishedPreviewProfile): string | null {
  if (!profile.imageUrl) return null;
  const path = profile.imageUrl.startsWith("/manus-storage/") ? "/og-image.jpg"
    : profile.imageUrl.startsWith("/") ? profile.imageUrl
    : "/share-preview/" + profile.id;
  const url = new URL(path, PUBLIC_SITE_ORIGIN);
  if (url.origin !== PUBLIC_SITE_ORIGIN) return null;
  url.searchParams.set("v", profile.imageVersion || "1");
  return url.href;
}

export function safePublishedPreviewImagePath(profile: PublishedPreviewProfile, actual: string): string | null {
  const expected = expectedPublishedPreviewImage(profile);
  if (!expected || !actual) return null;
  try {
    const url = new URL(actual);
    if (url.href !== expected || url.origin !== PUBLIC_SITE_ORIGIN || url.username || url.password) return null;
    // Only fetch known public image routes; arbitrary URLs never enter the checker.
    if (!["/h2-brand-512.png", "/share-preview/" + profile.id, "/og-image.jpg"].includes(url.pathname)) return null;
    return url.pathname + url.search;
  } catch { return null; }
}
