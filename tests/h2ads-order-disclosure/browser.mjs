import assert from "node:assert/strict";
import { createServer } from "node:http";
import { createRequire } from "node:module";
import { build } from "esbuild";

const require = createRequire(import.meta.url);
const { chromium } = require(process.env.H2ADS_PLAYWRIGHT || "playwright");

// Mount the real disclosure around harmless controls. No tRPC, bank, proxy or worker.
const bundle = await build({
  stdin: {
    resolveDir: process.cwd(),
    loader: "tsx",
    contents: `
      import React, { useState } from "react";
      import { createRoot } from "react-dom/client";
      import OrderH2AdsDisclosure from "./client/src/components/OrderH2AdsDisclosure";
      function Fixture() {
        const [refresh, setRefresh] = useState(0);
        const [outerClicks, setOuterClicks] = useState(0);
        const [actions, setActions] = useState(0);
        return <main>
          <button id="refresh" onClick={() => setRefresh(value => value + 1)}>Atualizar dados</button>
          <output id="outer">{outerClicks}</output><output id="actions">{actions}</output>
          {[1, 2].map(id => <section key={id} data-order={id} onClick={() => setOuterClicks(value => value + 1)}>
            <OrderH2AdsDisclosure summary={"Instância #" + id + " · " + refresh}>
              <input aria-label="OBS" defaultValue="" />
              <button onClick={() => setActions(value => value + 1)}>ABRIR (simulação)</button>
            </OrderH2AdsDisclosure>
          </section>)}
        </main>;
      }
      createRoot(document.getElementById("root")!).render(<Fixture />);
    `,
  },
  bundle: true, write: false, platform: "browser", format: "iife", jsx: "automatic",
  define: { "process.env.NODE_ENV": '"production"' },
});
const script = bundle.outputFiles[0].text;
const server = createServer((req, res) => {
  if (req.url === "/app.js") {
    res.writeHead(200, { "Content-Type": "application/javascript" });
    res.end(script);
  } else {
    res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
    res.end('<!doctype html><html><head><meta name="viewport" content="width=device-width,initial-scale=1"></head><body><div id="root"></div><script src="/app.js"></script></body></html>');
  }
});
await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
let browser;
try {
  browser = await chromium.launch({ headless: true });
  const page = await browser.newPage({ viewport: { width: 360, height: 800 } });
  await page.clock.install();
  await page.goto("http://127.0.0.1:" + server.address().port);
  const first = page.locator('[data-order="1"]');
  const second = page.locator('[data-order="2"]');
  const toggle = first.locator('button[aria-expanded]');
  const otherToggle = second.locator('button[aria-expanded]');
  const input = first.locator('input');
  const action = first.getByText("ABRIR (simulação)", { exact: true });
  const expectCollapsed = async (control, content) => {
    await content.waitFor({ state: "hidden" });
    assert.equal(await control.getAttribute("aria-expanded"), "false");
  };
  await toggle.waitFor();
  await expectCollapsed(toggle, input);
  await expectCollapsed(otherToggle, second.locator("input"));
  assert.equal(await input.count(), 1, "controls remain mounted when collapsed");

  await toggle.click();
  await input.waitFor({ state: "visible" });
  assert.equal(await toggle.getAttribute("aria-expanded"), "true");
  assert.equal(await otherToggle.getAttribute("aria-expanded"), "false");
  await input.fill("Rascunho preservado");
  await action.click();
  assert.equal(await page.locator("#actions").textContent(), "1");
  assert.equal(await page.locator("#outer").textContent(), "0", "card click must not fire");
  await page.locator("#refresh").click();
  assert.match(await toggle.textContent(), /Instância #1 · 1/);
  assert.equal(await toggle.getAttribute("aria-expanded"), "true", "data refresh must not collapse it");
  await page.clock.fastForward(116_000);
  assert.equal(await input.isVisible(), true, "must stay open before the deadline");
  await page.clock.fastForward(4_000);
  await expectCollapsed(toggle, input);
  assert.equal(await page.locator("#actions").textContent(), "1", "timer must not invoke actions");

  await toggle.click();
  await input.waitFor({ state: "visible" });
  assert.equal(await input.inputValue(), "Rascunho preservado");
  await page.clock.fastForward(90_000);
  await toggle.click();
  await expectCollapsed(toggle, input);
  await toggle.click();
  await input.waitFor({ state: "visible" });
  await page.clock.fastForward(31_000);
  assert.equal(await input.isVisible(), true, "previous timer must be canceled on reopen");
  await otherToggle.click();
  await second.locator("input").waitFor({ state: "visible" });
  await page.reload();
  await toggle.waitFor();
  await expectCollapsed(toggle, input);
  await expectCollapsed(otherToggle, second.locator("input"));
  console.log("H2ADS order disclosure: default, independent cards, manual toggle, live data refresh, 120s auto-collapse, timer cleanup, retained controls and page reload passed.");
} finally {
  if (browser) await browser.close();
  await new Promise(resolve => server.close(resolve));
}
