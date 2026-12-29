import assert from "node:assert/strict";
import { createServer } from "node:http";
import { readFile, mkdir, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import path from "node:path";
import { runWallpaperScenarios } from "./wallpaper.browser.mjs";

const require = createRequire(import.meta.url);
const browserModule = process.env.STOREFRONT_BROWSER || "playwright";
const { chromium, webkit } = require(browserModule);
const engine = process.env.STOREFRONT_ENGINE || "chromium";
assert.ok(["chromium", "webkit"].includes(engine), "Unsupported browser engine");
const repo = path.resolve(import.meta.dirname, "../..");
const dist = path.resolve(process.env.STOREFRONT_DIST || path.join(repo, "tmp/storefront-horizontal-premium-dist"));
const artifacts = path.resolve(process.env.STOREFRONT_SCREENSHOTS || path.join(repo, "artifacts/storefront-horizontal-premium"));
await mkdir(artifacts, { recursive: true });
const mime = { ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".css": "text/css; charset=utf-8", ".png": "image/png", ".webp": "image/webp", ".svg": "image/svg+xml", ".woff2": "font/woff2" };
const server = createServer(async (req, res) => {
  try {
    const pathname = new URL(req.url, "http://127.0.0.1").pathname;
    const file = path.resolve(dist, "." + (pathname === "/" ? "/index.html" : decodeURIComponent(pathname)));
    if (!file.startsWith(dist + path.sep)) return res.writeHead(403).end();
    const bytes = await readFile(file);
    res.writeHead(200, { "content-type": mime[path.extname(file)] || "application/octet-stream" }).end(bytes);
  } catch { res.writeHead(404).end(); }
});
await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
const origin = `http://127.0.0.1:${server.address().port}`;
const executablePath = process.env.STOREFRONT_CHROMIUM || undefined;
const browser = await (engine === "webkit" ? webkit : chromium).launch({ headless: true, executablePath });
const results = [];

async function geometry(page) {
  const report = await page.evaluate(() => {
    const viewport = document.documentElement.clientWidth;
    const cards = [...document.querySelectorAll('[data-testid="storefront-horizontal-card"]')];
    const violations = [];
    for (const card of cards) {
      const cardBox = card.getBoundingClientRect();
      if (cardBox.left < -1 || cardBox.right > viewport + 1) violations.push({ type: "card-outside-viewport", left: cardBox.left, right: cardBox.right, viewport });
      for (const element of card.querySelectorAll("*")) {
        const style = getComputedStyle(element);
        if (style.display === "none" || style.visibility === "hidden") continue;
        const box = element.getBoundingClientRect();
        if (!box.width || !box.height) continue;
        if (box.left < cardBox.left - 1 || box.right > cardBox.right + 1) violations.push({ type: "content-outside-card", tag: element.tagName, text: element.textContent?.slice(0, 70), left: box.left, right: box.right });
        if (element instanceof HTMLElement && element.childElementCount === 0 && element.scrollWidth > element.clientWidth + 1) violations.push({ type: "clipped-text", text: element.textContent?.slice(0, 70), width: element.clientWidth, needed: element.scrollWidth });
      }
      const rows = [...card.querySelectorAll('[data-testid="storefront-horizontal-option"]')];
      for (let index = 0; index < rows.length; index++) {
        const box = rows[index].getBoundingClientRect();
        const parent = rows[index].parentElement.getBoundingClientRect();
        if (box.width < parent.width - 2) violations.push({ type: "option-is-not-full-width", width: box.width, available: parent.width });
        if (index && box.top < rows[index - 1].getBoundingClientRect().bottom - 1) violations.push({ type: "options-are-not-stacked", index });
      }
    }
    return { viewport, documentWidth: document.documentElement.scrollWidth, violations };
  });
  assert.ok(report.documentWidth <= report.viewport + 1, `Document horizontal overflow: ${JSON.stringify(report)}`);
  assert.deepEqual(report.violations, [], `Layout problems: ${JSON.stringify(report.violations.slice(0, 10))}`);
  return report;
}

async function run(name, params, width, fn, options = {}) {
  const context = await browser.newContext({ viewport: { width, height: options.height ?? 900 }, locale: "pt-BR", deviceScaleFactor: options.mobile ? 2 : 1, ...(options.mobile ? { isMobile: true, hasTouch: true } : {}) });
  const page = await context.newPage();
  const pageErrors = [];
  const externalRequests = [];
  page.on("pageerror", error => pageErrors.push(error.message));
  await context.route("**/*", route => {
    if (new URL(route.request().url()).origin !== origin) {
      externalRequests.push(route.request().url());
      return route.abort();
    }
    return route.continue();
  });
  const shot = suffix => page.screenshot({ path: path.join(artifacts, `${name}-${suffix}.png`), fullPage: true, animations: "disabled" });
  try {
    await page.goto(`${origin}/?${new URLSearchParams(params)}`, { waitUntil: "networkidle" });
    await page.getByTestId("storefront-horizontal-card").first().waitFor();
    await page.evaluate(() => document.fonts.ready);
    await fn(page, shot);
    const layout = await geometry(page);
    assert.deepEqual(pageErrors, [], "Browser runtime errors");
    assert.deepEqual(externalRequests, [], "Harness must be self-contained");
    results.push({ name, status: "passed", width, ...layout });
    console.log(`PASS ${name}`);
  } catch (error) {
    await shot("failure").catch(() => {});
    results.push({ name, status: "failed", width, error: String(error), pageErrors, externalRequests });
    console.error(`FAIL ${name}: ${error.message}`);
  } finally { await context.close(); }
}

const choice = (page, text) => page.getByTestId("storefront-horizontal-option").filter({ hasText: text });
const buy = page => page.getByRole("button", { name: "COMPRAR AGORA", exact: true });
const cart = page => page.getByRole("button", { name: "Adicionar ao carrinho", exact: true });
const checkbox = page => page.getByRole("checkbox");
const actions = page => page.evaluate(() => window.storefrontTest.actions);
async function acceptManifest(page) {
  await page.getByRole("dialog", { name: "Manifesto de teste" }).waitFor();
  await page.getByRole("button", { name: "Aceitar manifesto", exact: true }).click();
  await page.getByRole("dialog", { name: "Manifesto de teste" }).waitFor({ state: "hidden" });
}

async function mobileVertical(page) {
  const problems = await page.evaluate(() => {
    const cards = [...document.querySelectorAll('[data-testid="storefront-horizontal-card"]')];
    const failures = [];
    const box = el => el.getBoundingClientRect();
    let previousBottom = -Infinity;
    for (const [index, card] of cards.entries()) {
      const rect = box(card);
      if (rect.top < previousBottom - 2) failures.push({ index, issue: "overlapping-cards" });
      previousBottom = rect.bottom;
      if (card.scrollHeight > card.clientHeight + 2) failures.push({ index, issue: "card-overflow", height: card.clientHeight, content: card.scrollHeight });
      const body = card.querySelector(".storefront-horizontal-body");
      if (!body) { failures.push({ index, issue: "missing-body" }); continue; }
      let bottom = rect.top;
      for (const child of body.children) {
        const r = box(child);
        if (r.top < bottom - 2) failures.push({ index, issue: "overlapping-sections", text: child.textContent?.slice(0, 60) });
        if (r.bottom > rect.bottom + 2) failures.push({ index, issue: "section-outside-card", text: child.textContent?.slice(0, 60) });
        bottom = r.bottom;
      }
      for (const element of card.querySelectorAll('button, input, [data-testid="storefront-warranty-acceptance"], [data-testid="storefront-final-price"]')) {
        const r = box(element);
        if (!r.width || !r.height || r.top < rect.top - 2 || r.bottom > rect.bottom + 2) failures.push({ index, issue: "control-clipped", text: element.textContent?.slice(0, 60) });
      }
    }
    return failures;
  });
  assert.deepEqual(problems, [], "Mobile card vertical geometry: " + JSON.stringify(problems));
}

async function assertDePor(scope, oldPrice, newPrice) {
  const original = scope.getByTestId("storefront-original-price");
  const current = scope.getByTestId("storefront-current-price");
  assert.equal((await original.textContent()).trim(), "De R$ " + oldPrice);
  assert.equal((await current.textContent()).trim(), "Por R$ " + newPrice);
  for (const locator of [original, current]) {
    assert.equal(await locator.evaluate(element => getComputedStyle(element).textDecorationLine.includes("line-through")), false);
  }
}
try {
  for (const width of [320, 390]) {
    await run(`de-por-all-${width}`, { scenario: "de-por" }, width, async (page, shot) => {
      const rows = page.getByTestId("storefront-horizontal-option");
      const final = page.getByTestId("storefront-final-price");
      const values = [["700,00", "299,00"], ["800,00", "500,00"], ["1.200,00", "950,00"]];
      assert.equal(await rows.count(), values.length);
      for (const [index, [oldPrice, newPrice]] of values.entries()) {
        const row = rows.nth(index);
        await assertDePor(row, oldPrice, newPrice);
        await row.click();
        await assertDePor(final, oldPrice, newPrice);
        assert.equal(await row.getAttribute("aria-pressed"), "true");
        await geometry(page);
      }
      assert.deepEqual(await actions(page), []);
      await shot("todos-precos");
    }, { mobile: true });
  }
  await run("de-por-tiers", { scenario: "de-por-tiers" }, 320, async page => {
    const rows = page.getByTestId("storefront-horizontal-option");
    const final = page.getByTestId("storefront-final-price");
    await assertDePor(rows.nth(0), "700,00", "299,00");
    await assertDePor(rows.nth(1), "800,00", "500,00");
    await assertDePor(final, "700,00", "299,00");
    await rows.nth(1).click();
    await assertDePor(final, "800,00", "500,00");
    assert.deepEqual(await actions(page), []);
  }, { mobile: true });
  await run("de-por-single", { scenario: "de-por-single" }, 390, async page => {
    await assertDePor(page.getByTestId("storefront-final-price"), "700,00", "299,00");
    assert.deepEqual(await actions(page), []);
  });
  await run("de-por-normal", { scenario: "plain" }, 390, async page => {
    assert.equal(await page.getByTestId("storefront-original-price").count(), 0);
    const prices = page.getByTestId("storefront-current-price");
    assert.equal(await prices.count(), 2);
    assert.deepEqual(await prices.allTextContents(), ["R$ 200,00", "R$ 200,00"]);
    assert.deepEqual(await actions(page), []);
  });
  for (const width of [320, 360, 390, 430]) {
    await run(`${engine}-mobile-vertical-${width}`, { scenario: "grid" }, width, async (page, shot) => {
      const cards = page.getByTestId("storefront-horizontal-card");
      assert.equal(await cards.count(), 4);
      await mobileVertical(page);
      // Simulate large system/browser text and a short viewport with multiple
      // independently sized cards. No checkout is submitted in this scenario.
      await page.evaluate(() => { document.documentElement.style.fontSize = "20px"; });
      await mobileVertical(page);
      for (const card of [cards.first(), cards.last()]) {
        const choices = card.getByTestId("storefront-horizontal-option");
        await choices.filter({ hasText: "30 corridas" }).click();
        const check = card.getByRole("checkbox");
        assert.equal(await check.isChecked(), false);
        await check.check();
        assert.equal(await card.getByRole("button", { name: "COMPRAR AGORA", exact: true }).isEnabled(), true);
        await card.getByRole("button", { name: "Ver detalhes do produto", exact: true }).click();
        await mobileVertical(page);
      }
      await page.setViewportSize({ width: width === 320 ? 390 : 320, height: 520 });
      await mobileVertical(page);
      await shot("vertical");
      // Reset the simulated text zoom before existing horizontal checks; the
      // vertical checks above intentionally exercise enlarged text.
      await page.evaluate(() => { document.documentElement.style.fontSize = ""; });
    }, { mobile: true, height: 568 });
  }
  if (engine === "chromium") {
  for (const width of [320, 360, 390, 430]) {
    await run(`fixture-${width}`, { scenario: "dual" }, width, async (page, shot) => {
      assert.equal(await buy(page).isDisabled(), true);
      assert.equal(await cart(page).isDisabled(), true);
      assert.equal(await page.getByText("O QUE VENCER PRIMEIRO", { exact: true }).count(), 1);
      assert.equal(await choice(page, "20 corridas").getAttribute("aria-pressed"), "true");
      await checkbox(page).check();
      assert.equal(await buy(page).isEnabled(), true);
      assert.equal(await cart(page).isEnabled(), true);
      await geometry(page);
      await shot("selecionado-20corridas-15dias-vip");
      await choice(page, "30 corridas").click();
      assert.equal(await checkbox(page).isChecked(), false);
      assert.equal(await buy(page).isDisabled(), true);
      await choice(page, "20 corridas").click();
      assert.equal(await checkbox(page).isChecked(), false, "Returning to a category requires a new acknowledgment");
      const locked = choice(page, "60 corridas");
      assert.equal(await locked.isDisabled(), true);
      assert.equal(await locked.getAttribute("aria-pressed"), "false");
      await checkbox(page).check();
      await buy(page).click();
      await page.getByRole("button", { name: "Recusar manifesto", exact: true }).click();
      assert.deepEqual(await actions(page), []);
      await buy(page).click();
      await acceptManifest(page);
      await page.waitForFunction(() => window.storefrontTest.actions.length === 1);
      assert.deepEqual(await actions(page), [{ action: "buy", tierId: null, modelId: 301 }]);
      const manifests = await page.evaluate(() => window.storefrontTest.manifests);
      assert.deepEqual(manifests[0].manifestKeys, ["price_model_manifest_301", "option_manifest_201"]);
      await cart(page).click();
      await page.waitForFunction(() => window.storefrontTest.actions.length === 2);
      assert.deepEqual((await actions(page))[1], { action: "cart", tierId: null, modelId: 301 });
      await page.getByRole("button", { name: "Ver detalhes do produto", exact: true }).click();
      await page.getByText(/Nenhuma compra é realizada neste ambiente/).waitFor();
      await geometry(page);
      await shot("detalhes");
    });
  }

  for (const width of [320, 360, 390, 430]) {
    await run(`real-${width}`, { scenario: "real" }, width, async (page, shot) => {
      assert.equal(await page.getByTestId("storefront-horizontal-card").locator("img").evaluate(image => image.complete && image.naturalWidth === 1254), true, "The actual public product icon must be loaded");
      assert.equal(await page.evaluate(() => [...document.fonts].some(font => font.family === "Poppins" && font.status === "loaded")), true, "Use the actual Poppins typeface");
      const second = choice(page, "101 corridas");
      await second.click();
      assert.equal(await second.getAttribute("aria-pressed"), "true");
      assert.match(await page.getByTestId("storefront-final-price").textContent(), /R\$\s*800(?:,00)?/);
      assert.equal(await page.getByTestId("storefront-vip-benefit").count(), 0, "Do not invent a VIP benefit for the real catalog");
      assert.equal(await buy(page).isDisabled(), true);
      await checkbox(page).check();
      await geometry(page);
      await shot("categoria-101corridas-31dias");
    });
  }

  for (const width of [640, 1024, 1440]) {
    await run(`grid-${width}`, { scenario: "grid" }, width, async (page, shot) => {
      const boxes = await page.getByTestId("storefront-horizontal-card").evaluateAll(cards => cards.map(card => { const rect = card.getBoundingClientRect(); return { top: rect.top, left: rect.left, width: rect.width }; }));
      const firstRow = boxes.filter(box => Math.abs(box.top - boxes[0].top) < 2);
      // Home.tsx already uses lg/xl/2xl:!grid-cols-3 at base 9c67238d.
      // Those important declarations are in Tailwind's utilities layer and
      // outrank the unlayered public stylesheet's important repeat(4) rule.
      // CSS Cascade 5 §6.1: important declarations favor the earlier layer;
      // unlayered declarations belong to the implicit final layer.
      // https://www.w3.org/TR/css-cascade-5/#cascade-sort
      assert.equal(firstRow.length, width >= 1024 ? 3 : 1, "Preserve the effective production catalog column count from Home.tsx");
      await geometry(page);
      await shot("catalogo");
    });
  }

  await run("generic-fallback", { scenario: "generic" }, 390, async page => {
    assert.equal(await page.getByTestId("storefront-warranty-acceptance").count(), 1, "Use option warranty when the model label is generic");
    assert.equal(await buy(page).isDisabled(), true);
    assert.match(await page.getByTestId("storefront-warranty-acceptance").textContent(), /20 corridas/i, "The inherited limits must remain visible before purchase");
    assert.match(await page.getByTestId("storefront-warranty-acceptance").textContent(), /15 dias/i);
    await checkbox(page).check();
    assert.equal(await buy(page).isEnabled(), true);
  });

  for (const scenario of ["without", "single", "plain"]) {
    await run(`no-invented-limits-${scenario}`, { scenario }, 320, async page => {
      assert.equal(await page.getByTestId("storefront-warranty-acceptance").count(), 0);
      assert.equal(await buy(page).isEnabled(), true);
      if (scenario === "without") assert.equal(await page.getByText("Produto com garantia", { exact: true }).count(), 0);
    });
  }

  await run("tiers", { scenario: "tiers" }, 360, async page => {
    assert.equal(await buy(page).isDisabled(), true);
    await checkbox(page).check();
    await choice(page, "30 corridas").click();
    assert.equal(await checkbox(page).isChecked(), false);
    await checkbox(page).check();
    await cart(page).click();
    await acceptManifest(page);
    await page.waitForFunction(() => window.storefrontTest.actions.length === 1);
    assert.deepEqual(await actions(page), [{ action: "cart", tierId: 402, modelId: null }]);
    assert.deepEqual((await page.evaluate(() => window.storefrontTest.manifests))[0].manifestKeys, ["option_manifest_201"]);
  });

  await run("vip-active", { scenario: "dual", vip: "1" }, 390, async (page, shot) => {
    assert.equal(await choice(page, "60 corridas").isEnabled(), true);
    await choice(page, "60 corridas").click();
    assert.match(await page.getByTestId("storefront-vip-benefit").textContent(), /360,00/);
    assert.equal(await page.getByRole("link", { name: "Quero ser VIP" }).count(), 0);
    await checkbox(page).check();
    await shot("beneficio");
  });

  await run("warranty-refresh", { scenario: "dual" }, 390, async page => {
    await checkbox(page).check();
    await page.evaluate(() => window.storefrontTest.updateWarranty("21 corridas ou 16 dias"));
    await choice(page, "21 corridas").waitFor();
    assert.equal(await checkbox(page).isChecked(), false);
    assert.equal(await buy(page).isDisabled(), true);
  });

  await run("pending-selection-change", { scenario: "dual" }, 390, async page => {
    await checkbox(page).check();
    await buy(page).click();
    await page.getByRole("dialog", { name: "Manifesto de teste" }).waitFor();
    // Simulates a catalog refresh while the customer is reading the manifest.
    await page.evaluate(() => window.storefrontTest.updateWarranty("21 corridas ou 16 dias"));
    await acceptManifest(page);
    await page.waitForFunction(() => document.querySelector('[data-testid="storefront-horizontal-option"]')?.textContent?.includes("21 corridas"));
    assert.deepEqual(await actions(page), [], "A stale manifest cannot complete a changed warranty selection");
    assert.equal(await buy(page).isDisabled(), true);
  });

  await run("duplicate-action", { scenario: "dual" }, 390, async page => {
    await checkbox(page).check();
    await buy(page).evaluate(button => { button.click(); button.click(); });
    await page.getByRole("dialog", { name: "Manifesto de teste" }).waitFor();
    assert.equal((await page.evaluate(() => window.storefrontTest.manifests)).length, 1, "Fast repeated clicks must not open parallel manifest requests");
    await acceptManifest(page);
    await page.waitForFunction(() => window.storefrontTest.actions.length === 1);
    assert.deepEqual(await actions(page), [{ action: "buy", tierId: null, modelId: 301 }]);
  });

  await run("active-promotion-only", { scenario: "expired-promotion" }, 390, async page => {
    const banner = page.getByText(/^OFERTA ESPECIAL/);
    assert.match(await banner.textContent(), /10% OFF/);
    assert.doesNotMatch(await banner.textContent(), /80% OFF/, "Expired selected category must not define the active promotion banner");
  });

  for (const scenario of ["global-active", "global-scheduled"]) {
    await run(scenario, { scenario }, 390, async page => {
      const final = await page.getByTestId("storefront-final-price").textContent();
      assert.match(final, scenario === "global-active" ? /225,00/ : /250,00/);
      assert.match(await choice(page, "20 corridas").textContent(), scenario === "global-active" ? /225,00/ : /250,00/);
      assert.equal(await page.getByTestId("storefront-vip-benefit").count(), 0, "General promotion reserves the configured pricing window");
    });
  }

  await run("long-content-320", { scenario: "long" }, 320, async (page, shot) => {
    await page.getByRole("button", { name: "Ver detalhes do produto", exact: true }).click();
    await geometry(page);
    await shot("conteudo-longo");
  });
  await runWallpaperScenarios({ browser, origin, artifacts, results, geometry });
  }
} finally {
  await browser.close();
  await new Promise(resolve => server.close(resolve));
  await writeFile(path.join(artifacts, "report.json"), JSON.stringify({
    generatedAt: new Date().toISOString(),
    note: "Actual storefront components with production CSS rendered in Chromium or WebKit; isolated catalog fixtures plus an explicitly dated public catalog snapshot. ADM APIs and image uploads are intercepted with in-memory fixtures; no actual checkout or production write. External network is blocked. The real Poppins fonts and public product image are served locally; body sans-serif fallback is retained as in the production HTML.",
    results,
  }, null, 2) + "\n");
}
const failed = results.filter(result => result.status !== "passed");
console.log(`${results.length - failed.length}/${results.length} browser scenarios passed; ${failed.length} failed.`);
if (failed.length) process.exitCode = 1;
