import { gzipSync } from "node:zlib";

// Only the optional visual download is packed. Keep existing runner limits,
// the main phone script and all session / browser behavior unchanged.
export const H2ADS_PHONE_VISUAL_MAX = 75_000;
export function buildH2AdsPhoneVisualPayload(source: string): string {
  if (source.length <= H2ADS_PHONE_VISUAL_MAX) return source;
  const block = /^  Add-Type -TypeDefinition @'\r?\n([\s\S]*?)\r?\n'@(?= -ReferencedAssemblies)/m;
  const match = source.match(block);
  if (!match || !match[1].includes("public sealed class H2LinksSidebar"))
    throw new Error("H2ADS visual source block not found");
  const packed = gzipSync(Buffer.from(match[1], "utf8"), { level: 9 }).toString("base64");
  const payload = source.replace(block, () => [
    "  $h2VisualPacked=[System.IO.MemoryStream]::new([Convert]::FromBase64String('" + packed + "'))",
    "  $h2VisualGzip=[System.IO.Compression.GZipStream]::new($h2VisualPacked,[System.IO.Compression.CompressionMode]::Decompress)",
    "  $h2VisualReader=[System.IO.StreamReader]::new($h2VisualGzip,[System.Text.Encoding]::UTF8)",
    "  try { $h2VisualCode=$h2VisualReader.ReadToEnd() } finally { $h2VisualReader.Dispose(); $h2VisualGzip.Dispose(); $h2VisualPacked.Dispose() }",
    "  Add-Type -TypeDefinition $h2VisualCode",
  ].join("\n"));
  if (payload.length > H2ADS_PHONE_VISUAL_MAX || !payload.includes("H2PhoneWindowNative"))
    throw new Error("H2ADS visual download exceeds supported size");
  return payload;
}
