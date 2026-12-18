import { afterEach, describe, expect, it } from "vitest";
import { at, makeCtx, type Ctx } from "./helpers.js";

let ctx: Ctx;
afterEach(async () => {
  await ctx?.app.close().catch(() => {});
});

const version = async () => (await ctx.json("GET", "/api/state")).body.state.version as number;
const grid = (g: string) =>
  ctx.db.prepare("SELECT id, youtube_id, position FROM schedule_items WHERE grid = ? ORDER BY position").all(g) as Array<{
    id: number;
    youtube_id: string;
    position: number;
  }>;

describe("POST /api/control", () => {
  it("define mode com modeUntil na próxima virada e incrementa version", async () => {
    ctx = await makeCtx({ start: at(12) });
    const res = await ctx.admin("POST", "/api/control", { mode: "night" });
    expect(res.status).toBe(200);
    expect(res.body.serverTimeMs).toBe(ctx.clock.now);
    expect(res.body.state).toMatchObject({
      mode: "night",
      effectiveMode: "night",
      scheduledMode: "day",
      modeUntil: at(18, 30),
      version: 2,
    });
    expect(res.body.videos).toEqual([]);
  });

  it("expira sozinho: na virada volta ao Auto (turno agendado)", async () => {
    ctx = await makeCtx({ start: at(12) });
    await ctx.admin("POST", "/api/control", { mode: "night" });
    ctx.clock.now = at(18, 29, 59);
    expect((await ctx.json("GET", "/api/state")).body.state).toMatchObject({ mode: "night", effectiveMode: "night" });
    ctx.clock.now = at(18, 30);
    expect((await ctx.json("GET", "/api/state")).body.state).toMatchObject({
      mode: "auto",
      modeUntil: null,
      effectiveMode: "night",
      scheduledMode: "night",
    });
    ctx.clock.now = at(20, 30);
    expect((await ctx.json("GET", "/api/state")).body.state.effectiveMode).toBe("sleep");
  });

  it("sleep vale até o próximo dayStart (inclusive virando o dia); live expira na próxima virada", async () => {
    ctx = await makeCtx({ start: at(12) });
    const sleep = await ctx.admin("POST", "/api/control", { mode: "sleep" });
    expect(sleep.body.state).toMatchObject({ effectiveMode: "sleep", modeUntil: at(7, 0, 0, 1) });
    ctx.clock.now = at(23);
    expect((await ctx.json("GET", "/api/state")).body.state.effectiveMode).toBe("sleep");
    ctx.clock.now = at(7, 0, 0, 1);
    expect((await ctx.json("GET", "/api/state")).body.state).toMatchObject({ effectiveMode: "day", mode: "auto" });

    ctx.clock.now = at(19);
    const live = await ctx.admin("POST", "/api/control", { mode: "live" });
    expect(live.body.state).toMatchObject({ mode: "live", effectiveMode: "live", modeUntil: at(20, 30) });
    const auto = await ctx.admin("POST", "/api/control", { mode: "auto" });
    expect(auto.body.state).toMatchObject({ mode: "auto", modeUntil: null });
  });

  it("muted e sleepAfterCurrent são persistidos sem mexer no modo", async () => {
    ctx = await makeCtx();
    const res = await ctx.admin("POST", "/api/control", { muted: true, sleepAfterCurrent: true });
    expect(res.body.state).toMatchObject({ muted: true, sleepAfterCurrent: true, mode: "auto" });
    const off = await ctx.admin("POST", "/api/control", { muted: false });
    expect(off.body.state).toMatchObject({ muted: false, sleepAfterCurrent: true });
  });

  it("400 para payload inválido ou vazio, sem incrementar version", async () => {
    ctx = await makeCtx();
    for (const body of [{}, { mode: "tarde" }, { mode: 1 }, { muted: "sim" }, { sleepAfterCurrent: 1 }, undefined]) {
      const r = await ctx.admin("POST", "/api/control", body);
      expect(r.status).toBe(400);
      expect(r.body.error).toEqual(expect.any(String));
    }
    expect(await version()).toBe(1);
  });

  it("aceita Content-Type JSON com corpo vazio no skip (sem 400 genérico)", async () => {
    ctx = await makeCtx();
    const res = await ctx.app.inject({
      method: "POST",
      url: "/api/control/skip",
      headers: { ...ctx.auth, "content-type": "application/json" },
    });
    expect(res.statusCode).toBe(409);
  });
});

describe("POST /api/control/skip", () => {
  async function seed() {
    ctx = await makeCtx();
    ctx.seed("day", "vid0", { duration_seconds: 100 });
    ctx.seed("day", "vid1", { duration_seconds: 200 });
    ctx.seed("day", "vid2", { duration_seconds: 50 });
    ctx.clock.now = at(12) - (at(12) % 350_000) + 10_000; // 10 s dentro do vid0
  }

  it("soma (remainingSeconds + 1) ao clock_offset_sec, incrementa version e muda o que toca", async () => {
    await seed();
    const res = await ctx.admin("POST", "/api/control/skip");
    expect(res.status).toBe(200);
    expect(res.body.state).toMatchObject({ clockOffsetSec: 91, version: 2 });
    const np = (await ctx.json("GET", "/api/now-playing")).body.nowPlaying;
    expect(np).toMatchObject({ index: 1, offsetSeconds: 1 });
    const again = await ctx.admin("POST", "/api/control/skip");
    expect(again.body.state.clockOffsetSec).toBe(91 + 200 - 1 + 1);
  });

  it("409 em live, sleep e grade vazia (sem mudar nada)", async () => {
    await seed();
    await ctx.admin("POST", "/api/control", { mode: "live" });
    expect((await ctx.admin("POST", "/api/control/skip")).status).toBe(409);
    await ctx.admin("POST", "/api/control", { mode: "sleep" });
    expect((await ctx.admin("POST", "/api/control/skip")).status).toBe(409);
    await ctx.admin("POST", "/api/control", { mode: "night" }); // grade night vazia
    const r = await ctx.admin("POST", "/api/control/skip");
    expect(r.status).toBe(409);
    expect(r.body.error).toEqual(expect.any(String));
    expect((await ctx.json("GET", "/api/state")).body.state.clockOffsetSec).toBe(0);
  });
});

describe("Live: quarentena e fallback no estado público", () => {
  it("modo live toca a live sem seek; sem live disponível cai na grade do horário com liveFallback", async () => {
    ctx = await makeCtx({ start: at(19) });
    ctx.seed("live", "live0000001");
    ctx.seed("day", "dia00000001");
    ctx.seed("night", "noite000001");
    await ctx.admin("POST", "/api/control", { mode: "live" });
    let st = (await ctx.json("GET", "/api/state")).body;
    expect(st.state).toMatchObject({ effectiveMode: "live", liveFallback: false });
    expect(st.nowPlaying).toMatchObject({ item: { youtubeId: "live0000001" }, offsetSeconds: 0 });

    // desativa a live: cai na grade night (turno noite)
    const liveId = grid("live")[0].id;
    await ctx.admin("PATCH", `/api/videos/${liveId}`, { enabled: false });
    st = (await ctx.json("GET", "/api/state")).body;
    expect(st.state).toMatchObject({ effectiveMode: "live", liveFallback: true });
    expect(st.nowPlaying.item.youtubeId).toBe("noite000001");
  });
});

describe("PATCH /api/videos/:id", () => {
  it("alterna enabled, devolve video/state/videos e incrementa version", async () => {
    ctx = await makeCtx();
    const id = ctx.seed("day", "dia00000001");
    const res = await ctx.admin("PATCH", `/api/videos/${id}`, { enabled: false });
    expect(res.status).toBe(200);
    expect(res.body.video).toMatchObject({ id, enabled: false });
    expect(res.body.state.version).toBe(2);
    expect(res.body.videos[0].enabled).toBe(false);
    expect((await ctx.json("GET", "/api/now-playing")).body.nowPlaying).toBeNull();
    expect((await ctx.admin("PATCH", `/api/videos/${id}`, { enabled: true })).body.video.enabled).toBe(true);
  });

  it("400 para id/payload inválidos ou ativar vídeo bloqueado; 404 inexistente", async () => {
    ctx = await makeCtx();
    const blocked = ctx.seed("day", "bloqueado01", { enabled: 0, embeddable: 0 });
    expect((await ctx.admin("PATCH", "/api/videos/abc", { enabled: true })).status).toBe(400);
    expect((await ctx.admin("PATCH", "/api/videos/0", { enabled: true })).status).toBe(400);
    expect((await ctx.admin("PATCH", `/api/videos/${blocked}`, {})).status).toBe(400);
    expect((await ctx.admin("PATCH", `/api/videos/${blocked}`, { enabled: "sim" })).status).toBe(400);
    expect((await ctx.admin("PATCH", `/api/videos/${blocked}`, { enabled: true })).status).toBe(400);
    expect((await ctx.admin("PATCH", `/api/videos/${blocked}`, { enabled: false })).status).toBe(200);
    expect((await ctx.admin("PATCH", "/api/videos/9999", { enabled: true })).status).toBe(404);
  });
});

describe("PUT /api/videos/reorder", () => {
  it("reordena a grade atomicamente e não toca nas outras", async () => {
    ctx = await makeCtx();
    const a = ctx.seed("day", "a0000000001");
    const b = ctx.seed("day", "b0000000001");
    const c = ctx.seed("day", "c0000000001");
    ctx.seed("night", "n0000000001");
    const res = await ctx.admin("PUT", "/api/videos/reorder", { grid: "day", ids: [c, a, b] });
    expect(res.status).toBe(200);
    expect(res.body.state.version).toBe(2);
    expect(grid("day").map((r) => r.id)).toEqual([c, a, b]);
    expect(grid("night")[0].position).toBe(0);
    expect(res.body.videos.filter((v: any) => v.grid === "day").map((v: any) => v.id)).toEqual([c, a, b]);
  });

  it("400 (nada muda) para conjunto incompleto, repetido, de outra grade, grade inválida ou tipos errados", async () => {
    ctx = await makeCtx();
    const a = ctx.seed("day", "a0000000001");
    const b = ctx.seed("day", "b0000000001");
    const n = ctx.seed("night", "n0000000001");
    for (const body of [
      { grid: "day", ids: [a] },
      { grid: "day", ids: [a, a] },
      { grid: "day", ids: [a, b, n] },
      { grid: "day", ids: [b, n] },
      { grid: "x", ids: [a, b] },
      { grid: "day", ids: "a,b" },
      { grid: "day", ids: [a, "b"] },
      { grid: "day" },
    ]) {
      expect((await ctx.admin("PUT", "/api/videos/reorder", body)).status).toBe(400);
    }
    expect(grid("day").map((r) => r.id)).toEqual([a, b]);
    expect(await version()).toBe(1);
  });
});

describe("DELETE /api/videos/:id", () => {
  it("remove e recompacta posições apenas daquela grade", async () => {
    ctx = await makeCtx();
    const a = ctx.seed("day", "a0000000001");
    const b = ctx.seed("day", "b0000000001");
    const c = ctx.seed("day", "c0000000001");
    ctx.seed("night", "n0000000001");
    const res = await ctx.admin("DELETE", `/api/videos/${b}`);
    expect(res.status).toBe(200);
    expect(res.body.state.version).toBe(2);
    expect(grid("day")).toEqual([
      { id: a, youtube_id: "a0000000001", position: 0 },
      { id: c, youtube_id: "c0000000001", position: 1 },
    ]);
    expect(grid("night")[0].position).toBe(0);
    expect(res.body.videos).toHaveLength(3);
  });

  it("400 para id inválido e 404 para inexistente", async () => {
    ctx = await makeCtx();
    expect((await ctx.admin("DELETE", "/api/videos/abc")).status).toBe(400);
    expect((await ctx.admin("DELETE", "/api/videos/-1")).status).toBe(400);
    const r = await ctx.admin("DELETE", "/api/videos/12345");
    expect(r.status).toBe(404);
    expect(r.body.error).toEqual(expect.any(String));
    expect(await version()).toBe(1);
  });
});

describe("PUT /api/settings", () => {
  it("atualiza horários e nome e muda o turno agendado", async () => {
    ctx = await makeCtx({ start: at(12) });
    const res = await ctx.admin("PUT", "/api/settings", {
      dayStart: "08:00",
      nightStart: "12:00",
      sleepStart: "13:15",
      childName: "  Maria  ",
    });
    expect(res.status).toBe(200);
    expect(res.body.state).toMatchObject({
      dayStart: "08:00",
      nightStart: "12:00",
      sleepStart: "13:15",
      childName: "Maria",
      scheduledMode: "night",
      version: 2,
    });
    expect(res.body.videos).toEqual([]);
  });

  it("400 para HH:MM inválido, nome vazio/longo, ISO inválida e corpo sem campos", async () => {
    ctx = await makeCtx();
    for (const body of [
      { dayStart: "7:00" },
      { nightStart: "24:00" },
      { sleepStart: "20:60" },
      { dayStart: 700 },
      { childName: "" },
      { childName: "   " },
      { childName: "x".repeat(61) },
      { childName: 5 },
      { simulatedTimeIso: "ontem" },
      { simulatedTimeIso: "2026-13-40T10:00:00Z" },
      { simulatedTimeIso: 123 },
      {},
    ]) {
      const r = await ctx.admin("PUT", "/api/settings", body);
      expect(r.status, JSON.stringify(body)).toBe(400);
      expect(r.body.error).toEqual(expect.any(String));
    }
    expect(await version()).toBe(1);
    const ok = await ctx.admin("PUT", "/api/settings", { childName: "x".repeat(60) });
    expect(ok.status).toBe(200);
  });

  it("simulador de relógio: corre a partir da hora simulada e reseta ao limpar", async () => {
    ctx = await makeCtx({ start: at(12) });
    const set = await ctx.admin("PUT", "/api/settings", { simulatedTimeIso: new Date(at(19)).toISOString() });
    expect(set.body.state).toMatchObject({ simulatedOffsetMs: at(19) - at(12), effectiveMode: "night" });
    // o relógio simulado continua correndo: +1h30 reais => 20:30 simulado => sleep
    ctx.clock.now = at(13, 30);
    expect((await ctx.json("GET", "/api/state")).body.state.effectiveMode).toBe("sleep");
    // limpar volta ao relógio real
    const clear = await ctx.admin("PUT", "/api/settings", { simulatedTimeIso: null });
    expect(clear.body.state).toMatchObject({ simulatedOffsetMs: null, effectiveMode: "day" });
  });

  it("simulatedTimeIso sem fuso é interpretado no TZ; com offset explícito respeita o offset", async () => {
    ctx = await makeCtx({ start: at(12) });
    const naive = await ctx.admin("PUT", "/api/settings", { simulatedTimeIso: "2026-12-18T19:00:00" });
    expect(naive.body.state.simulatedOffsetMs).toBe(at(19) - at(12));
    const zoned = await ctx.admin("PUT", "/api/settings", { simulatedTimeIso: "2026-12-18T22:00:00Z" });
    expect(zoned.body.state.simulatedOffsetMs).toBe(at(19) - at(12));
  });

  it("modo manual usa o relógio simulado para calcular modeUntil", async () => {
    ctx = await makeCtx({ start: at(12) });
    await ctx.admin("PUT", "/api/settings", { simulatedTimeIso: new Date(at(19)).toISOString() });
    const res = await ctx.admin("POST", "/api/control", { mode: "night" });
    expect(res.body.state.modeUntil).toBe(at(20, 30));
  });
});

describe("rotas desconhecidas e erros", () => {
  it("/api/* desconhecida: 404 JSON; JSON malformado: 400 sem vazar detalhes", async () => {
    ctx = await makeCtx();
    expect((await ctx.json("GET", "/api/nada")).body).toEqual({ error: "Not Found" });
    const bad = await ctx.app.inject({
      method: "POST",
      url: "/api/control",
      headers: { ...ctx.auth, "content-type": "application/json" },
      payload: "{oops",
    });
    expect(bad.statusCode).toBe(400);
    expect(bad.json()).toEqual({ error: expect.any(String) });
  });
});
