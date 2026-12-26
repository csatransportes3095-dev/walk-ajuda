import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import path from "node:path";

const fixtureOrigin = "https://assets.fixture.invalid";
const productImage = `${fixtureOrigin}/wallpaper-a.png`;
const optionImage = `${fixtureOrigin}/wallpaper-b.png`;
const productName = "PRODUTO ADM DE TESTE";
const optionName = "OPÇÃO ADM DE TESTE";
const fixtureFile = path.join(import.meta.dirname, "assets/uber-card-public.png");
const clone = value => JSON.parse(JSON.stringify(value));
const response = data => JSON.stringify({ result: { data: { json: data } } });
const frame = page => page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));

function baseOption(id = 201, label = optionName) {
  return {
    id, productId: 101, label, price: "200,00", originalPrice: "", type: "standard", sortOrder: 0, isActive: 1,
    requireProfilePhoto: 0, requireCarDocument: 0, requireAlvara: 0, requireCondutaxi: 0, requireVehicle2016: 0,
    isPdfOnly: 0, showYearField: 0, docNameMode: "none", docCustomName: null, warranty: "20 corridas ou 15 dias",
    commissionValue: 0, description: "Descrição da opção preservada", questions: [], documents: [], warrantyTiers: [],
    autoScheduleEnabled: 0, cardBackgroundImageUrl: null, cardBackgroundOpacity: null,
  };
}

function baseProduct() {
  return {
    id: 101, name: productName, description: "Descrição do produto preservada", iconUrl: productImage, buttonText: "COMPRAR",
    requireProfilePhoto: 0, requireCarDocument: 0, requireAlvara: 0, requireCondutaxi: 0, requireVehicle2016: 0,
    isPdfOnly: 0, showYearField: 0, cardColor: null, cardBgColor: null, cardTextColor: null, cardBtnColor: null,
    resellerDiscount: 7, deliveryDays: "3 a 5 dias úteis", isActive: 1, sortOrder: 0,
    cardBackgroundImageUrl: productImage, cardBackgroundOpacity: 20, options: [baseOption()],
  };
}

function createAdminMock() {
  const state = { products: [baseProduct()], mutations: [], uploads: [], unexpected: [], uploadMode: "success", held: [], uploadWaiters: [] };
  state.waitForUpload = count => state.uploads.length >= count ? Promise.resolve() : new Promise(resolve => state.uploadWaiters.push({ count, resolve }));
  state.releaseUploads = async () => {
    const held = state.held.splice(0);
    for (const entry of held) entry.release();
    await Promise.all(held.map(entry => entry.completed));
  };
  state.handle = async route => {
    const req = route.request();
    const url = new URL(req.url());
    if (url.pathname === "/api/upload/admin-image") {
      const body = req.postDataBuffer();
      const type = req.headers()["content-type"] || "";
      assert.equal(req.method(), "POST");
      assert.match(type, /multipart\/form-data; boundary=/);
      assert.ok(body?.includes(Buffer.from('name="file"')), "Actual file field must be uploaded");
      assert.match(body.toString("latin1"), /Content-Type: image\/(?:png|webp|jpeg)/i, "Allow the real client image optimization");
      state.uploads.push({ bytes: body.length, type });
      const mode = state.uploadMode;
      let finished;
      let held;
      if (mode === "hold") {
        const completed = new Promise(resolve => { finished = resolve; });
        const gate = new Promise(resolve => { held = { release: resolve, completed }; });
        state.held.push(held);
        for (const waiter of state.uploadWaiters.splice(0)) waiter.count <= state.uploads.length ? waiter.resolve() : state.uploadWaiters.push(waiter);
        await gate;
      } else {
        for (const waiter of state.uploadWaiters.splice(0)) waiter.count <= state.uploads.length ? waiter.resolve() : state.uploadWaiters.push(waiter);
      }
      try {
        return await route.fulfill({ status: mode === "error" ? 500 : 200, contentType: "application/json", body: JSON.stringify(mode === "error" ? { error: "Falha de upload simulada" } : { success: true, url: optionImage, fileKey: "fixtures/wallpaper-b.png" }) });
      } catch (error) {
        // Canceling the real editor aborts its request; a late mocked response
        // may therefore have no receiver. It must not mutate the next draft.
        if (mode !== "hold") throw error;
      } finally { finished?.(); }
      return;
    }
    if (!url.pathname.startsWith("/mock-trpc/")) return route.continue();
    const procedure = url.pathname.slice("/mock-trpc/".length);
    const rawInput = req.method() === "GET" ? url.searchParams.get("input") : req.postData();
    const input = rawInput ? JSON.parse(rawInput).json || {} : {};
    let data;
    if (procedure === "products.list") data = state.products;
    else if (procedure === "globalPromotion.get") data = { active: false, type: "percentage", value: 10, revision: "wallpaper-test", updatedAt: null, schedule: null };
    else if (procedure === "optionPriceModels.list") data = input.optionId === 201 ? [{ id: 301, optionId: 201, label: "20 corridas ou 15 dias", price: "200,00", originalPrice: null, sortOrder: 0, isActive: 1, vipAccessMode: "all" }] : [];
    else if (procedure === "optionPriceModels.getSettings") data = { selectorLabel: "Escolha sua garantia" };
    else if (procedure === "settings.getAll") data = {};
    else if (procedure === "products.create") {
      state.mutations.push({ procedure, input: clone(input) });
      data = { ...baseProduct(), ...input, id: 102, iconUrl: null, options: [] };
      state.products.push(data);
    } else if (procedure === "products.update") {
      state.mutations.push({ procedure, input: clone(input) });
      data = state.products.find(product => product.id === input.id);
      assert.ok(data, "Update must target an existing fixture product");
      Object.assign(data, input);
    } else if (procedure === "productOptions.create") {
      state.mutations.push({ procedure, input: clone(input) });
      data = { ...baseOption(202, input.label), ...input, id: 202 };
      state.products.find(product => product.id === input.productId).options.push(data);
    } else if (procedure === "productOptions.update") {
      state.mutations.push({ procedure, input: clone(input) });
      data = state.products.flatMap(product => product.options).find(option => option.id === input.id);
      assert.ok(data, "Update must target an existing fixture option");
      Object.assign(data, input);
    } else {
      state.unexpected.push({ procedure, method: req.method() });
      return route.fulfill({ status: 500, body: `Unexpected isolated procedure: ${procedure}` });
    }
    return route.fulfill({ contentType: "application/json", body: response(data) });
  };
  return state;
}

async function wallpaperState(container, expectedUrl) {
  assert.ok(expectedUrl, "The expected wallpaper URL must be explicit");
  // A query refresh can remount the keyed, lazy-loaded wallpaper while the
  // previous element is still decoding. Wait for the *expected* image to
  // complete loading, and decode/snapshot that same connected DOM instance.
  // A persistent failure must still fail the scenario: do not accept a
  // fallback image, naturalWidth=0, or a rejected decode on a stable image.
  const image = container.locator('[data-testid="storefront-card-wallpaper"][src=' + JSON.stringify(expectedUrl) + ']');
  const deadline = Date.now() + 10000;
  await image.waitFor({ state: "visible", timeout: 10000 });
  await image.scrollIntoViewIfNeeded({ timeout: Math.max(1, deadline - Date.now()) });
  while (Date.now() < deadline) {
    const state = await container.evaluate(async (root, url) => {
      const element = root.querySelector('[data-testid="storefront-card-wallpaper"]');
      if (!(element instanceof HTMLImageElement) || element.getAttribute("src") !== url || !element.isConnected || !element.complete || !element.naturalWidth) return null;
      const stable = () => element.isConnected && root.querySelector('[data-testid="storefront-card-wallpaper"]') === element && element.getAttribute("src") === url;
      try { await element.decode(); }
      catch (error) { if (!stable()) return null; throw error; }
      if (!stable() || !element.complete || !element.naturalWidth) return null;
      return {
        url: element.getAttribute("src"), source: element.getAttribute("data-wallpaper-source"), opacity: getComputedStyle(element).opacity,
        fit: getComputedStyle(element).objectFit, pointerEvents: getComputedStyle(element).pointerEvents,
        ariaHidden: element.getAttribute("aria-hidden"), cardOpacity: getComputedStyle(element.closest("article")).opacity,
        naturalWidth: element.naturalWidth,
      };
    }, expectedUrl, { timeout: Math.max(1, deadline - Date.now()) });
    if (state) return state;
    await frame(container.page());
  }
  assert.fail("Wallpaper did not load and decode within 10s: " + expectedUrl);
}

async function setTransparency(container, value) {
  const input = container.getByRole("slider", { name: "Transparência da foto", exact: true });
  // A range is a native keyboard control, not a text input. Exercise the real
  // input/change events so the production React draft receives every change.
  await input.press(value >= 50 ? "End" : "Home");
  const steps = value >= 50 ? 100 - value : value;
  for (let step = 0; step < steps; step++) await input.press(value >= 50 ? "ArrowLeft" : "ArrowRight");
  assert.equal(await input.inputValue(), String(value));
}

async function saveAndRefresh(page, button, procedure) {
  const write = page.waitForResponse(response => new URL(response.url()).pathname === `/mock-trpc/${procedure}` && response.request().method() === "POST");
  const refresh = page.waitForResponse(response => new URL(response.url()).pathname === "/mock-trpc/products.list");
  await button.click();
  await write;
  await refresh;
  await frame(page);
}

async function openProductEdit(page, name = productName) {
  await page.getByRole("button", { name: `Editar card ${name}`, exact: true }).click();
  const form = page.getByTestId("storefront-product-edit-form");
  await form.waitFor();
  return form;
}

async function openProductOptions(page) {
  await page.getByRole("button", { name: `Abrir detalhes de ${productName}`, exact: true }).click();
  await page.getByTestId("storefront-option-create-form").waitFor();
}

async function openOptionEdit(page, name = optionName) {
  const header = page.getByText(name, { exact: true }).first().locator("..");
  await header.getByTitle("Expandir", { exact: true }).click();
  const form = page.getByTestId("storefront-option-edit-form");
  await form.waitFor();
  return form;
}

export async function runWallpaperScenarios({ browser, origin, artifacts, results, geometry }) {
  const imageBytes = await readFile(fixtureFile);
  async function run(name, scenario, width, fn, admin = false) {
    const context = await browser.newContext({ viewport: { width, height: 900 }, locale: "pt-BR", deviceScaleFactor: 1 });
    const page = await context.newPage();
    const errors = [], external = [], fixtureImages = [];
    const mock = createAdminMock();
    page.on("pageerror", error => errors.push(error.message));
    await context.route("**/*", async route => {
      const url = new URL(route.request().url());
      if (url.origin === fixtureOrigin) {
        fixtureImages.push(url.pathname);
        const firstMissingRequest = url.pathname === "/missing.png" && fixtureImages.filter(image => image === "/missing.png").length === 1;
        return firstMissingRequest ? route.fulfill({ status: 404, body: "Missing fixture image" }) : route.fulfill({ contentType: "image/png", body: imageBytes });
      }
      if (url.origin !== origin) { external.push(url.href); return route.abort(); }
      return admin ? mock.handle(route) : route.continue();
    });
    const shot = async (suffix, element) => (element || page).screenshot({ path: path.join(artifacts, `${name}-${suffix}.png`), ...(element ? {} : { fullPage: true }), animations: "disabled" });
    try {
      await page.goto(`${origin}/?scenario=${scenario}`, { waitUntil: "networkidle" });
      await (admin ? page.getByRole("button", { name: "Novo Card", exact: true }) : page.getByTestId("storefront-horizontal-card")).waitFor();
      await page.evaluate(() => document.fonts.ready);
      await fn(page, shot, mock, fixtureImages);
      const layout = await geometry(page);
      assert.deepEqual(errors, [], "Browser runtime errors");
      assert.deepEqual(external, [], "No real external network is allowed");
      assert.deepEqual(mock.unexpected, [], "Only explicitly modeled ADM procedures may be requested");
      results.push({ name, status: "passed", width, ...layout, ...(admin ? { simulatedWrites: mock.mutations.map(m => m.procedure), simulatedUploads: mock.uploads.length } : {}) });
      console.log(`PASS ${name}`);
    } catch (error) {
      await shot("failure").catch(() => {});
      results.push({ name, status: "failed", width, error: String(error), pageErrors: errors, externalRequests: external, unexpectedProcedures: mock.unexpected });
      console.error(`FAIL ${name}: ${error.message}`);
    } finally { await mock.releaseUploads(); await context.close(); }
  }

  for (const width of [320, 390]) {
    await run(`wallpaper-${width}`, "wallpaper", width, async (page, shot) => {
      const card = page.getByTestId("storefront-horizontal-card");
      let bg = await wallpaperState(card, productImage);
      assert.equal(bg.url, productImage);
      assert.equal(bg.source, "product");
      assert.equal(bg.opacity, "0.2");
      assert.equal(bg.cardOpacity, "1");
      assert.equal(bg.fit, "cover");
      assert.equal(bg.pointerEvents, "none");
      assert.equal(bg.ariaHidden, "true");
      await page.getByRole("checkbox").check();
      const buy = page.getByRole("button", { name: "COMPRAR AGORA", exact: true });
      assert.equal(await buy.isEnabled(), true);
      await buy.click({ trial: true }); // Verifies hit testing without a purchase action.
      await geometry(page);
      await shot("produto-herdado");
      for (const opacity of [0, 55, 100]) {
        await page.evaluate(value => window.storefrontTest.updateBackground("option", { cardBackgroundImageUrl: null, cardBackgroundOpacity: value }), opacity);
        await frame(page);
        bg = await wallpaperState(card, productImage);
        assert.equal(Number(bg.opacity), opacity / 100);
        assert.equal(bg.cardOpacity, "1", "Image transparency must not fade content");
        assert.equal(await page.getByRole("checkbox").isChecked(), true, "Visual changes do not invalidate warranty acceptance");
        assert.equal(await buy.isEnabled(), true);
        assert.equal(await buy.evaluate(element => getComputedStyle(element).opacity), "1");
      }
      await page.evaluate(url => window.storefrontTest.updateBackground("option", { cardBackgroundImageUrl: url, cardBackgroundOpacity: 35 }), optionImage);
      await frame(page);
      bg = await wallpaperState(card, optionImage);
      assert.equal(bg.url, optionImage);
      assert.equal(bg.source, "option");
      assert.equal(bg.opacity, "0.35");
      await shot("opcao-personalizada");
      await page.evaluate(() => window.storefrontTest.updateBackground("option", { cardBackgroundImageUrl: "", cardBackgroundOpacity: null }));
      await card.getByTestId("storefront-card-wallpaper").waitFor({ state: "detached" });
      assert.equal(await buy.isEnabled(), true);
      await page.evaluate(() => window.storefrontTest.updateBackground("option", { cardBackgroundImageUrl: null, cardBackgroundOpacity: null }));
      assert.equal((await wallpaperState(card, productImage)).url, productImage);
      await page.evaluate(() => window.storefrontTest.updateBackground("product", { cardBackgroundImageUrl: null, cardBackgroundOpacity: null }));
      await card.getByTestId("storefront-card-wallpaper").waitFor({ state: "detached" });
      assert.deepEqual(await page.evaluate(() => window.storefrontTest.actions), [], "Wallpaper checks never invoke a purchase");
    });
  }

  await run("wallpaper-image-error", "wallpaper-broken", 390, async (page, shot, _mock, images) => {
    await page.getByTestId("storefront-card-wallpaper").waitFor({ state: "detached" });
    assert.ok(images.includes("/missing.png"), "The missing-image path must actually be requested");
    await page.getByRole("checkbox").check();
    assert.equal(await page.getByRole("button", { name: "COMPRAR AGORA", exact: true }).isEnabled(), true);
    await shot("fallback");
    await page.evaluate(url => window.storefrontTest.updateBackground("product", { cardBackgroundImageUrl: url, cardBackgroundOpacity: 20 }), productImage);
    assert.equal((await wallpaperState(page.getByTestId("storefront-horizontal-card"), productImage)).naturalWidth, 1254);
    // A failed URL can recover after selecting another image. The old failure
    // must not remain attached to a later instance of that URL (A -> B -> A).
    const recoveredUrl = `${fixtureOrigin}/missing.png`;
    await page.evaluate(url => window.storefrontTest.updateBackground("product", { cardBackgroundImageUrl: url, cardBackgroundOpacity: 20 }), recoveredUrl);
    const recovered = await wallpaperState(page.getByTestId("storefront-horizontal-card"), recoveredUrl);
    assert.equal(recovered.url, recoveredUrl);
    assert.equal(recovered.naturalWidth, 1254);
    assert.equal(images.filter(image => image === "/missing.png").length, 2);
    await shot("imagem-recuperada");
  });

  await run("admin-wallpaper-create-product", "admin-wallpaper", 390, async (page, shot, mock) => {
    await page.getByRole("button", { name: "Novo Card", exact: true }).click();
    const form = page.getByTestId("storefront-product-create-form");
    const editor = form.getByTestId("storefront-wallpaper-editor");
    assert.match(await editor.textContent(), /1080 × 1920 px/);
    assert.match(await editor.textContent(), /9:16/);
    assert.equal(await editor.getByRole("slider", { name: "Transparência da foto" }).inputValue(), "80");
    assert.equal(await editor.getByTestId("storefront-card-wallpaper").count(), 0);
    await form.getByPlaceholder("Ex: CONTA UBER", { exact: true }).fill("NOVO CARD COM FOTO");
    await editor.getByLabel("Enviar foto de fundo do card", { exact: true }).setInputFiles(fixtureFile);
    await editor.getByTestId("storefront-card-wallpaper").waitFor();
    assert.equal((await wallpaperState(editor, optionImage)).url, optionImage);
    await setTransparency(editor, 65);
    await geometry(page);
    await shot("editor", editor);
    assert.equal(mock.mutations.length, 0, "Uploading a draft must not create or update a product");
    await saveAndRefresh(page, form.getByRole("button", { name: "Criar Card", exact: true }), "products.create");
    assert.equal(mock.mutations.length, 1);
    assert.equal(mock.mutations[0].input.cardBackgroundImageUrl, optionImage);
    assert.equal(mock.mutations[0].input.cardBackgroundOpacity, 35);
    assert.equal(mock.mutations[0].input.name, "NOVO CARD COM FOTO");
    assert.equal(Object.hasOwn(mock.mutations[0].input, "iconUrl"), false);
    const reopened = await openProductEdit(page, "NOVO CARD COM FOTO");
    assert.equal(await reopened.getByRole("slider", { name: "Transparência da foto" }).inputValue(), "65");
    assert.equal((await wallpaperState(reopened.getByTestId("storefront-wallpaper-editor"), optionImage)).url, optionImage);
  }, true);

  await run("admin-wallpaper-edit-product", "admin-wallpaper", 390, async (page, shot, mock) => {
    let form = await openProductEdit(page);
    let editor = form.getByTestId("storefront-wallpaper-editor");
    assert.equal((await wallpaperState(editor, productImage)).url, productImage);
    await setTransparency(editor, 100);
    await saveAndRefresh(page, form.getByRole("button", { name: "Salvar Card", exact: true }), "products.update");
    assert.equal(mock.products[0].cardBackgroundOpacity, 0);
    form = await openProductEdit(page);
    editor = form.getByTestId("storefront-wallpaper-editor");
    assert.equal(await editor.getByRole("slider", { name: "Transparência da foto" }).inputValue(), "100");
    await editor.getByLabel("Enviar foto de fundo do card", { exact: true }).setInputFiles(fixtureFile);
    await page.waitForFunction(url => document.querySelector('[data-testid="storefront-product-edit-form"] [data-testid="storefront-card-wallpaper"]')?.getAttribute("src") === url, optionImage);
    await setTransparency(editor, 25);
    await shot("editor", editor);
    await saveAndRefresh(page, form.getByRole("button", { name: "Salvar Card", exact: true }), "products.update");
    assert.equal(mock.products[0].cardBackgroundImageUrl, optionImage);
    assert.equal(mock.products[0].cardBackgroundOpacity, 75);
    assert.equal(mock.products[0].iconUrl, productImage);
    assert.equal(mock.products[0].resellerDiscount, 7);
    assert.equal(mock.products[0].options[0].price, "200,00");
    form = await openProductEdit(page);
    editor = form.getByTestId("storefront-wallpaper-editor");
    await editor.getByRole("button", { name: "Remover foto", exact: true }).click();
    await saveAndRefresh(page, form.getByRole("button", { name: "Salvar Card", exact: true }), "products.update");
    assert.equal(mock.products[0].cardBackgroundImageUrl, null);
    assert.equal(mock.products[0].cardBackgroundOpacity, null);
    assert.equal(mock.products[0].iconUrl, productImage);
  }, true);

  await run("admin-wallpaper-create-option", "admin-wallpaper", 390, async (page, shot, mock) => {
    await openProductOptions(page);
    const form = page.getByTestId("storefront-option-create-form");
    const editor = form.getByTestId("storefront-wallpaper-editor");
    assert.equal((await wallpaperState(editor, productImage)).source, "product");
    await form.getByPlaceholder("Ex: Nome Aleatório", { exact: true }).fill("OPÇÃO NOVA SEM FOTO");
    await form.getByPlaceholder("Ex: 300,00", { exact: true }).fill("299,00");
    await editor.getByRole("button", { name: "Sem imagem nesta opção", exact: true }).click();
    await shot("editor", editor);
    await saveAndRefresh(page, form.getByRole("button", { name: "Criar Opção", exact: true }), "productOptions.create");
    assert.equal(mock.mutations[0].input.cardBackgroundImageUrl, "");
    assert.equal(mock.mutations[0].input.cardBackgroundOpacity, null);
    assert.equal(mock.mutations[0].input.price, "299,00");
    const reopened = await openOptionEdit(page, "OPÇÃO NOVA SEM FOTO");
    assert.equal(await reopened.getByTestId("storefront-card-wallpaper").count(), 0);
    assert.match(await reopened.getByTestId("storefront-wallpaper-source").textContent(), /Sem imagem de fundo/);
  }, true);

  await run("admin-wallpaper-edit-option", "admin-wallpaper", 390, async (page, shot, mock) => {
    await openProductOptions(page);
    const form = await openOptionEdit(page);
    const editor = form.getByTestId("storefront-wallpaper-editor");
    assert.equal((await wallpaperState(editor, productImage)).url, productImage);
    await editor.getByLabel("Enviar foto de fundo do card", { exact: true }).setInputFiles(fixtureFile);
    await page.waitForFunction(url => document.querySelector('[data-testid="storefront-option-edit-form"] [data-testid="storefront-card-wallpaper"]')?.getAttribute("src") === url, optionImage);
    await setTransparency(editor, 70);
    await shot("editor", editor);
    await saveAndRefresh(page, form.getByRole("button", { name: "SALVAR ALTERAÇÕES", exact: true }), "productOptions.update");
    assert.equal(mock.products[0].options[0].cardBackgroundImageUrl, optionImage);
    assert.equal(mock.products[0].options[0].cardBackgroundOpacity, 30);
    assert.equal(mock.products[0].cardBackgroundImageUrl, productImage);
    assert.equal(mock.products[0].options[0].price, "200,00");
    await editor.getByRole("button", { name: "Restaurar herança do produto", exact: true }).click();
    await saveAndRefresh(page, form.getByRole("button", { name: "SALVAR ALTERAÇÕES", exact: true }), "productOptions.update");
    assert.equal(mock.products[0].options[0].cardBackgroundImageUrl, null);
    assert.equal(mock.products[0].options[0].cardBackgroundOpacity, null);
    assert.equal((await wallpaperState(editor, productImage)).source, "product");
  }, true);

  await run("admin-wallpaper-upload-failure-and-cancel", "admin-wallpaper", 390, async (page, _shot, mock) => {
    let form = await openProductEdit(page);
    let editor = form.getByTestId("storefront-wallpaper-editor");
    mock.uploadMode = "error";
    await editor.getByLabel("Enviar foto de fundo do card", { exact: true }).setInputFiles(fixtureFile);
    await editor.getByRole("alert").waitFor();
    assert.match(await editor.getByRole("alert").textContent(), /Falha de upload simulada/);
    assert.equal((await wallpaperState(editor, productImage)).url, productImage);
    assert.equal(mock.mutations.length, 0);
    mock.uploadMode = "hold";
    await editor.getByLabel("Enviar foto de fundo do card", { exact: true }).setInputFiles(fixtureFile);
    await mock.waitForUpload(2);
    assert.equal(await form.getByRole("button", { name: "Salvar Card", exact: true }).isDisabled(), true);
    await form.getByRole("button", { name: "Cancelar", exact: true }).click();
    form = await openProductEdit(page);
    editor = form.getByTestId("storefront-wallpaper-editor");
    await mock.releaseUploads();
    await frame(page);
    assert.equal((await wallpaperState(editor, productImage)).url, productImage, "A late upload response must not change the reopened draft");
    assert.equal(await form.getByRole("button", { name: "Salvar Card", exact: true }).isEnabled(), true);
    assert.equal(mock.mutations.length, 0);
    assert.equal(mock.products[0].cardBackgroundImageUrl, productImage);
  }, true);
}
