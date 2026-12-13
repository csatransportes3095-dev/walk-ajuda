import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
import path from "node:path";
import { defineConfig } from "vite";
export default defineConfig({
  root:path.resolve(import.meta.dirname,"client"),
  publicDir:false,
  plugins:[react({jsxRuntime:"automatic"}),tailwindcss()],
  esbuild:{jsx:"automatic",jsxImportSource:"react"},
  resolve:{alias:{"@":path.resolve(import.meta.dirname,"client/src"),"@shared":path.resolve(import.meta.dirname,"shared")}},
  build:{
    outDir:path.resolve(import.meta.dirname,"dist/public"),
    emptyOutDir:false,
    rollupOptions:{
      input:path.resolve(import.meta.dirname,"client/chassicore.html"),
      output:{entryFileNames:"assets/chassicore-[name]-[hash].js",chunkFileNames:"assets/chassicore-[name]-[hash].js",assetFileNames:"assets/chassicore-[name]-[hash][extname]"}
    }
  }
});
