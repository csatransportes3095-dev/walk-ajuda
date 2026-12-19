import path from "node:path";
import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import tailwind from "@tailwindcss/vite";

const repo = path.resolve(import.meta.dirname, "../..");
export default defineConfig({
  root: import.meta.dirname,
  publicDir: path.join(repo, "client/public"),
  plugins: [react(), tailwind()],
  resolve: {
    alias: [
      { find: "@/hooks/useVipMembership", replacement: path.join(import.meta.dirname, "vipFixture.ts") },
      { find: "@", replacement: path.join(repo, "client/src") },
      { find: "@shared", replacement: path.join(repo, "shared") },
    ],
  },
  build: { outDir: path.join(repo, "tmp/storefront-horizontal-premium-dist"), emptyOutDir: true },
});
