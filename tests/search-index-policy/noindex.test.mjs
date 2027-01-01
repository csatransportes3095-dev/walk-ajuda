import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

const robots = readFileSync("client/public/robots.txt", "utf8");
const html = readFileSync("client/index.html", "utf8");
const server = readFileSync("server/_core/index.ts", "utf8");

test("public pages allow crawlers to discover noindex", () => {
  assert.match(robots, /^User-agent: \*$/m);
  assert.match(robots, /^Allow: \/$/m);
  assert.doesNotMatch(robots, /^Disallow:\s*\/\s*$/m);
});

test("technical and customer-photo endpoints remain excluded from routine crawling", () => {
  for (const prefix of ["/api/", "/manus-storage/", "/uploads/", "/foto/", "/foto-img/", "/link/foto-cliente"]) {
    assert.ok(robots.split(/\r?\n/).includes("Disallow: " + prefix), prefix);
  }
});

test("existing HTML noindex directives are preserved", () => {
  assert.match(html, /<meta name="robots" content="noindex, nofollow, noarchive, nosnippet"\s*\/>/);
  assert.match(html, /<meta name="googlebot" content="noindex, nofollow"\s*\/>/);
});

test("all origin responses carry noindex before any gateway or business route", () => {
  const middleware = '  app.use((_req, res, next) => {\n    res.setHeader("Permissions-Policy", "clipboard-read=(self), clipboard-write=(self)");\n    res.setHeader("X-Robots-Tag", "noindex, nofollow, nosnippet");\n    next();\n  });';
  assert.ok(server.includes(middleware));
  const header = server.indexOf(middleware);
  const gateway = server.indexOf("  app.use(createSiteAccessGateway());");
  assert.ok(header >= 0 && gateway > header);
  assert.equal(server.indexOf("X-Robots-Tag"), server.lastIndexOf("X-Robots-Tag"));
});
