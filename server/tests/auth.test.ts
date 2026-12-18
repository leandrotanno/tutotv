import Database from "better-sqlite3";
import { afterEach, describe, expect, it } from "vitest";
import { buildApp } from "../src/app.js";
import {
  bearerToken,
  hashPin,
  RateLimiter,
  signToken,
  TOKEN_TTL_MS,
  verifyPinHash,
  verifyPlainPin,
  verifyToken,
} from "../src/auth.js";
import { makeCtx, PIN, SECRET, type Ctx } from "./helpers.js";

let ctx: Ctx;
afterEach(async () => {
  await ctx?.app.close().catch(() => {});
});

describe("auth (unidade)", () => {
  it("scrypt: hash com salt, verifica PIN correto e rejeita errado", () => {
    const h = hashPin("1234");
    expect(h).toMatch(/^scrypt\$[0-9a-f]+\$[0-9a-f]+$/);
    expect(h).not.toContain("1234");
    expect(hashPin("1234")).not.toBe(h);
    expect(verifyPinHash("1234", h)).toBe(true);
    expect(verifyPinHash("1235", h)).toBe(false);
    expect(verifyPinHash("1234", "lixo")).toBe(false);
  });

  it("verifyPlainPin compara em tempo constante", () => {
    expect(verifyPlainPin("1234", "1234")).toBe(true);
    expect(verifyPlainPin("1234", "12345")).toBe(false);
  });

  it("token HMAC: válido, adulterado, outro segredo e expirado (30 dias)", () => {
    const t = signToken(SECRET, 1000);
    expect(verifyToken(SECRET, t, 1000 + TOKEN_TTL_MS - 1)).toBe(true);
    expect(verifyToken(SECRET, t, 1000 + TOKEN_TTL_MS)).toBe(false);
    expect(verifyToken("outro", t, 1000)).toBe(false);
    const [p, s] = t.split(".");
    const forged = Buffer.from(JSON.stringify({ exp: 9e15 })).toString("base64url");
    expect(verifyToken(SECRET, `${forged}.${s}`, 1000)).toBe(false);
    expect(verifyToken(SECRET, `${p}.`, 1000)).toBe(false);
    expect(verifyToken(SECRET, "abc", 1000)).toBe(false);
    expect(verifyToken(undefined, t, 1000)).toBe(false);
    expect(verifyToken(SECRET, undefined, 1000)).toBe(false);
    expect(TOKEN_TTL_MS).toBe(30 * 24 * 3600 * 1000);
  });

  it("RateLimiter bloqueia na 6ª e libera após a janela", () => {
    const rl = new RateLimiter();
    for (let i = 0; i < 5; i++) {
      expect(rl.isBlocked("ip", i)).toBe(false);
      rl.recordFailure("ip", i);
    }
    expect(rl.isBlocked("ip", 10)).toBe(true);
    expect(rl.isBlocked("outro", 10)).toBe(false);
    expect(rl.isBlocked("ip", 15 * 60 * 1000 + 5)).toBe(false);
  });

  it("bearerToken extrai o token", () => {
    expect(bearerToken("Bearer abc")).toBe("abc");
    expect(bearerToken("Basic abc")).toBeUndefined();
    expect(bearerToken(undefined)).toBeUndefined();
  });
});

describe("POST /api/auth", () => {
  it("PIN do ambiente correto -> 200 { token } utilizável nas rotas admin", async () => {
    ctx = await makeCtx();
    const res = await ctx.json("POST", "/api/auth", { pin: PIN });
    expect(res.status).toBe(200);
    expect(Object.keys(res.body)).toEqual(["token"]);
    expect(verifyToken(SECRET, res.body.token, ctx.clock.now)).toBe(true);
    const ok = await ctx.json("POST", "/api/control", { muted: true }, { authorization: `Bearer ${res.body.token}` });
    expect(ok.status).toBe(200);
  });

  it("PIN errado -> 401; formato inválido -> 400", async () => {
    ctx = await makeCtx();
    expect((await ctx.json("POST", "/api/auth", { pin: "0000" })).status).toBe(401);
    for (const body of [{ pin: "12" }, { pin: "12345" }, { pin: "abcd" }, { pin: 1234 }, {}, undefined]) {
      const r = await ctx.json("POST", "/api/auth", body);
      expect(r.status).toBe(400);
      expect(r.body.error).toEqual(expect.any(String));
    }
  });

  it("6ª tentativa errada em 15 min -> 429 (mesmo com o PIN certo); depois da janela libera", async () => {
    ctx = await makeCtx();
    for (let i = 0; i < 5; i++) expect((await ctx.json("POST", "/api/auth", { pin: "0000" })).status).toBe(401);
    const blocked = await ctx.json("POST", "/api/auth", { pin: PIN });
    expect(blocked.status).toBe(429);
    expect(blocked.body.error).toEqual(expect.any(String));
    ctx.clock.now += 15 * 60 * 1000 + 1;
    expect((await ctx.json("POST", "/api/auth", { pin: PIN })).status).toBe(200);
  });

  it("rate limit é por IP: usa CF-Connecting-IP quando presente", async () => {
    ctx = await makeCtx();
    for (let i = 0; i < 5; i++) {
      await ctx.json("POST", "/api/auth", { pin: "0000" }, { "cf-connecting-ip": "203.0.113.7" });
    }
    expect((await ctx.json("POST", "/api/auth", { pin: PIN }, { "cf-connecting-ip": "203.0.113.7" })).status).toBe(429);
    expect((await ctx.json("POST", "/api/auth", { pin: PIN }, { "cf-connecting-ip": "203.0.113.8" })).status).toBe(200);
    expect((await ctx.json("POST", "/api/auth", { pin: PIN })).status).toBe(200);
  });

  it("ADMIN_PIN ausente (sem pin_hash) -> 503 claro; SESSION_SECRET ausente -> 503; sem vazar segredos", async () => {
    ctx = await makeCtx({ noAuthConfig: true });
    const r1 = await ctx.json("POST", "/api/auth", { pin: PIN });
    expect(r1.status).toBe(503);
    expect(r1.body.error).toMatch(/ADMIN_PIN|SESSION_SECRET/);
    await ctx.app.close();

    // só PIN, sem SESSION_SECRET
    const app = buildApp({ db: new Database(":memory:"), adminPin: "1234", sessionSecret: undefined, basePath: "" });
    const prev = process.env.SESSION_SECRET;
    delete process.env.SESSION_SECRET;
    const r2 = await app.inject({ method: "POST", url: "/api/auth", payload: { pin: "1234" } });
    expect(r2.statusCode).toBe(503);
    expect(r2.body).not.toContain("1234");
    if (prev !== undefined) process.env.SESSION_SECRET = prev;
    await app.close();
  });
});

describe("rotas admin exigem token", () => {
  const routes: Array<["POST" | "PUT" | "PATCH" | "DELETE", string, unknown]> = [
    ["POST", "/api/control", { muted: true }],
    ["POST", "/api/control/skip", undefined],
    ["POST", "/api/import", { text: "x", grid: "day" }],
    ["PATCH", "/api/videos/1", { enabled: true }],
    ["PUT", "/api/videos/reorder", { grid: "day", ids: [] }],
    ["DELETE", "/api/videos/1", undefined],
    ["PUT", "/api/settings", { childName: "A" }],
    ["PUT", "/api/pin", { current: "1234", next: "4321" }],
  ];

  it.each(routes)("%s %s sem token, inválido ou expirado -> 401", async (method, url, payload) => {
    ctx = await makeCtx();
    expect((await ctx.json(method, url, payload)).status).toBe(401);
    expect((await ctx.json(method, url, payload, { authorization: "Bearer lixo" })).status).toBe(401);
    expect((await ctx.json(method, url, payload, { authorization: `Bearer ${signToken("outro-segredo", ctx.clock.now)}` })).status).toBe(401);
    const old = signToken(SECRET, ctx.clock.now);
    ctx.clock.now += TOKEN_TTL_MS + 1;
    const r = await ctx.json(method, url, payload, { authorization: `Bearer ${old}` });
    expect(r.status).toBe(401);
    expect(r.body).toEqual({ error: expect.any(String) });
  });
});

describe("PUT /api/pin", () => {
  it("troca o PIN: grava hash scrypt, invalida o antigo e o novo funciona", async () => {
    ctx = await makeCtx();
    const res = await ctx.admin("PUT", "/api/pin", { current: PIN, next: "4321" });
    expect(res).toMatchObject({ status: 200, body: { ok: true } });
    const stored = (ctx.db.prepare("SELECT pin_hash FROM settings").get() as { pin_hash: string }).pin_hash;
    expect(stored).toMatch(/^scrypt\$/);
    expect(stored).not.toContain("4321");
    expect((await ctx.json("POST", "/api/auth", { pin: PIN })).status).toBe(401);
    expect((await ctx.json("POST", "/api/auth", { pin: "4321" })).status).toBe(200);
    // novas trocas passam a exigir o PIN gravado
    expect((await ctx.admin("PUT", "/api/pin", { current: PIN, next: "9999" })).status).toBe(401);
    expect((await ctx.admin("PUT", "/api/pin", { current: "4321", next: "9999" })).status).toBe(200);
  });

  it("current errado -> 401; formato inválido -> 400; nada muda", async () => {
    ctx = await makeCtx();
    expect((await ctx.admin("PUT", "/api/pin", { current: "0000", next: "4321" })).status).toBe(401);
    expect((await ctx.admin("PUT", "/api/pin", { current: PIN, next: "43" })).status).toBe(400);
    expect((await ctx.admin("PUT", "/api/pin", { current: "abc", next: "4321" })).status).toBe(400);
    expect((await ctx.admin("PUT", "/api/pin", {})).status).toBe(400);
    expect((ctx.db.prepare("SELECT pin_hash FROM settings").get() as any).pin_hash).toBeNull();
  });

  it("rate limit 5/15 min -> 429", async () => {
    ctx = await makeCtx();
    for (let i = 0; i < 5; i++) {
      expect((await ctx.admin("PUT", "/api/pin", { current: "0000", next: "4321" })).status).toBe(401);
    }
    expect((await ctx.admin("PUT", "/api/pin", { current: PIN, next: "4321" })).status).toBe(429);
  });
});
