import path from "node:path";
import {readFileSync} from "node:fs";
import {defineConfig} from "vite";
import react from "@vitejs/plugin-react";
const repo=path.resolve(import.meta.dirname,"../..");
const html=readFileSync(path.join(repo,"dist/public/index.html"),"utf8");
const css=[...html.matchAll(/<link\b(?=[^>]*\brel=["']stylesheet["'])[^>]*\bhref=["'](\/assets\/[^"']+\.css)["'][^>]*>/g)].map(x=>x[1]);
if(css.length!==1)throw Error("Production CSS missing");
export default defineConfig({root:import.meta.dirname,publicDir:false,plugins:[react()],resolve:{alias:[{find:"@loan/production.css",replacement:path.join(repo,"dist/public",css[0])},{find:"@",replacement:path.join(repo,"client/src")},{find:"@shared",replacement:path.join(repo,"shared")}]},build:{outDir:path.join(repo,"tmp/admin-loan-limit-production-dist"),emptyOutDir:true}});
