import assert from "node:assert/strict";
import { createServer } from "node:http";
import { createRequire } from "node:module";
import { readFileSync } from "node:fs";
import { build } from "esbuild";

const require = createRequire(import.meta.url);
const { chromium } = require(process.env.H2ADS_PLAYWRIGHT || "playwright");

// Check both real card locations; the component props and order keys stay in AdminOrders.
const adminOrders = readFileSync("client/src/pages/AdminOrders.tsx", "utf8");
const confirmationGroups = [...adminOrders.matchAll(/<OrderH2AdsDisclosure label="CPF E CONFIRMAÇÕES" summary="4 ações">([\s\S]*?)<\/OrderH2AdsDisclosure>/g)];
assert.equal(confirmationGroups.length, 2);
for (const [, group] of confirmationGroups) {
  for (const control of ["OrderCpfVault", "OrderPhotoConfirmation", "OrderConfirmationGuide", "OrderDeliveredGuide"]) {
    assert.equal(group.split("<" + control + " ").length - 1 + group.split("<" + control + "\n").length - 1, 1, control + " appears once per group");
  }
}

// Mount the real disclosure around harmless controls. No tRPC, bank, proxy or worker.
const bundle = await build({
  stdin: {
    resolveDir: process.cwd(),
    loader: "tsx",
    contents: `
      import React, { useState } from "react";
      import { createRoot } from "react-dom/client";
      import { createPortal } from "react-dom";
      import OrderH2AdsDisclosure from "./client/src/components/OrderH2AdsDisclosure";
      function ConfirmationFixture() {
        const [open, setOpen] = useState(false);
        return <OrderH2AdsDisclosure label="CPF E CONFIRMAÇÕES" summary="4 ações">
          <button onClick={() => setOpen(true)}>Cofre de CPF</button>
          <button>CONFIRMAÇÃO PARA FOTO</button>
          <button>CONFIRMAÇÃO DO PEDIDO</button>
          <button>PEDIDO ENTREGUE</button>
          {open && createPortal(<div role="dialog" aria-label="Cofre simulado"><input aria-label="Rascunho CPF fictício" /><button onClick={() => setOpen(false)}>Fechar simulação</button></div>, document.body)}
        </OrderH2AdsDisclosure>;
      }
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
            <ConfirmationFixture />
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
  const toggle = first.locator('button[aria-expanded]').filter({ hasText: "H2ADS" });
  const otherToggle = second.locator('button[aria-expanded]').filter({ hasText: "H2ADS" });
  const confirmations = first.locator('button[aria-expanded]').filter({ hasText: "CPF E CONFIRMAÇÕES" });
  const otherConfirmations = second.locator('button[aria-expanded]').filter({ hasText: "CPF E CONFIRMAÇÕES" });
  const cpfButton = first.getByText("Cofre de CPF", { exact: true });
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
  await expectCollapsed(confirmations, cpfButton);
  await expectCollapsed(otherConfirmations, second.getByText("Cofre de CPF", { exact: true }));
  await confirmations.click();
  await cpfButton.waitFor({ state: "visible" });
  assert.equal(await toggle.getAttribute("aria-expanded"), "false");
  assert.equal(await otherConfirmations.getAttribute("aria-expanded"), "false");
  for (const label of ["CONFIRMAÇÃO PARA FOTO", "CONFIRMAÇÃO DO PEDIDO", "PEDIDO ENTREGUE"]) {
    assert.equal(await first.getByText(label, { exact: true }).isVisible(), true);
  }
  await cpfButton.click();
  const modal = page.getByRole("dialog", { name: "Cofre simulado" });
  await modal.waitFor({ state: "visible" });
  await modal.getByLabel("Rascunho CPF fictício").fill("fictício");
  await page.clock.fastForward(30_000);
  await toggle.click();
  await input.waitFor({ state: "visible" });
  await page.clock.fastForward(90_000);
  await expectCollapsed(confirmations, cpfButton);
  assert.equal(await input.isVisible(), true, "H2ADS and confirmations have independent timers");
  assert.equal(await modal.isVisible(), true, "a dialog must not close when its group collapses");
  assert.equal(await modal.getByLabel("Rascunho CPF fictício").inputValue(), "fictício");
  await modal.getByText("Fechar simulação").click();
  await modal.waitFor({ state: "hidden" });
  await confirmations.click();
  await cpfButton.waitFor({ state: "visible" });
  await page.reload();
  await confirmations.waitFor();
  await expectCollapsed(confirmations, cpfButton);
  await expectCollapsed(toggle, input);
  console.log("H2ADS and CPF/confirmations disclosure: default, independent cards and sections, manual toggle, data refresh, 120s auto-collapse, preserved open dialogs, timer cleanup and page reload passed.");
} finally {
  if (browser) await browser.close();
  await new Promise(resolve => server.close(resolve));
}
