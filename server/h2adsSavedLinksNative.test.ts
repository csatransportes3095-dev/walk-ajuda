import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { gunzipSync } from "node:zlib";
import { buildH2AdsPhoneVisualPayload, H2ADS_PHONE_VISUAL_MAX } from "./h2adsPhoneVisualPayload";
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
    expect(buildH2AdsPhoneVisualPayload(native).length).toBeLessThanOrEqual(H2ADS_PHONE_VISUAL_MAX);
  });
});

describe("H2ADS optional local watermark", () => {
  const native = readFileSync("workers/windows/h2ads-phone-window.ps1", "utf8");
  function verifyExactDelivery(source: string, requireNativeCompression = false) {
    const payload = buildH2AdsPhoneVisualPayload(source);
    expect(payload.length).toBeLessThanOrEqual(H2ADS_PHONE_VISUAL_MAX);
    expect(payload).toContain("H2PhoneWindowNative");
    const original = source.match(/^  Add-Type -TypeDefinition @'\r?\n([\s\S]*?)\r?\n'@(?= -ReferencedAssemblies)/m);
    const phone = source.match(/^Add-Type -TypeDefinition @'\r?\n([\s\S]*?)\r?\n'@(?= -ReferencedAssemblies)/m);
    const encoded = payload.match(/\$h2VisualPacked=\[System\.IO\.MemoryStream\]::new\(\[Convert\]::FromBase64String\('([A-Za-z0-9+/=]+)'\)\)/);
    const packedPhone = payload.match(/\$h2NativePacked=\[System\.IO\.MemoryStream\]::new\(\[Convert\]::FromBase64String\('([A-Za-z0-9+/=]+)'\)\)/);
    expect(original?.[1]).toContain("public sealed class H2Watermark");
    expect(phone?.[1]).toContain("public sealed class H2CustomerCard:Panel");
    expect(encoded).not.toBeNull();
    expect(gunzipSync(Buffer.from(encoded![1], "base64")).toString("utf8")).toBe(original![1]);
    if (requireNativeCompression) expect(packedPhone).not.toBeNull();
    if (packedPhone) {
      expect(gunzipSync(Buffer.from(packedPhone[1], "base64")).toString("utf8")).toBe(phone![1]);
    }
    const restored = payload
      .replace(/^  \$h2VisualPacked=[\s\S]*?^  Add-Type -TypeDefinition \$h2VisualCode(?= -ReferencedAssemblies)/m, () => original![0])
      .replace(/^\$h2NativePacked=[\s\S]*?^Add-Type -TypeDefinition \$h2NativeCode(?= -ReferencedAssemblies)/m, () => phone![0]);
    expect(restored).toBe(source);
    return payload;
  }
  it("delivers the exact native visual source within the current download limit", () => {
    const payload = verifyExactDelivery(native);
    console.info("Visual delivery size:", payload.length, "/", H2ADS_PHONE_VISUAL_MAX);
    expect(buildH2AdsPhoneVisualPayload("short visual")).toBe("short visual");
    expect(() => buildH2AdsPhoneVisualPayload("x".repeat(75_001))).toThrow();
  });
  it("preserves exact native source when future growth requires packing both C# blocks", () => {
    const expanded = native.replace(
      /^Add-Type -TypeDefinition @'(\r?\n)/m,
      (_, newline) => "Add-Type -TypeDefinition @'" + newline + "/*" + "x".repeat(12000) + "*/" + newline,
    );
    expect(expanded.length).toBeGreaterThan(native.length);
    verifyExactDelivery(expanded, true);
  });
  it("keeps the overlay local, per instance, non-activating and click-through", () => {
    const overlay = native.slice(native.indexOf("public sealed class H2Watermark"), native.indexOf("'@ -ReferencedAssemblies"));
    expect(overlay).toContain('"H2AdsWorker","watermarks"');
    expect(overlay).toContain('"instance-"+instance+".json"');
    expect(overlay).toContain("AllowsTransparency=true");
    expect(overlay).toContain("ClickThrough|NoActivate|ToolWindow");
    expect(overlay).toContain("ShowActivated=false,Topmost=false");
    expect(overlay).toContain("SetWindowPos(overlayHandle");
    expect(overlay).not.toMatch(/SetParent|MoveWindow|SendMessage|HttpClient|Process\.Start|proxy-server|user-data-dir/);
    expect(native).toContain("tabs.Controls.Add(watermarkButton,0,1)");
    expect(native).toContain("watermark.Suspend()");
    expect(native).toContain("watermark.Dispose()");
  });
  it("allows larger source logos and full-screen-area scaling without changing original bytes", () => {
    const overlay = native.slice(native.indexOf("public sealed class H2Watermark"), native.indexOf("'@ -ReferencedAssemblies"));
    expect(overlay).toContain("MaxImage=12*1024*1024");
    expect(overlay).toContain("MaxEdge=8192, MaxPixels=16*1024*1024");
    expect(overlay).toContain("MaxScale=100");
    expect(overlay).toContain("BitmapScalingMode.HighQuality");
    expect(overlay).toContain("Stretch=WpfMedia.Stretch.Uniform");
    expect(overlay).toContain("TrimTransparent");
    expect(overlay).toContain("settings.image=Convert.ToBase64String(bytes)");
    expect(overlay).toContain("watermark_high_resolution_crop");
    expect(overlay).toContain("watermark_overlay_large_crisp");
  });
});
