import path from "node:path";
import {defineConfig} from "vite";
import react from "@vitejs/plugin-react";
import tailwind from "@tailwindcss/vite";

const repo=path.resolve(import.meta.dirname,"../..");
export default defineConfig({
  root:import.meta.dirname,
  publicDir:false,
  plugins:[react(),tailwind()],
  resolve:{alias:{"@":path.join(repo,"client/src"),"@shared":path.join(repo,"shared")}},
  build:{emptyOutDir:true},
});
