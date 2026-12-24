import path from "node:path";
import {defineConfig} from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";

// Build only the synthetic fixture using the same React and CSS transforms
// and aliases as the application. No dev runtime or debug collector, and
// no production config changes, public assets, or network services.
const root=path.resolve(import.meta.dirname,"..");
const outDir=process.env.ORDER_AUTH_FIXTURE_OUT;
if(!outDir||!path.isAbsolute(outDir))throw Error("A temporary fixture output directory is required.");
export default defineConfig({
  root:path.join(root,"client"),
  publicDir:false,
  plugins:[react(),tailwindcss()],
  resolve:{alias:{"@":path.join(root,"client/src"),"@shared":path.join(root,"shared"),"@assets":path.join(root,"attached_assets")}},
  build:{
    outDir,emptyOutDir:false,
    minify:"terser",terserOptions:{format:{ascii_only:true}},
    rollupOptions:{input:path.join(root,"client/order-auth-browser-fixture.html")},
  },
});
