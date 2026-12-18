import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import Database from "better-sqlite3";
import { afterEach, describe, expect, it } from "vitest";
import { buildApp } from "../src/app.js";

const apps: Array<{ close: () => Promise<unknown> }> = [];
afterEach(async () => {
  while (apps.length) await apps.pop()!.close();
});

function make(opts: { staticDir?: string; db?: Database.Database } = {}) {
  const db = opts.db ?? new Database(":memory:");
  const app = buildApp({ db, staticDir: opts.staticDir, basePath: "" });
  apps.push(app);
  return { app, db };
}

function staticFixture() {
  const dir = mkdtempSync(join(tmpdir(), "tutotv-static-"));
  writeFileSync(join(dir, "index.html"), "<!doctype html><title>TutoTV</title>");
  writeFileSync(join(dir, "manifest.webmanifest"), '{"name":"TutoTV"}');
  return dir;
}

describe("GET /health", () => {
  it("retorna 200 com SQLite saudável", async () => {
    const { app } = make();
    const res = await app.inject("/health");
    expect(res.statusCode).toBe(200);
    expect(res.headers["content-type"]).toContain("application/json");
    expect(res.json()).toEqual({ status: "ok", database: "ok" });
  });

  it("retorna 503 sem vazar detalhes quando o banco está fechado", async () => {
    const { app, db } = make();
    db.close();
    const res = await app.inject("/health");
    expect(res.statusCode).toBe(503);
    expect(res.json()).toEqual({ status: "error", database: "error" });
    expect(res.body).not.toMatch(/stack|sqlite|not open|at /i);
  });
});

describe("rotas /api/*", () => {
  it("retorna 404 JSON para rota inexistente", async () => {
    const { app } = make();
    const res = await app.inject("/api/inexistente");
    expect(res.statusCode).toBe(404);
    expect(res.json()).toEqual({ error: "Not Found" });
  });

  it("mantém 404 JSON em /api/* mesmo com estáticos", async () => {
    const { app } = make({ staticDir: staticFixture() });
    const res = await app.inject("/api/inexistente");
    expect(res.statusCode).toBe(404);
    expect(res.json()).toEqual({ error: "Not Found" });
  });
});

describe("estáticos e fallback SPA", () => {
  it("serve /, manifest e faz fallback SPA, mantendo /health", async () => {
    const { app } = make({ staticDir: staticFixture() });
    const root = await app.inject("/");
    expect(root.statusCode).toBe(200);
    expect(root.headers["content-type"]).toContain("text/html");
    expect(root.body).toContain("TutoTV");

    const manifest = await app.inject("/manifest.webmanifest");
    expect(manifest.statusCode).toBe(200);
    expect(manifest.body).toContain("TutoTV");

    const spa = await app.inject("/canal/1");
    expect(spa.statusCode).toBe(200);
    expect(spa.headers["content-type"]).toContain("text/html");
    expect(spa.body).toBe(root.body);

    const health = await app.inject("/health");
    expect(health.statusCode).toBe(200);
    expect(health.json()).toEqual({ status: "ok", database: "ok" });
  });

  it("arquivo com extensão inexistente retorna 404", async () => {
    const { app } = make({ staticDir: staticFixture() });
    const res = await app.inject("/assets/nao-existe.js");
    expect(res.statusCode).toBe(404);
  });

  it("sobe normalmente quando STATIC_DIR não existe", async () => {
    const { app } = make({ staticDir: join(tmpdir(), "tutotv-nao-existe-xyz") });
    const res = await app.inject("/health");
    expect(res.statusCode).toBe(200);
    const other = await app.inject("/canal/1");
    expect(other.statusCode).toBe(404);
  });
});
