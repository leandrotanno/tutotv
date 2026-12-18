import Database from "better-sqlite3";
import { afterEach, describe, expect, it } from "vitest";
import { buildApp } from "../src/app.js";
import { YoutubeApiError } from "../src/youtube.js";
import { makeCtx, yt, type Ctx } from "./helpers.js";

let ctx: Ctx;
afterEach(async () => {
  await ctx?.app.close().catch(() => {});
});

const A = "aaaaaaaaaaa";
const B = "bbbbbbbbbbb";
const C = "ccccccccccc";
const W = (id: string) => `https://www.youtube.com/watch?v=${id}`;
const imp = (text: unknown, grid: unknown = "day") => ctx.admin("POST", "/api/import", { text, grid });
const rows = (grid?: string) =>
  ctx.db
    .prepare(`SELECT youtube_id, grid, enabled, embeddable, is_live, duration_seconds, position, channel_title FROM schedule_items ${grid ? "WHERE grid = ?" : ""} ORDER BY grid, position`)
    .all(...(grid ? [grid] : [])) as any[];

describe("POST /api/import", () => {
  it("vários formatos de link em texto livre (linha, espaço, vírgula)", async () => {
    ctx = await makeCtx();
    const ids = ["aaaaaaaaaa1", "aaaaaaaaaa2", "aaaaaaaaaa3", "aaaaaaaaaa4", "aaaaaaaaaa5", "aaaaaaaaaa6"];
    for (const id of ids) ctx.fake.videos[id] = yt(id);
    const text = [
      W(ids[0]),
      `https://youtu.be/${ids[1]}   https://www.youtube.com/live/${ids[2]}`,
      `https://www.youtube.com/shorts/${ids[3]},https://www.youtube.com/embed/${ids[4]}, ${ids[5]}`,
    ].join("\n");
    const res = await imp(text);
    expect(res.status).toBe(201);
    expect(res.body).toMatchObject({
      added: 6,
      blocked: 0,
      duplicates: 0,
      movedToLive: 0,
      ignoredMixes: 0,
      errors: [],
      notFound: [],
    });
    expect(rows("day").map((r) => r.youtube_id)).toEqual(ids);
    expect(rows("day").map((r) => r.position)).toEqual([0, 1, 2, 3, 4, 5]);
    expect(res.body.state.version).toBe(2);
    expect(res.body.videos).toHaveLength(6);
    expect(res.body.videos[0]).toMatchObject({ channelTitle: `Canal ${ids[0]}`, thumbnailUrl: expect.stringContaining("mqdefault") });
  });

  it("list=RD... ignora o mix e importa só o vídeo; conta ignoredMixes", async () => {
    ctx = await makeCtx();
    ctx.fake.videos[A] = yt(A);
    const res = await imp(`${W(A)}&list=RDabcdefghij&start_radio=1`);
    expect(res.body).toMatchObject({ added: 1, ignoredMixes: 1 });
    expect(ctx.fake.calls.playlists).toEqual([]);
    expect(rows()).toHaveLength(1);
  });

  it("@canal/live e channel/.../live entram em errors e nada é importado", async () => {
    ctx = await makeCtx();
    const res = await imp("https://www.youtube.com/@canal/live https://www.youtube.com/channel/UCabc123/live");
    expect(res.status).toBe(201);
    expect(res.body.added).toBe(0);
    expect(res.body.errors).toEqual([
      "Link de canal /live não tem ID fixo, cole o link do vídeo da live.",
      "Link de canal /live não tem ID fixo, cole o link do vídeo da live.",
    ]);
    expect(ctx.fake.calls.videos).toEqual([]);
  });

  it("link inválido entra em errors sem impedir os válidos", async () => {
    ctx = await makeCtx();
    ctx.fake.videos[A] = yt(A);
    const res = await imp(`${W(A)} https://vimeo.com/1`);
    expect(res.body.added).toBe(1);
    expect(res.body.errors).toHaveLength(1);
    expect(res.body.errors[0]).toContain("vimeo.com");
  });

  it("playlist: importa todos os vídeos na ordem; paginação é do cliente (>50 itens)", async () => {
    ctx = await makeCtx();
    const ids = Array.from({ length: 120 }, (_, i) => `pl${String(i).padStart(9, "0")}`);
    for (const id of ids) ctx.fake.videos[id] = yt(id);
    ctx.fake.playlists.PLabc = ids;
    const res = await imp("https://www.youtube.com/playlist?list=PLabc");
    expect(res.body.added).toBe(120);
    expect(rows("day").map((r) => r.youtube_id)).toEqual(ids);
    expect(ctx.fake.calls.playlists).toEqual(["PLabc"]);
  });

  it("vídeo avulso grava playlistId/playlistTitle null; playlist grava metadados; mista preserva null no avulso", async () => {
    ctx = await makeCtx();
    ctx.fake.videos[A] = yt(A);
    ctx.fake.videos[B] = yt(B);
    ctx.fake.videos[C] = yt(C);
    ctx.fake.playlists.PLabc = [B, C];
    ctx.fake.playlistTitles.PLabc = "Desenhos";
    let res = await imp(W(A));
    expect(res.body.added).toBe(1);
    res = await imp(`https://www.youtube.com/playlist?list=PLabc`);
    expect(res.body.added).toBe(2);
    const state = await ctx.admin("GET", "/api/state");
    const byYid = Object.fromEntries(state.body.videos.map((v: any) => [v.youtubeId, v]));
    expect(byYid[A]).toMatchObject({ playlistId: null, playlistTitle: null });
    expect(byYid[B]).toMatchObject({ playlistId: "PLabc", playlistTitle: "Desenhos" });
    expect(byYid[C]).toMatchObject({ playlistId: "PLabc", playlistTitle: "Desenhos" });
    expect(state.body.videos.map((v: any) => v.youtubeId)).toEqual([A, B, C]);
  });

  it("importação mista na mesma chamada e playlist sem título (null)", async () => {
    ctx = await makeCtx();
    ctx.fake.videos[A] = yt(A);
    ctx.fake.videos[B] = yt(B);
    ctx.fake.playlists.PLq = [B];
    const res = await imp(`${W(A)} https://www.youtube.com/playlist?list=PLq`);
    expect(res.body.added).toBe(2);
    expect(res.status).toBe(201);
    const v = (await ctx.admin("GET", "/api/state")).body.videos;
    expect(v.find((x: any) => x.youtubeId === A)).toMatchObject({ playlistId: null, playlistTitle: null });
    expect(v.find((x: any) => x.youtubeId === B)).toMatchObject({ playlistId: "PLq", playlistTitle: null });
  });

  it("now-playing, PATCH, reorder, DELETE, control e settings expõem playlistId/playlistTitle na ordem por position", async () => {
    ctx = await makeCtx();
    const i1 = ctx.seed("day", "dia00000001");
    const i2 = ctx.seed("day", "dia00000002");
    ctx.db.prepare("UPDATE schedule_items SET playlist_id='PLz', playlist_title='Z' WHERE id = ?").run(i2);
    const check = (vs: any[]) => {
      for (const v of vs) {
        expect(v).toHaveProperty("playlistId");
        expect(v).toHaveProperty("playlistTitle");
      }
    };
    const np = await ctx.admin("GET", "/api/now-playing");
    check(np.body.items);
    expect(np.body.items.map((v: any) => v.playlistId)).toEqual([null, "PLz"]);
    expect(np.body.nowPlaying.item).toHaveProperty("playlistId");
    expect(np.body.nowPlaying.item).toHaveProperty("playlistTitle");
    const patch = await ctx.admin("PATCH", `/api/videos/${i2}`, { enabled: true });
    expect(patch.body.video).toMatchObject({ playlistId: "PLz", playlistTitle: "Z" });
    const reorder = await ctx.admin("PUT", "/api/videos/reorder", { grid: "day", ids: [i2, i1] });
    check(reorder.body.videos);
    expect(reorder.body.videos.map((v: any) => v.id)).toEqual([i2, i1]);
    expect(reorder.body.videos[0]).toMatchObject({ playlistId: "PLz", playlistTitle: "Z" });
    const ctl = await ctx.admin("POST", "/api/control", { muted: true });
    check(ctl.body.videos);
    const set = await ctx.admin("PUT", "/api/settings", { childName: "Teo" });
    check(set.body.videos);
    const del = await ctx.admin("DELETE", `/api/videos/${i1}`);
    check(del.body.videos);
    expect(del.body.videos[0]).toMatchObject({ playlistId: "PLz", playlistTitle: "Z" });
  });

  it("playlist inexistente/privada vai para errors", async () => {
    ctx = await makeCtx();
    ctx.fake.playlists.PLx = null;
    const res = await imp("https://www.youtube.com/playlist?list=PLx");
    expect(res.status).toBe(201);
    expect(res.body.added).toBe(0);
    expect(res.body.errors[0]).toContain("Playlist não encontrada ou privada");
  });

  it("lives colados em day vão para live com movedToLive, duration 0 e is_live=1", async () => {
    ctx = await makeCtx();
    ctx.fake.videos[A] = yt(A, { live: true, durationSeconds: 0 });
    ctx.fake.videos[B] = yt(B);
    const res = await imp(`${W(A)} ${W(B)}`, "night");
    expect(res.body).toMatchObject({ added: 2, movedToLive: 1 });
    expect(rows("live")).toEqual([
      expect.objectContaining({ youtube_id: A, is_live: 1, duration_seconds: 0, enabled: 1, embeddable: 1, position: 0 }),
    ]);
    expect(rows("night").map((r) => r.youtube_id)).toEqual([B]);
  });

  it("live colada em live não conta movedToLive; gravado colado em live vai para day", async () => {
    ctx = await makeCtx();
    ctx.fake.videos[A] = yt(A, { live: true, durationSeconds: null });
    ctx.fake.videos[B] = yt(B);
    const res = await imp(`${W(A)} ${W(B)}`, "live");
    expect(res.body).toMatchObject({ added: 2, movedToLive: 0 });
    expect(rows("live").map((r) => r.youtube_id)).toEqual([A]);
    expect(rows("day").map((r) => r.youtube_id)).toEqual([B]);
  });

  it("bloqueado (embeddable=false ou privado) entra com enabled=0, embeddable=0 e conta em blocked", async () => {
    ctx = await makeCtx();
    ctx.fake.videos[A] = yt(A, { embeddable: false });
    ctx.fake.videos[B] = yt(B, { private: true });
    ctx.fake.videos[C] = yt(C);
    const res = await imp(`${W(A)} ${W(B)} ${W(C)}`);
    expect(res.body.blocked).toBe(2);
    const byId = Object.fromEntries(rows("day").map((r) => [r.youtube_id, r]));
    expect(byId[A]).toMatchObject({ enabled: 0, embeddable: 0 });
    expect(byId[B]).toMatchObject({ enabled: 0, embeddable: 0 });
    expect(byId[C]).toMatchObject({ enabled: 1, embeddable: 1 });
    expect(res.body.videos.find((v: any) => v.youtubeId === A)).toMatchObject({ enabled: false, embeddable: false });
  });

  it("duplicados na mesma grade são ignorados (banco e dentro do mesmo texto); em outra grade entram", async () => {
    ctx = await makeCtx();
    ctx.fake.videos[A] = yt(A);
    ctx.fake.videos[B] = yt(B);
    await imp(W(A));
    const res = await imp(`${W(A)} ${W(B)} ${W(B)}`);
    expect(res.body).toMatchObject({ added: 1, duplicates: 2 });
    expect(rows("day").map((r) => r.youtube_id)).toEqual([A, B]);
    const other = await imp(W(A), "night");
    expect(other.body).toMatchObject({ added: 1, duplicates: 0 });
    expect(rows("day")).toHaveLength(2);
  });

  it("IDs ausentes da API vão para notFound (e não são inseridos)", async () => {
    ctx = await makeCtx();
    ctx.fake.videos[A] = yt(A);
    const res = await imp(`${W(A)} ${B}`);
    expect(res.body).toMatchObject({ added: 1, notFound: [B] });
    expect(rows()).toHaveLength(1);
  });

  it("novas posições continuam depois das existentes na grade", async () => {
    ctx = await makeCtx();
    ctx.seed("day", "existente01");
    ctx.fake.videos[A] = yt(A);
    await imp(W(A));
    expect(rows("day").map((r) => r.position)).toEqual([0, 1]);
  });

  it("400 para text vazio/ausente/grade inválida; nunca chama a API", async () => {
    ctx = await makeCtx();
    for (const body of [
      { text: "", grid: "day" },
      { text: "   \n ", grid: "day" },
      { grid: "day" },
      { text: 123, grid: "day" },
      { text: W(A), grid: "outra" },
      { text: W(A) },
      {},
    ]) {
      const r = await ctx.admin("POST", "/api/import", body);
      expect(r.status).toBe(400);
      expect(r.body.error).toEqual(expect.any(String));
    }
    expect(ctx.fake.calls.videos).toEqual([]);
  });

  it("503 sem YOUTUBE_API_KEY (sem cliente) e 502 quando a API falha", async () => {
    ctx = await makeCtx();
    ctx.fake.error = new YoutubeApiError("quota SEGREDO");
    const r502 = await imp(W(A));
    expect(r502.status).toBe(502);
    expect(JSON.stringify(r502.body)).not.toContain("SEGREDO");
    expect(rows()).toHaveLength(0);

    const prev = process.env.YOUTUBE_API_KEY;
    delete process.env.YOUTUBE_API_KEY;
    const app = buildApp({ db: new Database(":memory:"), adminPin: "1234", sessionSecret: "s", basePath: "" });
    const login = await app.inject({ method: "POST", url: "/api/auth", payload: { pin: "1234" } });
    const r503 = await app.inject({
      method: "POST",
      url: "/api/import",
      headers: { authorization: `Bearer ${login.json().token}` },
      payload: { text: W(A), grid: "day" },
    });
    expect(r503.statusCode).toBe(503);
    expect(r503.json().error).toContain("YOUTUBE_API_KEY");
    if (prev !== undefined) process.env.YOUTUBE_API_KEY = prev;
    await app.close();
  });
});
