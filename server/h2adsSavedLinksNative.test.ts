import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
describe("H2ADS native saved links isolation", () => {
  it("keeps a separate optional companion with copy-only actions", () => {
    const native=readFileSync("workers/windows/h2ads-phone-window.ps1","utf8");
    const sidebar=native.slice(native.indexOf("public sealed class H2LinksSidebar"),native.indexOf("'@ -ReferencedAssemblies"));
    expect(sidebar).toContain("Clipboard.SetText(link.url)");
    expect(sidebar).toContain("SidebarBounds");
    expect(sidebar).toContain("SetExpanded(false)");
    expect(sidebar).not.toMatch(/MoveWindow|FitHostedChrome|SetParent|SendMessage|browser-runner|--proxy-server|Process\.Start/);
    const routes=readFileSync("server/h2adsWorkerRoute.ts","utf8");
    const post=routes.slice(routes.indexOf('app.post("/api/h2ads/worker/saved-links"'),routes.indexOf('app.get("/api/h2ads/worker/startup-sites"'));
    expect(post).toContain("authenticateRequest");
    expect(post).toContain("consumeSavedLinkGrant(worker.id");
    expect(post).toContain("isSystemRestoreLocked()");
    expect(readFileSync("workers/windows/browser-session.mjs","utf8")).not.toContain("/api/h2ads/worker/saved-links");
    expect(native.length).toBeLessThanOrEqual(75000);
  });
});
