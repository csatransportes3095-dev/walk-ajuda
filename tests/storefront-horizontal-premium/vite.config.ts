import path from "node:path";
import { readFileSync } from "node:fs";
import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

const repo = path.resolve(import.meta.dirname, "../..");
// Reuse exactly the application's compiled style entry. An isolated Tailwind
// scan rooted at tests/ misses utilities used by the imported real component.
// The production build is an intentional prerequisite, already run by CI.
const productionHtml = readFileSync(path.join(repo, "dist/public/index.html"), "utf8");
const productionCssHref = [...productionHtml.matchAll(/<link\b(?=[^>]*\brel=["']stylesheet["'])[^>]*\bhref=["'](\/assets\/[^"']+\.css)["'][^>]*>/g)].map(match => match[1]);
if (productionCssHref.length !== 1) throw new Error("Expected one production stylesheet entry in dist/public/index.html. Run pnpm build first.");
const productionCssFile = path.join(repo, "dist/public", productionCssHref[0]);
const productionCss = readFileSync(productionCssFile, "utf8");
for (const selector of ["flex-col", "p-3", "bg-white", "text-xl", "min-w-0"]) {
  if (!new RegExp(`\\.${selector}\\s*\\{`).test(productionCss)) throw new Error(`Production stylesheet is missing required utility .${selector}`);
}
console.info(`Storefront harness uses production CSS: ${productionCssHref[0]} (${Buffer.byteLength(productionCss)} bytes)`);

export default defineConfig({
  root: import.meta.dirname,
  publicDir: path.join(repo, "client/public"),
  plugins: [react()],
  resolve: {
    alias: [
      { find: "@storefront/production.css", replacement: productionCssFile },
      { find: "@/hooks/useVipMembership", replacement: path.join(import.meta.dirname, "vipFixture.ts") },
      { find: "@", replacement: path.join(repo, "client/src") },
      { find: "@shared", replacement: path.join(repo, "shared") },
    ],
  },
  build: { outDir: path.join(repo, "tmp/storefront-horizontal-premium-dist"), emptyOutDir: true },
});
