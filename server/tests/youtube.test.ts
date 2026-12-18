import { describe, expect, it } from "vitest";
import {
  createYoutubeClient,
  parseIsoDuration,
  parseYoutubeToken,
  splitTokens,
  YoutubeApiError,
} from "../src/youtube.js";

const id = "dQw4w9WgXcQ";

describe("splitTokens", () => {
  it("separa por linha, espaço e vírgula", () => {
    expect(splitTokens(`a1\nb2  c3,d4 ,\n\te5`)).toEqual(["a1", "b2", "c3", "d4", "e5"]);
    expect(splitTokens("   ")).toEqual([]);
  });
});

describe("parseYoutubeToken", () => {
  it.each([
    `https://www.youtube.com/watch?v=${id}`,
    `https://youtu.be/${id}`,
    `https://youtu.be/${id}?t=10`,
    `https://m.youtube.com/shorts/${id}`,
    `https://music.youtube.com/embed/${id}`,
    `https://www.youtube.com/live/${id}?feature=share`,
    `youtube.com/watch?v=${id}`,
    id,
  ])("vídeo: %s", (u) => expect(parseYoutubeToken(u)).toEqual({ kind: "video", id, mix: false }));

  it("list=RD... importa só o vídeo e marca mix", () => {
    expect(parseYoutubeToken(`https://www.youtube.com/watch?v=${id}&list=RDdQw4w9WgXcQ&start_radio=1`)).toEqual({
      kind: "video",
      id,
      mix: true,
    });
    expect(parseYoutubeToken("https://www.youtube.com/playlist?list=RDabc")).toEqual({ kind: "mix" });
  });

  it("vídeo com list normal importa só o vídeo (sem marcar mix)", () => {
    expect(parseYoutubeToken(`https://www.youtube.com/watch?v=${id}&list=PL123`)).toEqual({ kind: "video", id, mix: false });
  });

  it("playlist", () => {
    expect(parseYoutubeToken("https://www.youtube.com/playlist?list=PLabc_123")).toEqual({ kind: "playlist", id: "PLabc_123" });
  });

  it.each([
    "https://www.youtube.com/@canal/live",
    "https://www.youtube.com/channel/UC1234567890/live",
    "https://youtube.com/c/canal/live",
  ])("canal /live: %s", (u) => expect(parseYoutubeToken(u)).toEqual({ kind: "channelLive" }));

  it.each([
    "não é url",
    "https://vimeo.com/123",
    "https://evil.com/watch?v=dQw4w9WgXcQ",
    "https://www.youtube.com/",
    "https://www.youtube.com/watch?v=curto",
    "https://www.youtube.com/channel/UC123",
    "ftp://youtube.com/watch?v=dQw4w9WgXcQ",
    "curto",
    "idcom12chars!",
  ])("inválido: %s", (u) => expect(parseYoutubeToken(u)).toEqual({ kind: "invalid" }));
});

describe("parseIsoDuration", () => {
  it("converte formatos", () => {
    expect(parseIsoDuration("PT4M13S")).toBe(253);
    expect(parseIsoDuration("PT1H2M3S")).toBe(3723);
    expect(parseIsoDuration("PT0S")).toBe(0);
    expect(parseIsoDuration("P0D")).toBe(0);
    expect(parseIsoDuration("P1DT1S")).toBe(86401);
    expect(parseIsoDuration("")).toBeNull();
    expect(parseIsoDuration("abc")).toBeNull();
    expect(parseIsoDuration("PT")).toBeNull();
  });
});

describe("createYoutubeClient (fetch injetado)", () => {
  const res = (status: number, body: unknown) => async () => ({
    ok: status >= 200 && status < 300,
    status,
    json: async () => body,
  });
  const item = (over: any = {}) => ({
    id: "a",
    snippet: { title: "T", channelTitle: "C", thumbnails: { default: { url: "d" }, medium: { url: "m" }, high: { url: "h" } }, liveBroadcastContent: "none" },
    contentDetails: { duration: "PT10S" },
    status: { embeddable: true, privacyStatus: "public" },
    ...over,
  });

  it("mapeia vídeo, canal, thumbnail (medium primeiro) e flags", async () => {
    const c = createYoutubeClient("K", res(200, { items: [item({ status: { embeddable: false, privacyStatus: "private" } })] }));
    expect(await c.getVideos(["a"])).toEqual([
      { youtubeId: "a", title: "T", channelTitle: "C", durationSeconds: 10, thumbnailUrl: "m", embeddable: false, private: true, live: false },
    ]);
  });

  it("thumbnail: high, default e fallback hqdefault", async () => {
    const mk = (thumbs: any) => createYoutubeClient("K", res(200, { items: [item({ snippet: { title: "T", thumbnails: thumbs } })] }));
    expect((await mk({ high: { url: "h" }, default: { url: "d" } }).getVideos(["a"]))[0].thumbnailUrl).toBe("h");
    expect((await mk({ default: { url: "d" } }).getVideos(["a"]))[0].thumbnailUrl).toBe("d");
    expect((await mk({}).getVideos(["a"]))[0].thumbnailUrl).toBe("https://i.ytimg.com/vi/a/hqdefault.jpg");
  });

  it("detecta live por liveBroadcastContent (live/upcoming) e por duração PT0S", async () => {
    const mk = (over: any) => createYoutubeClient("K", res(200, { items: [item(over)] }));
    const lbc = (v: string) => ({ snippet: { title: "T", liveBroadcastContent: v }, contentDetails: { duration: "PT1H" } });
    expect((await mk(lbc("live")).getVideos(["a"]))[0].live).toBe(true);
    expect((await mk(lbc("upcoming")).getVideos(["a"]))[0].live).toBe(true);
    expect((await mk({ contentDetails: { duration: "PT0S" } }).getVideos(["a"]))[0].live).toBe(true);
    expect((await mk({ contentDetails: { duration: "P0D" } }).getVideos(["a"]))[0].live).toBe(true);
    expect((await mk({}).getVideos(["a"]))[0].live).toBe(false);
  });

  it("videos.list usa part=snippet,contentDetails,status em lotes de 50", async () => {
    const urls: string[] = [];
    const c = createYoutubeClient("K", async (u: string) => {
      urls.push(u);
      const ids = new URL(u).searchParams.get("id")!.split(",");
      return { ok: true, status: 200, json: async () => ({ items: ids.map((i) => item({ id: i })) }) };
    });
    const ids = Array.from({ length: 120 }, (_, i) => `id${String(i).padStart(9, "0")}`);
    const out = await c.getVideos(ids);
    expect(out).toHaveLength(120);
    expect(urls).toHaveLength(3);
    expect(urls.map((u) => new URL(u).searchParams.get("id")!.split(",").length)).toEqual([50, 50, 20]);
    expect(new URL(urls[0]).searchParams.get("part")).toBe("snippet,contentDetails,status");
  });

  it("playlist: pagina de 50 em 50 até 500 itens e marca truncated", async () => {
    const calls: string[] = [];
    const c = createYoutubeClient("K", async (u: string) => {
      calls.push(u);
      const page = Number(new URL(u).searchParams.get("pageToken") ?? 0);
      const items = Array.from({ length: 50 }, (_, i) => ({ contentDetails: { videoId: `p${page}_${i}` } }));
      return { ok: true, status: 200, json: async () => ({ items, nextPageToken: String(page + 1) }) };
    });
    const pl = (await c.getPlaylist("PLx"))!;
    expect(pl.videoIds).toHaveLength(500);
    expect(pl.truncated).toBe(true);
    // 10 páginas de playlistItems + 1 consulta de título em playlists.list
    expect(calls.filter((u) => new URL(u).pathname.endsWith("/playlistItems"))).toHaveLength(10);
    expect(calls.filter((u) => new URL(u).pathname.endsWith("/playlists"))).toHaveLength(1);
    expect(new URL(calls[0]).searchParams.get("maxResults")).toBe("50");
  });

  it("playlist curta (2 páginas) lê tudo sem truncar", async () => {
    const c = createYoutubeClient("K", async (u: string) => {
      const token = new URL(u).searchParams.get("pageToken");
      const body = token
        ? { items: [{ contentDetails: { videoId: "z" } }] }
        : { items: [{ contentDetails: { videoId: "y" } }], nextPageToken: "t2" };
      return { ok: true, status: 200, json: async () => body };
    });
    expect(await c.getPlaylist("PLx")).toEqual({ videoIds: ["y", "z"], titles: {}, playlistTitle: null, truncated: false });
  });

  it("playlist: consulta playlists.list?part=snippet&id= e retorna playlistTitle", async () => {
    const urls: string[] = [];
    const c = createYoutubeClient("K", async (u: string) => {
      urls.push(u);
      const url = new URL(u);
      const body = url.pathname.endsWith("/playlists")
        ? { items: [{ id: "PLx", snippet: { title: "Minha Playlist" } }] }
        : { items: [{ contentDetails: { videoId: "y" } }] };
      return { ok: true, status: 200, json: async () => body };
    });
    const pl = (await c.getPlaylist("PLx"))!;
    expect(pl.playlistTitle).toBe("Minha Playlist");
    expect(pl.videoIds).toEqual(["y"]);
    const q = urls.map((u) => new URL(u)).find((u) => u.pathname.endsWith("/playlists"))!;
    expect(q.searchParams.get("part")).toBe("snippet");
    expect(q.searchParams.get("id")).toBe("PLx");
    expect(urls.some((u) => new URL(u).pathname.endsWith("/playlistItems"))).toBe(true);
  });

  it("playlist: playlists.list vazio, sem título, com erro ou rede falha vira playlistTitle null sem quebrar", async () => {
    const mk = (plRes: () => Promise<any>) =>
      createYoutubeClient("K", async (u: string) =>
        new URL(u).pathname.endsWith("/playlists")
          ? plRes()
          : { ok: true, status: 200, json: async () => ({ items: [{ contentDetails: { videoId: "y" } }] }) },
      );
    const ok = (body: unknown) => async () => ({ ok: true, status: 200, json: async () => body });
    for (const f of [
      ok({ items: [] }),
      ok({ items: [{ snippet: {} }] }),
      ok({}),
      async () => ({ ok: false, status: 500, json: async () => ({}) }),
      async () => {
        throw new Error("boom");
      },
    ]) {
      const pl = (await mk(f).getPlaylist("PLx"))!;
      expect(pl.playlistTitle).toBeNull();
      expect(pl.videoIds).toEqual(["y"]);
    }
  });

  it("playlist: 404 e 403 de acesso viram null; cota vira YoutubeApiError sem a chave", async () => {
    expect(await createYoutubeClient("K", res(404, {})).getPlaylist("x")).toBeNull();
    expect(
      await createYoutubeClient("K", res(403, { error: { errors: [{ reason: "playlistForbidden" }] } })).getPlaylist("x"),
    ).toBeNull();
    const quota = createYoutubeClient("SEGREDO", res(403, { error: { errors: [{ reason: "quotaExceeded" }] } }));
    const err = await quota.getPlaylist("x").catch((e) => e);
    expect(err).toBeInstanceOf(YoutubeApiError);
    expect(String(err.message)).not.toContain("SEGREDO");
  });

  it("erro de rede vira YoutubeApiError", async () => {
    const c = createYoutubeClient("K", async () => {
      throw new Error("boom K");
    });
    await expect(c.getVideos(["a"])).rejects.toBeInstanceOf(YoutubeApiError);
  });
});
