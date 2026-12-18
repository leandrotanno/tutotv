import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { normalizeBasePath } from "../src/app.js";
import { makeCtx, PIN, type Ctx } from "./helpers.js";

let ctx: Ctx;
const sockets: WebSocket[] = [];
afterEach(async () => {
  for (const s of sockets.splice(0)) s.close();
  await ctx?.app.close().catch(() => {});
});

function staticFixture() {
  const dir = mkdtempSync(join(tmpdir(), "tutotv-bp-"));
  writeFileSync(join(dir, "index.html"), "<!doctype html><title>TutoTV</title>");
  writeFileSync(join(dir, "manifest.webmanifest"), '{"name":"TutoTV"}');
  return dir;
}

function wsMessages(url: string, count: number): Promise<any[]> {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(url);
    sockets.push(ws);
    const msgs: any[] = [];
    const t = setTimeout(() => reject(new Error(`timeout: ${JSON.stringify(msgs)}`)), 2000);
    ws.addEventListener("message", (e) => {
      msgs.push(JSON.parse(String(e.data)));
      if (msgs.length >= count) (clearTimeout(t), resolve(msgs));
    });
    ws.addEventListener("error", () => reject(new Error("falha ao conectar")));
  });
}

describe("normalizeBasePath", () => {
  it("normaliza sem barra final; vazio e '/' = raiz; undefined = /tutotv", () => {
    expect(normalizeBasePath(undefined)).toBe("/tutotv");
    expect(normalizeBasePath("/tutotv")).toBe("/tutotv");
    expect(normalizeBasePath("/tutotv/")).toBe("/tutotv");
    expect(normalizeBasePath("tutotv")).toBe("/tutotv");
    expect(normalizeBasePath("")).toBe("");
    expect(normalizeBasePath("/")).toBe("");
  });
});

describe('BASE_PATH="/tutotv"', () => {
  it("health e healthz ficam na raiz", async () => {
    ctx = await makeCtx({ basePath: "/tutotv" });
    for (const url of ["/health", "/healthz"]) {
      const res = await ctx.json("GET", url);
      expect(res.status).toBe(200);
      expect(res.body).toEqual({ status: "ok", database: "ok" });
    }
    expect((await ctx.json("GET", "/tutotv/healthz")).status).toBe(404);
  });

  it("GET / e GET /tutotv redirecionam 302 para /tutotv/", async () => {
    ctx = await makeCtx({ basePath: "/tutotv" });
    for (const url of ["/", "/tutotv"]) {
      const res = await ctx.json("GET", url);
      expect(res.status).toBe(302);
      expect(res.headers.location).toBe("/tutotv/");
    }
  });

  it("REST público, auth e rotas admin funcionam sob o prefixo; sem prefixo dá 404", async () => {
    ctx = await makeCtx({ basePath: "/tutotv" });
    expect(ctx.token).toBeTruthy();
    const st = await ctx.json("GET", "/tutotv/api/state");
    expect(st.status).toBe(200);
    expect(st.headers["cache-control"]).toBe("no-store");
    expect(st.body.state.showClock).toBe(true);
    expect((await ctx.json("GET", "/tutotv/api/now-playing")).status).toBe(200);
    expect((await ctx.json("GET", "/api/state")).status).toBe(404);
    expect((await ctx.json("POST", "/tutotv/api/auth", { pin: "0000" })).status).toBe(401);
    expect((await ctx.json("POST", "/tutotv/api/auth", { pin: PIN })).status).toBe(200);
    expect((await ctx.json("POST", "/tutotv/api/control", { muted: true })).status).toBe(401);
    const ok = await ctx.admin("POST", "/tutotv/api/control", { muted: true });
    expect(ok.status).toBe(200);
    expect(ok.body.state.muted).toBe(true);
    expect((await ctx.admin("PUT", "/tutotv/api/settings", { childName: "Bia" })).body.state.childName).toBe("Bia");
  });

  it("/tutotv/api/inexistente e /api/inexistente retornam 404 JSON", async () => {
    ctx = await makeCtx({ basePath: "/tutotv", staticDir: staticFixture() });
    for (const url of ["/tutotv/api/inexistente", "/api/inexistente", "/tutotv/ws/x"]) {
      const res = await ctx.json("GET", url);
      expect(res.status).toBe(404);
      expect(res.body).toEqual({ error: "Not Found" });
    }
  });

  it("estáticos sob /tutotv/ e fallback SPA", async () => {
    ctx = await makeCtx({ basePath: "/tutotv", staticDir: staticFixture() });
    const idx = await ctx.json("GET", "/tutotv/");
    expect(idx.status).toBe(200);
    expect(idx.body).toContain("<title>TutoTV</title>");
    expect((await ctx.json("GET", "/tutotv/manifest.webmanifest")).body).toEqual({ name: "TutoTV" });
    const admin = await ctx.json("GET", "/tutotv/admin");
    expect(admin.status).toBe(200);
    expect(admin.body).toContain("<title>TutoTV</title>");
    expect((await ctx.json("GET", "/tutotv/grade")).status).toBe(200);
    // arquivo com extensão inexistente -> 404; fora do prefixo -> 404
    expect((await ctx.json("GET", "/tutotv/bg-room-day.gif")).status).toBe(404);
    expect((await ctx.json("GET", "/admin")).status).toBe(404);
  });

  it("WebSocket em /tutotv/ws (player e admin) e 4401 para token inválido", async () => {
    ctx = await makeCtx({ basePath: "/tutotv" });
    await ctx.app.listen({ port: 0, host: "127.0.0.1" });
    const port = (ctx.app.server.address() as { port: number }).port;
    const [m] = await wsMessages(`ws://127.0.0.1:${port}/tutotv/ws?role=player`, 1);
    expect(m.type).toBe("state");
    expect(m.state.videoExpanded).toBe(false);
    const [a] = await wsMessages(`ws://127.0.0.1:${port}/tutotv/ws?role=admin&token=${ctx.token}`, 1);
    expect(a.type).toBe("state");
    const code = await new Promise<number>((resolve) => {
      const ws = new WebSocket(`ws://127.0.0.1:${port}/tutotv/ws?role=admin&token=ruim`);
      sockets.push(ws);
      ws.addEventListener("close", (e) => resolve(e.code));
    });
    expect(code).toBe(4401);
  });
});

describe('BASE_PATH="" (raiz)', () => {
  it("serve REST, health, estáticos e fallback SPA na raiz, sem redirect", async () => {
    ctx = await makeCtx({ basePath: "", staticDir: staticFixture() });
    expect((await ctx.json("GET", "/healthz")).status).toBe(200);
    expect((await ctx.json("GET", "/api/state")).status).toBe(200);
    const root = await ctx.json("GET", "/");
    expect(root.status).toBe(200);
    expect(root.body).toContain("<title>TutoTV</title>");
    expect((await ctx.json("GET", "/admin")).body).toContain("<title>TutoTV</title>");
    expect((await ctx.json("GET", "/api/inexistente")).body).toEqual({ error: "Not Found" });
  });

  it("WebSocket em /ws", async () => {
    ctx = await makeCtx({ basePath: "" });
    await ctx.app.listen({ port: 0, host: "127.0.0.1" });
    const port = (ctx.app.server.address() as { port: number }).port;
    const [m] = await wsMessages(`ws://127.0.0.1:${port}/ws?role=player`, 1);
    expect(m.type).toBe("state");
  });
});

describe("videoExpanded, showClock e allowTouchExpand", () => {
  it("POST /control { videoExpanded } persiste, incrementa version e faz broadcast WS", async () => {
    ctx = await makeCtx({ basePath: "/tutotv" });
    await ctx.app.listen({ port: 0, host: "127.0.0.1" });
    const port = (ctx.app.server.address() as { port: number }).port;
    const live = wsMessages(`ws://127.0.0.1:${port}/tutotv/ws?role=player`, 2);
    await new Promise((r) => setTimeout(r, 100));
    const v0 = (await ctx.json("GET", "/tutotv/api/state")).body.state.version;
    const res = await ctx.admin("POST", "/tutotv/api/control", { videoExpanded: true });
    expect(res.status).toBe(200);
    expect(res.body.state.videoExpanded).toBe(true);
    expect(res.body.state.version).toBe(v0 + 1);
    expect((ctx.db.prepare("SELECT video_expanded v FROM settings").get() as any).v).toBe(1);
    const msgs = await live;
    expect(msgs[1].state.videoExpanded).toBe(true);
    expect(msgs[1].state.version).toBe(v0 + 1);
    const back = await ctx.admin("POST", "/tutotv/api/control", { videoExpanded: false });
    expect(back.body.state.videoExpanded).toBe(false);
    expect(back.body.state.version).toBe(v0 + 2);
  });

  it("PUT /settings { showClock, allowTouchExpand } persiste, incrementa version e faz broadcast WS", async () => {
    ctx = await makeCtx({ basePath: "/tutotv" });
    await ctx.app.listen({ port: 0, host: "127.0.0.1" });
    const port = (ctx.app.server.address() as { port: number }).port;
    const live = wsMessages(`ws://127.0.0.1:${port}/tutotv/ws?role=player`, 2);
    await new Promise((r) => setTimeout(r, 100));
    const v0 = (await ctx.json("GET", "/tutotv/api/state")).body.state.version;
    const res = await ctx.admin("PUT", "/tutotv/api/settings", { showClock: false, allowTouchExpand: true });
    expect(res.status).toBe(200);
    expect(res.body.state).toMatchObject({ showClock: false, allowTouchExpand: true, version: v0 + 1 });
    expect(ctx.db.prepare("SELECT show_clock s, allow_touch_expand a FROM settings").get()).toEqual({ s: 0, a: 1 });
    const msgs = await live;
    expect(msgs[1].state).toMatchObject({ showClock: false, allowTouchExpand: true });
    const only = await ctx.admin("PUT", "/tutotv/api/settings", { showClock: true });
    expect(only.body.state).toMatchObject({ showClock: true, allowTouchExpand: true });
  });

  it("valores não-boolean ou corpo vazio retornam 400 sem alterar o estado", async () => {
    ctx = await makeCtx({ basePath: "" });
    const v0 = (await ctx.json("GET", "/api/state")).body.state.version;
    for (const bad of ["true", 1, 0, null, {}]) {
      expect((await ctx.admin("POST", "/api/control", { videoExpanded: bad })).status).toBe(400);
      expect((await ctx.admin("PUT", "/api/settings", { showClock: bad })).status).toBe(400);
      expect((await ctx.admin("PUT", "/api/settings", { allowTouchExpand: bad })).status).toBe(400);
    }
    expect((await ctx.admin("POST", "/api/control", {})).status).toBe(400);
    const st = (await ctx.json("GET", "/api/state")).body.state;
    expect(st).toMatchObject({ version: v0, showClock: true, allowTouchExpand: false, videoExpanded: false });
  });

  it("exigem autenticação (401)", async () => {
    ctx = await makeCtx({ basePath: "" });
    expect((await ctx.json("POST", "/api/control", { videoExpanded: true })).status).toBe(401);
    expect((await ctx.json("PUT", "/api/settings", { showClock: false })).status).toBe(401);
  });
});
