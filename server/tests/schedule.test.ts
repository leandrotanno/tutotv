import Database from "better-sqlite3";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { buildApp } from "../src/app.js";
import { YoutubeApiError, type YoutubeClient, type YoutubeVideo } from "../src/youtube.js";

const vid = (id: string, over: Partial<YoutubeVideo> = {}): YoutubeVideo => ({
  youtubeId: id,
  title: `Título ${id}`,
  durationSeconds: 100,
  thumbnailUrl: `https://i.ytimg.com/vi/${id}/hqdefault.jpg`,
  embeddable: true,
  live: false,
  ...over,
});
const ID = (n: number) => `video${String(n).padStart(6, "0")}`.slice(0, 11);

interface Fake {
  videos: Record<string, YoutubeVideo>;
  playlists: Record<string, { videoIds: string[]; truncated?: boolean } | null>;
  error?: Error;
}

function make(fake: Fake, opts: { noClient?: boolean } = {}) {
  const client: YoutubeClient = {
    async getVideos(ids) {
      if (fake.error) throw fake.error;
      return ids.filter((i) => fake.videos[i]).map((i) => fake.videos[i]);
    },
    async getPlaylist(pid) {
      if (fake.error) throw fake.error;
      const p = fake.playlists[pid];
      return p ? { videoIds: p.videoIds, titles: {}, truncated: !!p.truncated } : null;
    },
  };
  const app = buildApp({ db: new Database(":memory:"), youtube: opts.noClient ? undefined : client });
  return app;
}

const post = (app: ReturnType<typeof make>, url: unknown) =>
  app.inject({ method: "POST", url: "/api/schedule/import", payload: { url } });
const W = (id: string) => `https://www.youtube.com/watch?v=${id}`;
const PL = (id: string) => `https://www.youtube.com/playlist?list=${id}`;

let fake: Fake;
let app: ReturnType<typeof make>;
const savedKey = process.env.YOUTUBE_API_KEY;
beforeEach(() => {
  delete process.env.YOUTUBE_API_KEY;
  fake = { videos: {}, playlists: {} };
  app = make(fake);
});
afterEach(async () => {
  await app.close();
  if (savedKey !== undefined) process.env.YOUTUBE_API_KEY = savedKey;
});

describe("GET /api/schedule", () => {
  it("grade vazia", async () => {
    const res = await app.inject("/api/schedule");
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ items: [], totalDurationSeconds: 0 });
  });

  it("populada, ordenada por position, com total", async () => {
    fake.videos.aaaaaaaaaaa = vid("aaaaaaaaaaa", { durationSeconds: 30 });
    fake.videos.bbbbbbbbbbb = vid("bbbbbbbbbbb", { durationSeconds: 70 });
    await post(app, W("aaaaaaaaaaa"));
    await post(app, W("bbbbbbbbbbb"));
    const body = (await app.inject("/api/schedule")).json();
    expect(body.items.map((i: any) => [i.youtubeId, i.position])).toEqual([
      ["aaaaaaaaaaa", 0],
      ["bbbbbbbbbbb", 1],
    ]);
    expect(body.totalDurationSeconds).toBe(100);
    expect(Object.keys(body.items[0]).sort()).toEqual(
      ["createdAt", "durationSeconds", "id", "position", "thumbnailUrl", "title", "updatedAt", "youtubeId"],
    );
  });
});

describe("POST /api/schedule/import — vídeo único", () => {
  const id = "dQw4w9WgXcQ";
  beforeEach(() => {
    fake.videos[id] = vid(id);
  });

  it.each([
    W(id),
    `https://youtu.be/${id}`,
    `https://www.youtube.com/shorts/${id}`,
    `https://www.youtube.com/embed/${id}`,
  ])("aceita %s", async (u) => {
    const res = await post(app, u);
    expect(res.statusCode).toBe(201);
    const b = res.json();
    expect(b.sourceType).toBe("video");
    expect(b.imported).toHaveLength(1);
    expect(b.imported[0]).toMatchObject({ youtubeId: id, position: 0, durationSeconds: 100 });
    expect(b.skipped).toEqual([]);
    expect(b.truncated).toBe(false);
    expect(b.limit).toBe(50);
  });

  it("permite duplicado com novo id na última posição", async () => {
    const a = (await post(app, W(id))).json().imported[0];
    const b = (await post(app, W(id))).json().imported[0];
    expect(b.id).not.toBe(a.id);
    expect(b.position).toBe(1);
  });

  it.each([undefined, "", "   ", 123, "x".repeat(2049)])("url inválida %s -> 400", async (u) => {
    const res = await post(app, u);
    expect(res.statusCode).toBe(400);
    expect(res.json()).toEqual({ error: "Informe um link válido do YouTube." });
  });

  it("não-YouTube/malformada -> 400", async () => {
    for (const u of ["https://vimeo.com/1", "isso não é url", "https://www.youtube.com/channel/x"]) {
      const res = await post(app, u);
      expect(res.statusCode).toBe(400);
      expect(res.json().error).toMatch(/^Link do YouTube inválido/);
    }
  });

  it("corpo JSON malformado ou ausente -> 400 em pt-BR", async () => {
    const bad = await app.inject({
      method: "POST",
      url: "/api/schedule/import",
      headers: { "content-type": "application/json" },
      payload: "{oops",
    });
    expect(bad.statusCode).toBe(400);
    expect(bad.json()).toEqual({ error: "Informe um link válido do YouTube." });
    const none = await app.inject({ method: "POST", url: "/api/schedule/import" });
    expect(none.statusCode).toBe(400);
  });

  it("não encontrado/privado -> 400", async () => {
    const res = await post(app, W("zzzzzzzzzzz"));
    expect(res.statusCode).toBe(400);
    expect(res.json()).toEqual({ error: "Vídeo não encontrado, privado ou removido." });
  });

  it("embeddable=false -> 400", async () => {
    fake.videos[id] = vid(id, { embeddable: false });
    const res = await post(app, W(id));
    expect(res.statusCode).toBe(400);
    expect(res.json()).toEqual({
      error: "Este vídeo tem incorporação desativada pelo criador e não pode ser exibido na TutoTV.",
    });
  });

  it.each([{ durationSeconds: 0 }, { durationSeconds: null, live: true }])(
    "ao vivo/PT0S %j -> 400",
    async (over) => {
      fake.videos[id] = vid(id, over as Partial<YoutubeVideo>);
      const res = await post(app, W(id));
      expect(res.statusCode).toBe(400);
      expect(res.json()).toEqual({
        error: "Vídeos ao vivo ou sem duração definida não são suportados na grade.",
      });
      expect((await app.inject("/api/schedule")).json().items).toEqual([]);
    },
  );
});

describe("POST /api/schedule/import — playlist", () => {
  it("importa em ordem e reporta skipped com motivos", async () => {
    fake.videos.aaaaaaaaaaa = vid("aaaaaaaaaaa");
    fake.videos.bbbbbbbbbbb = vid("bbbbbbbbbbb", { embeddable: false });
    fake.videos.ddddddddddd = vid("ddddddddddd", { durationSeconds: 0, live: true });
    fake.videos.eeeeeeeeeee = vid("eeeeeeeeeee");
    fake.playlists.PL1 = {
      videoIds: ["aaaaaaaaaaa", "bbbbbbbbbbb", "ccccccccccc", "ddddddddddd", "eeeeeeeeeee"],
    };
    const res = await post(app, PL("PL1"));
    expect(res.statusCode).toBe(201);
    const b = res.json();
    expect(b.sourceType).toBe("playlist");
    expect(b.imported.map((i: any) => [i.youtubeId, i.position])).toEqual([
      ["aaaaaaaaaaa", 0],
      ["eeeeeeeeeee", 1],
    ]);
    expect(b.skipped.map((s: any) => [s.youtubeId, s.reason])).toEqual([
      ["bbbbbbbbbbb", "not_embeddable"],
      ["ccccccccccc", "not_found"],
      ["ddddddddddd", "live_or_no_duration"],
    ]);
    expect(b.skipped[0].message).toMatch(/incorporação desativada/);
    expect(b.skipped[1].title).toBe("Título indisponível");
    expect(b.truncated).toBe(false);
  });

  it("acrescenta ao final da grade existente", async () => {
    fake.videos.aaaaaaaaaaa = vid("aaaaaaaaaaa");
    fake.playlists.PL1 = { videoIds: ["aaaaaaaaaaa", "aaaaaaaaaaa"] };
    await post(app, W("aaaaaaaaaaa"));
    const b = (await post(app, PL("PL1"))).json();
    expect(b.imported.map((i: any) => i.position)).toEqual([1, 2]);
  });

  it("marca truncated quando há nextPageToken", async () => {
    const ids = Array.from({ length: 50 }, (_, i) => ID(i));
    ids.forEach((i) => (fake.videos[i] = vid(i)));
    fake.playlists.PL1 = { videoIds: ids, truncated: true };
    const b = (await post(app, PL("PL1"))).json();
    expect(b.imported).toHaveLength(50);
    expect(b.truncated).toBe(true);
    expect(b.limit).toBe(50);
  });

  it("playlist vazia ou toda rejeitada -> 400 com skipped", async () => {
    fake.playlists.EMPTY = { videoIds: [] };
    const empty = await post(app, PL("EMPTY"));
    expect(empty.statusCode).toBe(400);
    expect(empty.json()).toEqual({ error: "Nenhum vídeo da playlist pôde ser importado.", skipped: [] });

    fake.videos.bbbbbbbbbbb = vid("bbbbbbbbbbb", { embeddable: false });
    fake.playlists.BAD = { videoIds: ["bbbbbbbbbbb"] };
    const bad = await post(app, PL("BAD"));
    expect(bad.statusCode).toBe(400);
    expect(bad.json().skipped).toHaveLength(1);
    expect(bad.json().skipped[0].reason).toBe("not_embeddable");
    expect((await app.inject("/api/schedule")).json().items).toEqual([]);
  });

  it("playlist inexistente/privada -> 400", async () => {
    const res = await post(app, PL("NOPE"));
    expect(res.statusCode).toBe(400);
    expect(res.json()).toEqual({ error: "Playlist não encontrada ou privada." });
  });
});

describe("POST /api/schedule/import — falhas de configuração/API", () => {
  it("sem YOUTUBE_API_KEY -> 503", async () => {
    const a = make(fake, { noClient: true });
    const res = await post(a, W("dQw4w9WgXcQ"));
    await a.close();
    expect(res.statusCode).toBe(503);
    expect(res.json()).toEqual({
      error: "Chave da API do YouTube (YOUTUBE_API_KEY) não configurada no servidor.",
    });
  });

  it("validação de URL vem antes do 503", async () => {
    const a = make(fake, { noClient: true });
    const res = await post(a, "");
    await a.close();
    expect(res.statusCode).toBe(400);
  });

  it("erro de rede/cota -> 502 sem vazar detalhes", async () => {
    fake.error = new YoutubeApiError("quota SEGREDO at stack");
    const res = await post(app, W("dQw4w9WgXcQ"));
    expect(res.statusCode).toBe(502);
    expect(res.json()).toEqual({
      error: "Não foi possível consultar o YouTube no momento. Tente novamente em instantes.",
    });
    expect(res.body).not.toMatch(/SEGREDO|stack/);
    fake.error = new Error("inesperado");
    expect((await post(app, PL("PL1"))).statusCode).toBe(502);
  });

  it("usa YOUTUBE_API_KEY do ambiente com fetch injetado e não vaza a chave", async () => {
    process.env.YOUTUBE_API_KEY = "CHAVE-SECRETA";
    const urls: string[] = [];
    const a = buildApp({
      db: new Database(":memory:"),
      youtubeFetch: async (url) => {
        urls.push(url);
        return { ok: false, status: 500, json: async () => ({}) };
      },
    });
    const res = await post(a, W("dQw4w9WgXcQ"));
    await a.close();
    expect(res.statusCode).toBe(502);
    expect(urls[0]).toContain("key=CHAVE-SECRETA");
    expect(res.body).not.toContain("CHAVE-SECRETA");
  });
});

describe("PUT /api/schedule/reorder", () => {
  let ids: number[];
  beforeEach(async () => {
    for (const c of "abc") fake.videos[c.repeat(11)] = vid(c.repeat(11), { durationSeconds: 10 });
    ids = [];
    for (const c of "abc") ids.push((await post(app, W(c.repeat(11)))).json().imported[0].id);
  });
  const put = (payload: unknown) => app.inject({ method: "PUT", url: "/api/schedule/reorder", payload: payload as any });

  it("reordena atomicamente e retorna a grade", async () => {
    const order = [ids[2], ids[0], ids[1]];
    const res = await put({ ids: order });
    expect(res.statusCode).toBe(200);
    const b = res.json();
    expect(b.items.map((i: any) => i.id)).toEqual(order);
    expect(b.items.map((i: any) => i.position)).toEqual([0, 1, 2]);
    expect(b.totalDurationSeconds).toBe(30);
    expect((await app.inject("/api/schedule")).json().items.map((i: any) => i.id)).toEqual(order);
  });

  it.each([
    ["faltando", () => ({ ids: [ids[0], ids[1]] })],
    ["desconhecido", () => ({ ids: [ids[0], ids[1], 9999] })],
    ["duplicado", () => ({ ids: [ids[0], ids[0], ids[1]] })],
    ["a mais", () => ({ ids: [...ids, ids[0]] })],
    ["não inteiro", () => ({ ids: [ids[0], ids[1], 1.5] })],
    ["string", () => ({ ids: ["1", "2", "3"] })],
    ["zero/negativo", () => ({ ids: [0, -1, ids[0]] })],
    ["não array", () => ({ ids: "1,2,3" })],
    ["sem ids", () => ({})],
  ])("rejeita %s com 400 e não altera a grade", async (_n, mk) => {
    const res = await put(mk());
    expect(res.statusCode).toBe(400);
    expect(res.json()).toEqual({
      error: "A lista de IDs deve conter todos os itens atuais da grade sem repetições.",
    });
    expect((await app.inject("/api/schedule")).json().items.map((i: any) => i.id)).toEqual(ids);
  });

  it("corpo ausente -> 400", async () => {
    const res = await app.inject({ method: "PUT", url: "/api/schedule/reorder" });
    expect(res.statusCode).toBe(400);
  });

  it("grade vazia aceita ids []", async () => {
    const a = make(fake);
    const res = await a.inject({ method: "PUT", url: "/api/schedule/reorder", payload: { ids: [] } });
    await a.close();
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ items: [], totalDurationSeconds: 0 });
  });
});

describe("DELETE /api/schedule/:id", () => {
  let ids: number[];
  beforeEach(async () => {
    for (const c of "abc") fake.videos[c.repeat(11)] = vid(c.repeat(11), { durationSeconds: 10 });
    ids = [];
    for (const c of "abc") ids.push((await post(app, W(c.repeat(11)))).json().imported[0].id);
  });
  const del = (id: string | number) => app.inject({ method: "DELETE", url: `/api/schedule/${id}` });

  it("remove e recompacta posições", async () => {
    const res = await del(ids[0]);
    expect(res.statusCode).toBe(200);
    const b = res.json();
    expect(b.items.map((i: any) => [i.id, i.position])).toEqual([
      [ids[1], 0],
      [ids[2], 1],
    ]);
    expect(b.totalDurationSeconds).toBe(20);
    const again = await del(ids[0]);
    expect(again.statusCode).toBe(404);
    expect(again.json()).toEqual({ error: "Item não encontrado na grade." });
  });

  it("remove o último e o do meio mantendo contiguidade", async () => {
    await del(ids[1]);
    const b = (await del(ids[2])).json();
    expect(b.items.map((i: any) => [i.id, i.position])).toEqual([[ids[0], 0]]);
  });

  it.each(["abc", "0", "-1", "1.5", "1e3"])("id inválido %s -> 400", async (bad) => {
    const res = await del(bad);
    expect(res.statusCode).toBe(400);
    expect(res.json()).toEqual({ error: "ID do item inválido." });
  });

  it("ID inexistente -> 404", async () => {
    expect((await del(99999)).statusCode).toBe(404);
  });
});

describe("regressões de rotas existentes", () => {
  it("mantém /health e 404 JSON em /api/*", async () => {
    expect((await app.inject("/health")).json()).toEqual({ status: "ok", database: "ok" });
    const res = await app.inject("/api/schedule/xyz/abc");
    expect(res.statusCode).toBe(404);
    expect(res.json()).toEqual({ error: "Not Found" });
  });
});
