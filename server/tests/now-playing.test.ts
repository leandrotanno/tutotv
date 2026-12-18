import { afterEach, describe, expect, it } from "vitest";
import { at, makeCtx, type Ctx } from "./helpers.js";

let ctx: Ctx;
afterEach(async () => {
  await ctx?.app.close().catch(() => {});
});

/** Meio-dia local alinhado ao ciclo de 350 s (100+200+50), para offsets determinísticos. */
const aligned = () => at(12) - (at(12) % 350_000);

async function seed3() {
  ctx.seed("day", "vid0", { duration_seconds: 100 });
  ctx.seed("day", "vid1", { duration_seconds: 200 });
  ctx.seed("day", "vid2", { duration_seconds: 50 });
}

describe("GET /api/now-playing (retrocompatível)", () => {
  it("grade vazia: 200 com nowPlaying null e no-store", async () => {
    ctx = await makeCtx();
    const res = await ctx.json("GET", "/api/now-playing");
    expect(res.status).toBe(200);
    expect(res.headers["cache-control"]).toBe("no-store");
    expect(res.body).toEqual({ serverTimeMs: ctx.clock.now, totalDurationSeconds: 0, items: [], nowPlaying: null });
  });

  it("grade populada: payload do contrato e nowPlaying determinístico", async () => {
    ctx = await makeCtx();
    await seed3();
    ctx.clock.now = aligned() + 150_500;
    const { body } = await ctx.json("GET", "/api/now-playing");
    expect(Object.keys(body).sort()).toEqual(["items", "nowPlaying", "serverTimeMs", "totalDurationSeconds"]);
    expect(body.totalDurationSeconds).toBe(350);
    expect(body.items.map((i: any) => i.youtubeId)).toEqual(["vid0", "vid1", "vid2"]);
    expect(body.nowPlaying).toEqual({ item: body.items[1], index: 1, offsetSeconds: 50, remainingSeconds: 150 });
  });

  it("avançar o relógio troca de vídeo e dá a volta no loop", async () => {
    ctx = await makeCtx();
    await seed3();
    const base = aligned();
    const now = async (s: number) => {
      ctx.clock.now = base + s * 1000;
      return (await ctx.json("GET", "/api/now-playing")).body.nowPlaying;
    };
    expect(await now(99)).toMatchObject({ index: 0, offsetSeconds: 99, remainingSeconds: 1 });
    expect(await now(100)).toMatchObject({ index: 1, offsetSeconds: 0, remainingSeconds: 200 });
    expect((await now(300)).item.youtubeId).toBe("vid2");
    expect(await now(350)).toMatchObject({ index: 0, offsetSeconds: 0, remainingSeconds: 100 });
  });

  it("usa a grade efetiva atual: à noite toca a grade night; dormindo, nada", async () => {
    ctx = await makeCtx();
    ctx.seed("day", "dia00000001");
    ctx.seed("night", "noite000001");
    ctx.clock.now = at(19);
    expect((await ctx.json("GET", "/api/now-playing")).body.nowPlaying.item.youtubeId).toBe("noite000001");
    ctx.clock.now = at(21);
    expect((await ctx.json("GET", "/api/now-playing")).body).toMatchObject({ items: [], nowPlaying: null });
  });

  it("ignora desativados e bloqueados e respeita position", async () => {
    ctx = await makeCtx();
    const a = ctx.seed("day", "a0000000001");
    ctx.seed("day", "b0000000001", { enabled: 0 });
    ctx.seed("day", "c0000000001", { embeddable: 0 });
    ctx.seed("day", "d0000000001");
    ctx.db.prepare("UPDATE schedule_items SET position = 5 WHERE id = ?").run(a);
    const { body } = await ctx.json("GET", "/api/now-playing");
    expect(body.items.map((i: any) => i.youtubeId)).toEqual(["d0000000001", "a0000000001"]);
    expect(body.totalDurationSeconds).toBe(200);
  });

  it("banco fechado: 500 JSON sem vazar detalhes", async () => {
    ctx = await makeCtx();
    ctx.db.close();
    const res = await ctx.json("GET", "/api/now-playing");
    expect(res.status).toBe(500);
    expect(res.body).toEqual({ error: "Internal Server Error" });
    expect(JSON.stringify(res.body)).not.toMatch(/sqlite|SELECT|at .*\.ts/i);
  });
});

describe("GET /api/state", () => {
  it("retorna state, videos e nowPlaying com no-store e sem segredos", async () => {
    ctx = await makeCtx();
    ctx.seed("day", "dia00000001");
    const res = await ctx.json("GET", "/api/state");
    expect(res.status).toBe(200);
    expect(res.headers["cache-control"]).toBe("no-store");
    expect(res.body.state).toEqual({
      dayStart: "07:00",
      nightStart: "18:30",
      sleepStart: "20:30",
      childName: "Augusto",
      mode: "auto",
      effectiveMode: "day",
      scheduledMode: "day",
      modeUntil: null,
      clockOffsetSec: 0,
      muted: false,
      sleepAfterCurrent: false,
      simulatedOffsetMs: null,
      liveFallback: false,
      liveQuarantineUntil: {},
      version: 1,
      timezone: "America/Sao_Paulo",
      showClock: true,
      allowTouchExpand: false,
      videoExpanded: false,
    });
    expect(res.body.videos[0]).toMatchObject({
      youtubeId: "dia00000001",
      grid: "day",
      isLive: false,
      embeddable: true,
      enabled: true,
      channelTitle: "Canal",
    });
    expect(res.body.nowPlaying.item.youtubeId).toBe("dia00000001");
    expect(JSON.stringify(res.body)).not.toMatch(/pin|secret|hash/i);
  });

  it("retorna todas as grades, inclusive desativados", async () => {
    ctx = await makeCtx();
    ctx.seed("day", "dia00000001", { enabled: 0 });
    ctx.seed("night", "noite000001");
    ctx.seed("live", "live0000001");
    const { body } = await ctx.json("GET", "/api/state");
    expect(body.videos.map((v: any) => v.grid)).toEqual(["day", "night", "live"]);
  });
});
