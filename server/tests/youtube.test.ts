import { describe, expect, it } from "vitest";
import { createYoutubeClient, parseIsoDuration, parseYoutubeUrl, YoutubeApiError } from "../src/youtube.js";

describe("parseYoutubeUrl", () => {
  const id = "dQw4w9WgXcQ";
  it.each([
    `https://www.youtube.com/watch?v=${id}`,
    `https://www.youtube.com/watch?v=${id}&list=PL123`,
    `https://youtu.be/${id}`,
    `https://m.youtube.com/shorts/${id}`,
    `https://music.youtube.com/embed/${id}`,
    `  https://youtube.com/watch?v=${id}  `,
  ])("vídeo: %s", (u) => expect(parseYoutubeUrl(u)).toEqual({ kind: "video", id }));

  it.each([
    "https://www.youtube.com/playlist?list=PLabc_123",
    "https://www.youtube.com/?list=PLabc_123",
  ])("playlist: %s", (u) => expect(parseYoutubeUrl(u)).toEqual({ kind: "playlist", id: "PLabc_123" }));

  it.each([
    "",
    "não é url",
    "https://vimeo.com/123",
    "https://evil.com/watch?v=dQw4w9WgXcQ",
    "https://www.youtube.com/",
    "https://www.youtube.com/watch?v=curto",
    "https://www.youtube.com/channel/UC123",
    "ftp://youtube.com/watch?v=dQw4w9WgXcQ",
  ])("inválida: %s", (u) => expect(parseYoutubeUrl(u)).toEqual({ kind: "invalid" }));
});

describe("parseIsoDuration", () => {
  it("converte formatos", () => {
    expect(parseIsoDuration("PT4M13S")).toBe(253);
    expect(parseIsoDuration("PT1H2M3S")).toBe(3723);
    expect(parseIsoDuration("PT0S")).toBe(0);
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

  it("mapeia vídeo, thumbnail e embeddable", async () => {
    const c = createYoutubeClient("K", res(200, {
      items: [{ id: "a", snippet: { title: "T", thumbnails: { default: { url: "d" }, medium: { url: "m" } }, liveBroadcastContent: "none" },
        contentDetails: { duration: "PT10S" }, status: { embeddable: false } }],
    }));
    expect(await c.getVideos(["a"])).toEqual([
      { youtubeId: "a", title: "T", durationSeconds: 10, thumbnailUrl: "m", embeddable: false, live: false },
    ]);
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
