/** All decisions are made on the server. The React UI is never the security boundary. */
export type SiteAccessMode = "public" | "restricted" | "blocked";
export type SiteAccessDecision = "allow" | "challenge" | "deny";

export function isAdministrationPath(pathname: string): boolean {
  // H2 Android usa rota curta, mas so renderiza sob AdminGuard no cliente e adminProcedure na API.
  return pathname.toUpperCase() === "/ADIMIN/ANDROID" || pathname === "/android" || pathname === "/android/" || pathname === "/admin" || pathname.startsWith("/admin/") || pathname === "/adm" || pathname.startsWith("/adm/");
}

/** Visitor entry is open only in Public and Restricted, never Blocked. */
export function isSiteVisitorEntryPath(pathname: string): boolean {
  return (
    pathname === "/site-access" ||
    pathname === "/api/site-access/request" ||
    pathname === "/api/site-access/verify" ||
    pathname === "/api/site-access/session" ||
    pathname === "/api/site-access/logout"
  );
}

export function isSecurityPublicPath(pathname: string): boolean {
  // Somente o link individual de Pedido Entregue e sua consulta por token são públicos.
  if (/^\/pedido-entregue\/[a-f0-9]{48}\/?$/.test(pathname)) return true;
  if (pathname === "/api/trpc/deliveredOrderGuide.getPublic" || pathname === "/api/trpc/deliveredOrderGuide.recordLearning") return true;
  if (/^\/confirmacao-orientacoes\/[a-f0-9]{48}\/?$/.test(pathname)) return true;
  if (pathname === "/api/trpc/orderConfirmation.getPublicGuide") return true;
  // No generic /api bypass: only exact minimal routes.
  if (pathname === "/api/ping") return true;
  // Device endpoints each verify an independent per-device secret or single-use code.
  if (
    pathname === "/api/h2-auto/pair" ||
    pathname === "/api/h2-auto/config" ||
    pathname === "/api/h2-auto/ack" ||
    pathname === "/api/h2-auto/import" ||
    pathname === "/api/h2-auto/media"
  )
    return true;
  if (isSiteVisitorEntryPath(pathname)) return true;
  if (
    /^\/api\/trpc\/adminAuth\.(login|check|setup|unlock|requestUnlock|logout)$/.test(
      pathname
    )
  )
    return true;
  // Scripts e worker APIs usam a autenticação própria do agente.
  // Pareamento usa código temporário; os demais endpoints validam o token do agente.
  if (
    pathname === "/api/h2-android/agent/claim" ||
    pathname === "/api/h2-android/agent/heartbeat" ||
    pathname === "/api/h2-android/agent/next" ||
    pathname === "/api/h2-android/agent/complete"
  ) return true;
  // Download validado pelo cookie ADM dentro da rota Express.
  if (pathname === "/api/h2-android/agent/windows-agent.ps1" || pathname === "/api/h2-android/agent/installer.zip" || pathname === "/api/h2-android/agent/first-avd.zip") return true;
  if (pathname.startsWith("/api/h2ads/worker/")) return true;
  return false;
}

export function isPublicFrontendAsset(pathname: string): boolean {
  // Exact public ownership-verification file; no other HTML or API is exempt.
  if (pathname === "/googleb4ce80170eedf717.html") return true;
  if (/^\/assets\/[^/]+\.(js|css|woff2?|png|webp|svg|ico)$/.test(pathname))
    return true;
  if (
    /^\/(manifest(?:-admin)?\.json|manifest\.webmanifest|favicon(?:-[\w-]+)?\.(?:png|ico)|apple-touch-icon(?:-[\w-]+)?\.png|robots\.txt)$/.test(
      pathname
    )
  )
    return true;
  if (/^\/(h2-brand-[\w-]+\.png|icons\/[\w.-]+)$/.test(pathname)) return true;
  return false;
}

export function siteAccessDecision(input: {
  mode: SiteAccessMode;
  pathname: string;
  hasAdminSession: boolean;
  hasAuthorizedSession: boolean;
}): SiteAccessDecision {
  if (input.mode === "public") return "allow";
  if (isAdministrationPath(input.pathname)) return "allow";
  if (isPublicFrontendAsset(input.pathname)) return "allow";
  if (
    isSecurityPublicPath(input.pathname) &&
    !isSiteVisitorEntryPath(input.pathname)
  )
    return "allow";
  if (input.hasAdminSession) return "allow";
  if (input.mode === "blocked") return "deny";
  if (isSiteVisitorEntryPath(input.pathname)) return "allow";
  return input.hasAuthorizedSession ? "allow" : "challenge";
}

export function safeReturnUrl(value: string | null): string {
  if (
    !value ||
    !value.startsWith("/") ||
    value.startsWith("//") ||
    value.includes("\\") ||
    value.includes("\r") ||
    value.includes("\n")
  )
    return "/";
  if (value.toUpperCase() === "/ADIMIN/ANDROID" || value === "/android" || value.startsWith("/android/") || value.startsWith("/admin") || value.startsWith("/api/")) return "/";
  return value;
}
