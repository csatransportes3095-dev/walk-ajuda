import assert from "node:assert/strict";
import test from "node:test";
import { buildAdminPanelUrl } from "./panel-link.js";

test("builds the credential-free fragment consumed by the admin page", () => {
  const url = new URL(buildAdminPanelUrl(
    "https://operator:secret@example.com/other?token=hidden",
    12,
    { plate: "ABC1D23", model: "Toyota Corolla XEi", year: 2022 },
  ));
  const payload = new URLSearchParams(url.hash.slice(1));

  assert.equal(url.origin, "https://example.com");
  assert.equal(url.pathname, "/admin/placa");
  assert.equal(url.search, "");
  assert.equal(url.username, "");
  assert.equal(url.password, "");
  assert.deepEqual(Object.fromEntries(payload), {
    source: "chrome-extension",
    lotId: "12",
    plate: "ABC1D23",
    model: "Toyota Corolla XEi",
    year: "2022",
  });
});

test("requires a secure panel URL and a valid lot ID", () => {
  const candidate = { plate: "ABC1D23", model: "Toyota Corolla", year: 2022 };

  assert.throws(() => buildAdminPanelUrl("http://example.com", 12, candidate), /HTTPS/);
  assert.throws(() => buildAdminPanelUrl("https://example.com", 0, candidate), /identificador válido/);
  assert.equal(new URL(buildAdminPanelUrl("http://localhost:5173", 12, candidate)).hostname, "localhost");
});
