import { gzipSync } from "node:zlib";

// Only the optional visual download is packed. Keep the runner limit, original
// C# bytes and surrounding PowerShell (including assembly lists) unchanged.
export const H2ADS_PHONE_VISUAL_MAX = 75_000;

function packedBlock(source: string, indent: string, prefix: string): string {
  const packed = gzipSync(Buffer.from(source, "utf8"), { level: 9 }).toString("base64");
  return [
    "$" + prefix + "Packed=[System.IO.MemoryStream]::new([Convert]::FromBase64String('" + packed + "'))",
    "$" + prefix + "Gzip=[System.IO.Compression.GZipStream]::new($" + prefix + "Packed,[System.IO.Compression.CompressionMode]::Decompress)",
    "$" + prefix + "Reader=[System.IO.StreamReader]::new($" + prefix + "Gzip,[System.Text.Encoding]::UTF8)",
    "try { $" + prefix + "Code=$" + prefix + "Reader.ReadToEnd() } finally { $" + prefix + "Reader.Dispose(); $" + prefix + "Gzip.Dispose(); $" + prefix + "Packed.Dispose() }",
    "Add-Type -TypeDefinition $" + prefix + "Code",
  ].map(line => indent + line).join("\n");
}

export function buildH2AdsPhoneVisualPayload(source: string): string {
  if (source.length <= H2ADS_PHONE_VISUAL_MAX) return source;
  const sidebar = /^  Add-Type -TypeDefinition @'\r?\n([\s\S]*?)\r?\n'@(?= -ReferencedAssemblies)/m;
  const match = source.match(sidebar);
  if (!match || !match[1].includes("public sealed class H2LinksSidebar"))
    throw new Error("H2ADS visual source block not found");
  let payload = source.replace(sidebar, () => packedBlock(match[1], "  ", "h2Visual"));
  // If the growing native header exceeds the budget, pack its exact C# source
  // too. Do not raise the download cap or remove behavior to fit.
  if (payload.length > H2ADS_PHONE_VISUAL_MAX) {
    const phone = /^Add-Type -TypeDefinition @'\r?\n([\s\S]*?)\r?\n'@(?= -ReferencedAssemblies)/m;
    const native = payload.match(phone);
    if (!native || !native[1].includes("public static class H2PhoneWindowNative") ||
        !native[1].includes("public sealed class H2CustomerCard:Panel"))
      throw new Error("H2ADS native phone source block not found");
    payload = payload.replace(phone, () => packedBlock(native[1], "", "h2Native"));
  }
  if (payload.length > H2ADS_PHONE_VISUAL_MAX || !payload.includes("H2PhoneWindowNative"))
    throw new Error("H2ADS visual download exceeds supported size");
  return payload;
}
