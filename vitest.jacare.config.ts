import { defineConfig } from "vitest/config";
import path from "path";

const templateRoot = path.resolve(import.meta.dirname);

export default defineConfig({
  root: templateRoot,
  resolve: {
    alias: {
      "@": path.resolve(templateRoot, "client", "src"),
      "@shared": path.resolve(templateRoot, "shared"),
      "@assets": path.resolve(templateRoot, "attached_assets"),
    },
  },
  test: {
    environment: "node",
    include: ["shared/jacareDemo.test.ts","shared/jacareDaily.test.ts","shared/jacareRouteGuard.test.ts","shared/blackjackDemo.test.ts","shared/blackjackPresentation.test.ts","server/jacareDemo.mysql.test.ts","server/h2-auto-code-jobs.test.ts","server/h2-auto-login-ack-compat.test.ts"],
  },
});
